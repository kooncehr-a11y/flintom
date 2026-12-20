-- Manager "auto-approve" switch and purchasing "auto-send orders" switch, enforced in the database.
alter table public.properties add column if not exists auto_approve_on boolean not null default false;
alter table public.properties add column if not exists auto_approve_until timestamptz;
alter table public.properties add column if not exists auto_approve_max numeric(12,2);
alter table public.properties add column if not exists auto_approve_budget_guard boolean not null default true;
alter table public.properties add column if not exists auto_approve_by uuid references auth.users(id) on delete set null;
alter table public.properties add column if not exists auto_approve_since timestamptz;
alter table public.properties add column if not exists auto_order_send boolean not null default false;
alter table public.requisitions add column if not exists auto_reason text;

-- Decide one pending request: manager's switch first (with its guards), then the department's own limit.
create or replace function private.auto_decide(p_id uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_req public.requisitions; v_prop public.properties; v_total numeric; v_unpriced int; v_limit numeric; v_budget numeric; v_spent numeric; v_ok boolean;
begin
  select * into v_req from public.requisitions where id = p_id and status = 'pending';
  if v_req.id is null then return false; end if;
  select * into v_prop from public.properties where id = v_req.property_id;
  select coalesce(sum(qty * est_unit_price), 0), count(*) filter (where item_id is null or est_unit_price is null) into v_total, v_unpriced from public.requisition_lines where requisition_id = v_req.id;
  if v_prop.auto_approve_on and (v_prop.auto_approve_until is null or v_prop.auto_approve_until > now()) then
    v_ok := true;
    if v_unpriced > 0 or (v_prop.auto_approve_max is not null and v_total > v_prop.auto_approve_max) then v_ok := false; end if;
    if v_ok and v_prop.auto_approve_budget_guard then
      select monthly_budget into v_budget from public.departments where id = v_req.department_id;
      if v_budget is not null then
        select coalesce(sum(l.qty * l.est_unit_price), 0) into v_spent from public.requisition_lines l join public.requisitions r on r.id = l.requisition_id
         where r.department_id = v_req.department_id and r.status = 'approved' and r.decided_at >= date_trunc('month', now());
        if v_spent + v_total > v_budget then v_ok := false; end if;
      end if;
    end if;
    if v_ok then
      update public.requisitions set status = 'approved', auto_approved = true, auto_reason = 'switch', decided_at = now() where id = v_req.id;
      return true;
    end if;
  end if;
  select auto_approve_limit into v_limit from public.departments where id = v_req.department_id;
  if v_limit is not null and v_unpriced = 0 and v_total <= v_limit then
    update public.requisitions set status = 'approved', auto_approved = true, auto_reason = 'limit', decided_at = now() where id = v_req.id;
    return true;
  end if;
  return false;
end $$;

create or replace function public.try_auto_approve(p_requisition_id uuid) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.requisitions where id = p_requisition_id and created_by = auth.uid() and property_id = private.my_property_id()) then return false; end if;
  return private.auto_decide(p_requisition_id);
end $$;

-- Managers: flip the switch; optionally approve what's already waiting.
create or replace function public.set_auto_approve(p_on boolean, p_until timestamptz, p_max numeric, p_guard boolean, p_include_waiting boolean) returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int := 0; r record;
begin
  if private.my_role() not in ('manager','admin') then raise exception 'not allowed'; end if;
  update public.properties set auto_approve_on = p_on, auto_approve_until = case when p_on then p_until end, auto_approve_max = p_max,
    auto_approve_budget_guard = coalesce(p_guard, true), auto_approve_by = case when p_on then auth.uid() end, auto_approve_since = case when p_on then now() end
   where id = private.my_property_id();
  if p_on and p_include_waiting then
    for r in select id from public.requisitions where property_id = private.my_property_id() and status = 'pending' order by created_at loop
      if private.auto_decide(r.id) then v_n := v_n + 1; end if;
    end loop;
  end if;
  return v_n;
end $$;

-- Purchasing: let approved items go out to catalog vendors without a person sending them.
create or replace function public.set_auto_order(p_send boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.my_role() not in ('purchasing','admin') then raise exception 'not allowed'; end if;
  update public.properties set auto_order_send = p_send where id = private.my_property_id();
end $$;

-- Create a PO either as purchasing, or automatically when auto-send is on (catalog vendors only).
create or replace function public.create_po_auto(p_vendor_id uuid, p_line_ids uuid[], p_sent_to text, p_prices jsonb default '{}'::jsonb) returns table (id uuid, po_number bigint) language plpgsql security definer set search_path = '' as $$
declare v_prop uuid := private.my_property_id(); v_total numeric; v_po public.purchase_orders;
begin
  if private.my_role() not in ('purchasing','admin') and not exists (select 1 from public.properties where properties.id = v_prop and auto_order_send) then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.vendors v where v.id = p_vendor_id and v.property_id = v_prop) then raise exception 'unknown vendor'; end if;
  update public.requisition_lines l set est_unit_price = (p_prices ->> l.id::text)::numeric from public.requisitions r
   where r.id = l.requisition_id and l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop and p_prices ? l.id::text;
  select coalesce(sum(l.qty * l.est_unit_price), 0) into v_total from public.requisition_lines l join public.requisitions r on r.id = l.requisition_id
   where l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop;
  if not exists (select 1 from public.requisition_lines l join public.requisitions r on r.id = l.requisition_id where l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop) then return; end if;
  insert into public.purchase_orders (property_id, vendor_id, status, total, created_by, sent_to) values (v_prop, p_vendor_id, 'sent', v_total, auth.uid(), p_sent_to) returning * into v_po;
  update public.requisition_lines l set po_id = v_po.id from public.requisitions r where r.id = l.requisition_id and l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop;
  return query select v_po.id, v_po.po_number;
end $$;

revoke execute on function public.set_auto_approve(boolean, timestamptz, numeric, boolean, boolean) from public, anon;
revoke execute on function public.set_auto_order(boolean) from public, anon;
revoke execute on function public.create_po_auto(uuid, uuid[], text, jsonb) from public, anon;
grant execute on function public.set_auto_approve(boolean, timestamptz, numeric, boolean, boolean) to authenticated;
grant execute on function public.set_auto_order(boolean) to authenticated;
grant execute on function public.create_po_auto(uuid, uuid[], text, jsonb) to authenticated;

-- Mark a PO as emailed (purchasing, or the automatic sender when auto-send is on).
create or replace function public.mark_po_emailed(p_po_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.my_role() not in ('purchasing','admin') and not exists (select 1 from public.properties where id = private.my_property_id() and auto_order_send) then raise exception 'not allowed'; end if;
  update public.purchase_orders set emailed = true where id = p_po_id and property_id = private.my_property_id();
end $$;
revoke execute on function public.mark_po_emailed(uuid) from public, anon;
grant execute on function public.mark_po_emailed(uuid) to authenticated;
select (select count(*) from information_schema.columns where table_name = 'properties' and column_name like 'auto_%') as new_columns, (select count(*) from pg_proc where proname in ('auto_decide','set_auto_approve','set_auto_order','create_po_auto','mark_po_emailed')) as functions;
