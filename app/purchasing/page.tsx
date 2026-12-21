import { EmptyState, Nav } from "../nav";
import { CartIcon, DownloadIcon } from "../icons";
import { canApprove, canPurchase, requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { emailConfigured } from "@/lib/email";
import { queryKey, type SourcingResult } from "@/lib/sourcing";
import { combine, loadOrderSheet, orderDaysLabel } from "./data";
import { FindOptions } from "./find-options";
import { VendorOrders } from "./vendor-orders";
import { AutoPurchasing } from "../settings/automation/auto-purchasing";
import { buildCardState } from "./auto-state";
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

  const allowed = canPurchase(profile.role);
  const buyer = allowed || canApprove(profile.role);
  // Opening the page also sends anything that's due, so cutoffs are met even before the scheduler is set up.
  if (auto.settings.on) after(() => runAutoPurchasing(supabase, profile.property_id).catch((e) => console.error("auto-purchase on page load failed", e)));
  const now = new Date();
  const tz = auto.settings.tz;
  const planView = auto.groups.map((g) => {
    const days = orderDaysLabel(groups.find((x) => x.vendor_id === g.vendor_id)?.orderDays ?? []);
    return {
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
      orderDaysLabel: days?.text ?? null,
      orderDayDue: !!days?.due,
    };
  });
  const planTotal = planView.reduce((s, g) => s + g.total, 0);
  const unsourced = groups.filter((g) => !g.vendor_id);
  const unsourcedCount = unsourced.reduce((s, g) => s + combine(g.lines).length, 0);

  return (
    <>
      <Nav current="/purchasing" name={profile.full_name ?? "You"} role={profile.role} pendingCount={waiting?.length ?? 0} />
      <main className="shell">
        <div className="row between wrap" style={{ alignItems: "flex-end" }}>
          <div className="stack" style={{ gap: 4 }}>
            <h1 className="page-title">Purchasing</h1>
            <p className="muted small">
              {planView.length || unsourcedCount
                ? `${planView.length} order${planView.length === 1 ? "" : "s"} ready${planView.length ? ` · est. ${money(planTotal)}` : ""}${unsourcedCount ? ` · ${unsourcedCount} item${unsourcedCount === 1 ? "" : "s"} need a supplier` : ""}`
                : "Nothing approved yet."}
            </p>
          </div>
          {groups.length > 0 && <a className="btn" href="/purchasing/export"><DownloadIcon size={18} />Download sheet</a>}
        </div>

        {buyer && <AutoPurchasing state={buildCardState(auto, emailReady, now)} />}

        <div className="row wrap" style={{ alignItems: "flex-start", gap: 20 }}>
          <div className="stack" style={{ flex: "999 1 560px", minWidth: 0, gap: 16 }}>
            {planView.length > 0 && <VendorOrders groups={planView} savings={auto.savings} autoOn={auto.settings.on} paused={!!auto.settings.pausedUntil} canSend={buyer} />}

            {unsourced.map((g) => {
              const lines = combine(g.lines);
              return (
                <details key="none" className="card fold" open={lines.length <= 3} aria-labelledby="v-none">
                  <summary className="card-head">
                    <div className="stack" style={{ gap: 2 }}>
                      <h2 id="v-none">Needs a supplier <span className="muted" style={{ fontWeight: 500, marginLeft: 6 }}>({lines.length})</span></h2>
                      <span className="small muted">Not in your catalog yet, so these aren't in any order above. Find options to compare suppliers and prices.</span>
                    </div>
                    <span className="fold-chev" aria-hidden="true" />
                  </summary>
                  <ul className="lines">
                    {lines.map((r) => (
                      <li key={r.ids.join(",")} style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
                        <div className="stack" style={{ gap: 2 }}>
                          <strong>{r.description}</strong>
                          <span className="small muted">{r.qty} {r.unit ?? ""} · {r.fromLabel}</span>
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
                </details>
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
