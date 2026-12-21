"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { emailConfigured, emailLayout, esc, sendEmail, siteUrl, testEmailTo } from "@/lib/email";
import { renderPoPdf } from "@/lib/po-pdf";
import { poDataFor } from "@/lib/po-data";
import { sourceItem } from "@/lib/sourcing";
import { placePo, type Supa } from "@/lib/place-po";
import { runAutoPurchasing } from "@/lib/auto-purchase";
import { applyAutoPars } from "@/lib/forecast-data";
import { normName } from "@/lib/item-match";
import { z } from "zod";
import { canApprove, canPurchase, createClient, requireUser } from "@/lib/supabase/server";

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

const lineSchema = z.object({
  item_id: z.string().uuid().nullable(),
  description: z.string().trim().min(1).max(200),
  qty: z.number().positive().max(10000),
  unit: z.string().trim().max(40).nullable(),
});

const requisitionSchema = z.object({
  department_id: z.string().uuid(),
  source: z.enum(["rec_sheet", "manual", "restock"]),
  note: z.string().trim().max(500).optional(),
  lines: z.array(lineSchema).min(1).max(100),
});

export type NewLine = z.infer<typeof lineSchema>;

export async function createRequisition(input: z.infer<typeof requisitionSchema>) {
  const parsed = requisitionSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the items: each needs a name and a quantity above 0." };
  const { supabase, user, profile } = await requireUser();
  const data = parsed.data;

  // Price each line from the catalog the user can see (never trust a client price).
  const itemIds = data.lines.map((l) => l.item_id).filter((x): x is string => !!x);
  const { data: items } = itemIds.length
    ? await supabase.from("items").select("id, last_price, unit").in("id", itemIds)
    : { data: [] as { id: string; last_price: number | null; unit: string }[] };
  const byId = new Map((items ?? []).map((i) => [i.id, i]));

  const { data: req, error } = await supabase
    .from("requisitions")
    .insert({
      property_id: profile.property_id,
      department_id: data.department_id,
      source: data.source,
      note: data.note || null,
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error || !req) return { error: "Couldn't save the request. Try again." };

  const { error: lineError } = await supabase.from("requisition_lines").insert(
    data.lines.map((l) => {
      const item = l.item_id ? byId.get(l.item_id) : undefined;
      return {
        requisition_id: req.id,
        item_id: item ? l.item_id : null,
        description: l.description,
        qty: l.qty,
        unit: l.unit || item?.unit || null,
        est_unit_price: item?.last_price ?? null,
      };
    }),
  );
  if (lineError) return { error: "Saved the request but not its items. Try again." };

  const { data: autoApproved } = await supabase.rpc("try_auto_approve", { p_requisition_id: req.id });

  const unmatched = data.lines.filter((l) => !(l.item_id && byId.get(l.item_id)));
  // Lines with no catalog item or price never auto-approve. If the rest did, these now wait on their own for a manager.
  const held = data.lines.filter((l) => !(l.item_id && byId.get(l.item_id)?.last_price != null));
  const heldBack = autoApproved ? held : [];
  const total = data.lines.reduce((s, l) => s + l.qty * Number((l.item_id && byId.get(l.item_id)?.last_price) ?? 0), 0);
  after(async () => {
    if (autoApproved) await autoOrder(supabase, profile.property_id);
    // Look up suppliers for items not in the catalog, so options are ready when purchasing opens the page.
    if (process.env.ANTHROPIC_API_KEY) {
      for (const l of unmatched.slice(0, 5)) {
        try {
          await sourceItem(supabase, profile.property_id, l.description, l.qty, l.unit);
        } catch (e) {
          console.error("background sourcing failed", l.description, e);
        }
      }
    }
    if (!autoApproved || heldBack.length) {
      const waiting = autoApproved ? heldBack : data.lines;
      const { data: dept } = await supabase.from("departments").select("name").eq("id", data.department_id).single();
      await notifyRoles(supabase, ["manager", "admin"], user.id, `${dept?.name ?? "A department"} needs approval`, emailLayout(
        autoApproved
          ? `${waiting.length} item${waiting.length === 1 ? "" : "s"} from ${profile.full_name ?? "someone"}'s request need${waiting.length === 1 ? "s" : ""} approval`
          : `${profile.full_name ?? "Someone"} sent ${data.lines.length} item${data.lines.length === 1 ? "" : "s"} for approval`,
        `<p style="margin:0 0 8px">${esc(dept?.name ?? "")}${autoApproved ? " · not in the catalog yet, so these wait for you. The rest was approved automatically." : ` · estimated ${esc(fmt(total))}`}</p><ul style="margin:0;padding-left:18px">${waiting.slice(0, 10).map((l) => `<li>${esc(String(l.qty))} × ${esc(l.description)}</li>`).join("")}</ul>`,
        { label: "Review and approve", url: `${siteUrl()}/approvals` },
      ));
    }
  });

  revalidatePath("/approvals");
  revalidatePath("/purchasing");
  return { ok: true as const, autoApproved: !!autoApproved, held: heldBack.length };
}

const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function notifyRoles(supabase: any, roles: string[], exceptUserId: string | null, subject: string, html: string) {
  if (!emailConfigured()) return;
  const { data: people } = await supabase.from("profiles").select("id, email, role").in("role", roles);
  const to = (people ?? []).filter((p: { id: string; email: string | null }) => p.email && p.id !== exceptUserId).map((p: { email: string }) => p.email);
  if (to.length) await sendEmail({ to, subject, html });
}

const restockSchema = z.object({
  location_id: z.string().uuid(),
  lines: z.array(z.object({ item_id: z.string().uuid(), qty: z.number().int().min(0).max(1000) })).max(200),
  counts: z.array(z.object({ item_id: z.string().uuid(), count: z.number().int().min(0).max(100000) })).max(200).optional(),
});

export async function submitRestock(input: z.infer<typeof restockSchema>) {
  const parsed = restockSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid restock." };
  const lines = parsed.data.lines.filter((l) => l.qty > 0);
  const { supabase, profile } = await requireUser();
  // Every restock is also a stock count: that's what usage and self-setting pars learn from.
  const counts = parsed.data.counts ?? [];
  if (counts.length) {
    const { error: countError } = await supabase.from("stock_counts").insert(counts.map((c) => ({ property_id: profile.property_id, location_id: parsed.data.location_id, item_id: c.item_id, counted: c.count })));
    if (countError) console.error("stock count save failed", countError);
    after(() => applyAutoPars(supabase, profile.property_id).catch((e) => console.error("auto pars failed", e)));
  }
  if (!lines.length) return { ok: true as const, nothing: true as const };
  const { data: reqId, error } = await supabase.rpc("submit_restock", { p_location_id: parsed.data.location_id, p_lines: lines });
  if (error) return { error: "Couldn't save the restock. Try again." };
  if (reqId) await supabase.rpc("try_auto_approve", { p_requisition_id: reqId });
  after(() => autoOrder(supabase, profile.property_id));
  revalidatePath("/purchasing");
  revalidatePath("/approvals");
  return { ok: true as const };
}

const decideSchema = z.object({
  requisition_id: z.string().uuid(),
  decision: z.enum(["approved", "denied"]),
  qtys: z.record(z.string().uuid(), z.number().min(0).max(10000)).optional(),
});

export async function decideRequisition(input: z.infer<typeof decideSchema>) {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid decision." };
  const { supabase, user, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can approve or deny." };
  const { requisition_id, decision, qtys } = parsed.data;

  if (decision === "approved" && qtys) {
    for (const [lineId, qty] of Object.entries(qtys)) {
      const q = qty <= 0
        ? supabase.from("requisition_lines").delete().eq("id", lineId).eq("requisition_id", requisition_id)
        : supabase.from("requisition_lines").update({ qty }).eq("id", lineId).eq("requisition_id", requisition_id);
      const { error } = await q;
      if (error) return { error: "Couldn't update quantities." };
    }
  }

  const { error } = await supabase
    .from("requisitions")
    .update({ status: decision, decided_by: user.id, decided_at: new Date().toISOString() })
    .eq("id", requisition_id)
    .eq("status", "pending");
  if (error) return { error: "Couldn't save the decision." };

  after(async () => {
    if (!emailConfigured()) return;
    const { data: req } = await supabase
      .from("requisitions")
      .select("created_by, departments(name), requisition_lines(qty, est_unit_price)")
      .eq("id", requisition_id)
      .single();
    if (!req) return;
    const dept = (req.departments as unknown as { name: string } | null)?.name ?? "Your department";
    const lines = (req.requisition_lines ?? []) as { qty: number; est_unit_price: number | null }[];
    const total = lines.reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);
    if (req.created_by && req.created_by !== user.id) {
      const { data: requester } = await supabase.from("profiles").select("email").eq("id", req.created_by).single();
      if (requester?.email) {
        await sendEmail({
          to: requester.email,
          subject: decision === "approved" ? "Your request was approved" : "Your request was denied",
          html: emailLayout(
            decision === "approved" ? "Approved" : "Denied",
            `<p style="margin:0">${esc(dept)} · ${lines.length} item${lines.length === 1 ? "" : "s"} · ${esc(fmt(total))}. ${decision === "approved" ? "It's on the order sheet for purchasing." : "Talk to your manager if you still need these."}</p>`,
          ),
        });
      }
    }
    if (decision === "approved") await autoOrder(supabase, profile.property_id);
    if (decision === "approved") {
      await notifyRoles(supabase, ["purchasing"], user.id, `${dept} order approved`, emailLayout(
        "New items on the order sheet",
        `<p style="margin:0">${esc(dept)} · ${lines.length} item${lines.length === 1 ? "" : "s"} · ${esc(fmt(total))}</p>`,
        { label: "Open purchasing", url: `${siteUrl()}/purchasing` },
      ));
    }
  });

  revalidatePath("/approvals");
  revalidatePath("/purchasing");
  return { ok: true as const };
}

const poSchema = z.object({
  vendor_id: z.string().uuid(),
  line_ids: z.array(z.string().uuid()).min(1).max(500),
  to_email: z.string().trim().email().max(200).optional().or(z.literal("")),
  email: z.boolean(),
  prices: z.record(z.string().uuid(), z.number().min(0).max(1_000_000)).optional(),
});

/** Create a PO for a vendor's approved lines, and email it as a PDF when email is set up. */
export async function sendPo(input: z.infer<typeof poSchema>) {
  const parsed = poSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the vendor email." };
  const { supabase, user, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can send POs." };
  const { vendor_id, line_ids, email, prices } = parsed.data;
  const toEmail = parsed.data.to_email || null;

  const { data: vendor } = await supabase.from("vendors").select("id, name, email").eq("id", vendor_id).single();
  if (!vendor) return { error: "Vendor not found." };
  if (toEmail && toEmail !== vendor.email) await supabase.from("vendors").update({ email: toEmail }).eq("id", vendor.id);
  const sendTo = toEmail ?? vendor.email;
  if (email && !sendTo && !testEmailTo()) return { error: "Add the vendor's email first." };

  const res = await placePo(supabase, { vendor, lineIds: line_ids, prices, email, sendTo, replyTo: user.email ?? undefined, senderName: profile.full_name ?? "Purchasing", propertyId: profile.property_id });
  revalidatePath("/purchasing");
  return res;
}

/** Send whatever auto-purchasing has due now. Called after approvals; the scheduler covers order-day cutoffs. */
async function autoOrder(supabase: Supa, propertyId: string) {
  try {
    await runAutoPurchasing(supabase, propertyId);
  } catch (e) {
    console.error("auto-purchase run failed", e);
  }
}

const planSchema = z.object({
  groups: z.array(z.object({ vendor_id: z.string().uuid(), line_ids: z.array(z.string().uuid()).min(1).max(500), prices: z.record(z.string().uuid(), z.number().min(0).max(1_000_000)).optional() })).min(1).max(50),
});

/** "Send all" from the recommended orders: one PO per vendor, emailed where the vendor has an email. */
export async function sendRecommended(input: z.infer<typeof planSchema>) {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return { error: "Nothing to send." };
  const { supabase, user, profile } = await requireUser();
  if (!canPurchase(profile.role) && !canApprove(profile.role)) return { error: "Only purchasing or a manager can send orders." };
  const results: { vendor: string; poNumber?: number; emailed?: boolean; note?: string }[] = [];
  for (const g of parsed.data.groups) {
    const { data: vendor } = await supabase.from("vendors").select("id, name, email").eq("id", g.vendor_id).single();
    if (!vendor) continue;
    const res = await placePo(supabase, { vendor, lineIds: g.line_ids, prices: g.prices, email: !!vendor.email, sendTo: vendor.email, replyTo: user.email ?? undefined, senderName: profile.full_name ?? "Purchasing", propertyId: profile.property_id });
    results.push("ok" in res ? { vendor: vendor.name, poNumber: res.poNumber, emailed: res.emailed, note: res.emailNote ?? (vendor.email ? undefined : "no vendor email, PDF only") } : { vendor: vendor.name, note: res.error });
  }
  revalidatePath("/purchasing");
  return { ok: true as const, results };
}

const autoApproveSchema = z.object({
  on: z.boolean(),
  hours: z.number().int().min(1).max(24 * 30).nullable(),
  max: z.number().min(0).max(1_000_000).nullable(),
  budget_guard: z.boolean(),
  include_waiting: z.boolean(),
});

/** Manager's "approve automatically while I'm away" switch. Returns how many waiting requests it approved. */
export async function setAutoApprove(input: z.infer<typeof autoApproveSchema>) {
  const parsed = autoApproveSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the settings." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can change this." };
  const d = parsed.data;
  const until = d.on && d.hours ? new Date(Date.now() + d.hours * 3600_000).toISOString() : null;
  const { data: approved, error } = await supabase.rpc("set_auto_approve", { p_on: d.on, p_until: until, p_max: d.max, p_guard: d.budget_guard, p_include_waiting: d.on && d.include_waiting });
  if (error) { console.error("set_auto_approve failed", error); return { error: "Couldn't save the setting." }; }
  if (d.on && approved) after(() => autoOrder(supabase, profile.property_id));
  revalidatePath("/", "layout");
  return { ok: true as const, approved: Number(approved ?? 0) };
}

const autoPurchaseSchema = z.object({
  on: z.boolean(),
  timing: z.enum(["on_approval", "order_day"]),
  po_cap: z.number().min(0).max(1_000_000).nullable(),
  daily_cap: z.number().min(0).max(10_000_000).nullable(),
});

/** Auto-purchasing switch and its limits. Managers and purchasing both can change it. */
export async function setAutoPurchasing(input: z.infer<typeof autoPurchaseSchema>) {
  const parsed = autoPurchaseSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the limits." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role) && !canApprove(profile.role)) return { error: "Only managers and purchasing can change this." };
  const d = parsed.data;
  const { error } = await supabase.rpc("set_auto_purchasing", { p_on: d.on, p_timing: d.timing, p_po_cap: d.po_cap, p_daily_cap: d.daily_cap });
  if (error) { console.error("set_auto_purchasing failed", error); return { error: "Couldn't save the setting." }; }
  if (d.on) after(() => autoOrder(supabase, profile.property_id));
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/** A restock spot's "keep full amounts updated from usage" switch. Turning it on applies the current suggestions. */
export async function setAutoPars(location_id: string, on: boolean) {
  if (!z.string().uuid().safeParse(location_id).success) return { error: "Unknown spot." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can change this." };
  const { error } = await supabase.from("locations").update({ auto_pars: on }).eq("id", location_id);
  if (error) return { error: "Couldn't save." };
  const changed = on ? await applyAutoPars(supabase, profile.property_id) : 0;
  revalidatePath("/settings/locations");
  return { ok: true as const, changed };
}

/** Pause everything for a while (hours), or resume (null). */
export async function pauseAutoPurchasing(hours: number | null) {
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role) && !canApprove(profile.role)) return { error: "Only managers and purchasing can change this." };
  if (hours != null && !(hours > 0 && hours <= 24 * 60)) return { error: "Pick how long to pause." };
  const until = hours == null ? null : new Date(Date.now() + hours * 3600_000).toISOString();
  const { error } = await supabase.rpc("pause_auto_purchasing", { p_until: until });
  if (error) { console.error("pause_auto_purchasing failed", error); return { error: "Couldn't save." }; }
  if (hours == null) after(() => autoOrder(supabase, profile.property_id));
  revalidatePath("/", "layout");
  return { ok: true as const };
}

const vendorAutoSchema = z.object({ vendor_id: z.string().uuid(), action: z.enum(["hold", "release", "skip", "unskip"]), skip_until: z.string().datetime().optional() });

/** Per-vendor overrides: hold until released, or skip the next send. */
export async function setVendorAuto(input: z.infer<typeof vendorAutoSchema>) {
  const parsed = vendorAutoSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid change." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role) && !canApprove(profile.role)) return { error: "Only managers and purchasing can change this." };
  const { vendor_id, action, skip_until } = parsed.data;
  const { data: v } = await supabase.from("vendors").select("auto_hold, auto_skip_until").eq("id", vendor_id).single();
  if (!v) return { error: "Vendor not found." };
  const hold = action === "hold" ? true : action === "release" ? false : v.auto_hold;
  const skip = action === "skip" ? skip_until ?? null : action === "unskip" ? null : v.auto_skip_until;
  const { error } = await supabase.rpc("set_vendor_auto", { p_vendor_id: vendor_id, p_hold: hold, p_skip_until: skip });
  if (error) { console.error("set_vendor_auto failed", error); return { error: "Couldn't save." }; }
  if (action === "release" || action === "unskip") after(() => autoOrder(supabase, profile.property_id));
  revalidatePath("/purchasing");
  return { ok: true as const };
}


const deptSchema = z.object({
  id: z.string().uuid(),
  monthly_budget: z.number().min(0).max(10_000_000).nullable(),
  auto_approve_limit: z.number().min(0).max(1_000_000).nullable(),
});

export async function updateDepartment(input: z.infer<typeof deptSchema>) {
  const parsed = deptSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the amounts." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can change this." };
  const { id, ...rest } = parsed.data;
  const { error } = await supabase.from("departments").update(rest).eq("id", id);
  if (error) return { error: "Couldn't save." };
  revalidatePath("/settings");
  return { ok: true as const };
}

const vendorSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().email().max(200).or(z.literal("")),
  order_days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  order_cutoff: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  lead_days: z.number().min(0).max(60).nullable().optional(),
});

/** Create a vendor (no id) or update its email / order days. */
export async function updateVendor(input: z.infer<typeof vendorSchema>) {
  const parsed = vendorSchema.safeParse(input);
  if (!parsed.success) return { error: "That email doesn't look right." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can change vendors." };
  const d = parsed.data;
  const fields = { email: d.email || null, ...(d.lead_days !== undefined ? { lead_days: d.lead_days } : {}), ...(d.order_cutoff ? { order_cutoff: d.order_cutoff } : {}), ...(d.order_days ? { order_days: [...new Set(d.order_days)].sort() } : {}), ...(d.name ? { name: d.name } : {}) };
  const { error } = d.id
    ? await supabase.from("vendors").update(fields).eq("id", d.id)
    : await supabase.from("vendors").insert({ property_id: profile.property_id, name: d.name ?? "New vendor", ...fields });
  if (error) return { error: error.code === "23505" ? "A vendor with that name already exists." : "Couldn't save." };
  revalidatePath("/settings");
  revalidatePath("/purchasing");
  return { ok: true as const };
}

const itemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(200),
  unit: z.string().trim().min(1).max(40),
  vendor_id: z.string().uuid().nullable(),
  last_price: z.number().min(0).max(100000).nullable(),
});

