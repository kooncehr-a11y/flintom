// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function poDataFor(supabase: any, poId: string, propertyName: string, vendor: { name: string; email: string | null }, orderedBy: string) {
  const { data: po } = await supabase.from("purchase_orders").select("po_number, created_at").eq("id", poId).single();
  const { data: rows } = await supabase.from("requisition_lines").select("description, qty, unit, est_unit_price").eq("po_id", poId);
  // Combine matching items into one PO line.
  const merged = new Map<string, { description: string; qty: number; unit: string | null; price: number | null }>();
  for (const r of rows ?? []) {
    const key = `${r.description}|${r.unit ?? ""}`;
    const m = merged.get(key) ?? { description: r.description, qty: 0, unit: r.unit, price: r.est_unit_price == null ? null : Number(r.est_unit_price) };
    m.qty += Number(r.qty);
    merged.set(key, m);
  }
  return {
    poNumber: String(po?.po_number ?? ""),
    date: new Date(po?.created_at ?? Date.now()).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
    property: propertyName,
    vendor: vendor.name,
    vendorEmail: vendor.email,
    orderedBy,
    lines: [...merged.values()],
  };
}

