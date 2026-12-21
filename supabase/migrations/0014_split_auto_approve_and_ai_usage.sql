-- 1. Auto-approve no longer waits on a whole request because of one item that isn't in the catalog.
--    Priced catalog lines are approved; lines with no catalog item or price move to a new request that waits for a manager.
alter table public.requisitions add column if not exists split_from uuid references public.requisitions(id) on delete set null;

create or replace function private.auto_decide(p_id uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_req public.requisitions; v_prop public.properties; v_total numeric; v_priced int; v_unpriced int; v_limit numeric; v_budget numeric; v_spent numeric; v_ok boolean; v_reason text; v_held uuid;
begin
  select * into v_req from public.requisitions where id = p_id and status = 'pending';
  if v_req.id is null then return false; end if;
  select * into v_prop from public.properties where id = v_req.property_id;
  -- Only priced catalog lines count toward the limits; the rest are held back below.
  select coalesce(sum(qty * est_unit_price) filter (where item_id is not null and est_unit_price is not null), 0),
         count(*) filter (where item_id is not null and est_unit_price is not null),
         count(*) filter (where item_id is null or est_unit_price is null)
    into v_total, v_priced, v_unpriced
    from public.requisition_lines where requisition_id = v_req.id;
  if v_priced = 0 then return false; end if;

  if v_prop.auto_approve_on and (v_prop.auto_approve_until is null or v_prop.auto_approve_until > now()) then
    v_ok := v_prop.auto_approve_max is null or v_total <= v_prop.auto_approve_max;
    if v_ok and v_prop.auto_approve_budget_guard then
      select monthly_budget into v_budget from public.departments where id = v_req.department_id;
      if v_budget is not null then
        select coalesce(sum(l.qty * l.est_unit_price), 0) into v_spent from public.requisition_lines l join public.requisitions r on r.id = l.requisition_id
         where r.department_id = v_req.department_id and r.status = 'approved' and r.decided_at >= date_trunc('month', now());
        if v_spent + v_total > v_budget then v_ok := false; end if;
      end if;
    end if;
    if v_ok then v_reason := 'switch'; end if;
  end if;
  if v_reason is null then
    select auto_approve_limit into v_limit from public.departments where id = v_req.department_id;
    if v_limit is not null and v_total <= v_limit then v_reason := 'limit'; end if;
  end if;
  if v_reason is null then return false; end if;

  if v_unpriced > 0 then
    insert into public.requisitions (property_id, department_id, location_id, source, status, note, created_by, created_at, split_from)
    values (v_req.property_id, v_req.department_id, v_req.location_id, v_req.source, 'pending',
            'Not in the catalog yet, so held for a manager. The rest of this request was approved automatically.' || coalesce(' Note: ' || nullif(v_req.note, ''), ''),
            v_req.created_by, v_req.created_at, v_req.id)
    returning id into v_held;
    update public.requisition_lines set requisition_id = v_held
     where requisition_id = v_req.id and (item_id is null or est_unit_price is null);
  end if;
  update public.requisitions set status = 'approved', auto_approved = true, auto_reason = v_reason, decided_at = now() where id = v_req.id;
  return true;
end $$;

-- 2. What each Claude call cost, so pricing can rest on real numbers.
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  property_id uuid not null references public.properties(id) on delete cascade,
  kind text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_usd numeric(10,5) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_property_time on public.ai_usage (property_id, created_at desc);
alter table public.ai_usage enable row level security;
drop policy if exists "read" on public.ai_usage;
create policy "read" on public.ai_usage for select to authenticated
  using (property_id = (select private.my_property_id()) and private.my_role() in ('manager','admin','purchasing'));
-- Rows are added only through this function, which stamps the caller's own property.
create or replace function public.log_ai_usage(p_kind text, p_model text, p_input int, p_output int, p_cache_read int, p_cache_write int, p_cost numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare v_prop uuid := private.my_property_id();
begin
  if v_prop is null then return; end if;
  insert into public.ai_usage (property_id, kind, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
  values (v_prop, left(p_kind, 40), left(p_model, 60), greatest(p_input, 0), greatest(p_output, 0), greatest(p_cache_read, 0), greatest(p_cache_write, 0), least(greatest(p_cost, 0), 100));
end $$;
revoke execute on function public.log_ai_usage(text, text, int, int, int, int, numeric) from public, anon;
grant execute on function public.log_ai_usage(text, text, int, int, int, int, numeric) to authenticated;

select (select count(*) from information_schema.columns where table_name = 'requisitions' and column_name = 'split_from') as split_col,
       (select count(*) from information_schema.tables where table_name = 'ai_usage') as usage_table;
