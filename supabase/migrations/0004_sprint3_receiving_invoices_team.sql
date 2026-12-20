-- Sprint 3: receiving, invoice matching, vendor order days, team invites

alter table public.requisition_lines add column if not exists received_qty numeric(10,2);
alter table public.requisition_lines add column if not exists received_at timestamptz;
alter table public.purchase_orders drop constraint if exists purchase_orders_status_check;
alter table public.purchase_orders add constraint purchase_orders_status_check check (status in ('draft','sent','partial','received'));
alter table public.purchase_orders add column if not exists received_at timestamptz;

alter table public.vendors add column if not exists order_days smallint[] not null default '{}';
alter table public.vendors add column if not exists min_order numeric(12,2);

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  invoice_number text,
  invoice_date date,
  total numeric(12,2),
  lines jsonb not null default '[]'::jsonb,
  flags jsonb not null default '[]'::jsonb,
  status text not null default 'flagged' check (status in ('matched','flagged','approved')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists invoices_po_idx on public.invoices (po_id);
create index if not exists invoices_property_idx on public.invoices (property_id);
create index if not exists invoices_created_by_idx on public.invoices (created_by);
alter table public.invoices enable row level security;
create policy "read" on public.invoices for select to authenticated
  using (property_id = (select private.my_property_id()));
create policy "purchasing writes" on public.invoices for insert to authenticated
  with check (property_id = (select private.my_property_id()) and (select private.my_role()) in ('manager','purchasing','admin'));
create policy "purchasing updates" on public.invoices for update to authenticated
  using (property_id = (select private.my_property_id()) and (select private.my_role()) in ('manager','purchasing','admin'))
  with check (property_id = (select private.my_property_id()));

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  email text not null,
  role text not null default 'staff' check (role in ('staff','manager','purchasing','admin')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create unique index if not exists invites_property_email_idx on public.invites (property_id, lower(email));
create index if not exists invites_invited_by_idx on public.invites (invited_by);
alter table public.invites enable row level security;
create policy "admins read" on public.invites for select to authenticated
  using (property_id = (select private.my_property_id()) and (select private.my_role()) = 'admin');
create policy "admins invite" on public.invites for insert to authenticated
  with check (property_id = (select private.my_property_id()) and (select private.my_role()) = 'admin');
create policy "admins remove" on public.invites for delete to authenticated
  using (property_id = (select private.my_property_id()) and (select private.my_role()) = 'admin');

create policy "admins manage team" on public.profiles for update to authenticated
  using (property_id = (select private.my_property_id()) and (select private.my_role()) = 'admin')
  with check (property_id = (select private.my_property_id()));

-- New accounts: an invite decides property and role; otherwise the first person is admin and everyone after is staff.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invites;
  v_prop uuid;
  v_role text;
begin
  select * into v_inv from public.invites
   where lower(email) = lower(new.email) and accepted_at is null
   order by created_at desc limit 1;
  if v_inv.id is not null then
    v_prop := v_inv.property_id;
    v_role := v_inv.role;
    update public.invites set accepted_at = now() where id = v_inv.id;
  else
    select id into v_prop from public.properties order by created_at limit 1;
    v_role := case when exists (select 1 from public.profiles where property_id = v_prop) then 'staff' else 'admin' end;
  end if;
  insert into public.profiles (id, property_id, full_name, role, email)
  values (new.id, v_prop, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), v_role, new.email);
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
