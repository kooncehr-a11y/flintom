import type { createClient } from "@/lib/supabase/server";
import { loadOrderSheet, type SheetLine } from "@/app/purchasing/data";

type Supa = Awaited<ReturnType<typeof createClient>>;

export type PlanLine = SheetLine & { usualVendor: string; usualPrice: number | null; switched: boolean; saving: number };
export type PlanGroup = { vendor_id: string; vendor: string; email: string | null; lines: PlanLine[]; total: number; savings: number };
export type OrderPlan = { groups: PlanGroup[]; needsSource: SheetLine[]; savings: number };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Only move a line to another vendor when it's clearly cheaper, so small noise doesn't split orders. */
const MIN_SAVING = 0.05;
const RECENT_DAYS = 90;

/**
 * Where each approved line should be ordered: its usual vendor, unless another vendor we already buy from
 * charged at least 5% less for the same item in the last 90 days (from invoices, orders or price checks).
 * Lines with no catalog item can't be placed automatically and are returned for review.
 */
export async function buildOrderPlan(supabase: Supa, propertyId?: string): Promise<OrderPlan> {
  const sheet = await loadOrderSheet(supabase, propertyId);
  const itemIds = [...new Set(sheet.flatMap((g) => g.lines.map((l) => l.item_id).filter((x): x is string => !!x)))];
  const since = new Date(Date.now() - RECENT_DAYS * 86400_000).toISOString();
  const [{ data: vendors }, { data: prices }] = await Promise.all([
    propertyId ? supabase.from("vendors").select("id, name, email").eq("property_id", propertyId) : supabase.from("vendors").select("id, name, email"),
    itemIds.length
      ? supabase.from("item_prices").select("item_id, price, seller, observed_at").in("item_id", itemIds).gte("observed_at", since).order("observed_at", { ascending: false })
      : Promise.resolve({ data: [] as { item_id: string; price: number; seller: string | null; observed_at: string }[] }),
  ]);
  const vendorByName = new Map((vendors ?? []).map((v) => [norm(v.name), v]));
  // Latest price per item per known vendor.
  const best = new Map<string, Map<string, number>>();
  for (const p of prices ?? []) {
    const v = p.seller ? vendorByName.get(norm(p.seller)) : undefined;
    if (!v) continue;
    const m = best.get(p.item_id) ?? new Map<string, number>();
    if (!m.has(v.id)) m.set(v.id, Number(p.price));
    best.set(p.item_id, m);
  }

  const groups = new Map<string, PlanGroup>();
  const needsSource: SheetLine[] = [];
  for (const g of sheet) {
    for (const line of g.lines) {
      if (!g.vendor_id || !line.item_id) { needsSource.push(line); continue; }
      let target = { id: g.vendor_id, name: g.vendor, email: g.email, price: line.price };
      const offers = best.get(line.item_id);
      if (offers && line.price) {
        for (const [vid, price] of offers) {
          const v = (vendors ?? []).find((x) => x.id === vid);
          if (!v || vid === target.id) continue;
          if (price <= (target.price ?? Infinity) * (1 - MIN_SAVING)) target = { id: v.id, name: v.name, email: v.email, price };
        }
      }
      const switched = target.id !== g.vendor_id;
      const saving = switched && line.price && target.price != null ? (line.price - target.price) * line.qty : 0;
      const pg = groups.get(target.id) ?? { vendor_id: target.id, vendor: target.name, email: target.email, lines: [], total: 0, savings: 0 };
      pg.lines.push({ ...line, price: target.price, usualVendor: g.vendor, usualPrice: line.price, switched, saving });
      pg.total += line.qty * (target.price ?? 0);
      pg.savings += saving;
      groups.set(target.id, pg);
    }
  }
  const list = [...groups.values()].sort((a, b) => b.total - a.total);
  return { groups: list, needsSource, savings: list.reduce((s, g) => s + g.savings, 0) };
}
