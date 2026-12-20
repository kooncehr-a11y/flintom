-- Sprint 2: auto-approval, background sourcing cache, notification emails, emailed POs

-- Emails on profiles so the app can notify managers and purchasing
alter table public.profiles add column if not exists email text;
update public.profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, property_id, full_name, role, email)
  values (new.id, (select id from public.properties order by created_at limit 1),
          coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), 'admin', new.email);
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Auto-approval: per-department limit (null = always needs a manager)
alter table public.departments add column if not exists auto_approve_limit numeric(12,2) check (auto_approve_limit is null or auto_approve_limit >= 0);
alter table public.requisitions add column if not exists auto_approved boolean not null default false;

-- Approves a just-submitted request when every line is a priced catalog item
-- and the total is within the department's limit. Only the requester can call it on their own pending request.
create or replace function public.try_auto_approve(p_requisition_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_req public.requisitions;
  v_limit numeric;
  v_total numeric;
  v_unpriced integer;
begin
  select * into v_req from public.requisitions
   where id = p_requisition_id and created_by = auth.uid() and status = 'pending'
     and property_id = private.my_property_id();
  if v_req.id is null then return false; end if;

  select auto_approve_limit into v_limit from public.departments where id = v_req.department_id;
  if v_limit is null then return false; end if;

  select coalesce(sum(qty * est_unit_price), 0),
         count(*) filter (where item_id is null or est_unit_price is null)
    into v_total, v_unpriced
    from public.requisition_lines where requisition_id = v_req.id;
  if v_unpriced > 0 or v_total > v_limit then return false; end if;

  update public.requisitions
     set status = 'approved', auto_approved = true, decided_at = now()
   where id = v_req.id;
  return true;
end $$;
revoke execute on function public.try_auto_approve(uuid) from public, anon;
grant execute on function public.try_auto_approve(uuid) to authenticated;

-- Background sourcing results, cached per property and item description
create table if not exists public.sourcing_results (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  query_key text not null,
  description text not null,
  summary text,
  options jsonb not null default '[]'::jsonb,
  status text not null default 'ready' check (status in ('searching','ready','failed')),
  searched_at timestamptz not null default now(),
  unique (property_id, query_key)
);
create index if not exists sourcing_results_property_idx on public.sourcing_results (property_id);
alter table public.sourcing_results enable row level security;
create policy "read" on public.sourcing_results for select to authenticated
  using (property_id = (select private.my_property_id()));
create policy "members write" on public.sourcing_results for insert to authenticated
  with check (property_id = (select private.my_property_id()));
create policy "members update" on public.sourcing_results for update to authenticated
  using (property_id = (select private.my_property_id()))
  with check (property_id = (select private.my_property_id()));

-- Purchase orders: who it went to and a readable number
alter table public.purchase_orders add column if not exists sent_to text;
alter table public.purchase_orders add column if not exists po_number bigint generated always as identity;
alter table public.purchase_orders add column if not exists emailed boolean not null default false;
