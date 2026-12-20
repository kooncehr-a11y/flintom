"use client";

import { useState, useTransition } from "react";
import { sendPo } from "../actions";
import { useToast } from "../toast";

export function PoButton({ vendorId, vendor, vendorEmail, lineIds, emailReady }: { vendorId: string; vendor: string; vendorEmail: string | null; lineIds: string[]; emailReady: boolean }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(vendorEmail ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  function go(email: boolean) {
    setError(null);
    start(async () => {
      const res = await sendPo({ vendor_id: vendorId, line_ids: lineIds, to_email: to, email });
      if ("error" in res && res.error) return setError(res.error);
      if (!("ok" in res)) return;
      if (res.emailed) toast(`PO #${res.poNumber} emailed to ${res.sentTo}`);
      else toast(res.emailNote ?? `PO #${res.poNumber} saved`, { kind: res.emailNote ? "error" : "ok" });
      window.open(`/purchasing/po/${res.poId}`, "_blank", "noopener");
      setOpen(false);
    });
  }

  if (!open) return <button className="btn btn-primary" onClick={() => setOpen(true)}>Send PO</button>;

  return (
    <div className="stack" style={{ gap: 8, width: "100%", maxWidth: 420 }}>
      <label className="field">
        {vendor}'s order email
        <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="orders@vendor.com" autoComplete="off" />
      </label>
      {!emailReady && <span className="small muted">Email sending isn't set up yet, so “Email PO” will save the PO and open the PDF for you to send.</span>}
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-primary" disabled={pending || !to} onClick={() => go(true)}>{pending ? "Sending…" : "Email PO"}</button>
        <button className="btn" disabled={pending} onClick={() => go(false)}>Save PO + PDF only</button>
        <button className="btn btn-ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
