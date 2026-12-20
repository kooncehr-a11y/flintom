import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { combine, loadOrderSheet } from "../data";

const cell = (v: string | number | null) => {
  const s = v == null ? "" : String(v);
  // Quote everything; neutralise leading formula characters so the sheet can't run formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const groups = await loadOrderSheet(supabase);
  const rows: (string | number | null)[][] = [["Vendor", "Item", "Qty", "Unit", "Unit price", "Line total", "Requested by"]];
  for (const g of groups) {
    for (const r of combine(g.lines)) {
      rows.push([g.vendor, r.description, r.qty, r.unit, r.price, r.price != null ? r.total.toFixed(2) : null, r.fromLabel]);
    }
  }
  const csv = rows.map((r) => r.map(cell).join(",")).join("\r\n");
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="order-sheet-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
