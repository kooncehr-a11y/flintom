-- Price watchlist: products the team wants re-checked against the web, with each check kept for a trend.

create table if not exists public.price_watch (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  query text not null check (char_length(query) between 1 and 200),
  pay_price numeric(12,4) check (pay_price is null or pay_price >= 0),
  target_price numeric(12,4) check (target_price is null or target_price >= 0),
  status text not null default 'ready' check (status in ('searching','ready','failed')),
  last_checked_at timestamptz,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists price_watch_property_query_idx on public.price_watch (property_id, lower(query));

create table if not exists public.price_watch_checks (
  id uuid primary key default gen_random_uuid(),
  watch_id uuid not null references public.price_watch(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  checked_at timestamptz not null default now(),
  best_price numeric(12,4),
  unit_label text,
  seller text,
  url text,
  title text,
  option_count int not null default 0
);
create index if not exists price_watch_checks_watch_idx on public.price_watch_checks (watch_id, checked_at desc);

alter table public.price_watch enable row level security;
alter table public.price_watch_checks enable row level security;

create policy "read" on public.price_watch for select to authenticated using (property_id = (select private.my_property_id()));
create policy "buyers add" on public.price_watch for insert to authenticated
  with check (property_id = (select private.my_property_id()) and (select private.can_buy()));
create policy "buyers update" on public.price_watch for update to authenticated
  using (property_id = (select private.my_property_id()) and (select private.can_buy()))
  with check (property_id = (select private.my_property_id()));
create policy "buyers delete" on public.price_watch for delete to authenticated
  using (property_id = (select private.my_property_id()) and (select private.can_buy()));

create policy "read" on public.price_watch_checks for select to authenticated using (property_id = (select private.my_property_id()));
create policy "buyers add" on public.price_watch_checks for insert to authenticated
  with check (property_id = (select private.my_property_id()) and (select private.can_buy()));
