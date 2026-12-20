import Link from "next/link";
import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { canApprove, canPurchase, requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";

/** The computer's home: what's waiting on whom, and where the month stands. */
export default async function Overview() {
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") redirect("/new");
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();

  const [pending, toOrder, openPos, invoices, monthLines, departments, recent] = await Promise.all([
    supabase.from("requisitions").select("id, created_at, departments(name), requisition_lines(qty, est_unit_price)").eq("status", "pending").order("created_at"),
    supabase.from("requisition_lines").select("id, qty, est_unit_price, items(vendors(name)), requisitions!inner(status)").eq("requisitions.status", "approved").is("po_id", null),
    supabase.from("purchase_orders").select("id, po_number, created_at, total, status, vendors(name)").in("status", ["sent", "partial"]).order("created_at"),
    supabase.from("invoices").select("id, status, po_id, created_at").eq("status", "flagged"),
    supabase.from("requisition_lines").select("qty, est_unit_price, requisitions!inner(status, decided_at, department_id)").eq("requisitions.status", "approved").gte("requisitions.decided_at", monthStart),
    supabase.from("departments").select("id, name, monthly_budget").order("name"),
    supabase.from("requisitions").select("id, created_at, status, source, auto_approved, departments(name), requisition_lines(id)").order("created_at", { ascending: false }).limit(10),
  ]);

  const sum = (ls: { qty: number; est_unit_price: number | null }[] = []) => ls.reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);
  const vendorsToOrder = new Set((toOrder.data ?? []).map((l) => (l.items as unknown as { vendors: { name: string } | null } | null)?.vendors?.name ?? "No vendor yet"));
  const spent = sum(monthLines.data as never);
  const budget = (departments.data ?? []).reduce((s, d) => s + Number(d.monthly_budget ?? 0), 0);
  const byDept = new Map<string, number>();
  for (const l of (monthLines.data ?? []) as unknown as { qty: number; est_unit_price: number | null; requisitions: { department_id: string } }[]) {
    byDept.set(l.requisitions.department_id, (byDept.get(l.requisitions.department_id) ?? 0) + Number(l.qty) * Number(l.est_unit_price ?? 0));
  }
  const overBudget = (departments.data ?? []).filter((d) => d.monthly_budget != null && (byDept.get(d.id) ?? 0) > Number(d.monthly_budget));
  const oldest = pending.data?.[0];
  const hoursWaiting = oldest ? Math.round((Date.now() - new Date(oldest.created_at).getTime()) / 36e5) : 0;

  const queues = [
    canApprove(profile.role) && {
      href: "/approvals",
      count: pending.data?.length ?? 0,
      label: "requests to approve",
      detail: pending.data?.length ? `${money((pending.data ?? []).reduce((s, r) => s + sum(r.requisition_lines as never), 0))} total · oldest ${hoursWaiting < 24 ? `${hoursWaiting}h` : `${Math.round(hoursWaiting / 24)}d`} ago` : "All caught up",
    },
    (canPurchase(profile.role) || profile.role === "manager") && {
      href: "/purchasing",
      count: toOrder.data?.length ?? 0,
      label: "approved items to order",
      detail: toOrder.data?.length ? `${vendorsToOrder.size} vendor${vendorsToOrder.size === 1 ? "" : "s"} · ${money(sum(toOrder.data as never))}` : "Nothing waiting",
    },
    {
      href: "/purchasing",
      count: openPos.data?.length ?? 0,
      label: "orders out for delivery",
      detail: openPos.data?.length ? `Oldest sent ${new Date(openPos.data[0].created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "None open",
    },
    {
      href: invoices.data?.[0]?.po_id ? `/orders/${invoices.data[0].po_id}` : "/purchasing",
      count: invoices.data?.length ?? 0,
      label: "invoices with problems",
      detail: invoices.data?.length ? "Price changes or billing that doesn't match" : "Nothing flagged",
    },
  ].filter(Boolean) as { href: string; count: number; label: string; detail: string }[];

  const statusText = (r: { status: string; auto_approved: boolean }) => (r.status === "approved" ? (r.auto_approved ? "Approved automatically" : "Approved") : r.status === "denied" ? "Denied" : "Waiting");
  const sourceText: Record<string, string> = { rec_sheet: "Rec sheet", restock: "Restock photo", manual: "Typed" };

  return (
    <>
      <Nav current="/dashboard" name={profile.full_name ?? "You"} role={profile.role} pendingCount={pending.data?.length ?? 0} />
      <main className="shell">
        <div className="page-head">
          <h1>Overview</h1>
          <p className="muted">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>

        <section className="queue-grid" aria-label="Waiting">
          {queues.map((q) => (
            <Link key={q.label} href={q.href} className={`queue ${q.count ? "queue-on" : ""}`}>
              <span className="queue-count">{q.count}</span>
              <span className="queue-label">{q.label}</span>
              <span className="small muted">{q.detail}</span>
            </Link>
          ))}
        </section>

        <div className="split">
          <section className="card" aria-labelledby="recent">
            <div className="card-head">
              <h2 id="recent">Latest requests</h2>
              <Link href="/approvals" className="small">All requests</Link>
            </div>
            {recent.data?.length ? (
              <div className="tbl-wrap">
                <table className="t">
                  <thead>
                    <tr><th scope="col">When</th><th scope="col">Department</th><th scope="col">From</th><th scope="col" className="num">Items</th><th scope="col">Status</th></tr>
                  </thead>
                  <tbody>
                    {recent.data.map((r) => (
                      <tr key={r.id}>
                        <td>{new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                        <td>{(r.departments as unknown as { name: string } | null)?.name ?? "—"}</td>
                        <td>{sourceText[r.source] ?? r.source}</td>
                        <td className="num">{(r.requisition_lines as unknown[]).length}</td>
                        <td>
                          <span className={`pill ${r.status === "approved" ? "pill-good" : r.status === "denied" ? "pill-bad" : "pill-warn"}`}>{statusText(r)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="card-pad muted">No requests yet. They show up here as soon as someone sends one from their phone.</p>
            )}
          </section>

          <section className="card card-pad stack" aria-labelledby="month">
            <h2 id="month">This month</h2>
            <div className="stack" style={{ gap: 2 }}>
              <strong style={{ fontSize: 34, fontWeight: 800, fontStretch: "75%", lineHeight: 1.05 }}>{money(spent)}</strong>
              <span className="small muted">approved{budget ? ` of ${money(budget)} budgeted` : ""}</span>
            </div>
            {budget > 0 && (
              <div className="bar" role="img" aria-label={`${Math.round((spent / budget) * 100)}% of budget`}>
                <span style={{ width: `${Math.min(100, (spent / budget) * 100)}%`, background: spent > budget ? "var(--bad)" : undefined }} />
              </div>
            )}
            {overBudget.length > 0 ? (
              <p className="small" style={{ color: "var(--bad)", fontWeight: 600 }}>Over budget: {overBudget.map((d) => d.name).join(", ")}</p>
            ) : (
              <p className="small muted">Every department is within budget.</p>
            )}
            <Link href="/insights" className="small">Spending and prices</Link>
          </section>
        </div>
      </main>
    </>
  );
}