export async function saveItem(input: z.infer<typeof itemSchema>) {
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) return { error: "Each item needs a name and unit; prices are dollar amounts." };
  const { supabase, profile } = await requireUser();
  if (!(canApprove(profile.role) || canPurchase(profile.role))) return { error: "Only managers and purchasing can edit the catalog." };
  const { id, ...fields } = parsed.data;
  const before = id ? (await supabase.from("items").select("last_price").eq("id", id).single()).data : null;
  const { data: saved, error } = id
    ? await supabase.from("items").update(fields).eq("id", id).select("id").single()
    : await supabase.from("items").insert({ property_id: profile.property_id, ...fields }).select("id").single();
  if (error || !saved) return { error: error?.code === "23505" ? "An item with that name already exists." : "Couldn't save the item." };
  if (fields.last_price != null && Number(before?.last_price ?? -1) !== fields.last_price) {
    await supabase.from("item_prices").insert({ property_id: profile.property_id, item_id: saved.id, price: fields.last_price, source: "manual" });
  }
  revalidatePath("/settings/catalog");
  return { ok: true as const };
}

const locationSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  department_id: z.string().uuid().nullable(),
  auto_approve: z.boolean(),
});

export async function saveLocation(input: z.infer<typeof locationSchema>) {
  const parsed = locationSchema.safeParse(input);
  if (!parsed.success) return { error: "Give the location a name." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can set up restock locations." };
  const { id, ...fields } = parsed.data;
  const { error } = id
    ? await supabase.from("locations").update(fields).eq("id", id)
    : await supabase.from("locations").insert({ property_id: profile.property_id, ...fields });
  if (error) return { error: error.code === "23505" ? "There's already a location with that name." : "Couldn't save." };
  revalidatePath("/settings/locations");
  revalidatePath("/new");
  return { ok: true as const };
}

const parSchema = z.object({ location_id: z.string().uuid(), item_id: z.string().uuid(), par: z.number().int().min(0).max(1000) });

/** Set an item's full-stock amount at a location (0 removes it). */
export async function setPar(input: z.infer<typeof parSchema>) {
  const parsed = parSchema.safeParse(input);
  if (!parsed.success) return { error: "Use a whole number." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can change full-stock amounts." };
  const { location_id, item_id, par } = parsed.data;
  if (par === 0) {
    await supabase.from("par_levels").delete().eq("location_id", location_id).eq("item_id", item_id);
  } else {
    const { data: max } = await supabase.from("par_levels").select("position").eq("location_id", location_id).order("position", { ascending: false }).limit(1).maybeSingle();
    const { error } = await supabase
      .from("par_levels")
      .upsert({ location_id, item_id, par, position: (max?.position ?? 0) + 1 }, { onConflict: "location_id,item_id", ignoreDuplicates: false });
    if (error) return { error: "Couldn't save." };
  }
  revalidatePath("/settings/locations");
  revalidatePath("/new");
  return { ok: true as const };
}

const roleSchema = z.object({ profile_id: z.string().uuid(), role: z.enum(["staff", "manager", "purchasing", "admin"]) });

export async function setRole(input: z.infer<typeof roleSchema>) {
  const parsed = roleSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid role." };
  const { supabase, user, profile } = await requireUser();
  if (profile.role !== "admin") return { error: "Only admins can change roles." };
  if (parsed.data.profile_id === user.id) return { error: "You can't change your own role." };
  const { error } = await supabase.from("profiles").update({ role: parsed.data.role }).eq("id", parsed.data.profile_id);
  if (error) return { error: "Couldn't change the role." };
  revalidatePath("/settings/team");
  return { ok: true as const };
}

const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200), role: z.enum(["staff", "manager", "purchasing", "admin"]) });

