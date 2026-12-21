import Link from "next/link";
import { settingsFrame } from "../shell";
import { LocationsEditor } from "./editor";
import { loadSpotForecasts } from "@/lib/forecast-data";

export default async function LocationsPage() {
  const { supabase, Frame } = await settingsFrame("/settings/locations", "Restock spots");
  const { data: me } = await supabase.from("profiles").select("property_id").single();
  const [{ data: locations }, { data: items }, { data: departments }, forecasts] = await Promise.all([
    supabase.from("locations").select("id, name, department_id, auto_approve, auto_pars, par_levels(par, position, set_by, set_at, items(id, name, unit))").order("name"),
    supabase.from("items").select("id, name, unit, last_price").order("name"),
    supabase.from("departments").select("id, name").order("name"),
    me ? loadSpotForecasts(supabase, me.property_id) : Promise.resolve(new Map()),
  ]);
  return (
    <Frame>
      <p className="small muted">A restock spot is a shelf, fridge or closet with a “full” amount for each item. Staff snap a photo, and the app orders the gap. Every restock is also a count, so the app learns how fast each item is used and suggests what “full” should be.</p>
      <div className="row between wrap card card-pad" style={{ gap: 8 }}>
        <span className="small">Put a QR sticker on each spot so staff scan it, take one photo, and skip every question.</span>
        <Link className="btn btn-sm" href="/settings/locations/stickers">Print spot stickers</Link>
      </div>
      <LocationsEditor
        departments={departments ?? []}
        items={(items ?? []).map((i) => ({ ...i, last_price: i.last_price == null ? null : Number(i.last_price) }))}
        locations={(locations ?? []).map((l) => ({
          id: l.id,
          name: l.name,
          department_id: l.department_id,
          auto_approve: l.auto_approve,
          auto_pars: l.auto_pars,
          pars: (l.par_levels ?? [])
            .sort((a, b) => a.position - b.position)
            .map((p) => {
              const it = p.items as unknown as { id: string; name: string; unit: string };
              const f = forecasts.get(`${l.id}:${it.id}`);
              const sug = f?.suggestion && f.suggestion.par !== p.par ? { par: f.suggestion.par, reason: f.suggestion.why + (f.usage?.basis === "orders" ? " (from past orders, rough until restock photos come in)" : "") } : null;
              return { item_id: it.id, name: it.name, unit: it.unit, par: p.par, suggestion: sug, learning: f?.learning ?? null, auto: p.set_by === "auto", matches: !!f?.suggestion && f.suggestion.par === p.par };
            }),
        }))}
      />
    </Frame>
  );
}
