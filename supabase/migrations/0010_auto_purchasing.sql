-- Auto-purchasing: timing (as approved, or each vendor's order day at its cutoff), spend caps, pause, per-vendor hold/skip.
alter table public.properties add column if not exists auto_purchase_timing text not null default 'order_day';
alter table public.properties add column if not exists auto_purchase_po_cap numeric(12,2);
alter table public.properties add column if not exists auto_purchase_daily_cap numeric(12,2);
alter table public.properties add column if not exists auto_purchase_paused_until timestamptz;
alter table public.properties add column if not exists auto_purchase_by uuid references auth.users(id) on delete set null;
alter table public.properties add column if not exists auto_purchase_since timestamptz;
alter table public.properties add column if not exists timezone text not null default 'America/Los_Angeles';
alter table public.vendors add column if not exists order_cutoff time not null default '10:00';
alter table public.vendors add column if not exists auto_hold boolean not null default false;
alter table public.vendors add column if not exists auto_skip_until timestamptz;
alter table public.purchase_orders add column if not exists auto boolean not null default false;

create or replace function private.can_buy() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() in ('manager','purchasing','admin'), false)
$$;

create or replace function public.set_auto_purchasing(p_on boolean, p_timing text, p_po_cap numeric, p_daily_cap numeric) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_buy() then raise exception 'not allowed'; end if;
  if p_timing not in ('on_approval','order_day') then raise exception 'bad timing'; end if;
  update public.properties set auto_order_send = p_on, auto_purchase_timing = p_timing, auto_purchase_po_cap = p_po_cap, auto_purchase_daily_cap = p_daily_cap,
    auto_purchase_paused_until = case when p_on then auto_purchase_paused_until end,
    auto_purchase_by = case when p_on then auth.uid() end, auto_purchase_since = case when p_on and not auto_order_send then now() else auto_purchase_since end
   where id = private.my_property_id();
end $$;

create or replace function public.pause_auto_purchasing(p_until timestamptz) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_buy() then raise exception 'not allowed'; end if;
  update public.properties set auto_purchase_paused_until = p_until where id = private.my_property_id();
end $$;

create or replace function public.set_vendor_auto(p_vendor_id uuid, p_hold boolean, p_skip_until timestamptz) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_buy() then raise exception 'not allowed'; end if;
  update public.vendors set auto_hold = p_hold, auto_skip_until = p_skip_until where id = p_vendor_id and property_id = private.my_property_id();
end $$;

create or replace function public.set_auto_order(p_send boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_buy() then raise exception 'not allowed'; end if;
  update public.properties set auto_order_send = p_send where id = private.my_property_id();
end $$;

drop function if exists public.create_po_auto(uuid, uuid[], text, jsonb);
-- Make a PO for approved lines. Buyers any time; anyone's session when auto-purchasing is on; the scheduler (service role) for a given property.
create or replace function public.create_po_auto(p_vendor_id uuid, p_line_ids uuid[], p_sent_to text, p_prices jsonb default '{}'::jsonb, p_auto boolean default false, p_property_id uuid default null)
returns table (id uuid, po_number bigint) language plpgsql security definer set search_path = '' as $$
declare v_service boolean := coalesce(auth.role() = 'service_role', false); v_prop uuid; v_total numeric; v_po public.purchase_orders;
begin
  v_prop := case when v_service then p_property_id else private.my_property_id() end;
  if v_prop is null then raise exception 'no property'; end if;
  if not v_service and not private.can_buy() and not exists (select 1 from public.properties where properties.id = v_prop and auto_order_send) then raise exception 'not allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('po:' || v_prop::text));
  if not exists (select 1 from public.vendors v where v.id = p_vendor_id and v.property_id = v_prop) then raise exception 'unknown vendor'; end if;
  if not exists (select 1 from public.requisition_lines l join public.requisitions r on r.id = l.requisition_id where l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop) then return; end if;
  update public.requisition_lines l set est_unit_price = (p_prices ->> l.id::text)::numeric from public.requisitions r
   where r.id = l.requisition_id and l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop and p_prices ? l.id::text;
  select coalesce(sum(l.qty * l.est_unit_price), 0) into v_total from public.requisition_lines l join public.requisitions r on r.id = l.requisition_id
   where l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop;
  insert into public.purchase_orders (property_id, vendor_id, status, total, created_by, sent_to, auto) values (v_prop, p_vendor_id, 'sent', v_total, auth.uid(), p_sent_to, p_auto) returning * into v_po;
  update public.requisition_lines l set po_id = v_po.id from public.requisitions r where r.id = l.requisition_id and l.id = any(p_line_ids) and l.po_id is null and r.status = 'approved' and r.property_id = v_prop;
  return query select v_po.id, v_po.po_number;
end $$;

drop function if exists public.mark_po_emailed(uuid);
create or replace function public.mark_po_emailed(p_po_id uuid, p_property_id uuid default null) returns void language plpgsql security definer set search_path = '' as $$
declare v_service boolean := coalesce(auth.role() = 'service_role', false); v_prop uuid;
begin
  v_prop := case when v_service then p_property_id else private.my_property_id() end;
  if not v_service and not private.can_buy() and not exists (select 1 from public.properties where id = v_prop and auto_order_send) then raise exception 'not allowed'; end if;
  update public.purchase_orders set emailed = true where id = p_po_id and property_id = v_prop;
end $$;

revoke execute on function public.set_auto_purchasing(boolean, text, numeric, numeric) from public, anon;
revoke execute on function public.pause_auto_purchasing(timestamptz) from public, anon;
revoke execute on function public.set_vendor_auto(uuid, boolean, timestamptz) from public, anon;
revoke execute on function public.create_po_auto(uuid, uuid[], text, jsonb, boolean, uuid) from public, anon;
revoke execute on function public.mark_po_emailed(uuid, uuid) from public, anon;
grant execute on function public.set_auto_purchasing(boolean, text, numeric, numeric) to authenticated;
grant execute on function public.pause_auto_purchasing(timestamptz) to authenticated;
grant execute on function public.set_vendor_auto(uuid, boolean, timestamptz) to authenticated;
grant execute on function public.create_po_auto(uuid, uuid[], text, jsonb, boolean, uuid) to authenticated, service_role;
grant execute on function public.mark_po_emailed(uuid, uuid) to authenticated, service_role;
select (select count(*) from information_schema.columns where table_schema = 'public' and column_name in ('auto_purchase_timing','auto_purchase_po_cap','auto_purchase_daily_cap','auto_purchase_paused_until','auto_purchase_by','auto_purchase_since','timezone','order_cutoff','auto_hold','auto_skip_until','auto') and table_name in ('properties','vendors','purchase_orders')) as new_columns, (select count(*) from pg_proc where proname in ('can_buy','set_auto_purchasing','pause_auto_purchasing','set_vendor_auto','create_po_auto','mark_po_emailed')) as functions;