export async function inviteUser(input: z.infer<typeof inviteSchema>) {
  const parsed = inviteSchema.safeParse(input);
  if (!parsed.success) return { error: "That email doesn't look right." };
  const { supabase, user, profile } = await requireUser();
  if (profile.role !== "admin") return { error: "Only admins can invite people." };
  const { email, role } = parsed.data;
  const { error } = await supabase.from("invites").insert({ property_id: profile.property_id, email, role, invited_by: user.id });
  if (error) return { error: error.code === "23505" ? "That person was already invited." : "Couldn't create the invite." };
  const link = `${siteUrl()}/login?signup=1&email=${encodeURIComponent(email)}`;
  let emailed = false;
  if (emailConfigured()) {
    const res = await sendEmail({
      to: email,
      replyTo: user.email ?? undefined,
      subject: `${profile.full_name ?? "Your team"} invited you to Flintom Reqs`,
      html: emailLayout(
        "You're invited to Flintom Reqs",
        `<p style="margin:0">${esc(profile.full_name ?? "A teammate")} added you as <strong>${esc(role)}</strong>. Create your account with this email address to join.</p>`,
        { label: "Create my account", url: link },
      ),
    });
    emailed = res.sent;
  }
  revalidatePath("/settings/team");
  return { ok: true as const, emailed, link };
}

