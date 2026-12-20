-- Flintom Reqs: requisitions, restock-to-par, approvals, vendor orders

create table public.properties (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  monthly_budget numeric(12,2),
  unique (property_id, name)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  full_name text,
  role text not null default 'staff' check (role in ('staff','manager','purchasing','admin')),
  created_at timestamptz not null default now()
);

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  email text,
  unique (property_id, name)
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  unit text not null default 'each',
  vendor_id uuid references public.vendors(id) on delete set null,
  last_price numeric(10,2),
  created_at timestamptz not null default now(),
  unique (property_id, name)
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  name text not null,
  auto_approve boolean not null default true,
  unique (property_id, name)
);

create table public.par_levels (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  par integer not null check (par > 0),
  position integer not null default 0,
  unique (location_id, item_id)
);

create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  vendor_id uuid references public.vendors(id) on delete set null,
  status text not null default 'sent' check (status in ('draft','sent','received')),
  total numeric(12,2),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.requisitions (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  department_id uuid references public.departments(id) on delete set null,
  location_id uuid references public.locations(id) on delete set null,
  source text not null check (source in ('rec_sheet','restock','manual')),
  status text not null default 'pending' check (status in ('pending','approved','denied')),
  note text,
  created_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.requisition_lines (
  id uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references public.requisitions(id) on delete cascade,
  item_id uuid references public.items(id) on delete set null,
  description text not null,
  qty numeric(10,2) not null check (qty > 0),
  unit text,
  est_unit_price numeric(10,2),
  po_id uuid references public.purchase_orders(id) on delete set null
);

create index on public.departments (property_id);
create index on public.profiles (property_id);
create index on public.vendors (property_id);
create index on public.items (property_id);
create index on public.items (vendor_id);
create index on public.locations (property_id);
create index on public.locations (department_id);
create index on public.par_levels (item_id);
create index on public.purchase_orders (property_id);
create index on public.purchase_orders (vendor_id);
create index on public.purchase_orders (created_by);
create index on public.requisitions (property_id, status);
create index on public.requisitions (department_id);
create index on public.requisitions (location_id);
create index on public.requisitions (created_by);
create index on public.requisitions (decided_by);
create index on public.requisition_lines (requisition_id);
create index on public.requisition_lines (item_id);
create index on public.requisition_lines (po_id);

-- Helpers (security definer so policies don't recurse into profiles)
create or replace function public.my_property_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select property_id from public.profiles where id = (select auth.uid())
$$;

create or replace function public.my_role()
returns text language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;

revoke execute on function public.my_property_id() from public, anon;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.my_property_id() to authenticated;
grant execute on function public.my_role() to authenticated;

-- RLS
alter table public.properties enable row level security;
alter table public.departments enable row level security;
alter table public.profiles enable row level security;
alter table public.vendors enable row level security;
alter table public.items enable row level security;
alter table public.locations enable row level security;
alter table public.par_levels enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.requisitions enable row level security;
alter table public.requisition_lines enable row level security;

create policy "read own property" on public.properties for select to authenticated
  using (id = (select public.my_property_id()));

create policy "read own profile and colleagues" on public.profiles for select to authenticated
  using (property_id = (select public.my_property_id()));
create policy "update own name" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()) and property_id = (select public.my_property_id()) and role = (select public.my_role()));

