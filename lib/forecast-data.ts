import type { Supa } from "@/lib/place-po";
import { isLate, leadTime, reviewDays, suggestPar, usageFromCounts, usageFromOrders, type LeadTime, type Suggestion, type Usage } from "@/lib/forecast";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

export type VendorLead = LeadTime & { vendor_id: string; name: string; orderDays: number[] };

/** Each vendor's delivery time from POs sent → received in the last 120 days. */
export async function loadLeadTimes(supabase: Supa, propertyId: string): Promise<Map<string, VendorLead>> {
  const [{ data: vendors }, { data: pos }] = await Promise.all([
    supabase.from("vendors").select("id, name, lead_days, order_days").eq("property_id", propertyId),
    supabase.from("purchase_orders").select("vendor_id, created_at, received_at").eq("property_id", propertyId).not("received_at", "is", null).gte("created_at", ago(120)),
  ]);
  const out = new Map<string, VendorLead>();
  for (const v of vendors ?? []) {
    const mine = (pos ?? []).filter((p: { vendor_id: string }) => p.vendor_id === v.id).map((p: { created_at: string; received_at: string }) => ({ sent: new Date(p.created_at), received: new Date(p.received_at) }));
    out.set(v.id, { ...leadTime(mine, v.lead_days == null ? null : Number(v.lead_days)), vendor_id: v.id, name: v.name, orderDays: v.order_days ?? [] });
  }
  return out;
}

export type SpotForecast = { usage: Usage | null; suggestion: Suggestion | null; lead: LeadTime | null; learning: string | null };

/**
 * For every item at every restock spot: how fast it's used and what "full" should be.
 * Key: `${location_id}:${item_id}`.
 */
export async function loadSpotForecasts(supabase: Supa, propertyId: string): Promise<Map<string, SpotForecast>> {
  const [{ data: pars }, { data: counts }, { data: received }, { data: ordered }, { data: prop }, leads] = await Promise.all([
    supabase.from("par_levels").select("location_id, item_id, par, items!inner(vendor_id, unit, property_id)").eq("items.property_id", propertyId),
    supabase.from("stock_counts").select("location_id, item_id, counted, counted_at").eq("property_id", propertyId).gte("counted_at", ago(42)),
    supabase.from("requisition_lines").select("item_id, received_qty, received_at, requisitions!inner(location_id, property_id)").eq("requisitions.property_id", propertyId).not("received_at", "is", null).gte("received_at", ago(42)),
    supabase.from("requisition_lines").select("item_id, qty, requisitions!inner(location_id, property_id, status, decided_at)").eq("requisitions.property_id", propertyId).eq("requisitions.status", "approved").gte("requisitions.decided_at", ago(28)),
    supabase.from("properties").select("auto_purchase_timing").eq("id", propertyId).maybeSingle(),
    loadLeadTimes(supabase, propertyId),
  ]);
  const key = (l: string | null, i: string | null) => `${l}:${i}`;
  const group = <T,>(rows: T[], k: (r: T) => string) => rows.reduce((m, r) => m.set(k(r), [...(m.get(k(r)) ?? []), r]), new Map<string, T[]>());
  type Cnt = { location_id: string; item_id: string; counted: number; counted_at: string };
  const countsBy = group((counts ?? []) as Cnt[], (c) => key(c.location_id, c.item_id));
  type Rec = { item_id: string; received_qty: number; received_at: string; requisitions: { location_id: string | null } };
  const recvBy = group((received ?? []) as Rec[], (r) => key(r.requisitions?.location_id ?? null, r.item_id));
  type Ord = { item_id: string; qty: number; requisitions: { location_id: string | null; decided_at: string } };
  const ordBy = group((ordered ?? []) as Ord[], (r) => key(r.requisitions?.location_id ?? null, r.item_id));
  const timing = (prop?.auto_purchase_timing as "on_approval" | "order_day") ?? "order_day";

  const out = new Map<string, SpotForecast>();
  for (const p of pars ?? []) {
    const k = key(p.location_id, p.item_id);
    const item = p.items as unknown as { vendor_id: string | null; unit: string };
    const cs = (countsBy.get(k) ?? []).map((c) => ({ at: new Date(c.counted_at), counted: c.counted }));
    const ds = (recvBy.get(k) ?? []).map((r) => ({ at: new Date(r.received_at), qty: Number(r.received_qty) }));
    const os = (ordBy.get(k) ?? []).map((r) => ({ at: new Date(r.requisitions.decided_at), qty: Number(r.qty) }));
    const fromCounts = usageFromCounts(cs, ds);
    const usage = fromCounts?.confident ? fromCounts : usageFromOrders(os) ?? fromCounts;
    const vl = item.vendor_id ? leads.get(item.vendor_id) : undefined;
    const lead = vl ?? leadTime([], null);
    let suggestion: Suggestion | null = null;
    let learning: string | null = null;
    if (usage?.confident && usage.daily > 0) {
      suggestion = suggestPar(usage, lead, reviewDays(vl?.orderDays ?? [], timing), item.unit);
    } else {
      const n = cs.length;
      learning = n === 0 ? "Learning: no restock counts yet" : `Learning: ${n} count${n === 1 ? "" : "s"} so far, needs a few days of restocks`;
    }
    out.set(k, { usage, suggestion, lead: vl ?? null, learning });
  }
  return out;
}

/** Open POs that are past this vendor's slowest normal delivery. */
export async function loadLatePos(supabase: Supa, propertyId: string) {
  const [{ data: open }, leads] = await Promise.all([
    supabase.from("purchase_orders").select("id, po_number, vendor_id, created_at, vendors(name)").eq("property_id", propertyId).in("status", ["sent", "partial"]).order("created_at"),
    loadLeadTimes(supabase, propertyId),
  ]);
  const now = new Date();
  return (open ?? [])
    .map((p: { id: string; po_number: number; vendor_id: string; created_at: string; vendors: { name: string } | null }) => {
      const lt = leads.get(p.vendor_id) ?? leadTime([], null);
      const days = (+now - +new Date(p.created_at)) / DAY;
      return { id: p.id, po_number: p.po_number, vendor: (p.vendors as unknown as { name: string } | null)?.name ?? "Vendor", days: Math.floor(days), usual: lt.avg, late: isLate(new Date(p.created_at), lt, now) };
    })
    .filter((p: { late: boolean }) => p.late);
}

/** Spots with "keep full amounts updated" on: move each confident par to its suggestion. Returns how many changed. */
export async function applyAutoPars(supabase: Supa, propertyId: string, forecasts?: Map<string, SpotForecast>) {
  const { data: spots } = await supabase.from("locations").select("id, par_levels(item_id, par)").eq("property_id", propertyId).eq("auto_pars", true);
  if (!spots?.length) return 0;
  const f = forecasts ?? (await loadSpotForecasts(supabase, propertyId));
  let changed = 0;
  for (const s of spots) {
    for (const p of s.par_levels ?? []) {
      const sug = f.get(`${s.id}:${p.item_id}`)?.suggestion;
      if (!sug || sug.par === p.par) continue;
      const { error } = await supabase.rpc("apply_auto_par", { p_location_id: s.id, p_item_id: p.item_id, p_par: sug.par });
      if (!error) changed++;
    }
  }
  return changed;
}