export async function revokeInvite(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "Invalid invite." };
  const { supabase, profile } = await requireUser();
  if (profile.role !== "admin") return { error: "Only admins can do this." };
  await supabase.from("invites").delete().eq("id", id).is("accepted_at", null);
  revalidatePath("/settings/team");
  return { ok: true as const };
}

const adoptSchema = z.object({
  line_ids: z.array(z.string().uuid()).min(1).max(200),
  item_name: z.string().trim().min(1).max(200),
  unit_label: z.string().trim().min(1).max(40),
  unit_price: z.number().positive().max(100000),
  seller: z.string().trim().min(1).max(80),
  url: z.string().url().max(500),
});

/** Purchasing picked a web option: save it as a catalog item and attach it to the waiting lines. */
export async function adoptSourcingOption(input: z.infer<typeof adoptSchema>) {
  const parsed = adoptSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid option." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can add catalog items." };
  const o = parsed.data;

  // Vendor: reuse by name, else create.
  let { data: vendor } = await supabase.from("vendors").select("id").eq("name", o.seller).maybeSingle();
  if (!vendor) {
    const { data: created, error } = await supabase
      .from("vendors")
      .insert({ property_id: profile.property_id, name: o.seller })
      .select("id")
      .single();
    if (error || !created) return { error: "Couldn't save the vendor." };
    vendor = created;
  }

  // Item: reuse by name (update price/vendor), else create.
  const { data: existing } = await supabase.from("items").select("id").eq("name", o.item_name).maybeSingle();
  let itemId = existing?.id as string | undefined;
  if (itemId) {
    const { error } = await supabase.from("items").update({ vendor_id: vendor.id, last_price: o.unit_price, unit: o.unit_label }).eq("id", itemId);
    if (error) return { error: "Couldn't update the catalog item." };
  } else {
    const { data: created, error } = await supabase
      .from("items")
      .insert({ property_id: profile.property_id, name: o.item_name, unit: o.unit_label, vendor_id: vendor.id, last_price: o.unit_price })
      .select("id")
      .single();
    if (error || !created) return { error: "Couldn't save the catalog item." };
    itemId = created.id;
  }

  await supabase.from("item_prices").insert({ property_id: profile.property_id, item_id: itemId, price: o.unit_price, source: "web", seller: o.seller, url: o.url });

  const { error: lineError } = await supabase
    .from("requisition_lines")
    .update({ item_id: itemId, est_unit_price: o.unit_price, unit: o.unit_label })
    .in("id", o.line_ids)
    .is("po_id", null);
  if (lineError) return { error: "Saved the item, but couldn't attach it to the request." };

  revalidatePath("/purchasing");
  return { ok: true as const };
}

