"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { emailConfigured, emailLayout, esc, sendEmail, siteUrl } from "@/lib/email";
import { renderPoPdf } from "@/lib/po-pdf";
import { poDataFor } from "@/lib/po-data";
import { sourceItem } from "@/lib/sourcing";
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
  source: z.enum(["rec_sheet", "manual"]),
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
  const total = data.lines.reduce((s, l) => s + l.qty * Number((l.item_id && byId.get(l.item_id)?.last_price) ?? 0), 0);
  after(async () => {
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
    if (!autoApproved) {
      const { data: dept } = await supabase.from("departments").select("name").eq("id", data.department_id).single();
      await notifyRoles(supabase, ["manager", "admin"], user.id, `${dept?.name ?? "A department"} needs approval`, emailLayout(
        `${profile.full_name ?? "Someone"} sent ${data.lines.length} item${data.lines.length === 1 ? "" : "s"} for approval`,
        `<p style="margin:0 0 8px">${esc(dept?.name ?? "")} · estimated ${esc(fmt(total))}</p><ul style="margin:0;padding-left:18px">${data.lines.slice(0, 10).map((l) => `<li>${esc(String(l.qty))} × ${esc(l.description)}</li>`).join("")}</ul>`,
        { label: "Review and approve", url: `${siteUrl()}/approvals` },
      ));
    }
  });

  revalidatePath("/approvals");
  revalidatePath("/purchasing");
  return { ok: true as const, autoApproved: !!autoApproved };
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
});

export async function submitRestock(input: z.infer<typeof restockSchema>) {
  const parsed = restockSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid restock." };
  const lines = parsed.data.lines.filter((l) => l.qty > 0);
  if (!lines.length) return { error: "Everything is at par. Nothing to order." };
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("submit_restock", { p_location_id: parsed.data.location_id, p_lines: lines });
  if (error) return { error: "Couldn't save the restock. Try again." };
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
});

/** Create a PO for a vendor's approved lines, and email it as a PDF when email is set up. */
export async function sendPo(input: z.infer<typeof poSchema>) {
  const parsed = poSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the vendor email." };
  const { supabase, user, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can send POs." };
  const { vendor_id, line_ids, email } = parsed.data;
  const toEmail = parsed.data.to_email || null;

  const { data: vendor } = await supabase.from("vendors").select("id, name, email").eq("id", vendor_id).single();
  if (!vendor) return { error: "Vendor not found." };
  if (toEmail && toEmail !== vendor.email) await supabase.from("vendors").update({ email: toEmail }).eq("id", vendor.id);
  const sendTo = toEmail ?? vendor.email;
  if (email && !sendTo) return { error: "Add the vendor's email first." };

  const { data: lines } = await supabase
    .from("requisition_lines")
    .select("id, description, qty, unit, est_unit_price, requisitions!inner(status, note)")
    .in("id", line_ids)
    .is("po_id", null)
    .eq("requisitions.status", "approved");
  if (!lines?.length) return { error: "Those items were already ordered." };
  const total = lines.reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);

  const { data: po, error } = await supabase
    .from("purchase_orders")
    .insert({ property_id: profile.property_id, vendor_id: vendor.id, status: "sent", total, created_by: user.id, sent_to: email ? sendTo : null })
    .select("id, po_number, created_at")
    .single();
  if (error || !po) return { error: "Couldn't create the PO." };
  await supabase.from("requisition_lines").update({ po_id: po.id }).in("id", lines.map((l) => l.id));

  let emailed = false;
  let emailNote: string | null = null;
  if (email) {
    if (!emailConfigured()) {
      emailNote = "Email isn't set up yet, so the PO was saved but not sent. Download the PDF and send it yourself.";
    } else {
      const { data: property } = await supabase.from("properties").select("name").eq("id", profile.property_id).single();
      const pdf = await renderPoPdf(await poDataFor(supabase, po.id, property?.name ?? "Our property", vendor, profile.full_name ?? "Purchasing"));
      const res = await sendEmail({
        to: sendTo!,
        replyTo: user.email ?? undefined,
        subject: `Purchase order #${po.po_number} from ${property?.name ?? "us"}`,
        html: emailLayout(`Purchase order #${po.po_number}`, `<p style="margin:0">Hi ${esc(vendor.name)}, please find our purchase order attached (${lines.length} item${lines.length === 1 ? "" : "s"}, estimated ${esc(fmt(total))}). Reply to this email to confirm pricing and delivery.</p>`),
        attachments: [{ filename: `PO-${po.po_number}.pdf`, content: pdf }],
      });
      emailed = res.sent;
      if (!res.sent) emailNote = `The PO was saved, but the email didn't go out (${res.reason}). Download the PDF and send it yourself.`;
      else await supabase.from("purchase_orders").update({ emailed: true }).eq("id", po.id);
    }
  }

  revalidatePath("/purchasing");
  return { ok: true as const, poId: po.id, poNumber: po.po_number, emailed, emailNote, sentTo: sendTo };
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

const vendorSchema = z.object({ id: z.string().uuid(), email: z.string().trim().email().max(200).or(z.literal("")) });

export async function updateVendor(input: z.infer<typeof vendorSchema>) {
  const parsed = vendorSchema.safeParse(input);
  if (!parsed.success) return { error: "That email doesn't look right." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can change vendors." };
  const { error } = await supabase.from("vendors").update({ email: parsed.data.email || null }).eq("id", parsed.data.id);
  if (error) return { error: "Couldn't save." };
  revalidatePath("/settings");
  revalidatePath("/purchasing");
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

  const { error: lineError } = await supabase
    .from("requisition_lines")
    .update({ item_id: itemId, est_unit_price: o.unit_price, unit: o.unit_label })
    .in("id", o.line_ids)
    .is("po_id", null);
  if (lineError) return { error: "Saved the item, but couldn't attach it to the request." };

  revalidatePath("/purchasing");
  return { ok: true as const };
}
