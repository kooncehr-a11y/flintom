"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { importCatalog } from "../../actions";
import { shrinkPhoto } from "../../new/photo";
import { useToast } from "../../toast";
import { normName } from "@/lib/item-match";
import { money } from "@/lib/format";

type CatalogItem = { id: string; name: string; vendor_id: string | null; last_price: number | null };
type Vendor = { id: string; name: string };
type Row = { uid: string; name: string; unit: string; price: string };
type Doc = {
  id: string;
  filename: string;
  status: "reading" | "done" | "error";
  error?: string;
  detected: string | null;
  kind: "order_guide" | "invoice" | "other";
  notes: string | null;
  capped: boolean;
  vendorChoice: string; // "id:<uuid>" | "new" | "none"
  rows: Row[];
};
type Result = { vendorsCreated: number; created: number; updated: number; compared: number; unchanged: number };

const MAX_BYTES = 3_000_000;
let counter = 0;
const uid = () => `r${++counter}`;
const toBase64 = (buf: ArrayBuffer) => {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Upload order guides or invoices, check what was found, and add it to the catalog. */
export function ImportWizard({ items, vendors, canCreateVendors }: { items: CatalogItem[]; vendors: Vendor[]; canCreateVendors: boolean }) {
  const toast = useToast();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [reading, setReading] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({}); // row uid -> the person's own check or uncheck
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  const itemByKey = new Map(items.map((i) => [normName(i.name), i]));
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));

  function defaultChoice(detected: string | null) {
    const hit = detected ? vendors.find((v) => normName(v.name) === normName(detected)) : undefined;
    if (hit) return `id:${hit.id}`;
    return detected && canCreateVendors ? "new" : "none";
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    setReading(true);
    for (const file of Array.from(files).slice(0, 12)) {
      const id = `${file.name}-${file.size}-${Date.now()}`;
      setDocs((d) => [...d, { id, filename: file.name, status: "reading", detected: null, kind: "other", notes: null, capped: false, vendorChoice: "none", rows: [] }]);
      try {
        const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
        const isText = /\.(csv|tsv|txt)$/i.test(file.name) || file.type.startsWith("text/");
        const isImage = file.type.startsWith("image/");
        if (!isPdf && !isText && !isImage) throw new Error("Use a photo, a PDF, or a CSV export. For Excel files, save as CSV first.");
        let body: Record<string, string>;
        if (isImage) body = { kind: "image", data: (await shrinkPhoto(file, 2000)).base64, media_type: "image/jpeg" };
        else {
          if (file.size > MAX_BYTES) throw new Error("That file is too large. Upload it in smaller pieces (a few pages at a time).");
          body = isPdf ? { kind: "pdf", data: toBase64(await file.arrayBuffer()) } : { kind: "text", text: await file.text() };
        }
        const res = await fetch("/api/import/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Couldn't read that file.");
        setDocs((d) => d.map((x) => (x.id === id ? {
          ...x, status: "done", detected: data.vendor, kind: data.kind, notes: data.notes, capped: data.capped,
          vendorChoice: defaultChoice(data.vendor),
          rows: (data.items as { name: string; unit: string; price: number | null }[]).map((i) => ({ uid: uid(), name: i.name, unit: i.unit, price: i.price == null ? "" : String(i.price) })),
        } : x)));
      } catch (e) {
        setDocs((d) => d.map((x) => (x.id === id ? { ...x, status: "error", error: e instanceof Error ? e.message : "Couldn't read that file." } : x)));
      }
    }
    setReading(false);
  }

  function status(doc: Doc, r: Row) {
    const m = itemByKey.get(normName(r.name));
    const price = r.price.trim() === "" ? null : Number(r.price);
    const choiceId = doc.vendorChoice.startsWith("id:") ? doc.vendorChoice.slice(3) : null;
    if (!m) return { kind: "new" as const, label: "New item", cls: "pill-good", on: true };
    const same = doc.vendorChoice === "none" || !m.vendor_id || (choiceId != null && choiceId === m.vendor_id);
    if (!same) return { kind: "compare" as const, label: `Compare price · usual: ${vendorName.get(m.vendor_id!) ?? "another vendor"}`, cls: "pill-accent", on: price != null };
    if (price != null && m.last_price !== price) return { kind: "update" as const, label: m.last_price != null ? `Price ${money(m.last_price)} → ${money(price)}` : "Add price", cls: "pill-warn", on: true };
    return { kind: "same" as const, label: "Already in catalog", cls: "", on: false };
  }

  const included = (doc: Doc, r: Row) => picked[r.uid] ?? status(doc, r).on;
  const edit = (docId: string, uidv: string, patch: Partial<Row>) => setDocs((d) => d.map((x) => (x.id === docId ? { ...x, rows: x.rows.map((r) => (r.uid === uidv ? { ...r, ...patch } : r)) } : x)));
  const total = docs.reduce((s, d) => s + d.rows.filter((r) => r.name.trim() && included(d, r)).length, 0);

  function submit() {
    setError(null);
    const payload = docs
      .filter((d) => d.status === "done")
      .map((d) => {
        const choiceId = d.vendorChoice.startsWith("id:") ? d.vendorChoice.slice(3) : null;
        return {
          kind: d.kind,
          vendor: { id: choiceId, name: d.vendorChoice === "new" ? d.detected : null },
          items: d.rows
            .filter((r) => r.name.trim() && included(d, r))
            .map((r) => ({ name: r.name.trim(), unit: r.unit.trim() || "each", price: r.price.trim() === "" ? null : Number(r.price) })),
        };
      })
      .filter((d) => d.items.length);
    if (payload.some((d) => d.items.some((i) => i.price != null && !(i.price >= 0)))) return setError("Prices should be dollar amounts, like 24.50.");
    start(async () => {
      const res = await importCatalog({ docs: payload });
      if (!res.ok) return setError(res.error ?? "Couldn't save the import.");
      setResult(res);
      setDocs([]);
      toast("Catalog updated");
    });
  }

  if (result) {
    return (
      <section className="card card-pad stack" role="status" style={{ gap: 10 }}>
        <h2>Done</h2>
        <p className="small">
          {result.created} new item{result.created === 1 ? "" : "s"} added
          {result.updated ? `, ${result.updated} price${result.updated === 1 ? "" : "s"} updated` : ""}
          {result.compared ? `, ${result.compared} price${result.compared === 1 ? "" : "s"} saved for comparing vendors` : ""}
          {result.vendorsCreated ? `, ${result.vendorsCreated} new vendor${result.vendorsCreated === 1 ? "" : "s"}` : ""}.
        </p>
        <p className="small muted">Next: add each vendor's order email, order days and cutoff so purchasing can send orders, then set up restock spots.</p>
        <div className="row wrap" style={{ gap: 8 }}>
          <Link className="btn btn-primary" href="/settings">Set up vendors</Link>
          <Link className="btn" href="/settings/catalog">View catalog</Link>
          <Link className="btn" href="/settings/locations">Restock spots</Link>
          <button className="btn btn-ghost" onClick={() => setResult(null)}>Import more</button>
        </div>
      </section>
    );
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card card-pad stack" style={{ gap: 10 }}>
        <h2>Build your catalog from what you already have</h2>
        <p className="small muted">
          Upload your vendors' order guides or a few recent invoices: photos, PDFs, or CSV exports. The app reads the vendor, products, units and prices, and you check them before anything is saved. The more vendors you upload, the better it can pick the cheaper one later.
        </p>
        <div>
          <input id="import-files" className="sr-only" type="file" multiple accept="image/*,application/pdf,.pdf,.csv,.tsv,.txt" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          <label htmlFor="import-files" className="btn btn-primary" aria-disabled={reading}>{reading ? "Reading…" : docs.length ? "Add more files" : "Choose files"}</label>
        </div>
        <p className="small muted">Up to 12 files at a time, 3 MB each for PDFs. Long guides work best a few pages at a time.</p>
      </section>

      {docs.map((d) => (
        <section key={d.id} className="card" aria-label={d.filename}>
          <div className="card-head">
            <div className="stack" style={{ gap: 2, minWidth: 0 }}>
              <h2 style={{ overflowWrap: "anywhere" }}>{d.filename}</h2>
              <span className="small muted">
                {d.status === "reading" ? "Reading…" : d.status === "error" ? d.error : `${d.rows.length} product${d.rows.length === 1 ? "" : "s"} found · ${d.kind === "invoice" ? "invoice" : d.kind === "order_guide" ? "order guide" : "price list"}`}
              </span>
            </div>
            {d.status === "done" && (
              <label className="field" style={{ minWidth: 220 }}>
                Vendor
                <select value={d.vendorChoice} onChange={(e) => setDocs((all) => all.map((x) => (x.id === d.id ? { ...x, vendorChoice: e.target.value } : x)))}>
                  {d.detected && canCreateVendors && !vendors.some((v) => normName(v.name) === normName(d.detected!)) && <option value="new">Add “{d.detected}” as a new vendor</option>}
                  {vendors.map((v) => <option key={v.id} value={`id:${v.id}`}>{v.name}</option>)}
                  <option value="none">No vendor</option>
                </select>
              </label>
            )}
            <button className="btn btn-ghost btn-sm" onClick={() => setDocs((all) => all.filter((x) => x.id !== d.id))}>Remove</button>
          </div>
          {d.status === "done" && (d.notes || d.capped) && (
            <div className="warn small" style={{ margin: "0 18px 12px" }}>
              {d.notes && <p>{d.notes}</p>}
              {d.capped && <p>This file had more than 400 products, so only the first 400 are here. Upload the rest separately.</p>}
            </div>
          )}
          {d.status === "done" && d.rows.length > 0 && (
            <ul className="lines">
              {d.rows.map((r) => {
                const st = status(d, r);
                const on = included(d, r);
                return (
                  <li key={r.uid} style={{ flexWrap: "wrap", gap: 8, opacity: on ? 1 : 0.6 }}>
                    <input type="checkbox" aria-label={`Include ${r.name}`} checked={on} onChange={(e) => setPicked((p) => ({ ...p, [r.uid]: e.target.checked }))} style={{ width: 20, height: 20, flex: "none" }} />
                    <input aria-label="Name" value={r.name} onChange={(e) => edit(d.id, r.uid, { name: e.target.value })} style={{ flex: "3 1 220px" }} />
                    <input aria-label="Unit" value={r.unit} onChange={(e) => edit(d.id, r.uid, { unit: e.target.value })} style={{ flex: "1 1 70px", maxWidth: 110 }} />
                    <input aria-label="Price" inputMode="decimal" value={r.price} onChange={(e) => edit(d.id, r.uid, { price: e.target.value })} placeholder="No price" style={{ flex: "1 1 80px", maxWidth: 110 }} />
                    <span className={`pill ${st.cls}`}>{st.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}

      {docs.some((d) => d.status === "done") && (
        <div className="card card-pad row between wrap" style={{ gap: 12, position: "sticky", bottom: 12 }}>
          <span className="small">{total} product{total === 1 ? "" : "s"} will be added or updated.{!canCreateVendors && " Only purchasing can add new vendors."}</span>
          <button className="btn btn-primary" onClick={submit} disabled={saving || reading || total === 0}>{saving ? "Saving…" : `Add ${total} to catalog`}</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
