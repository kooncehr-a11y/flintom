"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/format";
import { useToast } from "../toast";
import { SearchIcon } from "../icons";
import type { SourcingOption } from "@/lib/sourcing";
import { watchProduct } from "./watch-actions";

const parse = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[$,]/g, "")));

/** Search the web for any product, then pin it to the watchlist. */
export function WatchSearch() {
  const [q, setQ] = useState("");
  const [searched, setSearched] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [options, setOptions] = useState<SourcingOption[]>([]);
  const [summary, setSummary] = useState("");
  const [pay, setPay] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  async function search(query: string, force = false) {
    setError(null);
    setState("loading");
    try {
      const res = await fetch("/api/find-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: query, qty: 1, unit: null, force }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't search right now.");
      if (data.pending) return setTimeout(() => search(query, false), 5000);
      setOptions(data.options);
      setSummary(data.summary);
      setSearched(query);
      setState("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't search right now.");
      setState("idle");
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const query = q.trim();
    if (query) search(query);
  }

  function watch() {
    setError(null);
    const p = parse(pay);
    const t = parse(target);
    if ([p, t].some((x) => x != null && (!Number.isFinite(x) || x < 0))) return setError("Enter dollar amounts, or leave them blank.");
    start(async () => {
      const res = await watchProduct({ query: searched, pay_price: p, target_price: t });
      if ("error" in res && res.error) return setError(res.error);
      toast(`Watching ${searched}`);
      setQ(""); setSearched(""); setOptions([]); setSummary(""); setPay(""); setTarget(""); setState("idle");
      router.refresh();
    });
  }

  const cheapest = options[0];
  return (
    <div className="stack" style={{ gap: 12 }}>
      <form className="row wrap" style={{ gap: 8 }} onSubmit={submit}>
        <input
          style={{ flex: "1 1 260px", minWidth: 0 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Any product, e.g. bleach 1 gal, Pacific barista almond milk"
          aria-label="Product to look up"
          maxLength={200}
        />
        <button className="btn btn-primary" type="submit" disabled={state === "loading" || !q.trim()}>
          <SearchIcon size={18} />{state === "loading" ? "Searching…" : "Search the web"}
        </button>
      </form>
      {state === "loading" && <p className="small muted" role="status">Looking for suppliers and prices. This usually takes under a minute.</p>}
      {error && <p className="small error-text" role="alert">{error}</p>}

      {state === "done" && (
        <div className="stack" style={{ gap: 10 }}>
          {summary && <p className="small muted">{summary}</p>}
          {options.length === 0 ? (
            <p className="small">No priced options found. Try a more specific name, such as the brand and size.</p>
          ) : (
            <>
              <ul className="lines card" style={{ margin: 0 }}>
                {options.map((o) => (
                  <li key={o.url} style={{ alignItems: "flex-start" }}>
                    <div className="stack" style={{ gap: 3, minWidth: 0, flex: 1 }}>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <strong>{money(o.unit_price)} / {o.unit_label}</strong>
                        {o === cheapest && <span className="pill pill-good">Lowest per {o.unit_label}</span>}
                      </div>
                      <span className="small">{o.title}</span>
                      <span className="small muted">
                        {o.seller} · {money(o.pack_price)} for {o.units_per_pack}
                        {o.shipping ? ` · ${o.shipping}` : ""}{o.delivery ? ` · ${o.delivery}` : ""}
                      </span>
                      {o.notes && <span className="small muted">{o.notes}</span>}
                      <a className="small" href={o.url} target="_blank" rel="noopener noreferrer">View listing</a>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="auto-form" style={{ border: "1px solid var(--line-soft)", borderRadius: 10 }}>
                <label className="field">
                  What you pay now ($ per {cheapest?.unit_label ?? "unit"}, optional)
                  <input inputMode="decimal" value={pay} onChange={(e) => setPay(e.target.value)} placeholder="Skip if unsure" />
                </label>
                <label className="field">
                  Flag it when it drops below ($ per {cheapest?.unit_label ?? "unit"}, optional)
                  <input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Any drop since the last check" />
                </label>
                <p className="small muted">Prices come from web pages and can be old or for a different size. Check the listing before ordering. Nothing is bought automatically.</p>
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-primary" onClick={watch} disabled={saving}>{saving ? "Saving…" : "Watch this product"}</button>
                  <button className="btn btn-ghost" onClick={() => search(searched, true)} disabled={saving}>Search again</button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
