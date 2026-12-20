-- Keep the RLS helper functions out of the exposed API schema.
-- Policies reference the functions by OID, so they keep working after the move.
create schema if not exists private;
grant usage on schema private to authenticated;
alter function public.my_property_id() set schema private;
alter function public.my_role() set schema private;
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
   where id = p_location_id and property_id = private.my_property_id();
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

