-- Sprint 4: price history (for price watch and the dashboard) and one-tap reorders of short deliveries

create table if not exists public.item_prices (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  price numeric(10,2) not null check (price >= 0),
  source text not null check (source in ('invoice','order','web','manual')),
  seller text,
  url text,
  observed_at timestamptz not null default now()
);
create index if not exists item_prices_item_idx on public.item_prices (item_id, observed_at desc);
create index if not exists item_prices_property_idx on public.item_prices (property_id);
alter table public.item_prices enable row level security;
create policy "read" on public.item_prices for select to authenticated
  using (property_id = (select private.my_property_id()));
create policy "buyers record" on public.item_prices for insert to authenticated
  with check (property_id = (select private.my_property_id()) and (select private.my_role()) in ('manager','purchasing','admin'));
insert into public.item_prices (property_id, item_id, price, source, observed_at)
select property_id, id, last_price, 'manual', created_at from public.items where last_price is not null
  and not exists (select 1 from public.item_prices p where p.item_id = items.id);

alter table public.requisition_lines add column if not exists reordered boolean not null default false;

-- Creates an approved request for everything that came up short on a PO, once.
create or replace function public.reorder_shortages(p_po_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_req uuid;
  v_count integer;
begin
  if private.my_role() not in ('manager','purchasing','admin') then raise exception 'not allowed'; end if;
  select * into v_po from public.purchase_orders where id = p_po_id and property_id = private.my_property_id();
  if v_po.id is null then raise exception 'order not found'; end if;
  select count(*) into v_count from public.requisition_lines
   where po_id = v_po.id and received_qty is not null and received_qty < qty and not reordered;
  if v_count = 0 then return null; end if;
  insert into public.requisitions (property_id, source, status, note, created_by, decided_by, decided_at)
  values (v_po.property_id, 'manual', 'approved', 'Short on PO #' || v_po.po_number, auth.uid(), auth.uid(), now())
  returning id into v_req;
  insert into public.requisition_lines (requisition_id, item_id, description, qty, unit, est_unit_price)
  select v_req, item_id, description, qty - received_qty, unit, est_unit_price
    from public.requisition_lines
   where po_id = v_po.id and received_qty is not null and received_qty < qty and not reordered;
  update public.requisition_lines set reordered = true
   where po_id = v_po.id and received_qty is not null and received_qty < qty and not reordered;
  return v_req;
end $$;
revoke execute on function public.reorder_shortages(uuid) from public, anon;
grant execute on function public.reorder_shortages(uuid) to authenticated;
