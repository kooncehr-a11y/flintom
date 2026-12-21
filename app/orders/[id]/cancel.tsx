"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelPo } from "../../actions";
import { useToast } from "../../toast";

/** Cancel an order nothing has arrived for. Two taps, because the vendor may already have it. */
export function CancelOrder({ poId, vendor, emailed }: { poId: string; vendor: string; emailed: boolean }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();

  function cancel() {
    setError(null);
    start(async () => {
      const res = await cancelPo({ po_id: poId, reason });
      if (!res.ok) return setError(res.error ?? "Couldn't cancel the order.");
      toast(`Cancelled. ${res.returned} item${res.returned === 1 ? " is" : "s are"} back in Purchasing.`);
      router.refresh();
    });
  }

  if (!asking) {
    return <div><button className="btn btn-sm btn-ghost" onClick={() => setAsking(true)}>Cancel this order</button></div>;
  }
  return (
    <section className="card card-pad stack" style={{ gap: 10 }} aria-label="Cancel this order">
      <strong>Cancel this {vendor} order?</strong>
      <p className="small muted">
        The items go back to Purchasing so you can send them again, to this vendor or another.
        {emailed ? ` It was already emailed to ${vendor}, and cancelling doesn't tell them, so contact them too.` : ""}
      </p>
      <label className="field">Reason (optional)<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. found a better price" maxLength={300} /></label>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-danger" onClick={cancel} disabled={pending}>{pending ? "Cancelling…" : "Yes, cancel the order"}</button>
        <button className="btn btn-ghost" onClick={() => setAsking(false)} disabled={pending}>Keep it</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
