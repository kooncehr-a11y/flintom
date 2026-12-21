import { loadLatePos } from "@/lib/forecast-data";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { CartIcon, CheckIcon, InboxIcon, TruckIcon } from "../icons";
import { canApprove, canPurchase, requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { period, RANGES } from "@/lib/period";
import { SpendChart } from "./spend-chart";

type Line = { qty: number; est_unit_price: number | null };
const amount = (l: Line) => Number(l.qty) * Number(l.est_unit_price ?? 0);
const sum = (ls: Line[] = []) => ls.reduce((s, l) => s + amount(l), 0);
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
};
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** % change badge. "good" says which direction is good news for this number. */
function Delta({ now, prev, good, unit = "%" }: { now: number; prev: number; good: "up" | "down"; unit?: "%" | "pts" }) {
  if (unit === "pts") {
    const d = Math.round(now - prev);
    if (!d) return <span className="delta">No change</span>;
    const up = d > 0;
    return <span className={`delta ${up ? (good === "up" ? "up-good" : "up-bad") : good === "down" ? "down-good" : "down-bad"}`}>{up ? "▲" : "▼"} {Math.abs(d)} pts</span>;
  }
  if (!prev) return now ? <span className="delta">New</span> : <span className="delta">No change</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  if (!pct) return <span className="delta">No change</span>;
  const up = pct > 0;
  return <span className={`delta ${up ? (good === "up" ? "up-good" : "up-bad") : good === "down" ? "down-good" : "down-bad"}`}>{up ? "▲" : "▼"} {Math.abs(pct)}%</span>;
}

