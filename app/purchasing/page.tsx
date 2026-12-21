import { EmptyState, Nav } from "../nav";
import { PoButton } from "./po-button";
import { CartIcon, DownloadIcon } from "../icons";
import { canApprove, canPurchase, requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { emailConfigured } from "@/lib/email";
import { queryKey, type SourcingResult } from "@/lib/sourcing";
import { combine, loadOrderSheet, orderDaysLabel } from "./data";
import { FindOptions } from "./find-options";
import { RecommendedOrders } from "./recommended";
import { AutoPurchasing } from "./auto-purchasing";
import { autoPurchaseStatus, runAutoPurchasing } from "@/lib/auto-purchase";
import { whenLabel } from "@/lib/auto-schedule";
import { loadLeadTimes } from "@/lib/forecast-data";
import { fmtDays } from "@/lib/forecast";
import { after } from "next/server";

export default async function PurchasingPage() {
  const { supabase, profile } = await requireUser();
  const [groups, auto, leads, { data: waiting }, { data: recentPos }] = await Promise.all([
    loadOrderSheet(supabase),
    autoPurchaseStatus(supabase, profile.property_id),
    loadLeadTimes(supabase, profile.property_id),
    supabase
      .from("requisitions")
      .select("id, created_at, departments(name), requisition_lines(qty, est_unit_price)")
      .eq("status", "pending")
      .order("created_at"),
    supabase.from("purchase_orders").select("id, po_number, status, created_at, total, emailed, sent_to, vendors(name)").order("created_at", { ascending: false }).limit(12),
  ]);
  const openOrders = (recentPos ?? []).filter((p) => p.status === "sent" || p.status === "partial");
  const doneOrders = (recentPos ?? []).filter((p) => p.status === "received").slice(0, 5);

  // Supplier options found in the background for items not in the catalog.
  const unknownKeys = groups.filter((g) => !g.vendor_id).flatMap((g) => g.lines.map((l) => queryKey(l.description)));
  const { data: sourced } = unknownKeys.length
    ? await supabase.from("sourcing_results").select("query_key, summary, options, searched_at, status").in("query_key", unknownKeys)
    : { data: [] as { query_key: string; summary: string | null; options: SourcingResult["options"]; searched_at: string; status: string }[] };
  const sourcedByKey = new Map((sourced ?? []).map((r) => [r.query_key, r]));
  const emailReady = emailConfigured();

  const grand = groups.reduce((s, g) => s + g.total, 0);
  const allowed = canPurchase(profile.role);
  const buyer = allowed || canApprove(profile.role);
  // Opening the page also sends anything that's due, so cutoffs are met even before the scheduler is set up.
  if (auto.settings.on) after(() => runAutoPurchasing(supabase, profile.property_id).catch((e) => console.error("auto-purchase on page load failed", e)));
  const now = new Date();
  const tz = auto.settings.tz;
  const planView = auto.groups.map((g) => ({
    vendor_id: g.vendor_id,
    vendor: g.vendor,
    email: g.auto.email,
    total: g.total,
    lines: g.lines,
    sendLabel: g.schedule.sendAt ? whenLabel(g.schedule.sendAt, now, tz) : null,
    blocked: g.schedule.blocked,
    leadLabel: leads.get(g.vendor_id)?.fromHistory ? `usually arrives in ${fmtDays(leads.get(g.vendor_id)!.avg)}` : null,
    hold: g.auto.hold,
    skipped: !!g.auto.skipUntil,
    skipUntil: g.schedule.sendAt ? new Date(Math.max(g.schedule.sendAt.getTime(), now.getTime()) + 60_000).toISOString() : null,
  }));
  const nextSend = auto.settings.on
    ? auto.groups.filter((g) => !g.schedule.blocked && !g.auto.hold && g.schedule.sendAt).sort((a, b) => +a.schedule.sendAt! - +b.schedule.sendAt!)[0]
    : undefined;
  const cardState = {
    on: auto.settings.on,
    timing: auto.settings.timing,
    poCap: auto.settings.poCap,
    dailyCap: auto.settings.dailyCap,
    pausedLabel: auto.settings.pausedUntil ? whenLabel(auto.settings.pausedUntil, now, tz) : null,
    byName: auto.settings.byName,
    spentToday: auto.spentToday,
    emailReady,
    nextLabel: nextSend ? `${nextSend.vendor} ${whenLabel(nextSend.schedule.sendAt!, now, tz)}` : null,
  };

  return (
    <>
      <Nav current="/purchasing" name={profile.full_name ?? "You"} role={profile.role} pendingCount={waiting?.length ?? 0} />
      <main className="shell">
        <div className="row between wrap" style={{ alignItems: "flex-end" }}>
          <div className="stack" style={{ gap: 4 }}>
                        <h1>Ready to order</h1>
            <p className="muted small">
              {groups.length ? `${groups.length} vendor order${groups.length === 1 ? "" : "s"} · est. ${money(grand)}` : "Nothing approved yet."}
            </p>
          </div>
          {groups.length > 0 && <a className="btn" href="/purchasing/export"><DownloadIcon size={18} />Download sheet</a>}
        </div>

        {buyer && <AutoPurchasing state={cardState} />}
        {planView.length > 0 && (
          <RecommendedOrders groups={planView} savings={auto.savings} needsSource={auto.needsSource} autoOn={auto.settings.on} paused={!!auto.settings.pausedUntil} canSend={buyer} />
        )}

        <div className="row wrap" style={{ alignItems: "flex-start", gap: 20 }}>
          <div className="stack" style={{ flex: "999 1 560px", minWidth: 0, gap: 16 }}>
            {groups.map((g) => {
              const rows = combine(g.lines);
              return (
                <section key={g.vendor_id ?? "none"} className="card" aria-labelledby={`v-${g.vendor_id ?? "none"}`}>
                  <div className="card-head">
                    <div className="stack" style={{ gap: 2 }}>
                      <div className="row wrap" style={{ gap: 8 }}>
                        <h2 id={`v-${g.vendor_id ?? "none"}`}>{g.vendor}</h2>
                        {(() => {
                          const d = orderDaysLabel(g.orderDays);
                          return d ? <span className={`pill ${d.due ? "pill-accent" : ""}`}>{d.text}</span> : null;
                        })()}
                      </div>
                      <span className="small muted">
                        {g.vendor_id ? (g.email ? `PO goes to ${g.email}` : "Add a vendor email to send POs from here") : "Not in your catalog yet. Find options to compare suppliers and prices."}
                      </span>
                    </div>
                    {allowed && g.vendor_id && <PoButton vendorId={g.vendor_id} vendor={g.vendor} vendorEmail={g.email} lineIds={g.lines.map((l) => l.id)} emailReady={emailReady} />}
                  </div>
                  {!g.vendor_id ? (
                    <ul className="lines">
                      {rows.map((r) => (
                        <li key={r.ids.join(",")} style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
                          <div className="row between wrap">
                            <div className="stack" style={{ gap: 2 }}>
                              <strong>{r.description}</strong>
                              <span className="small muted">{r.qty} {r.unit ?? ""} · {r.fromLabel}</span>
                            </div>
                          </div>
                          {allowed ? (
                            <FindOptions
                              description={r.description}
                              qty={r.qty}
                              unit={r.unit}
                              lineIds={r.ids}
                              initial={(() => {
                                const c = sourcedByKey.get(queryKey(r.description));
                                return c ? { status: c.status, summary: c.summary ?? "", options: c.options ?? [], searched_at: c.searched_at } : null;
                              })()}
                            />
                          ) : (
                            <span className="small muted">Purchasing can look up suppliers for this item.</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                  <div className="tbl-wrap">
                    <table className="t">
                      <thead>
                        <tr>
                          <th scope="col" style={{ width: "38%" }}>Item</th>
                          <th scope="col" style={{ width: "14%" }}>Qty</th>
                          <th scope="col" style={{ width: "30%" }}>Requested by</th>
                          <th scope="col" className="num" style={{ width: "18%" }}>Est.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.ids.join(",")}>
                            <th scope="row">{r.description}</th>
                            <td>{r.qty} {r.unit ?? ""}</td>
                            <td className="muted">{r.fromLabel}</td>
                            <td className="num">{r.price != null ? money(r.total) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr><th scope="row">Total</th><td></td><td></td><td className="num">{money(g.total)}</td></tr>
                      </tfoot>
                    </table>
                  </div>
                  )}
                </section>
              );
            })}
            {!groups.length && (
              <EmptyState icon={<CartIcon size={24} />} title="Nothing to order yet">
                Approved requests and restocks land here, grouped into one order per vendor.
              </EmptyState>
            )}
          </div>

          <aside className="stack" style={{ flex: "1 1 260px", gap: 12 }}>
            <section className="card card-pad stack">
              <h2>Waiting on approval</h2>
              {(waiting ?? []).length === 0 && <span className="small muted">None.</span>}
              {(waiting ?? []).map((w) => {
                const total = (w.requisition_lines ?? []).reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);
                const dept = w.departments as unknown as { name: string } | null;
                return (
                  <div key={w.id} className="stack" style={{ gap: 0 }}>
                    <span style={{ fontWeight: 600 }}>{dept?.name ?? "Request"} · {(w.requisition_lines ?? []).length} items</span>
                    <span className="small muted">{money(total)}</span>
                  </div>
                );
              })}
            </section>
            <section className="card card-pad stack">
              <h2>Waiting for delivery</h2>
              {openOrders.length === 0 && <span className="small muted">No open orders.</span>}
              {openOrders.map((p) => {
                const v = p.vendors as unknown as { name: string } | null;
                return (
                  <a key={p.id} href={`/orders/${p.id}`} className="row between small" style={{ textDecoration: "none", color: "inherit", alignItems: "flex-start" }}>
                    <span className="stack" style={{ gap: 0 }}>
                      <strong style={{ color: "var(--accent)" }}>PO #{p.po_number} · {v?.name ?? "Vendor"}</strong>
                      <span className="muted">{p.status === "partial" ? "Partly received" : p.emailed ? `Emailed ${new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "Saved, not emailed"}</span>
                    </span>
                    <span className="muted">{money(Number(p.total ?? 0))}</span>
                  </a>
                );
              })}
            </section>
            {doneOrders.length > 0 && (
              <section className="card card-pad stack">
                <h2>Recently received</h2>
                {doneOrders.map((p) => {
                  const v = p.vendors as unknown as { name: string } | null;
                  return (
                    <a key={p.id} href={`/orders/${p.id}`} className="row between small" style={{ textDecoration: "none", color: "inherit" }}>
                      <span>PO #{p.po_number} · {v?.name ?? "Vendor"}</span>
                      <span className="muted">{money(Number(p.total ?? 0))}</span>
                    </a>
                  );
                })}
              </section>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}
