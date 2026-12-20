"use client";

import { useState, useTransition } from "react";
import { saveInvoice } from "../../actions";
import { shrinkPhoto } from "../../new/photo";
import { useToast } from "../../toast";
import { money } from "@/lib/format";
import { CameraIcon } from "../../icons";
import type { InvoiceResult } from "@/lib/receiving";

type Row = { key: string; description: string; price: number | null; itemId: string | null };
type Saved = { id: string; invoice_number: string | null; invoice_date: string | null; total: number | null; status: string; flags: { kind: string; message: string }[]; created_at: string };

export function InvoiceCard({ poId, rows, invoices }: { poId: string; rows: Row[]; invoices: Saved[] }) {
  const toast = useToast();
  const [result, setResult] = useState<InvoiceResult | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatePrices, setUpdatePrices] = useState(true);
  const [saving, start] = useTransition();

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const { base64 } = await shrinkPhoto(file, 2000);
      const res = await fetch(`/api/orders/${poId}/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "invoice", image: base64 }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that invoice.");
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that invoice.");
    } finally {
      setReading(false);
    }
  }

  const priceChanges = (result?.lines ?? [])
    .map((l) => {
      const row = rows.find((r) => r.key === l.po_key);
      return row?.itemId && row.price != null && Math.abs(l.unit_price - row.price) > 0.005 ? { item_id: row.itemId, price: l.unit_price, name: row.description, old: row.price } : null;
    })
    .filter((x): x is { item_id: string; price: number; name: string; old: number } => !!x);

  function save(approve: boolean) {
    if (!result) return;
    setError(null);
    start(async () => {
      const res = await saveInvoice({
        po_id: poId,
        invoice_number: result.invoice_number,
        invoice_date: result.invoice_date,
        total: result.total,
        lines: result.lines,
        flags: result.flags,
        approve,
        update_prices: updatePrices ? priceChanges.map(({ item_id, price }) => ({ item_id, price })) : [],
      });
      if ("error" in res && res.error) return setError(res.error);
      toast(approve ? "Invoice approved for payment" : "Invoice saved with flags");
      setResult(null);
    });
  }

  const serious = (result?.flags ?? []).filter((f) => f.kind !== "price_down");

  return (
    <section className="card" aria-labelledby="inv">
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <h2 id="inv">Invoice check</h2>
          <span className="small muted">Snap the vendor's invoice. It's checked against what you ordered and what arrived.</span>
        </div>
        <div>
          <input type="file" accept="image/*" capture="environment" className="sr-only" id="inv-photo" onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          <label htmlFor="inv-photo" className="btn" aria-disabled={reading}><CameraIcon size={18} />{reading ? "Checking…" : "Snap invoice"}</label>
        </div>
      </div>

      {result && (
        <div className="card-pad stack">
          <div className="row wrap" style={{ gap: 8 }}>
            <strong>Invoice {result.invoice_number ? `#${result.invoice_number}` : "(no number found)"}</strong>
            {result.invoice_date && <span className="small muted">{result.invoice_date}</span>}
            {result.total != null && <span className="small muted">· total {money(result.total)}</span>}
            <span className={`pill ${serious.length ? "pill-warn" : "pill-good"}`}>{serious.length ? `${serious.length} to review` : "Matches the order"}</span>
          </div>
          {result.flags.length > 0 && (
            <ul className="warn small" style={{ margin: 0, paddingLeft: 30 }}>
              {result.flags.map((f, i) => <li key={i}>{f.message}</li>)}
            </ul>
          )}
          <div className="tbl-wrap card" style={{ boxShadow: "none" }}>
            <table className="t">
              <thead><tr><th scope="col" style={{ width: "52%" }}>Billed</th><th scope="col" className="num" style={{ width: "12%" }}>Qty</th><th scope="col" className="num" style={{ width: "18%" }}>Price</th><th scope="col" className="num" style={{ width: "18%" }}>Total</th></tr></thead>
              <tbody>
                {result.lines.map((l, i) => (
                  <tr key={i}>
                    <th scope="row" style={{ fontWeight: 500 }}>{l.text}{!l.po_key && <span className="pill pill-bad" style={{ marginLeft: 6 }}>not ordered</span>}</th>
                    <td className="num">{l.qty}</td>
                    <td className="num">{money(l.unit_price)}</td>
                    <td className="num">{money(l.line_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {priceChanges.length > 0 && (
            <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
              <input type="checkbox" checked={updatePrices} onChange={(e) => setUpdatePrices(e.target.checked)} style={{ width: 20, minHeight: 20, marginTop: 2 }} />
              <span>Update catalog prices to the billed price ({priceChanges.map((p) => `${p.name} ${money(p.old)} → ${money(p.price)}`).join("; ")})</span>
            </label>
          )}
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary" disabled={saving} onClick={() => save(true)}>{serious.length ? "Approve anyway" : "Approve for payment"}</button>
            <button className="btn" disabled={saving} onClick={() => save(false)}>Save and hold</button>
            <button className="btn btn-ghost" disabled={saving} onClick={() => setResult(null)}>Discard</button>
          </div>
        </div>
      )}

      {error && <p className="error card-pad" role="alert">{error}</p>}

      {invoices.length > 0 && (
        <ul className="lines" style={{ borderTop: "1px solid var(--line)" }}>
          {invoices.map((inv) => (
            <li key={inv.id} style={{ alignItems: "flex-start" }}>
              <div className="line-main">
                <span className="line-title">Invoice {inv.invoice_number ? `#${inv.invoice_number}` : ""} {inv.total != null ? `· ${money(inv.total)}` : ""}</span>
                {inv.flags.length > 0 && <span className="small muted">{inv.flags.map((f) => f.message).join(" ")}</span>}
              </div>
              <span className={`pill ${inv.status === "approved" ? "pill-good" : inv.status === "matched" ? "pill-accent" : "pill-warn"}`}>{inv.status === "approved" ? "Approved" : inv.status === "matched" ? "Matched" : "On hold"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