export default async function Overview({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") redirect("/new");
  const p = period((await searchParams).range);

  const [pending, toOrder, openPos, invoices, lines, reqs, departments, recent, pos] = await Promise.all([
    supabase.from("requisitions").select("id, created_at, requisition_lines(qty, est_unit_price)").eq("status", "pending").order("created_at"),
    supabase.from("requisition_lines").select("id, qty, est_unit_price, items(vendors(name)), requisitions!inner(status)").eq("requisitions.status", "approved").is("po_id", null),
    supabase.from("purchase_orders").select("id, created_at").in("status", ["sent", "partial"]).order("created_at"),
    supabase.from("invoices").select("id, po_id").eq("status", "flagged"),
    supabase
      .from("requisition_lines")
      .select("qty, est_unit_price, requisitions!inner(status, decided_at, department_id)")
      .eq("requisitions.status", "approved")
      .gte("requisitions.decided_at", p.prevStart.toISOString()),
    supabase.from("requisitions").select("id, created_at, decided_at, status, auto_approved").gte("created_at", p.prevStart.toISOString()),
    supabase.from("departments").select("id, name, monthly_budget").order("name"),
    supabase
      .from("requisitions")
      .select("id, created_at, decided_at, status, source, auto_approved, created_by, decided_by, department_id, requisition_lines(qty, est_unit_price)")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase.from("purchase_orders").select("id, po_number, created_at, received_at, status, total, vendors(name)").neq("status", "cancelled").order("created_at", { ascending: false }).limit(8),
  ]);

  // ---- KPIs, this period vs the one before ----
  type L2 = Line & { requisitions: { decided_at: string; department_id: string } };
  const all = (lines.data ?? []) as unknown as L2[];
  const inNow = (iso: string) => new Date(iso) >= p.start;
  const inPrev = (iso: string) => new Date(iso) >= p.prevStart && new Date(iso) < p.prevEnd;
  const spendNow = sum(all.filter((l) => inNow(l.requisitions.decided_at)));
  const spendPrev = sum(all.filter((l) => inPrev(l.requisitions.decided_at)));
  const rs = reqs.data ?? [];
  const reqNow = rs.filter((r) => inNow(r.created_at));
  const reqPrev = rs.filter((r) => inPrev(r.created_at));
  const autoShare = (list: typeof rs) => {
    const ap = list.filter((r) => r.status === "approved");
    return ap.length ? (ap.filter((r) => r.auto_approved).length / ap.length) * 100 : 0;
  };
  const approveHours = (list: typeof rs) => {
    const manual = list.filter((r) => r.decided_at && !r.auto_approved);
    return manual.length ? manual.reduce((s, r) => s + (new Date(r.decided_at!).getTime() - new Date(r.created_at).getTime()) / 36e5, 0) / manual.length : 0;
  };
  const hrsNow = approveHours(reqNow);
  const hrsPrev = approveHours(reqPrev);
  const fmtHrs = (h: number) => (!h ? "—" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${Math.round(h / 24)} days`);

  // ---- Spend per day ----
  const daily = new Map<string, number>();
  for (const l of all) if (inNow(l.requisitions.decided_at)) daily.set(dayKey(new Date(l.requisitions.decided_at)), (daily.get(dayKey(new Date(l.requisitions.decided_at))) ?? 0) + amount(l));
  const points = Array.from({ length: p.days }, (_, i) => {
    const d = new Date(p.start.getFullYear(), p.start.getMonth(), p.start.getDate() + i);
    return { date: d.toISOString(), label: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }), value: Math.round((daily.get(dayKey(d)) ?? 0) * 100) / 100 };
  });

  // ---- By department ----
  const byDept = new Map<string, number>();
  for (const l of all) if (inNow(l.requisitions.decided_at)) byDept.set(l.requisitions.department_id, (byDept.get(l.requisitions.department_id) ?? 0) + amount(l));
  const showBudget = p.key === "month";
  const deptRows = (departments.data ?? [])
    .map((d) => ({ id: d.id, name: d.name, spent: byDept.get(d.id) ?? 0, budget: showBudget && d.monthly_budget != null ? Number(d.monthly_budget) : null }))
    .filter((d) => d.spent > 0 || d.budget)
    .sort((a, b) => b.spent - a.spent);
  const scale = Math.max(1, ...deptRows.map((d) => Math.max(d.spent, d.budget ?? 0)));

  // ---- Needs attention ----
  const vendors = new Set((toOrder.data ?? []).map((l) => (l.items as unknown as { vendors: { name: string } | null } | null)?.vendors?.name ?? "No vendor"));
  const late = await loadLatePos(supabase, profile.property_id);
  const attention = [
    canApprove(profile.role) && { href: "/approvals", n: pending.data?.length ?? 0, t: "Requests to approve", d: pending.data?.length ? `${money((pending.data ?? []).reduce((s, r) => s + sum(r.requisition_lines as Line[]), 0))} · oldest ${ago(pending.data![0].created_at)}` : "All caught up" },
    (canPurchase(profile.role) || profile.role === "manager") && { href: "/purchasing", n: toOrder.data?.length ?? 0, t: "Items ready to order", d: toOrder.data?.length ? `${vendors.size} vendor${vendors.size === 1 ? "" : "s"} · ${money(sum(toOrder.data as Line[]))}` : "Nothing waiting" },
    { href: "/purchasing", n: openPos.data?.length ?? 0, t: "Orders out for delivery", d: openPos.data?.length ? `Oldest sent ${ago(openPos.data[0].created_at)}` : "None open" },
    late.length > 0 && { href: `/orders/${late[0].id}`, n: late.length, t: `Running late`, d: late.slice(0, 2).map((p: { vendor: string; po_number: number; days: number; usual: number }) => `${p.vendor} PO #${p.po_number}: ${p.days} days out, usually ${Math.round(p.usual * 10) / 10}`).join(" · ") },
    { href: invoices.data?.[0]?.po_id ? `/orders/${invoices.data[0].po_id}` : "/purchasing", n: invoices.data?.length ?? 0, t: "Invoices with problems", d: invoices.data?.length ? "Price or billing doesn't match" : "Nothing flagged" },
  ].filter(Boolean) as { href: string; n: number; t: string; d: string }[];

  // ---- People and activity ----
  const people = new Set((recent.data ?? []).flatMap((r) => [r.created_by, r.decided_by]).filter(Boolean) as string[]);
  const { data: profiles } = people.size ? await supabase.from("profiles").select("id, full_name").in("id", [...people]) : { data: [] };
  const nameOf = (id: string | null) => profiles?.find((x) => x.id === id)?.full_name ?? "Someone";
  const deptName = (id: string | null) => departments.data?.find((d) => d.id === id)?.name ?? "No department";
  const status = (r: { status: string; auto_approved: boolean }) =>
    r.status === "approved" ? { t: r.auto_approved ? "Auto-approved" : "Approved", c: "pill-good" } : r.status === "denied" ? { t: "Denied", c: "pill-bad" } : { t: "Waiting", c: "pill-warn" };
  const sourceText: Record<string, string> = { rec_sheet: "Rec sheet", restock: "Restock photo", manual: "Typed" };
  type Ev = { at: string; icon: React.ReactNode; text: React.ReactNode };
  const events: Ev[] = [];
  for (const r of recent.data ?? []) {
    events.push({ at: r.created_at, icon: <InboxIcon size={14} />, text: <><strong>{nameOf(r.created_by)}</strong> sent a {sourceText[r.source]?.toLowerCase() ?? "request"} for {deptName(r.department_id)}</> });
    if (r.decided_at && r.status !== "pending")
      events.push({ at: r.decided_at, icon: <CheckIcon size={14} />, text: r.auto_approved ? <>Auto-approved a {deptName(r.department_id)} request</> : <><strong>{nameOf(r.decided_by)}</strong> {r.status} a {deptName(r.department_id)} request</> });
  }
  for (const po of pos.data ?? []) {
    const v = (po.vendors as unknown as { name: string } | null)?.name ?? "a vendor";
    events.push({ at: po.created_at, icon: <CartIcon size={14} />, text: <>PO #{po.po_number} sent to <strong>{v}</strong>{po.total ? ` · ${money(Number(po.total))}` : ""}</> });
    if (po.received_at) events.push({ at: po.received_at, icon: <TruckIcon size={14} />, text: <>PO #{po.po_number} from <strong>{v}</strong> received</> });
  }
  events.sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <Nav current="/dashboard" name={profile.full_name ?? "You"} role={profile.role} pendingCount={pending.data?.length ?? 0} />
      <main className="shell">
        <div className="greeting">
          <h1>{greeting()}, <em>{(profile.full_name ?? "").trim().split(/\s+/)[0] || "there"}</em></h1>
          <p className="muted">
            {(pending.data?.length ?? 0) > 0
              ? `${pending.data!.length} request${pending.data!.length === 1 ? " is" : "s are"} waiting for approval.`
              : "Nothing is waiting for approval."}
          </p>
        </div>
        <div className="row between wrap">
          <nav className="range" aria-label="Date range">
            {RANGES.map((r) => (
              <Link key={r.key} href={`/dashboard?range=${r.key}`} aria-current={r.key === p.key ? "true" : undefined}>{r.label}</Link>
            ))}
          </nav>
          <span className="small muted">Compared with the {p.prevLabel}</span>
        </div>

        <section className="kpis" aria-label="Key numbers">
          <div className="stat">
            <span className="stat-label">Approved spend</span>
            <span className="stat-value">{money(spendNow)}</span>
            <span className="stat-foot"><Delta now={spendNow} prev={spendPrev} good="down" /> {money(spendPrev)} before</span>
          </div>
          <div className="stat">
            <span className="stat-label">Requests</span>
            <span className="stat-value">{reqNow.length}</span>
            <span className="stat-foot"><Delta now={reqNow.length} prev={reqPrev.length} good="up" /> {reqPrev.length} before</span>
          </div>
          <div className="stat">
            <span className="stat-label">Approved automatically</span>
            <span className="stat-value">{Math.round(autoShare(reqNow))}%</span>
            <span className="stat-foot"><Delta now={autoShare(reqNow)} prev={autoShare(reqPrev)} good="up" unit="pts" /> no manager step needed</span>
          </div>
          <div className="stat">
            <span className="stat-label">Time to approve</span>
            <span className="stat-value">{fmtHrs(hrsNow)}</span>
            <span className="stat-foot">{hrsNow && hrsPrev ? <Delta now={hrsNow} prev={hrsPrev} good="down" /> : null} average, manual approvals</span>
          </div>
        </section>

        <div className="charts">
          <section className="card" aria-labelledby="trend">
            <div className="card-head">
              <h2 id="trend">Spend per day</h2>
              <span className="small muted">{p.label}</span>
            </div>
            <div style={{ padding: "12px 12px 4px" }}>
              <SpendChart points={points} />
            </div>
            <details className="table-view">
              <summary>Show as a table</summary>
              <div className="tbl-wrap">
                <table className="t">
                  <thead><tr><th scope="col">Day</th><th scope="col" className="num">Approved spend</th></tr></thead>
                  <tbody>{points.filter((x) => x.value).map((x) => <tr key={x.date}><td>{x.label}</td><td className="num">{money(x.value)}</td></tr>)}</tbody>
                </table>
              </div>
            </details>
          </section>

          <section className="card card-pad stack" aria-labelledby="bydept">
            <div className="row between">
              <h2 id="bydept">By department</h2>
              <Link href="/insights" className="small">Insights</Link>
            </div>
            {deptRows.length ? (
              <div className="stack" style={{ gap: 12 }} role="list">
                {deptRows.map((d) => {
                  const over = d.budget != null && d.spent > d.budget;
                  return (
                    <div key={d.id} role="listitem" className="stack" style={{ gap: 5 }} title={`${d.name}: ${money(d.spent)}${d.budget != null ? ` of ${money(d.budget)}` : ""}`}>
                      <div className="row between small">
                        <span style={{ fontWeight: 500 }}>{d.name}</span>
                        <span style={{ fontWeight: 600, color: over ? "var(--bad)" : undefined }}>
                          {money(d.spent)}
                          {d.budget != null && <span className="muted" style={{ fontWeight: 400 }}> / {money(d.budget)}</span>}
                        </span>
                      </div>
                      <span className="spend-track">
                        <span className="spend-fill" style={{ display: "block", width: `${(d.spent / scale) * 100}%`, background: over ? "var(--bad-dot)" : "var(--accent)" }} />
                        {d.budget != null && <span className="spend-limit" style={{ left: `calc(${(d.budget / scale) * 100}% - 1px)` }} aria-hidden="true" />}
                      </span>
                    </div>
                  );
                })}
                {showBudget ? <span className="small muted">Tick = monthly budget. Red = over.</span> : <span className="small muted">Pick “This month” to compare with budgets.</span>}
              </div>
            ) : (
              <p className="small muted">No approved spend in this period.</p>
            )}
          </section>
        </div>

        <div className="split">
          <section className="card" aria-labelledby="recent">
            <div className="card-head">
              <h2 id="recent">Latest requests</h2>
              <Link href="/approvals" className="small">Open approvals</Link>
            </div>
            {recent.data?.length ? (
              <div className="tbl-wrap">
                <table className="t">
                  <thead><tr><th scope="col">Requested by</th><th scope="col">Department</th><th scope="col" className="num">Value</th><th scope="col">Status</th><th scope="col">When</th></tr></thead>
                  <tbody>
                    {recent.data.slice(0, 8).map((r) => {
                      const st = status(r);
                      return (
                        <tr key={r.id}>
                          <td><span className="who-cell"><span className="avatar sm" aria-hidden="true">{initials(nameOf(r.created_by))}</span>{nameOf(r.created_by)}</span></td>
                          <td>{deptName(r.department_id)}</td>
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
            <section className="card" aria-labelledby="attn">
              <div className="card-head"><h2 id="attn">Needs attention</h2></div>
              <ul className="attn">
                {attention.map((a) => (
                  <li key={a.t}>
                    <Link href={a.href}>
                      <span className={`attn-count ${a.n ? "" : "zero"}`}>{a.n}</span>
                      <span className="attn-text">{a.t}<span>{a.d}</span></span>
                      <span className="chev" aria-hidden="true">›</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card" aria-labelledby="activity">
              <div className="card-head"><h2 id="activity">Activity</h2></div>
              {events.length ? (
                <ul className="feed">
                  {events.slice(0, 6).map((e, i) => (
                    <li key={i}>
                      <span className="feed-icon" style={{ background: "var(--line-soft)", color: "var(--ink-2)" }}>{e.icon}</span>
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

/** Morning, afternoon or evening in hotel time (Pacific); the server runs in UTC. */
function greeting() {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
