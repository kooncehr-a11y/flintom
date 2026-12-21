-- Cancel a sent order before anything has arrived: its items go back on the order sheet.

alter table public.purchase_orders drop constraint if exists purchase_orders_status_check;
alter table public.purchase_orders add constraint purchase_orders_status_check check (status in ('draft','sent','partial','received','cancelled'));
alter table public.purchase_orders add column if not exists cancelled_at timestamptz;
alter table public.purchase_orders add column if not exists cancelled_by uuid references auth.users(id);
alter table public.purchase_orders add column if not exists cancel_reason text;

create or replace function public.cancel_po(p_po_id uuid, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_po record;
  v_n int;
begin
  if not private.can_buy() then raise exception 'not allowed'; end if;
  select * into v_po from public.purchase_orders where id = p_po_id and property_id = private.my_property_id() for update;
  if not found then raise exception 'order not found'; end if;
  if v_po.status not in ('draft', 'sent') then raise exception 'only an order with nothing received can be cancelled'; end if;
  if exists (select 1 from public.requisition_lines where po_id = p_po_id and received_qty is not null) then
    raise exception 'only an order with nothing received can be cancelled';
  end if;
  update public.requisition_lines set po_id = null where po_id = p_po_id;
  get diagnostics v_n = row_count;
  update public.purchase_orders
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = nullif(left(coalesce(p_reason, ''), 300), '')
   where id = p_po_id;
  return v_n;
end;
$$;
revoke all on function public.cancel_po(uuid, text) from public, anon;
grant execute on function public.cancel_po(uuid, text) to authenticated;
