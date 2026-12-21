-- Stock counts from restock photos (usage = last count + delivered - this count), self-setting pars, vendor delivery times.
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  counted integer not null check (counted >= 0),
  counted_at timestamptz not null default now(),
  counted_by uuid references auth.users(id) on delete set null default auth.uid()
);
create index if not exists stock_counts_loc_item_idx on public.stock_counts (location_id, item_id, counted_at desc);
alter table public.stock_counts enable row level security;
create policy "read" on public.stock_counts for select to authenticated using (property_id = (select private.my_property_id()));
create policy "members count" on public.stock_counts for insert to authenticated with check (property_id = (select private.my_property_id()) and exists (select 1 from public.locations l where l.id = location_id and l.property_id = (select private.my_property_id())));
alter table public.locations add column if not exists auto_pars boolean not null default false;
alter table public.par_levels add column if not exists set_by text not null default 'manual';
alter table public.par_levels add column if not exists set_at timestamptz;
alter table public.vendors add column if not exists lead_days numeric(5,1);
select (select count(*) from information_schema.tables where table_name = 'stock_counts') as count_table, (select count(*) from information_schema.columns where table_schema = 'public' and ((table_name = 'locations' and column_name = 'auto_pars') or (table_name = 'par_levels' and column_name in ('set_by','set_at')) or (table_name = 'vendors' and column_name = 'lead_days'))) as new_columns;

-- Anyone at the property can trigger an automatic par update, but only on spots with auto_pars on, and only within bounds.
create or replace function public.apply_auto_par(p_location_id uuid, p_item_id uuid, p_par integer) returns void language plpgsql security definer set search_path = '' as $$
declare v_cur integer;
begin
  if not exists (select 1 from public.locations where id = p_location_id and property_id = private.my_property_id() and auto_pars) then raise exception 'not allowed'; end if;
  select par into v_cur from public.par_levels where location_id = p_location_id and item_id = p_item_id;
  if v_cur is null then raise exception 'no such par'; end if;
  if p_par < 1 or p_par > greatest(v_cur * 3, v_cur + 20) then raise exception 'out of range'; end if;
  update public.par_levels set par = p_par, set_by = 'auto', set_at = now() where location_id = p_location_id and item_id = p_item_id;
end $$;
revoke execute on function public.apply_auto_par(uuid, uuid, integer) from public, anon;
grant execute on function public.apply_auto_par(uuid, uuid, integer) to authenticated;
