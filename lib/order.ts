import type { PoRow } from "./receiving";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = any;

export type OrderRow = PoRow & { ids: { id: string; qty: number }[]; itemId: string | null; from: string };

export type Order = {
  id: string;
  po_number: number;
  status: string;
  created_at: string;
  received_at: string | null;
  total: number;
  emailed: boolean;
  sent_to: string | null;
  vendor: { id: string | null; name: string; email: string | null };
  rows: OrderRow[];
  invoices: { id: string; invoice_number: string | null; invoice_date: string | null; total: number | null; status: string; flags: { kind: string; message: string }[]; created_at: string }[];
};

/** A PO with its lines combined per item (one row per item, with the underlying request lines kept for saving). */
export async function loadOrder(supabase: Supa, poId: string): Promise<Order | null> {
  const { data: po } = await supabase
    .from("purchase_orders")
    .select("id, po_number, status, created_at, received_at, total, emailed, sent_to, vendor_id, vendors(name, email)")
    .eq("id", poId)
    .maybeSingle();
  if (!po) return null;
  const [{ data: lines }, { data: invoices }] = await Promise.all([
    supabase
      .from("requisition_lines")
      .select("id, item_id, description, qty, unit, est_unit_price, received_qty, requisitions(source, departments(name), locations(name))")
      .eq("po_id", poId)
      .order("description"),
    supabase.from("invoices").select("id, invoice_number, invoice_date, total, status, flags, created_at").eq("po_id", poId).order("created_at", { ascending: false }),
  ]);

  const rows = new Map<string, OrderRow>();
  for (const l of lines ?? []) {
    const key = `${l.description}|${l.unit ?? ""}`;
    const req = l.requisitions as { source: string; departments: { name: string } | null; locations: { name: string } | null } | null;
    const from = req?.source === "restock" && req.locations ? req.locations.name : req?.departments?.name ?? "";
    const r: OrderRow = rows.get(key) ?? {
      key,
      description: l.description,
      qty: 0,
      unit: l.unit,
      price: l.est_unit_price == null ? null : Number(l.est_unit_price),
      received: null as number | null,
      ids: [] as { id: string; qty: number }[],
      itemId: l.item_id as string | null,
      from: "",
    };
    r.qty += Number(l.qty);
    if (l.received_qty != null) r.received = (r.received ?? 0) + Number(l.received_qty);
    r.ids.push({ id: l.id, qty: Number(l.qty) });
    if (from && !r.from.split(", ").includes(from)) r.from = r.from ? `${r.from}, ${from}` : from;
    rows.set(key, r);
  }

  const vendor = po.vendors as { name: string; email: string | null } | null;
  return {
    id: po.id,
    po_number: po.po_number,
    status: po.status,
    created_at: po.created_at,
    received_at: po.received_at,
    total: Number(po.total ?? 0),
    emailed: po.emailed,
    sent_to: po.sent_to,
    vendor: { id: po.vendor_id, name: vendor?.name ?? "Vendor", email: vendor?.email ?? null },
    rows: [...rows.values()],
    invoices: (invoices ?? []).map((i: { total: number | null }) => ({ ...i, total: i.total == null ? null : Number(i.total) })),
  };
}
