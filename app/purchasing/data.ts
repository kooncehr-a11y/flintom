import type { createClient } from "@/lib/supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;

export type SheetLine = {
  id: string;
  item_id: string | null;
  approvedAt: string | null;
  description: string;
  qty: number;
  unit: string | null;
  price: number | null;
  department: string;
  source: string;
};

export type VendorGroup = { vendor_id: string | null; vendor: string; email: string | null; orderDays: number[]; lines: SheetLine[]; total: number };

/** Approved lines not yet on a PO, grouped by vendor, with matching items added together per department. */
export async function loadOrderSheet(supabase: Supa, propertyId?: string): Promise<VendorGroup[]> {
  let q = supabase
    .from("requisition_lines")
    .select("id, item_id, description, qty, unit, est_unit_price, items(vendor_id, vendors(name, email, order_days)), requisitions!inner(status, decided_at, source, departments(name), locations(name))")
    .eq("requisitions.status", "approved")
    .is("po_id", null);
  // The scheduler reads with the service role (no row security), so scope to one property.
  if (propertyId) q = q.eq("requisitions.property_id", propertyId);
  const { data, error } = await q;
  if (error) console.error("purchasing: order sheet query failed", error);

  const groups = new Map<string, VendorGroup>();
  for (const row of data ?? []) {
    const item = row.items as unknown as { vendor_id: string | null; vendors: { name: string; email: string | null; order_days: number[] | null } | null } | null;
    const req = row.requisitions as unknown as { decided_at: string | null; source: string; departments: { name: string } | null; locations: { name: string } | null };
    const key = item?.vendor_id ?? "none";
    if (!groups.has(key)) {
      groups.set(key, {
        vendor_id: item?.vendor_id ?? null,
        vendor: item?.vendors?.name ?? "No vendor yet",
        email: item?.vendors?.email ?? null,
        orderDays: item?.vendors?.order_days ?? [],
        lines: [],
        total: 0,
      });
    }
    const g = groups.get(key)!;
    const line: SheetLine = {
      id: row.id,
      item_id: row.item_id ?? null,
      approvedAt: req.decided_at,
      description: row.description,
      qty: Number(row.qty),
      unit: row.unit,
      price: row.est_unit_price == null ? null : Number(row.est_unit_price),
      department: req.source === "restock" && req.locations ? `${req.locations.name} (restock)` : req.departments?.name ?? "—",
      source: req.source,
    };
    g.lines.push(line);
    g.total += line.qty * (line.price ?? 0);
  }
  const today = new Date().getDay();
  const dueToday = (g: VendorGroup) => (g.orderDays.includes(today) ? 0 : 1);
  return [...groups.values()].sort((a, b) => (a.vendor_id ? 0 : 1) - (b.vendor_id ? 0 : 1) || dueToday(a) - dueToday(b) || a.vendor.localeCompare(b.vendor));
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Orders go out Tue & Fri · due today" style label, or null when no days are set. */
export function orderDaysLabel(days: number[]) {
  if (!days.length) return null;
  const today = new Date().getDay();
  const names = [...days].sort().map((d) => DAY[d]).join(" & ");
  if (days.includes(today)) return { text: `Order day today (${names})`, due: true };
  const next = [1, 2, 3, 4, 5, 6, 7].map((k) => (today + k) % 7).find((d) => days.includes(d))!;
  return { text: `Next order day ${DAY[next]} (${names})`, due: false };
}

/** One row per item per vendor: quantities added up, requesters listed. */
export function combine(lines: SheetLine[]) {
  const rows = new Map<string, { description: string; qty: number; unit: string | null; price: number | null; from: Map<string, number>; ids: string[] }>();
  for (const l of lines) {
    const key = `${l.description}|${l.unit ?? ""}`;
    const r = rows.get(key) ?? { description: l.description, qty: 0, unit: l.unit, price: l.price, from: new Map<string, number>(), ids: [] as string[] };
    r.qty += l.qty;
    r.from.set(l.department, (r.from.get(l.department) ?? 0) + l.qty);
    r.ids.push(l.id);
    rows.set(key, r);
  }
  return [...rows.values()].map((r) => ({
    ...r,
    fromLabel: r.from.size === 1 ? [...r.from.keys()][0] : [...r.from.entries()].map(([d, q]) => `${d} (${q})`).join(", "),
    total: r.qty * (r.price ?? 0),
  }));
}