const receiptSchema = z.object({
  po_id: z.string().uuid(),
  rows: z.array(z.object({ ids: z.array(z.object({ id: z.string().uuid(), qty: z.number() })).min(1), received: z.number().min(0).max(100000) })).min(1).max(500),
});

/** Record what arrived. Received counts are spread over the request lines behind each row, in order. */
export async function saveReceipt(input: z.infer<typeof receiptSchema>) {
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the counts." };
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") return { error: "Only purchasing and managers can receive orders." };
  const now = new Date().toISOString();
  let short = false;

  for (const row of parsed.data.rows) {
    let left = row.received;
    const ordered = row.ids.reduce((s, l) => s + l.qty, 0);
    if (row.received < ordered) short = true;
    for (let i = 0; i < row.ids.length; i++) {
      const l = row.ids[i]!;
      const give = i === row.ids.length - 1 ? left : Math.min(left, l.qty);
      left -= give;
      const { error } = await supabase
        .from("requisition_lines")
        .update({ received_qty: give, received_at: now })
        .eq("id", l.id)
        .eq("po_id", parsed.data.po_id);
      if (error) return { error: "Couldn't save the counts." };
    }
  }
  const status = short ? "partial" : "received";
  await supabase.from("purchase_orders").update({ status, received_at: now }).eq("id", parsed.data.po_id);
  revalidatePath(`/orders/${parsed.data.po_id}`);
  revalidatePath("/purchasing");
  return { ok: true as const, status };
}

const invoiceSchema = z.object({
  po_id: z.string().uuid(),
  invoice_number: z.string().max(60).nullable(),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  total: z.number().nullable(),
  lines: z.array(z.object({ text: z.string().max(200), qty: z.number(), unit_price: z.number(), line_total: z.number(), po_key: z.string().max(300).nullable() })).max(200),
  flags: z.array(z.object({ kind: z.string().max(30), message: z.string().max(300), po_key: z.string().max(300).optional() })).max(200),
  approve: z.boolean(),
  update_prices: z.array(z.object({ item_id: z.string().uuid(), price: z.number().positive().max(100000) })).max(200),
});

/** Save a checked invoice; optionally approve it and update catalog prices to what was billed. */
export async function saveInvoice(input: z.infer<typeof invoiceSchema>) {
  const parsed = invoiceSchema.safeParse(input);
  if (!parsed.success) return { error: "Couldn't save that invoice." };
  const { supabase, user, profile } = await requireUser();
  if (profile.role === "staff") return { error: "Only purchasing and managers can do this." };
  const d = parsed.data;
  const status = d.approve ? "approved" : d.flags.length ? "flagged" : "matched";
  const { error } = await supabase.from("invoices").insert({
    property_id: profile.property_id,
    po_id: d.po_id,
    invoice_number: d.invoice_number,
    invoice_date: d.invoice_date,
    total: d.total,
    lines: d.lines,
    flags: d.flags,
    status,
    created_by: user.id,
  });
  if (error) return { error: "Couldn't save that invoice." };
  for (const u of d.update_prices) {
    await supabase.from("items").update({ last_price: u.price }).eq("id", u.item_id);
  }
  // Every billed price goes into history, updated in the catalog or not.
  const { data: poRow } = await supabase.from("purchase_orders").select("vendors(name)").eq("id", d.po_id).single();
  const seller = (poRow?.vendors as unknown as { name: string } | null)?.name ?? null;
  const billed = d.update_prices.length ? d.update_prices : [];
  if (billed.length) {
    await supabase.from("item_prices").insert(billed.map((u) => ({ property_id: profile.property_id, item_id: u.item_id, price: u.price, source: "invoice", seller })));
  }
  revalidatePath(`/orders/${d.po_id}`);
  return { ok: true as const, status };
}

/** Put everything that came up short on a PO back on the order sheet, once. */
export async function reorderShortages(poId: string) {
  if (!/^[0-9a-f-]{36}$/.test(poId)) return { error: "Invalid order." };
  const { supabase, profile } = await requireUser();
  if (profile.role === "staff") return { error: "Only purchasing and managers can reorder." };
  const { data, error } = await supabase.rpc("reorder_shortages", { p_po_id: poId });
  if (error) return { error: "Couldn't reorder." };
  revalidatePath(`/orders/${poId}`);
  revalidatePath("/purchasing");
  return { ok: true as const, created: !!data };
}

