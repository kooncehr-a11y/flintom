/** Email through Resend's HTTP API. Without RESEND_API_KEY it does nothing and reports that. */
export type Attachment = { filename: string; content: Buffer };

/** When set (EMAIL_TEST_TO), order emails go here instead of to vendors. Remove it to go live. */
export const testEmailTo = () => process.env.EMAIL_TEST_TO?.trim() || null;

export const emailConfigured = () => !!process.env.RESEND_API_KEY;

export async function sendEmail(opts: { to: string | string[]; subject: string; html: string; replyTo?: string; attachments?: Attachment[] }) {
  const key = process.env.RESEND_API_KEY;
  const to = (Array.isArray(opts.to) ? opts.to : [opts.to]).filter(Boolean);
  if (!key || to.length === 0) return { sent: false as const, reason: key ? "no recipients" : "email not configured" };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || "Flintom Reqs <onboarding@resend.dev>",
      to,
      subject: opts.subject,
      html: opts.html,
      reply_to: opts.replyTo,
      attachments: opts.attachments?.map((a) => ({ filename: a.filename, content: a.content.toString("base64") })),
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("email failed", res.status, body.slice(0, 300));
    return { sent: false as const, reason: `email provider said ${res.status}` };
  }
  return { sent: true as const };
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function emailLayout(title: string, body: string, cta?: { label: string; url: string }) {
  return `<!doctype html><html><body style="margin:0;background:#f5f6f8;font-family:'IBM Plex Sans',Arial,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:0 auto;padding:24px 16px">
    <div style="margin-bottom:16px"><img src="${siteUrl()}/brand/flintom-logo.png" alt="Flintom" height="22" style="display:block;height:22px;width:auto;border:0"></div>
    <div style="background:#fff;border:1px solid #e4e7ec;border-radius:14px;padding:22px">
      <h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>
      ${body}
      ${cta ? `<p style="margin:20px 0 0"><a href="${esc(cta.url)}" style="display:inline-block;background:#0B1B33;color:#fff;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:10px">${esc(cta.label)}</a></p>` : ""}
    </div>
  </div></body></html>`;
}

export function siteUrl() {
  return process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
}
