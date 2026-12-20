-- A reference photo of each restock spot when fully stocked; later photos are compared against it.
alter table public.locations add column if not exists full_photo text;
alter table public.locations add column if not exists full_photo_at timestamptz;
select count(*) filter (where column_name in ('full_photo','full_photo_at')) as new_columns
from information_schema.columns where table_schema = 'public' and table_name = 'locations';
