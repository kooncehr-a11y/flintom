"use client";

import { useMemo, useState, useTransition } from "react";
import { saveItem } from "../../actions";
import { useToast } from "../../toast";
import { money } from "@/lib/format";
import { SearchIcon } from "../../icons";

type Item = { id: string; name: string; unit: string; vendor_id: string | null; last_price: number | null };
type Vendor = { id: string; name: string };

export function CatalogEditor({ items, vendors }: { items: Item[]; vendors: Vendor[] }) {
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const shown = useMemo(() => {
    const t = q.toLowerCase().trim();
    return t ? items.filter((i) => i.name.toLowerCase().includes(t)) : items;
  }, [q, items]);
  const vendorName = new Map(vendors.map((v) => [v.id, v.name]));

  return (
    <div className="stack">
      <div className="row wrap" style={{ gap: 8 }}>
        <div style={{ position: "relative", flex: "1 1 240px" }}>
          <span style={{ position: "absolute", left: 12, top: 12, color: "var(--muted)" }}><SearchIcon size={18} /></span>
          <input aria-label="Search the catalog" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length} items…`} style={{ paddingLeft: 38 }} />
        </div>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>Add item</button>
      </div>
      <div className="card">
        <ul className="lines">
          {editing === "new" && <ItemForm vendors={vendors} onDone={() => setEditing(null)} />}
          {shown.map((i) =>
            editing === i.id ? (
              <ItemForm key={i.id} item={i} vendors={vendors} onDone={() => setEditing(null)} />
            ) : (
              <li key={i.id}>
                <div className="line-main">
                  <span className="line-title">{i.name}</span>
                  <span className="small muted">{i.unit} · {i.vendor_id ? vendorName.get(i.vendor_id) : "No vendor"} · {i.last_price != null ? money(i.last_price) : "No price"}</span>
                </div>
                <button className="btn btn-sm" onClick={() => setEditing(i.id)}>Edit</button>
              </li>
            ),
          )}
          {shown.length === 0 && <li className="muted small">No items match.</li>}
        </ul>
      </div>
    </div>
  );
}

function ItemForm({ item, vendors, onDone }: { item?: Item; vendors: Vendor[]; onDone: () => void }) {
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState(item?.unit ?? "each");
  const [vendorId, setVendorId] = useState(item?.vendor_id ?? "");
  const [price, setPrice] = useState(item?.last_price?.toString() ?? "");
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <li style={{ flexDirection: "column", alignItems: "stretch", background: "var(--accent-soft)" }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <label className="field" style={{ flex: "2 1 200px" }}>Name<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <label className="field" style={{ flex: "1 1 100px" }}>Unit<input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="case, box, jug" /></label>
        <label className="field" style={{ flex: "1 1 160px" }}>
          Vendor
          <select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">None yet</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className="field" style={{ flex: "1 1 100px" }}>Price<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button
          className="btn btn-primary"
          disabled={pending || !name.trim()}
          onClick={() =>
            start(async () => {
              const p = price.trim() === "" ? null : Number(price);
              if (p != null && !(p >= 0)) return toast("Price should be a dollar amount", { kind: "error" });
              const res = await saveItem({ id: item?.id, name, unit, vendor_id: vendorId || null, last_price: p });
              if ("error" in res && res.error) return toast(res.error, { kind: "error" });
              toast(item ? `${name} saved` : `${name} added`);
              onDone();
            })
          }
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <button className="btn btn-ghost" onClick={onDone}>Cancel</button>
      </div>
    </li>
  );
}
