import Link from "next/link";
import { settingsFrame } from "../shell";
import { canApprove, canPurchase } from "@/lib/supabase/server";
import { emailConfigured, testEmailTo } from "@/lib/email";
import { autoPurchaseStatus } from "@/lib/auto-purchase";
import { untilLabel } from "../../nav";
import { buildCardState } from "../../purchasing/auto-state";
import { DepartmentRow } from "../rows";
import { AutoApprove } from "./auto-approve";
import { AutoPurchasing } from "./auto-purchasing";
import { loadActivity } from "./activity";

export default async function AutomationPage({ searchParams }: { searchParams: Promise<{ turn_on?: string }> }) {
  const { turn_on } = await searchParams;
  const { supabase, profile, Frame } = await settingsFrame("/settings/automation", "Automation");
  const now = new Date();
  const [{ data: prop }, { data: departments }, { data: spots }, { count: waiting }, auto, activity] = await Promise.all([
    supabase.from("properties").select("auto_approve_on, auto_approve_until, auto_approve_max, auto_approve_budget_guard, auto_approve_by, timezone").eq("id", profile.property_id).maybeSingle(),
    supabase.from("departments").select("id, name, monthly_budget, auto_approve_limit").order("name"),
    supabase.from("locations").select("id, name, auto_approve, auto_pars").order("name"),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
    autoPurchaseStatus(supabase, profile.property_id),
    loadActivity(supabase),
  ]);
  const approveOn = !!prop?.auto_approve_on && (!prop.auto_approve_until || new Date(prop.auto_approve_until) > now);
  const { data: approveBy } = approveOn && prop?.auto_approve_by
    ? await supabase.from("profiles").select("full_name").eq("id", prop.auto_approve_by).maybeSingle()
    : { data: null };
  const approveState = {
    on: approveOn,
    untilLabel: approveOn && prop?.auto_approve_until ? untilLabel(prop.auto_approve_until) : null,
    max: prop?.auto_approve_max == null ? null : Number(prop.auto_approve_max),
    guard: prop?.auto_approve_budget_guard ?? true,
    byName: approveBy?.full_name ?? null,
  };
  const emailReady = emailConfigured();
  const tz = auto.settings.tz;
  const manager = canApprove(profile.role);
  const buyer = canPurchase(profile.role) || manager;
  const skipApproval = (spots ?? []).filter((s) => s.auto_approve);
  const autoPars = (spots ?? []).filter((s) => s.auto_pars);
  const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  return (
    <Frame>
      <p className="muted small" style={{ marginTop: -8 }}>Everything that happens on its own, in the order it happens: requests get approved, full amounts stay current, orders go out. Each one has a switch, and the log at the bottom says why anything happened.</p>

      <h2 className="section-title">Approving requests</h2>
      {manager ? <AutoApprove state={approveState} waiting={waiting ?? 0} /> : <p className="small muted">Managers control auto-approve.</p>}
      <section className="card" aria-labelledby="dept-limits">
        <div className="card-head">
          <div className="stack" style={{ gap: 2 }}>
            <h3 id="dept-limits" className="h3">Department limits</h3>
            <span className="small muted">Requests at or under a department's limit skip manager approval, as long as every item is in the catalog with a price. Leave it blank to always ask. These apply even when the switch above is off.</span>
          </div>
        </div>
        <ul className="lines">
          {(departments ?? []).map((d) => (
            <DepartmentRow
              key={d.id}
              dept={{ id: d.id, name: d.name, monthly_budget: d.monthly_budget == null ? null : Number(d.monthly_budget), auto_approve_limit: d.auto_approve_limit == null ? null : Number(d.auto_approve_limit) }}
              canEdit={manager}
            />
          ))}
        </ul>
      </section>

      <h2 className="section-title">Ordering</h2>
      {buyer ? <AutoPurchasing state={buildCardState(auto, emailReady, now)} startOpen={turn_on === "1"} /> : <p className="small muted">Purchasing and managers control auto-purchasing.</p>}
      <p className="small muted">Each vendor's order days, cutoff time and email are set in <Link href="/settings">Vendors</Link>. Hold or skip one vendor from <Link href="/purchasing">Purchasing</Link>.</p>

      <h2 className="section-title">Restock spots</h2>
      <section className="card card-pad stack" style={{ gap: 8 }}>
        <p className="small">
          <strong>{skipApproval.length}</strong> of {(spots ?? []).length} spot{(spots ?? []).length === 1 ? "" : "s"} skip approval{skipApproval.length ? ` (${skipApproval.map((s) => s.name).join(", ")})` : ""}.
          {" "}<strong>{autoPars.length}</strong> keep full amounts updated from usage{autoPars.length ? ` (${autoPars.map((s) => s.name).join(", ")})` : ""}.
        </p>
        <p className="small muted">These are set one spot at a time, since a walk-in and a dry-storage shelf don't behave alike.</p>
        <div><Link className="btn btn-sm" href="/settings/locations">Open restock spots</Link></div>
      </section>

      <h2 className="section-title">What happened automatically</h2>
      <section className="card" aria-labelledby="log-title">
        <div className="card-head">
          <div className="stack" style={{ gap: 2 }}>
            <h3 id="log-title" className="h3">Recent activity</h3>
            <span className="small muted">The last {activity.length || 25} automatic actions and the rule behind each. Times are {tz.replace("_", " ")}.</span>
          </div>
        </div>
        {activity.length === 0 ? (
          <p className="small muted" style={{ padding: "0 20px 18px" }}>Nothing yet. When a request is auto-approved, an order goes out on its own, or a full amount updates, it shows up here with the reason.</p>
        ) : (
          <ul className="lines log">
            {activity.map((e, i) => (
              <li key={`${e.kind}-${e.at}-${i}`} style={{ flexDirection: "column", alignItems: "stretch", gap: 2 }}>
                <div className="row between wrap" style={{ gap: 8 }}>
                  <strong>{e.href ? <Link href={e.href}>{e.title}</Link> : e.title}</strong>
                  <span className="small muted">{when(e.at)}</span>
                </div>
                <span className="small muted">{e.why}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card card-pad stack" aria-labelledby="notify">
        <h3 id="notify" className="h3">Email</h3>
        {emailReady ? (
          <p className="small">On. Vendors get POs by email, managers hear when something needs approval, and requesters hear back.</p>
        ) : (
          <p className="small muted">Off, so auto-purchasing creates orders but can't email them. Add a <strong>RESEND_API_KEY</strong> and an <strong>EMAIL_FROM</strong> address on a verified domain in Vercel to turn it on.</p>
        )}
        {emailReady && testEmailTo() && (
          <p className="small warn" role="status">Test mode: every order email goes to {testEmailTo()} instead of the vendor. Remove <strong>EMAIL_TEST_TO</strong> in Vercel to send to vendors.</p>
        )}
      </section>
    </Frame>
  );
}
