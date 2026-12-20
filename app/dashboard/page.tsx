import Link from "next/link";
import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { AlertIcon, CartIcon, CheckIcon, InboxIcon, TruckIcon } from "../icons";
import { canApprove, canPurchase, requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { deptColors } from "@/lib/departments";

type Line = { qty: number; est_unit_price: number | null };
const sum = (ls: Line[] = []) => ls.reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
};
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";

/** The computer's home: what's waiting on whom, where the money is going, and what just happened. */
export default async function Overview() {
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") redirect("/new");
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();

  const [pending, toOrder, openPos, invoices, monthLines, departments, recent, pos] = await Promise.all([
    supabase.from("requisitions").select("id, created_at, requisition_lines(qty, est_unit_price)").eq("status", "pending").order("created_at"),
    supabase.from("requisition_lines").select("id, qty, est_unit_price, items(vendors(name)), requisitions!inner(status)").eq("requisitions.status", "approved").is("po_id", null),
    supabase.from("purchase_orders").select("id, created_at").in("status", ["sent", "partial"]).order("created_at"),
    supabase.from("invoices").select("id, po_id").eq("status", "flagged"),
    supabase.from("requisition_lines").select("qty, est_unit_price, requisitions!inner(status, decided_at, department_id)").eq("requisitions.status", "approved").gte("requisitions.decided_at", monthStart),
    supabase.from("departments").select("id, name, monthly_budget").order("name"),
    supabase
      .from("requisitions")
      .select("id, created_at, decided_at, status, source, auto_approved, created_by, decided_by, department_id, requisition_lines(qty, est_unit_price)")
      .order("created_at", { ascending: false })
      .limit(12),
    supabase.from("purchase_orders").select("id, po_number, created_at, received_at, status, total, vendors(name)").order("created_at", { ascending: false }).limit(8),
  ]);

  const people = new Set((recent.data ?? []).flatMap((r) => [r.created_by, r.decided_by]).filter(Boolean) as string[]);
  const { data: profiles } = people.size ? await supabase.from("profiles").select("id, full_name").in("id", [...people]) : { data: [] };
  const nameOf = (id: string | null) => profiles?.find((p) => p.id === id)?.full_name ?? "Someone";

  const colors = deptColors(departments.data ?? []);
  const deptName = (id: string | null) => departments.data?.find((d) => d.id === id)?.name ?? "No department";

  const vendors = new Set((toOrder.data ?? []).map((l) => (l.items as unknown as { vendors: { name: string } | null } | null)?.vendors?.name ?? "No vendor"));
  const oldest = pending.data?.[0];
  const spentBy = new Map<string, number>();
  for (const l of (monthLines.data ?? []) as unknown as (Line & { requisitions: { department_id: string } })[]) {
    spentBy.set(l.requisitions.department_id, (spentBy.get(l.requisitions.department_id) ?? 0) + Number(l.qty) * Number(l.est_unit_price ?? 0));
  }
  const spent = [...spentBy.values()].reduce((a, b) => a + b, 0);
  const budget = (departments.data ?? []).reduce((s, d) => s + Number(d.monthly_budget ?? 0), 0);
  const deptRows = (departments.data ?? [])
    .map((d) => ({ id: d.id, name: d.name, spent: spentBy.get(d.id) ?? 0, budget: d.monthly_budget == null ? null : Number(d.monthly_budget) }))
    .filter((d) => d.spent > 0 || d.budget)
    .sort((a, b) => b.spent - a.spent);
  const scale = Math.max(1, ...deptRows.map((d) => Math.max(d.spent, d.budget ?? 0)));

  const kpis = [
    canApprove(profile.role) && {
      href: "/approvals", icon: <InboxIcon size={20} />, tint: ["var(--waiting-bg)", "var(--waiting)"],
      count: pending.data?.length ?? 0, label: "To approve",
      detail: pending.data?.length ? `${money((pending.data ?? []).reduce((s, r) => s + sum(r.requisition_lines as Line[]), 0))} · oldest ${ago(oldest!.created_at)}` : "All caught up",
    },
    (canPurchase(profile.role) || profile.role === "manager") && {
      href: "/purchasing", icon: <CartIcon size={20} />, tint: ["var(--ordered-bg)", "var(--ordered)"],
      count: toOrder.data?.length ?? 0, label: "Ready to order",
      detail: toOrder.data?.length ? `${vendors.size} vendor${vendors.size === 1 ? "" : "s"} · ${money(sum(toOrder.data as Line[]))}` : "Nothing waiting",
    },
    {
      href: "/purchasing", icon: <TruckIcon size={20} />, tint: ["var(--done-bg)", "var(--done)"],
      count: openPos.data?.length ?? 0, label: "Out for delivery",
      detail: openPos.data?.length ? `Oldest sent ${ago(openPos.data[0].created_at)}` : "None open",
    },
    {
      href: invoices.data?.[0]?.po_id ? `/orders/${invoices.data[0].po_id}` : "/purchasing", icon: <AlertIcon size={20} />, tint: ["var(--bad-soft)", "var(--bad)"],
      count: invoices.data?.length ?? 0, label: "Invoice problems",
      detail: invoices.data?.length ? "Price or billing mismatches" : "Nothing flagged",
    },
  ].filter(Boolean) as { href: string; icon: React.ReactNode; tint: [string, string]; count: number; label: string; detail: string }[];

  const status = (r: { status: string; auto_approved: boolean }) =>
    r.status === "approved" ? { t: r.auto_approved ? "Auto-approved" : "Approved", c: "pill-good" } : r.status === "denied" ? { t: "Denied", c: "pill-bad" } : { t: "Waiting", c: "pill-warn" };
  const sourceText: Record<string, string> = { rec_sheet: "Rec sheet", restock: "Restock photo", manual: "Typed" };

  // Activity: decisions, orders sent, deliveries, newest first.
  type Ev = { at: string; icon: React.ReactNode; tint: [string, string]; text: React.ReactNode };
  const events: Ev[] = [];
  for (const r of recent.data ?? []) {
    events.push({ at: r.created_at, icon: <InboxIcon size={14} />, tint: ["var(--line-soft)", "var(--ink-2)"], text: <><strong>{nameOf(r.created_by)}</strong> sent a {sourceText[r.source]?.toLowerCase() ?? "request"} for {deptName(r.department_id)}</> });
    if (r.decided_at && r.status !== "pending")
      events.push({
        at: r.decided_at,
        icon: <CheckIcon size={14} />,
        tint: r.status === "denied" ? ["var(--bad-soft)", "var(--bad)"] : ["var(--good-soft)", "var(--good)"],
        text: r.auto_approved ? <>Auto-approved a {deptName(r.department_id)} request ({money(sum(r.requisition_lines as Line[]))})</> : <><strong>{nameOf(r.decided_by)}</strong> {r.status} a {deptName(r.department_id)} request</>,
      });
  }
  for (const p of pos.data ?? []) {
    const v = (p.vendors as unknown as { name: string } | null)?.name ?? "a vendor";
    events.push({ at: p.created_at, icon: <CartIcon size={14} />, tint: ["var(--ordered-bg)", "var(--ordered)"], text: <>PO #{p.po_number} sent to <strong>{v}</strong>{p.total ? ` · ${money(Number(p.total))}` : ""}</> });
    if (p.received_at) events.push({ at: p.received_at, icon: <TruckIcon size={14} />, tint: ["var(--done-bg)", "var(--done)"], text: <>PO #{p.po_number} from <strong>{v}</strong> {p.status === "partial" ? "partly received" : "received"}</> });
  }
  events.sort((a, b) => b.at.localeCompare(a.at));

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <>
      <Nav current="/dashboard" name={profile.full_name ?? "You"} role={profile.role} pendingCount={pending.data?.length ?? 0} />
      <main className="shell">
        <div className="page-head">
          <h1>{greeting}{profile.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}</h1>
          <p className="muted">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>

        <section className="kpis" aria-label="Waiting">
          {kpis.map((k) => (
            <Link key={k.label} href={k.href} className="kpi">
              <span className="kpi-icon" style={{ background: k.tint[0], color: k.tint[1] }}>{k.icon}</span>
              <span className="kpi-body">
                <span className="kpi-count">{k.count}</span>
                <span className="kpi-label">{k.label}</span>
                <span className="kpi-detail">{k.detail}</span>
              </span>
            </Link>
          ))}
        </section>

        <div className="split">
          <section className="card" aria-labelledby="recent">
            <div className="card-head">
              <h2 id="recent">Latest requests</h2>
              <Link href="/approvals" className="small">Open approvals</Link>
            </div>
            {recent.data?.length ? (
              <div className="tbl-wrap">
                <table className="t">
                  <thead>
                    <tr><th scope="col">Requested by</th><th scope="col">Department</th><th scope="col" className="num">Value</th><th scope="col">Status</th><th scope="col">When</th></tr>
                  </thead>
                  <tbody>
                    {recent.data.slice(0, 8).map((r) => {
                      const st = status(r);
                      return (
                        <tr key={r.id}>
                          <td><span className="who-cell"><span className="avatar sm" aria-hidden="true">{initials(nameOf(r.created_by))}</span>{nameOf(r.created_by)}</span></td>
                          <td><span className="dept"><i style={{ background: colors.get(r.department_id ?? "") ?? "var(--line)" }} />{deptName(r.department_id)}</span></td>
                          <td className="num">{money(sum(r.requisition_lines as Line[]))}</td>
                          <td><span className={`pill ${st.c}`}>{st.t}</span></td>
                          <td className="muted" title={sourceText[r.source] ?? r.source}>{ago(r.created_at)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="card-pad muted">No requests yet. They appear here as soon as someone sends one from their phone.</p>
            )}
          </section>

          <div className="stack" style={{ gap: 16 }}>
            <section className="card card-pad stack" aria-labelledby="month">
              <div className="row between">
                <h2 id="month">Spend this month</h2>
                <Link href="/insights" className="small">Insights</Link>
              </div>
              <div className="stack" style={{ gap: 0 }}>
                <strong style={{ fontSize: 28, fontWeight: 600, letterSpacing: "-.03em", lineHeight: 1.1 }}>{money(spent)}</strong>
                <span className="small muted">{budget ? `of ${money(budget)} budgeted · ${Math.round((spent / budget) * 100)}%` : "approved so far"}</span>
              </div>
              {deptRows.length ? (
                <div className="stack" style={{ gap: 10 }} role="list" aria-label="Spend by department">
                  {deptRows.map((d) => {
                    const over = d.budget != null && d.spent > d.budget;
                    return (
                      <div key={d.id} className="spend-row" role="listitem" title={`${d.name}: ${money(d.spent)}${d.budget != null ? ` of ${money(d.budget)}` : ""}`}>
                        <span className="dept"><i style={{ background: colors.get(d.id) }} />{d.name}</span>
                        <span className="spend-track">
                          <span className="spend-fill" style={{ display: "block", width: `${(d.spent / scale) * 100}%`, background: over ? "var(--bad-dot)" : colors.get(d.id) }} />
                          {d.budget != null && <span className="spend-limit" style={{ left: `calc(${(d.budget / scale) * 100}% - 1px)` }} aria-hidden="true" />}
                        </span>
                        <span className="small" style={{ fontWeight: 650, color: over ? "var(--bad)" : undefined }}>{money(d.spent)}{over ? " · over" : ""}</span>
                      </div>
                    );
                  })}
                  <span className="small muted">The dark tick marks each department's monthly budget.</span>
                </div>
              ) : (
                <p className="small muted">No approved spend yet this month.</p>
              )}
            </section>

            <section className="card" aria-labelledby="activity">
              <div className="card-head"><h2 id="activity">Activity</h2></div>
              {events.length ? (
                <ul className="feed">
                  {events.slice(0, 8).map((e, i) => (
                    <li key={i}>
                      <span className="feed-icon" style={{ background: e.tint[0], color: e.tint[1] }}>{e.icon}</span>
                      <span className="stack" style={{ gap: 0 }}>
                        <span className="feed-text">{e.text}</span>
                        <span className="feed-time">{ago(e.at)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="card-pad small muted">Approvals, orders and deliveries will show up here.</p>
              )}
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
