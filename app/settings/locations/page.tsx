import { settingsFrame } from "../shell";
import { LocationsEditor } from "./editor";

export default async function LocationsPage() {
  const { supabase, Frame } = await settingsFrame("/settings/locations", "Restock spots");
  const [{ data: locations }, { data: items }, { data: departments }] = await Promise.all([
    supabase.from("locations").select("id, name, department_id, auto_approve, par_levels(par, position, items(id, name, unit))").order("name"),
    supabase.from("items").select("id, name, unit, last_price").order("name"),
    supabase.from("departments").select("id, name").order("name"),
  ]);
  return (
    <Frame>
      <p className="small muted">A restock spot is a shelf, fridge or closet with a “full” amount for each item. Staff snap a photo, and the app orders the gap.</p>
      <LocationsEditor
        departments={departments ?? []}
        items={(items ?? []).map((i) => ({ ...i, last_price: i.last_price == null ? null : Number(i.last_price) }))}
        locations={(locations ?? []).map((l) => ({
          id: l.id,
          name: l.name,
          department_id: l.department_id,
          auto_approve: l.auto_approve,
          pars: (l.par_levels ?? [])
            .sort((a, b) => a.position - b.position)
            .map((p) => {
              const it = p.items as unknown as { id: string; name: string; unit: string };
              return { item_id: it.id, name: it.name, unit: it.unit, par: p.par };
            }),
        }))}
      />
    </Frame>
  );
}
