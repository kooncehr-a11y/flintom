import { emailConfigured, testEmailTo } from "@/lib/email";
import { buildOrderPlan, type PlanGroup } from "@/lib/order-plan";
import { placePo, type Supa } from "@/lib/place-po";
import { scheduleVendor, startOfLocalDay, type AutoSettings, type Timing, type VendorAuto, type VendorSchedule } from "@/lib/auto-schedule";

export type ScheduledGroup = PlanGroup & { auto: VendorAuto; schedule: VendorSchedule };
export type AutoStatus = {
  settings: AutoSettings & { byName: string | null };
  groups: ScheduledGroup[];
  needsSource: number;
  savings: number;
  spentToday: number;
};

/** Everything approved, grouped by cheapest vendor, with when each order goes out and what's holding it. */
export async function autoPurchaseStatus(supabase: Supa, propertyId: string, now = new Date()): Promise<AutoStatus> {
  const [{ data: prop }, plan] = await Promise.all([
    supabase.from("properties").select("auto_order_send, auto_purchase_timing, auto_purchase_po_cap, auto_purchase_daily_cap, auto_purchase_paused_until, auto_purchase_by, timezone").eq("id", propertyId).single(),
    buildOrderPlan(supabase, propertyId),
  ]);
  const tz = prop?.timezone || "America/Los_Angeles";
  const vendorIds = plan.groups.map((g) => g.vendor_id);
  const [{ data: vendors }, { data: todays }, { data: by }] = await Promise.all([
    vendorIds.length
      ? supabase.from("vendors").select("id, email, order_days, order_cutoff, auto_hold, auto_skip_until").in("id", vendorIds)
      : Promise.resolve({ data: [] as { id: string; email: string | null; order_days: number[] | null; order_cutoff: string | null; auto_hold: boolean; auto_skip_until: string | null }[] }),
    supabase.from("purchase_orders").select("total").eq("property_id", propertyId).eq("auto", true).neq("status", "cancelled").gte("created_at", startOfLocalDay(now, tz).toISOString()),
    prop?.auto_purchase_by ? supabase.from("profiles").select("full_name").eq("id", prop.auto_purchase_by).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const settings: AutoStatus["settings"] = {
    on: !!prop?.auto_order_send,
    timing: (prop?.auto_purchase_timing as Timing) ?? "order_day",
    poCap: prop?.auto_purchase_po_cap == null ? null : Number(prop.auto_purchase_po_cap),
    dailyCap: prop?.auto_purchase_daily_cap == null ? null : Number(prop.auto_purchase_daily_cap),
    pausedUntil: prop?.auto_purchase_paused_until && new Date(prop.auto_purchase_paused_until) > now ? new Date(prop.auto_purchase_paused_until) : null,
    tz,
    emailReady: emailConfigured(),
    byName: by?.full_name ?? null,
  };
  const spentToday = (todays ?? []).reduce((s: number, p: { total: number | null }) => s + Number(p.total ?? 0), 0);
  const byId = new Map((vendors ?? []).map((v: { id: string }) => [v.id, v]));
  const groups: ScheduledGroup[] = plan.groups.map((g) => {
    const v = byId.get(g.vendor_id) as { email: string | null; order_days: number[] | null; order_cutoff: string | null; auto_hold: boolean; auto_skip_until: string | null } | undefined;
    const auto: VendorAuto = {
      days: v?.order_days ?? [],
      cutoff: (v?.order_cutoff ?? "10:00").slice(0, 5),
      hold: !!v?.auto_hold,
      skipUntil: v?.auto_skip_until && new Date(v.auto_skip_until) > now ? new Date(v.auto_skip_until) : null,
      email: testEmailTo() ?? v?.email ?? g.email,
    };
    const lines = g.lines.map((l) => ({ id: l.id, approvedAt: l.approvedAt ? new Date(l.approvedAt) : now, amount: l.qty * (l.price ?? 0) }));
    return { ...g, auto, schedule: scheduleVendor(lines, auto, settings, now, spentToday) };
  });
  return { settings, groups, needsSource: plan.needsSource.length, savings: plan.savings, spentToday };
}

/**
 * Send every vendor order that is due and not held. Safe to call often and from several places at once:
 * the database locks per property and only orders lines that aren't on a PO yet.
 * `service` is set when the scheduler runs without a signed-in user.
 */
export async function runAutoPurchasing(supabase: Supa, propertyId: string, opts: { service?: boolean } = {}) {
  const { data: prop } = await supabase.from("properties").select("auto_order_send").eq("id", propertyId).single();
  if (!prop?.auto_order_send || !emailConfigured()) return [];
  const status = await autoPurchaseStatus(supabase, propertyId);
  const sent: string[] = [];
  let spent = status.spentToday;
  for (const g of status.groups) {
    if (g.schedule.blocked || !g.schedule.dueIds.length) continue;
    // Re-check the daily limit as orders go out in this same run.
    if (status.settings.dailyCap != null && spent + g.schedule.dueTotal > status.settings.dailyCap) continue;
    const due = new Set(g.schedule.dueIds);
    const prices = Object.fromEntries(g.lines.filter((l) => due.has(l.id) && l.switched && l.price != null).map((l) => [l.id, l.price!]));
    const res = await placePo(supabase, {
      vendor: { id: g.vendor_id, name: g.vendor, email: g.auto.email }, lineIds: [...due], prices,
      email: true, sendTo: g.auto.email, senderName: "Purchasing", propertyId, auto: true,
      serviceProperty: opts.service ? propertyId : undefined,
    });
    console.info("auto-purchase", g.vendor, due.size, "lines", "ok" in res ? `PO #${res.poNumber} emailed=${res.emailed}` : res.error);
    if ("ok" in res) { sent.push(g.vendor); spent += g.schedule.dueTotal; }
  }
  return sent;
}