-- Catalog tables: everyone at the property reads; managers/purchasing/admin write
create policy "read" on public.departments for select to authenticated using (property_id = (select public.my_property_id()));
create policy "write" on public.departments for all to authenticated
  using (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','purchasing','admin'))
  with check (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','purchasing','admin'));

create policy "read" on public.vendors for select to authenticated using (property_id = (select public.my_property_id()));
create policy "write" on public.vendors for all to authenticated
  using (property_id = (select public.my_property_id()) and (select public.my_role()) in ('purchasing','admin'))
  with check (property_id = (select public.my_property_id()) and (select public.my_role()) in ('purchasing','admin'));

create policy "read" on public.items for select to authenticated using (property_id = (select public.my_property_id()));
create policy "write" on public.items for all to authenticated
  using (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','purchasing','admin'))
  with check (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','purchasing','admin'));

create policy "read" on public.locations for select to authenticated using (property_id = (select public.my_property_id()));
create policy "write" on public.locations for all to authenticated
  using (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','admin'))
  with check (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','admin'));

create policy "read" on public.par_levels for select to authenticated
  using (exists (select 1 from public.locations l where l.id = location_id and l.property_id = (select public.my_property_id())));
create policy "write" on public.par_levels for all to authenticated
  using ((select public.my_role()) in ('manager','admin') and exists (select 1 from public.locations l where l.id = location_id and l.property_id = (select public.my_property_id())))
  with check ((select public.my_role()) in ('manager','admin') and exists (select 1 from public.locations l where l.id = location_id and l.property_id = (select public.my_property_id())));

create policy "read" on public.purchase_orders for select to authenticated using (property_id = (select public.my_property_id()));
create policy "purchasing creates" on public.purchase_orders for insert to authenticated
  with check (property_id = (select public.my_property_id()) and (select public.my_role()) in ('purchasing','admin'));
create policy "purchasing updates" on public.purchase_orders for update to authenticated
  using (property_id = (select public.my_property_id()) and (select public.my_role()) in ('purchasing','admin'))
  with check (property_id = (select public.my_property_id()));

create policy "read" on public.requisitions for select to authenticated using (property_id = (select public.my_property_id()));
create policy "anyone submits" on public.requisitions for insert to authenticated
  with check (property_id = (select public.my_property_id()) and created_by = (select auth.uid()) and status = 'pending');
create policy "managers decide" on public.requisitions for update to authenticated
  using (property_id = (select public.my_property_id()) and (select public.my_role()) in ('manager','admin'))
  with check (property_id = (select public.my_property_id()));

create policy "read" on public.requisition_lines for select to authenticated
  using (exists (select 1 from public.requisitions r where r.id = requisition_id and r.property_id = (select public.my_property_id())));
create policy "add lines to own pending request" on public.requisition_lines for insert to authenticated
  with check (exists (select 1 from public.requisitions r where r.id = requisition_id and r.property_id = (select public.my_property_id())
    and r.status = 'pending' and (r.created_by = (select auth.uid()) or (select public.my_role()) in ('manager','admin'))));
create policy "managers edit pending lines" on public.requisition_lines for update to authenticated
  using ((select public.my_role()) in ('manager','purchasing','admin') and exists (select 1 from public.requisitions r where r.id = requisition_id and r.property_id = (select public.my_property_id())))
  with check (exists (select 1 from public.requisitions r where r.id = requisition_id and r.property_id = (select public.my_property_id())));
create policy "managers remove pending lines" on public.requisition_lines for delete to authenticated
  using ((select public.my_role()) in ('manager','admin') and exists (select 1 from public.requisitions r where r.id = requisition_id and r.property_id = (select public.my_property_id()) and r.status = 'pending'));

-- Restock to par: approved automatically when the location allows it.
-- Runs as definer so staff can submit a pre-approved restock without update rights.
create or replace function public.submit_restock(p_location_id uuid, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_loc public.locations;
  v_req uuid;
  v_line jsonb;
  v_item public.items;
  v_par integer;
  v_qty integer;
begin
  select * into v_loc from public.locations
   where id = p_location_id and property_id = public.my_property_id();
  if v_loc.id is null then raise exception 'location not found'; end if;

  insert into public.requisitions (property_id, department_id, location_id, source, status, created_by, decided_at)
  values (v_loc.property_id, v_loc.department_id, v_loc.id, 'restock',
          case when v_loc.auto_approve then 'approved' else 'pending' end,
          auth.uid(), case when v_loc.auto_approve then now() end)
  returning id into v_req;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    select i.* into v_item from public.items i
      join public.par_levels pl on pl.item_id = i.id and pl.location_id = v_loc.id
     where i.id = (v_line->>'item_id')::uuid;
    if v_item.id is null then continue; end if;
    select par into v_par from public.par_levels where location_id = v_loc.id and item_id = v_item.id;
    -- never order more than the gap to par
    v_qty := least(greatest((v_line->>'qty')::integer, 0), v_par);
    if v_qty > 0 then
      insert into public.requisition_lines (requisition_id, item_id, description, qty, unit, est_unit_price)
      values (v_req, v_item.id, v_item.name, v_qty, v_item.unit, v_item.last_price);
    end if;
  end loop;

  return v_req;
end $$;

revoke execute on function public.submit_restock(uuid, jsonb) from public, anon;
grant execute on function public.submit_restock(uuid, jsonb) to authenticated;

-- New sign-ups join the demo property as admin so one person can try every role.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, property_id, full_name, role)
  values (new.id, (select id from public.properties order by created_at limit 1),
          coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), 'admin');
  return new;
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
