import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { requireUser } from "@/lib/supabase/server";
import { loadOrder } from "@/lib/order";
import { loadLeadTimes } from "@/lib/forecast-data";
import { Receiving, type OpenOrder } from "./receiving";

export const maxDuration = 90;

export default async function ReceivePage() {
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") redirect("/new");
  const [{ data: open }, { count }, leads] = await Promise.all([
    supabase.from("purchase_orders").select("id").in("status", ["sent", "partial"]).order("created_at", { ascending: false }).limit(12),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
    loadLeadTimes(supabase, profile.property_id),
  ]);
  const orders = (await Promise.all((open ?? []).map((o) => loadOrder(supabase, o.id)))).filter((o): o is NonNullable<typeof o> => !!o && o.rows.length > 0);
  const view: OpenOrder[] = orders.map((o) => {
    const lead = o.vendor.id ? leads.get(o.vendor.id) : undefined;
    const expected = lead?.fromHistory ? new Date(new Date(o.created_at).getTime() + Math.round(lead.avg) * 86400_000) : null;
    return {
      id: o.id,
      po_number: o.po_number,
      vendor: o.vendor.name,
      sent: o.created_at,
      expected: expected ? expected.toISOString() : null,
      partial: o.status === "partial",
      rows: o.rows.map((r) => ({ key: r.key, description: r.description, qty: r.qty, unit: r.unit, received: r.received, ids: r.ids })),
    };
  });
  return (
    <>
      <Nav current="/receive" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <Receiving orders={view} />
      </main>
    </>
  );
}
