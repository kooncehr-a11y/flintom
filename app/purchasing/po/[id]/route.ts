import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { renderPoPdf } from "@/lib/po-pdf";
import { poDataFor } from "@/lib/po-data";

// GET /purchasing/po/:id → the PO as a PDF (signed-in users of the same property only, via RLS)
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });

  const { data: po } = await supabase.from("purchase_orders").select("id, po_number, property_id, created_by, vendors(name, email)").eq("id", id).maybeSingle();
  if (!po) return new NextResponse("Not found", { status: 404 });
  const vendor = (po.vendors as unknown as { name: string; email: string | null } | null) ?? { name: "Vendor", email: null };
  const [{ data: property }, { data: buyer }] = await Promise.all([
    supabase.from("properties").select("name").eq("id", po.property_id).single(),
    po.created_by ? supabase.from("profiles").select("full_name").eq("id", po.created_by).single() : Promise.resolve({ data: null }),
  ]);
  const pdf = await renderPoPdf(await poDataFor(supabase, po.id, property?.name ?? "Our property", vendor, buyer?.full_name ?? "Purchasing"));
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="PO-${po.po_number}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
