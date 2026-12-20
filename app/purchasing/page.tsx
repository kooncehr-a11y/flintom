import { Nav } from "../nav";
import { markPoSent } from "../actions";
import { canPurchase, requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { combine, loadOrderSheet } from "./data";
import { FindOptions } from "./find-options";

export default async function PurchasingPage() {
  const { supabase, profile } = await requireUser();
  const [groups, { data: waiting }, { data: recentPos }] = await Promise.all([
    loadOrderSheet(supabase),
    supabase
      .from("requisitions")
      .select("id, created_at, departments(name), requisition_lines(qty, est_unit_price)")
      .eq("status", "pending")
      .order("created_at"),
    supabase.from("purchase_orders").select("id, created_at, total, vendors(name)").order("created_at", { ascending: false }).limit(5),
  ]);

  const grand = groups.reduce((s, g) => s + g.total, 0);
  const allowed = canPurchase(profile.role);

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
          {groups.length > 0 && <a className="btn" href="/purchasing/export">Download sheet (CSV, opens in Excel or Google Sheets)</a>}
        </div>

        <div className="row wrap" style={{ alignItems: "flex-start", gap: 20 }}>
          <div className="stack" style={{ flex: "999 1 560px", minWidth: 0, gap: 16 }}>
            {groups.map((g) => {
              const rows = combine(g.lines);
              return (
                <section key={g.vendor_id ?? "none"} className="card" aria-labelledby={`v-${g.vendor_id ?? "none"}`}>
                  <div className="card-head">
                    <div className="stack" style={{ gap: 2 }}>
                      <h2 id={`v-${g.vendor_id ?? "none"}`}>{g.vendor}</h2>
                      <span className="small muted">
                        {g.vendor_id ? (g.email ? `PO goes to ${g.email}` : "Add a vendor email to send POs from here") : "Not in your catalog yet. Find options to compare suppliers and prices."}
                      </span>
                    </div>
                    {allowed && g.vendor_id && (
                      <form action={markPoSent}>
                        <input type="hidden" name="vendor_id" value={g.vendor_id} />
                        {g.lines.map((l) => <input key={l.id} type="hidden" name="line_id" value={l.id} />)}
                        <button className="btn btn-primary">Mark PO as sent</button>
                      </form>
                    )}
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
                            <FindOptions description={r.description} qty={r.qty} unit={r.unit} lineIds={r.ids} />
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
            {!groups.length && <div className="card card-pad muted">Approved requests and restocks land here, grouped by vendor.</div>}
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
              <h2>Recently sent</h2>
              {(recentPos ?? []).length === 0 && <span className="small muted">No POs yet.</span>}
              {(recentPos ?? []).map((p) => {
                const v = p.vendors as unknown as { name: string } | null;
                return (
                  <div key={p.id} className="row between small">
                    <span>{v?.name ?? "Vendor"}</span>
                    <span className="muted">{money(Number(p.total ?? 0))} · {new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                  </div>
                );
              })}
            </section>
          </aside>
        </div>
      </main>
    </>
  );
}
