"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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

  revalidatePath("/approvals");
  return { ok: true as const };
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

  revalidatePath("/approvals");
  revalidatePath("/purchasing");
  return { ok: true as const };
}

export async function markPoSent(formData: FormData) {
  const { supabase, user, profile } = await requireUser();
  if (!canPurchase(profile.role)) return;
  const vendorId = String(formData.get("vendor_id") || "") || null;
  const lineIds = formData.getAll("line_id").map(String);
  if (!lineIds.length) return;

  const { data: lines } = await supabase
    .from("requisition_lines")
    .select("id, qty, est_unit_price, requisitions!inner(status)")
    .in("id", lineIds)
    .is("po_id", null)
    .eq("requisitions.status", "approved");
  if (!lines?.length) return;
  const total = lines.reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);

  const { data: po, error } = await supabase
    .from("purchase_orders")
    .insert({ property_id: profile.property_id, vendor_id: vendorId, status: "sent", total, created_by: user.id })
    .select("id")
    .single();
  if (error || !po) return;

  await supabase.from("requisition_lines").update({ po_id: po.id }).in("id", lines.map((l) => l.id));
  revalidatePath("/purchasing");
}
