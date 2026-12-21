import { notFound } from "next/navigation";
import Link from "next/link";
import { Nav } from "../../nav";
import { requireUser } from "@/lib/supabase/server";
import { loadOrder } from "@/lib/order";
import { money } from "@/lib/format";
import { ReceiveCard } from "./receive";
import { InvoiceCard } from "./invoice";
import { CancelOrder } from "./cancel";

export const maxDuration = 90;

const statusLabel: Record<string, { text: string; cls: string }> = {
  sent: { text: "Waiting for delivery", cls: "pill-accent" },
  partial: { text: "Partly received", cls: "pill-warn" },
  received: { text: "Received", cls: "pill-good" },
  draft: { text: "Draft", cls: "" },
  cancelled: { text: "Cancelled", cls: "pill-bad" },
};

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { supabase, profile } = await requireUser();
  const [order, { count }] = await Promise.all([
    loadOrder(supabase, id),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);
  if (!order) notFound();
  const st = statusLabel[order.status] ?? { text: order.status, cls: "" };
  const canAct = profile.role !== "staff";
  const cancelled = order.status === "cancelled";
  const nothingReceived = order.rows.every((r) => r.received == null);

  return (
    <>
      <Nav current="/purchasing" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <Link href="/purchasing" className="small" style={{ textDecoration: "none" }}>← Purchasing</Link>
        <div className="page-head">
          <span className="eyebrow">Purchase order #{order.po_number}</span>
          <h1>{order.vendor.name}</h1>
          <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>
            <span className={`pill ${st.cls}`}>{st.text}</span>
            <span className="small muted">
              {new Date(order.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · est. {money(order.total)} ·{" "}
              {order.emailed ? `emailed to ${order.sent_to}` : "not emailed"} ·{" "}
              <a href={`/purchasing/po/${order.id}`} target="_blank" rel="noopener noreferrer">PDF</a>
            </span>
          </div>
        </div>

        {cancelled && (
          <div className="warn small" role="status">This order was cancelled and its items went back to Purchasing. If the vendor already got it, let them know.</div>
        )}
        {canAct && !cancelled && (order.status === "sent" || order.status === "draft") && nothingReceived && <CancelOrder poId={order.id} vendor={order.vendor.name} emailed={order.emailed} />}

        {canAct && !cancelled ? (
          <>
            <ReceiveCard poId={order.id} rows={order.rows.map((r) => ({ key: r.key, description: r.description, qty: r.qty, unit: r.unit, received: r.received, ids: r.ids }))} />
            <InvoiceCard
              poId={order.id}
              rows={order.rows.map((r) => ({ key: r.key, description: r.description, price: r.price, itemId: r.itemId }))}
              invoices={order.invoices}
            />
          </>
        ) : cancelled ? null : (
          <div className="card">
            <ul className="lines">
              {order.rows.map((r) => (
                <li key={r.key}><span>{r.description}</span><strong>{r.qty}</strong></li>
              ))}
            </ul>
          </div>
        )}
      </main>
    </>
  );
}
