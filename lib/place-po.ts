import { emailConfigured, emailLayout, esc, sendEmail, testEmailTo } from "@/lib/email";
import { renderPoPdf } from "@/lib/po-pdf";
import { poDataFor } from "@/lib/po-data";

const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Supa = any;

/** Make a PO for these approved lines (at the given prices) and email it as a PDF when email is set up. */
export async function placePo(supabase: Supa, rawOpts: { vendor: { id: string; name: string; email: string | null }; lineIds: string[]; prices?: Record<string, number>; email: boolean; sendTo: string | null; replyTo?: string; senderName: string; propertyId: string; auto?: boolean; serviceProperty?: string }) {
  // Test mode: with EMAIL_TEST_TO set, every order email goes to that address instead of the vendor (and is sent even if the vendor has no email).
  const testTo = testEmailTo();
  const opts = testTo ? { ...rawOpts, email: true, sendTo: testTo } : rawOpts;
  const { data: rows, error } = await supabase.rpc("create_po_auto", {
    p_vendor_id: opts.vendor.id, p_line_ids: opts.lineIds, p_sent_to: opts.email ? opts.sendTo : null, p_prices: opts.prices ?? {},
    p_auto: !!opts.auto, p_property_id: opts.serviceProperty ?? null,
  });
  const po = (rows ?? [])[0] as { id: string; po_number: number } | undefined;
  if (error) console.error("create_po_auto failed", error);
  if (!po) return { error: error ? "Couldn't create the PO." : "Those items were already ordered." };

  let emailed = false;
  let emailNote: string | null = null;
  if (opts.email) {
    if (!emailConfigured()) {
      emailNote = "Email isn't set up yet, so the PO was saved but not sent. Download the PDF and send it yourself.";
    } else {
      const { data: property } = await supabase.from("properties").select("name").eq("id", opts.propertyId).single();
      const { data: totalRow } = await supabase.from("purchase_orders").select("total").eq("id", po.id).single();
      const pdf = await renderPoPdf(await poDataFor(supabase, po.id, property?.name ?? "Our property", opts.vendor, opts.senderName));
      const res = await sendEmail({
        to: opts.sendTo!,
        replyTo: opts.replyTo,
        subject: `${testTo ? `[TEST, would go to ${rawOpts.vendor.email ?? rawOpts.vendor.name}] ` : ""}Purchase order #${po.po_number} from ${property?.name ?? "us"}`,
        html: emailLayout(`Purchase order #${po.po_number}`, `<p style="margin:0">Hi ${esc(opts.vendor.name)}, please find our purchase order attached (${opts.lineIds.length} item${opts.lineIds.length === 1 ? "" : "s"}, estimated ${esc(fmt(Number(totalRow?.total ?? 0)))}). Reply to this email to confirm pricing and delivery.</p>`),
        attachments: [{ filename: `PO-${po.po_number}.pdf`, content: pdf }],
      });
      emailed = res.sent;
      if (!res.sent) emailNote = `The PO was saved, but the email didn't go out (${res.reason}). Download the PDF and send it yourself.`;
      else await supabase.rpc("mark_po_emailed", { p_po_id: po.id, p_property_id: opts.serviceProperty ?? null });
    }
  }
  return { ok: true as const, poId: po.id, poNumber: po.po_number, emailed, emailNote, sentTo: opts.sendTo };
}

