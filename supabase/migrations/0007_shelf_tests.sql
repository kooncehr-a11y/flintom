-- Photos with known answers, used to score the shelf reader after every change.
create table if not exists public.shelf_tests (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  image text not null,
  strips jsonb not null default '[]',
  expected jsonb not null default '[]',
  last_result jsonb,
  last_score numeric,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.shelf_tests enable row level security;
create policy "managers use tests" on public.shelf_tests for all to authenticated
  using (property_id = (select private.my_property_id()) and (select private.my_role()) in ('manager','admin'))
  with check (property_id = (select private.my_property_id()) and (select private.my_role()) in ('manager','admin'));
select count(*) as shelf_tests_table from pg_tables where tablename = 'shelf_tests';