/** Re-check web prices for the catalog items you spend the most on (runs after the response). */
export async function checkPrices() {
  const { supabase, profile } = await requireUser();
  if (!(canPurchase(profile.role) || canApprove(profile.role))) return { error: "Only purchasing and managers can run price checks." };
  if (!process.env.ANTHROPIC_API_KEY) return { error: "Photo and web lookups aren't set up." };
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const { data: lines } = await supabase
    .from("requisition_lines")
    .select("item_id, qty, est_unit_price, requisitions!inner(status, decided_at)")
    .eq("requisitions.status", "approved")
    .gte("requisitions.decided_at", since)
    .not("item_id", "is", null);
  const spend = new Map<string, number>();
  for (const l of lines ?? []) spend.set(l.item_id!, (spend.get(l.item_id!) ?? 0) + Number(l.qty) * Number(l.est_unit_price ?? 0));
  let ids = [...spend.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id).slice(0, 5);
  if (ids.length < 5) {
    const { data: more } = await supabase.from("items").select("id").not("last_price", "is", null).limit(10);
    ids = [...new Set([...ids, ...(more ?? []).map((m) => m.id)])].slice(0, 5);
  }
  const { data: items } = await supabase.from("items").select("id, name, unit").in("id", ids);
  after(async () => {
    for (const it of items ?? []) {
      try {
        await sourceItem(supabase, profile.property_id, `${it.name} (${it.unit})`, 1, it.unit, { force: true });
      } catch (e) {
        console.error("price check failed", it.name, e);
      }
    }
  });
  return { ok: true as const, count: (items ?? []).length };
}

const spotSchema = z.object({
  name: z.string().trim().min(1).max(80),
  department_id: z.string().uuid().nullable(),
  lines: z.array(z.object({ item_id: z.string().uuid().nullable(), name: z.string().trim().min(1).max(120), unit: z.string().trim().max(30), full: z.number().int().min(1).max(1000) })).min(1).max(40),
});

/** Remember a shelf from a confirmed photo: what's on it when full becomes its full-stock amounts. */
export async function saveSpotFromPhoto(input: z.infer<typeof spotSchema>) {
  const parsed = spotSchema.safeParse(input);
  if (!parsed.success) return { error: "Give the spot a name." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Ask a manager to save this spot." };
  const d = parsed.data;
  const { data: loc, error } = await supabase
    .from("locations")
    .insert({ property_id: profile.property_id, name: d.name, department_id: d.department_id, auto_approve: true })
    .select("id")
    .single();
  if (error || !loc) return { error: error?.code === "23505" ? "There's already a spot with that name." : "Couldn't save the spot." };
  let position = 0;
  for (const l of d.lines) {
    let itemId = l.item_id;
    if (!itemId) {
      const { data: existing } = await supabase.from("items").select("id").ilike("name", l.name).maybeSingle();
      itemId = existing?.id ?? null;
      if (!itemId) {
        const { data: made } = await supabase.from("items").insert({ property_id: profile.property_id, name: l.name, unit: l.unit || "each" }).select("id").single();
        itemId = made?.id ?? null;
      }
    }
    if (itemId) await supabase.from("par_levels").upsert({ location_id: loc.id, item_id: itemId, par: l.full, position: position++ }, { onConflict: "location_id,item_id" });
  }
  revalidatePath("/new");
  revalidatePath("/settings/locations");
  return { ok: true as const, id: loc.id };
}

/** Store the photo of a restock spot taken right after it was fully stocked. */
export async function setFullPhoto(input: { location_id: string; image: string }) {
  const parsed = z.object({ location_id: z.string().uuid(), image: z.string().min(100).max(3_500_000) }).safeParse(input);
  if (!parsed.success) return { error: "That photo is too large. Try again." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Ask a manager to take the full photo." };
  const { error } = await supabase
    .from("locations")
    .update({ full_photo: parsed.data.image, full_photo_at: new Date().toISOString() })
    .eq("id", parsed.data.location_id);
  if (error) return { error: "Couldn't save the full photo." };
  revalidatePath("/new");
  return { ok: true as const };
}


const importSchema = z.object({
  docs: z.array(z.object({
    kind: z.enum(["order_guide", "invoice", "other"]),
    vendor: z.object({ id: z.string().uuid().nullable(), name: z.string().trim().min(1).max(120).nullable() }),
    items: z.array(z.object({
      name: z.string().trim().min(1).max(200),
      unit: z.string().trim().min(1).max(40),
      price: z.number().min(0).max(100000).nullable(),
    })).min(1).max(500),
  })).min(1).max(12),
});

/**
 * Add what was read from order guides and invoices. New products are added to the catalog under that vendor.
 * A product already in the catalog under the same vendor gets its price updated; under a different vendor its usual
 * vendor stays and this vendor's price is recorded for comparison, which is what lets purchasing pick the cheaper one.
 */
export async function importCatalog(input: z.infer<typeof importSchema>) {
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the items: each needs a name and unit, and prices are dollar amounts." };
  const { supabase, profile } = await requireUser();
  if (!(canApprove(profile.role) || canPurchase(profile.role))) return { error: "Only managers and purchasing can edit the catalog." };

  const [{ data: vendors }, { data: existing }] = await Promise.all([
    supabase.from("vendors").select("id, name"),
    supabase.from("items").select("id, name, vendor_id, last_price"),
  ]);
  const vendorList = [...(vendors ?? [])];
  const byName = new Map(vendorList.map((v) => [normName(v.name), v]));
  const itemByKey = new Map((existing ?? []).map((i) => [normName(i.name), { ...i, last_price: i.last_price == null ? null : Number(i.last_price) }]));

  let vendorsCreated = 0, created = 0, updated = 0, compared = 0, unchanged = 0;
  const newItems: { property_id: string; name: string; unit: string; vendor_id: string | null; last_price: number | null }[] = [];
  const priceRows: { property_id: string; item_id?: string; key?: string; price: number; source: string; seller: string | null }[] = [];

  for (const doc of parsed.data.docs) {
    let vendor: { id: string; name: string } | null = null;
    if (doc.vendor.id) {
      vendor = vendorList.find((v) => v.id === doc.vendor.id) ?? null;
      if (!vendor) return { error: "One of the vendors you picked isn't available. Refresh and try again." };
    } else if (doc.vendor.name) {
      vendor = byName.get(normName(doc.vendor.name)) ?? null;
      if (!vendor) {
        if (!canPurchase(profile.role)) return { error: `Only purchasing can add a new vendor (${doc.vendor.name}). Ask them to add it, or pick an existing vendor.` };
        const { data: made, error } = await supabase.from("vendors").insert({ property_id: profile.property_id, name: doc.vendor.name }).select("id, name").single();
        if (error || !made) return { error: `Couldn't add the vendor ${doc.vendor.name}.` };
        vendor = made;
        vendorList.push(made);
        byName.set(normName(made.name), made);
        vendorsCreated++;
      }
    }
    const source = doc.kind === "invoice" ? "invoice" : "manual";
    for (const it of doc.items) {
      const key = normName(it.name);
      if (!key) continue;
      const found = itemByKey.get(key);
      if (!found) {
        newItems.push({ property_id: profile.property_id, name: it.name, unit: it.unit, vendor_id: vendor?.id ?? null, last_price: it.price });
        itemByKey.set(key, { id: "", name: it.name, vendor_id: vendor?.id ?? null, last_price: it.price });
        if (it.price != null) priceRows.push({ property_id: profile.property_id, key, price: it.price, source, seller: vendor?.name ?? null });
        created++;
        continue;
      }
      const sameVendor = !vendor || !found.vendor_id || found.vendor_id === vendor.id;
      if (!sameVendor) {
        if (it.price != null) { priceRows.push({ property_id: profile.property_id, item_id: found.id || undefined, key, price: it.price, source, seller: vendor!.name }); compared++; } else unchanged++;
        continue;
      }
      const fields: { last_price?: number; vendor_id?: string } = {};
      if (it.price != null && found.last_price !== it.price) fields.last_price = it.price;
      if (vendor && !found.vendor_id) fields.vendor_id = vendor.id;
      if (!Object.keys(fields).length) { unchanged++; continue; }
      if (found.id) {
        const { error } = await supabase.from("items").update(fields).eq("id", found.id);
        if (error) return { error: `Couldn't update ${it.name}. Nothing after it was saved.` };
      } else {
        // Added earlier in this same import: fold the change into the pending insert.
        const pending = newItems.find((n) => normName(n.name) === key);
        if (pending) Object.assign(pending, fields.last_price != null ? { last_price: fields.last_price } : {}, fields.vendor_id ? { vendor_id: fields.vendor_id } : {});
      }
      if (fields.last_price != null) priceRows.push({ property_id: profile.property_id, item_id: found.id || undefined, key, price: fields.last_price, source, seller: vendor?.name ?? null });
      Object.assign(found, fields);
      updated++;
    }
  }

  const idByKey = new Map<string, string>();
  if (newItems.length) {
    const { data: made, error } = await supabase.from("items").insert(newItems).select("id, name");
    if (error) return { error: error.code === "23505" ? "Some of these items already exist under a slightly different spelling. Refresh and try again." : "Couldn't add the items." };
    for (const m of made ?? []) idByKey.set(normName(m.name), m.id);
  }
  const rows = priceRows
    .map((r) => ({ property_id: r.property_id, item_id: r.item_id ?? idByKey.get(r.key!) ?? itemByKey.get(r.key!)?.id, price: r.price, source: r.source, seller: r.seller }))
    .filter((r): r is typeof r & { item_id: string } => !!r.item_id);
  if (rows.length) await supabase.from("item_prices").insert(rows);

  revalidatePath("/settings/catalog");
  revalidatePath("/settings");
  revalidatePath("/purchasing");
  return { ok: true as const, vendorsCreated, created, updated, compared, unchanged };
}


const manySchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(50), decision: z.literal("approved") });

