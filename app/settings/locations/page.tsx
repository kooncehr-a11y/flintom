import { settingsFrame } from "../shell";
import { LocationsEditor } from "./editor";

export default async function LocationsPage() {
  const { supabase, Frame } = await settingsFrame("/settings/locations", "Restock spots");
  const [{ data: locations }, { data: items }, { data: departments }, { data: checks }] = await Promise.all([
    supabase.from("locations").select("id, name, department_id, auto_approve, par_levels(par, position, items(id, name, unit))").order("name"),
    supabase.from("items").select("id, name, unit, last_price").order("name"),
    supabase.from("departments").select("id, name").order("name"),
    supabase
      .from("requisitions")
      .select("location_id, created_at, requisition_lines(item_id, qty)")
      .eq("source", "restock")
      .not("location_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  // Learn from the last few restock photos at each spot.
  const recent = new Map<string, { item_id: string | null; qty: number }[][]>();
  for (const c of checks ?? []) {
    const list = recent.get(c.location_id!) ?? [];
    if (list.length < 6) list.push((c.requisition_lines ?? []).map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })));
    recent.set(c.location_id!, list);
  }
  function suggest(locationId: string, itemId: string, par: number) {
    const list = recent.get(locationId) ?? [];
    if (list.length < 3) return null;
    const ranOut = list.filter((lines) => lines.some((l) => l.item_id === itemId && l.qty >= par)).length;
    const used = list.filter((lines) => lines.some((l) => l.item_id === itemId)).length;
    if (ranOut >= 2) return { par: par + Math.max(1, Math.round(par * 0.34)), reason: `Ran out in ${ranOut} of the last ${list.length} checks` };
    if (list.length >= 4 && used === 0 && par > 1) return { par: par - 1, reason: `Never needed topping up in the last ${list.length} checks` };
    return null;
  }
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
              return { item_id: it.id, name: it.name, unit: it.unit, par: p.par, suggestion: suggest(l.id, it.id, p.par) };
            }),
        }))}
      />
    </Frame>
  );
}
