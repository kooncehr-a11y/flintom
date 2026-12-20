-- Real size of one unit per product, so shelf photos can be measured with products as the ruler.
create table if not exists public.product_sizes (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  key text not null,
  name text not null,
  width_in numeric not null,
  depth_in numeric,
  height_in numeric,
  source text,
  updated_at timestamptz not null default now(),
  unique (property_id, key)
);
alter table public.product_sizes enable row level security;
create policy "read sizes" on public.product_sizes for select to authenticated using (property_id = (select private.my_property_id()));
create policy "write sizes" on public.product_sizes for all to authenticated using (property_id = (select private.my_property_id())) with check (property_id = (select private.my_property_id()));