/** Approve several requests as they are. Each goes through the same checks and notices as approving one. */
export async function decideMany(input: z.infer<typeof manySchema>) {
  const parsed = manySchema.safeParse(input);
  if (!parsed.success) return { error: "Pick the requests to approve." };
  const { profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can approve." };
  let done = 0;
  const failed: string[] = [];
  for (const id of parsed.data.ids) {
    const res = await decideRequisition({ requisition_id: id, decision: "approved" });
    if ("error" in res && res.error) failed.push(id);
    else done++;
  }
  revalidatePath("/approvals");
  return { ok: true as const, done, failed };
}

const cancelSchema = z.object({ po_id: z.string().uuid(), reason: z.string().trim().max(300).optional() });

/** Cancel an order nothing has arrived for. Its items go back on the order sheet. The vendor is not told: contact them if it was already sent. */
export async function cancelPo(input: z.infer<typeof cancelSchema>) {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid order." };
  const { supabase, profile } = await requireUser();
  if (!(canPurchase(profile.role) || canApprove(profile.role))) return { error: "Only purchasing and managers can cancel orders." };
  const { data, error } = await supabase.rpc("cancel_po", { p_po_id: parsed.data.po_id, p_reason: parsed.data.reason ?? "" });
  if (error) return { error: /nothing received/.test(error.message) ? "Part of this order has already been received, so it can't be cancelled." : "Couldn't cancel the order." };
  revalidatePath("/purchasing");
  revalidatePath(`/orders/${parsed.data.po_id}`);
  revalidatePath("/receive");
  return { ok: true as const, returned: Number(data ?? 0) };
}
