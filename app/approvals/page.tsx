import Link from "next/link";
import { untilLabel } from "../nav";
import { EmptyState, Nav } from "../nav";
import { InboxIcon } from "../icons";
import { canApprove, requireUser } from "@/lib/supabase/server";
import type { PendingReq } from "./approval-card";
import { ApprovalList } from "./approval-list";

export default async function ApprovalsPage() {
  const { supabase, profile } = await requireUser();

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);

  const [{ data: pending, error: pendingError }, { data: departments }, { data: approvedThisMonth }, { data: recentLines }] = await Promise.all([
    supabase
      .from("requisitions")
      .select("id, created_at, note, source, department_id, created_by, departments(name), requisition_lines(id, item_id, description, qty, unit, est_unit_price)")
      .eq("status", "pending")
      .order("created_at"),
    supabase.from("departments").select("id, name, monthly_budget"),
    supabase
      .from("requisitions")
      .select("department_id, requisition_lines(qty, est_unit_price)")
      .eq("status", "approved")
      .gte("decided_at", monthStart.toISOString()),
    supabase
      .from("requisition_lines")
      .select("item_id, requisitions!inner(status, decided_at)")
      .eq("requisitions.status", "approved")
      .gte("requisitions.decided_at", weekAgo.toISOString())
      .not("item_id", "is", null),
  ]);

  const { data: prop } = await supabase.from("properties").select("auto_approve_on, auto_approve_until, auto_approve_max, auto_approve_budget_guard, auto_approve_by").maybeSingle();
  const autoOn = !!prop?.auto_approve_on && (!prop.auto_approve_until || new Date(prop.auto_approve_until) > new Date());
  const { data: autoBy } = autoOn && prop?.auto_approve_by
    ? await supabase.from("profiles").select("full_name").eq("id", prop.auto_approve_by).maybeSingle()
    : { data: null };
  const autoState = {
    on: autoOn,
    untilLabel: autoOn && prop?.auto_approve_until ? untilLabel(prop.auto_approve_until) : null,
    max: prop?.auto_approve_max == null ? null : Number(prop.auto_approve_max),
    guard: prop?.auto_approve_budget_guard ?? true,
    byName: autoBy?.full_name ?? null,
  };

  if (pendingError) console.error("approvals: pending query failed", pendingError);

  // Requester names come from profiles (requisitions.created_by points at auth.users).
  const creatorIds = [...new Set((pending ?? []).map((r) => r.created_by).filter((x): x is string => !!x))];
  const { data: creators } = creatorIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", creatorIds)
    : { data: [] as { id: string; full_name: string | null }[] };
  const names = new Map((creators ?? []).map((c) => [c.id, c.full_name]));

  const spent = new Map<string, number>();
  for (const r of approvedThisMonth ?? []) {
    const sum = (r.requisition_lines ?? []).reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);
    if (r.department_id) spent.set(r.department_id, (spent.get(r.department_id) ?? 0) + sum);
  }
  const recentCount = new Map<string, number>();
  for (const l of recentLines ?? []) if (l.item_id) recentCount.set(l.item_id, (recentCount.get(l.item_id) ?? 0) + 1);
  const budgets = new Map((departments ?? []).map((d) => [d.id, d.monthly_budget == null ? null : Number(d.monthly_budget)]));

  const reqs: PendingReq[] = (pending ?? []).map((r) => {
    const dept = r.departments as unknown as { name: string } | null;
    return {
      id: r.id,
      created_at: r.created_at,
      note: r.note,
      source: r.source,
      department: dept?.name ?? "No department",
      requester: (r.created_by && names.get(r.created_by)) || "Someone",
      budget: r.department_id ? budgets.get(r.department_id) ?? null : null,
      spent: r.department_id ? spent.get(r.department_id) ?? 0 : 0,
      lines: (r.requisition_lines ?? []).map((l) => ({
        id: l.id,
        description: l.description,
        qty: Number(l.qty),
        unit: l.unit,
        price: l.est_unit_price == null ? null : Number(l.est_unit_price),
        recentOrders: l.item_id ? recentCount.get(l.item_id) ?? 0 : 0,
        unmatched: !l.item_id,
      })),
    };
  });

  return (
    <>
      <Nav current="/approvals" name={profile.full_name ?? "You"} role={profile.role} pendingCount={reqs.length} />
      <main className="shell narrow">
        <div className="page-head">
                    <h1>{reqs.length ? `${reqs.length} waiting on you` : "You're all caught up"}</h1>
        </div>
        {canApprove(profile.role) && (
          <div className={`auto-strip${autoState.on ? " is-on" : ""}`}>
            <div className="row wrap" style={{ gap: 8 }}>
              <span className={`pill ${autoState.on ? "pill-good" : ""}`}>{autoState.on ? `Auto-approve on${autoState.untilLabel ? ` until ${autoState.untilLabel}` : ""}` : "Auto-approve off"}</span>
              <span className="small muted">{autoState.on ? "Requests within your limits are approved without waiting." : "Every request waits for a manager."}</span>
            </div>
            <Link className="btn btn-sm" href="/settings/automation">{autoState.on ? "Change or turn off" : "Turn on"}</Link>
          </div>
        )}
        {!canApprove(profile.role) && <p className="muted">You can see requests here. Managers approve them.</p>}
        {reqs.length === 0 && (
          <EmptyState icon={<InboxIcon size={24} />} title="Nothing to approve">
            New rec sheets show up here. Restocks up to full skip this step.
          </EmptyState>
        )}
        {reqs.length > 0 && <ApprovalList reqs={reqs} canDecide={canApprove(profile.role)} />}
      </main>
    </>
  );
}
