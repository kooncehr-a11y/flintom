import { Nav } from "../nav";
import { loadLeadTimes } from "@/lib/forecast-data";
import { canApprove, canPurchase, requireUser } from "@/lib/supabase/server";
import { emailConfigured } from "@/lib/email";
import { redirect } from "next/navigation";
import { DepartmentRow, NewVendor, VendorRow } from "./rows";
import { SettingsTabs } from "./tabs";

export default async function SettingsPage() {
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") redirect("/new");
  const [{ data: departments }, { data: vendors }, { count }, leads] = await Promise.all([
    supabase.from("departments").select("id, name, monthly_budget, auto_approve_limit").order("name"),
    supabase.from("vendors").select("id, name, email, order_days, order_cutoff, lead_days").order("name"),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
    loadLeadTimes(supabase, profile.property_id),
  ]);
  const email = emailConfigured();

  return (
    <>
      <Nav current="/settings" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <div className="page-head">
          <span className="eyebrow">Settings</span>
          <h1>Rules and vendors</h1>
        </div>
        <SettingsTabs current="/settings" role={profile.role} />

        <section className="card" aria-labelledby="auto">
          <div className="card-head">
            <div className="stack" style={{ gap: 2 }}>
              <h2 id="auto">Budgets and auto-approval</h2>
              <span className="small muted">Requests at or under a department's limit skip manager approval, as long as every item is in the catalog with a price. Leave the limit blank to always require approval.</span>
            </div>
          </div>
          <ul className="lines">
            {(departments ?? []).map((d) => (
              <DepartmentRow
                key={d.id}
                dept={{ id: d.id, name: d.name, monthly_budget: d.monthly_budget == null ? null : Number(d.monthly_budget), auto_approve_limit: d.auto_approve_limit == null ? null : Number(d.auto_approve_limit) }}
                canEdit={canApprove(profile.role)}
              />
            ))}
          </ul>
        </section>

        <section className="card" aria-labelledby="vendors">
          <div className="card-head">
            <div className="stack" style={{ gap: 2 }}>
              <h2 id="vendors">Vendors</h2>
              <span className="small muted">Where “Email PO” sends each order, and the days you usually place it. Vendors due today show first in Purchasing.</span>
            </div>
          </div>
          <ul className="lines">
            {(vendors ?? []).map((v) => <VendorRow key={v.id} vendor={{ ...v, order_days: v.order_days ?? [], order_cutoff: (v.order_cutoff ?? "10:00").slice(0, 5), lead_days: v.lead_days == null ? null : Number(v.lead_days), lead: leads.get(v.id) ?? null }} canEdit={canPurchase(profile.role)} />)}
          </ul>
          {canPurchase(profile.role) && <NewVendor />}
        </section>

        <section className="card card-pad stack" aria-labelledby="notify">
          <h2 id="notify">Email notifications</h2>
          {email ? (
            <p className="small">On. Managers get an email when something needs approval, requesters hear back when it's decided, and purchasing hears about newly approved orders.</p>
          ) : (
            <p className="small muted">Off. Add a <strong>RESEND_API_KEY</strong> (and an <strong>EMAIL_FROM</strong> address on a domain you've verified with Resend) in Vercel's environment variables to turn on approval emails and emailed POs.</p>
          )}
        </section>
      </main>
    </>
  );
}
