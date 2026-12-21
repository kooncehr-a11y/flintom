"use client";

import { useEffect, useState, useTransition } from "react";
import { adoptSourcingOption } from "../actions";
import { money } from "@/lib/format";
import { useToast } from "../toast";
import { SearchIcon } from "../icons";
import type { SourcingOption } from "@/lib/sourcing";

type Initial = { status: string; summary: string; options: SourcingOption[]; searched_at: string } | null;

export function FindOptions({ description, qty, unit, lineIds, initial }: { description: string; qty: number; unit: string | null; lineIds: string[]; initial?: Initial }) {
  const ready = initial?.status === "ready";
  const searchingInBackground = initial?.status === "searching" && Date.now() - new Date(initial.searched_at).getTime() < 3 * 60_000;
  const [state, setState] = useState<"idle" | "loading" | "done">(ready ? "done" : searchingInBackground ? "loading" : "idle");
  const [options, setOptions] = useState<SourcingOption[]>(ready ? initial!.options : []);
  const [summary, setSummary] = useState(ready ? initial!.summary : "");
  const [searchedAt, setSearchedAt] = useState<string | null>(ready ? initial!.searched_at : null);
  const [error, setError] = useState<string | null>(null);
  const [itemName, setItemName] = useState(description);
  const [open, setOpen] = useState(false);
  const [saving, start] = useTransition();
  const toast = useToast();

  // If the background search is still running, check back for its result.
  useEffect(() => {
    if (!searchingInBackground) return;
    const id = setTimeout(() => search(false), 4000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function search(force = false) {
    setError(null);
    setState("loading");
    try {
      const res = await fetch("/api/find-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description, qty, unit, force }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't find options.");
      if (data.pending) {
        setTimeout(() => search(false), 5000);
        return;
      }
      setOptions(data.options);
      setSummary(data.summary);
      setSearchedAt(data.searched_at);
      setState("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't find options.");
      setState("idle");
    }
  }

  function adopt(o: SourcingOption) {
    setError(null);
    start(async () => {
      const res = await adoptSourcingOption({
        line_ids: lineIds,
        item_name: itemName.trim() || description,
        unit_label: o.unit_label,
        unit_price: o.unit_price,
        seller: o.seller,
        url: o.url,
      });
      if ("error" in res && res.error) return setError(res.error);
      toast(`Added ${itemName.trim() || description} from ${o.seller} to your catalog`);
    });
  }

  if (state === "idle") {
    return (
      <div className="stack" style={{ gap: 6 }}>
        <button className="btn" onClick={() => search(false)}><SearchIcon size={18} />Find options</button>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    );
  }
  if (state === "loading") return <p className="small muted" role="status">Searching suppliers… this usually takes under a minute.</p>;

  const cheapest = options[0]?.unit_price;
  if (!open) {
    return (
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="small muted">
          {options.length
            ? `${options.length} option${options.length === 1 ? "" : "s"} found · lowest ${money(options[0].unit_price)} / ${options[0].unit_label} at ${options[0].seller}`
            : "No priced options found."}
        </span>
        <button className="btn btn-sm" onClick={() => setOpen(true)}>{options.length ? "Compare options" : "See details"}</button>
      </div>
    );
  }
  return (
    <div className="stack" style={{ gap: 10 }}>
      {ready && searchedAt === initial?.searched_at && <span className="pill pill-accent" style={{ alignSelf: "flex-start" }}>Found automatically when this was requested</span>}
      {summary && <p className="small muted">{summary}</p>}
      {options.length === 0 && <p className="small">No priced options found. Try a more specific name.</p>}
      {options.length > 0 && (
        <label className="field">
          Save in catalog as
          <input value={itemName} onChange={(e) => setItemName(e.target.value)} maxLength={200} />
        </label>
      )}
      <ul className="lines card" style={{ margin: 0 }}>
        {options.map((o) => (
          <li key={o.url} style={{ alignItems: "flex-start" }}>
            <div className="stack" style={{ gap: 3, minWidth: 0, flex: 1 }}>
              <div className="row wrap" style={{ gap: 6 }}>
                <strong>{money(o.unit_price)} / {o.unit_label}</strong>
                {o.unit_price === cheapest && <span className="pill pill-good">Cheapest per {o.unit_label}</span>}
              </div>
              <span className="small">{o.title}</span>
              <span className="small muted">
                {o.seller} · {money(o.pack_price)} for {o.units_per_pack}
                {o.shipping ? ` · ${o.shipping}` : ""}{o.delivery ? ` · ${o.delivery}` : ""}
              </span>
              {o.notes && <span className="small muted">{o.notes}</span>}
              <span className="small">
                Est. for {qty}: <strong>{money(o.unit_price * qty)}</strong> ·{" "}
                <a href={o.url} target="_blank" rel="noopener noreferrer">View listing</a>
              </span>
            </div>
            <button className="btn btn-primary" disabled={saving} onClick={() => adopt(o)}>Use this</button>
          </li>
        ))}
      </ul>
      <p className="small muted">
        Prices are from the web{searchedAt ? ` as of ${new Date(searchedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""} and can change. Check the listing before ordering. Nothing is bought automatically.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn" onClick={() => search(true)}>Search again</button>
        <button className="btn btn-ghost" onClick={() => setOpen(false)}>Hide options</button>
      </div>
    </div>
  );
}
