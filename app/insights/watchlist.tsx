"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/format";
import { useToast } from "../toast";
import { recheckAllWatches, recheckWatch, stopWatching } from "./watch-actions";

export type WatchRow = {
  id: string;
  query: string;
  payPrice: number | null;
  targetPrice: number | null;
  status: "searching" | "ready" | "failed";
  lastCheckedAt: string | null;
  best: { price: number; unit: string; seller: string | null; url: string | null } | null;
  history: number[]; // oldest to newest
};

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 72 + 2},${20 - ((v - min) / span) * 16}`).join(" ");
  return (
    <svg width="76" height="24" viewBox="0 0 76 24" role="img" aria-label={`Last ${values.length} checks: ${values.map((v) => money(v)).join(", ")}`}>
      <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const ago = (iso: string | null) => {
  if (!iso) return "not checked yet";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 2) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};

export function Watchlist({ rows, canEdit }: { rows: WatchRow[]; canEdit: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  function run(id: string, fn: () => Promise<{ error?: string } | { ok: true }>, done: string) {
    setBusy(id);
    start(async () => {
      const res = await fn();
      setBusy(null);
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast(done);
      router.refresh();
    });
  }

  if (!rows.length) return <p className="small muted">Nothing on the watchlist yet. Search a product above and press Watch.</p>;

  const anySearching = rows.some((r) => r.status === "searching");
  return (
    <div className="stack" style={{ gap: 10 }}>
      {canEdit && (
        <div className="row between wrap" style={{ gap: 8 }}>
          <span className="small muted">{rows.length} product{rows.length === 1 ? "" : "s"} watched. Checks use web search, so each product re-checks at most once an hour.</span>
          <button
            className="btn btn-sm"
            disabled={pending || anySearching}
            onClick={() => {
              setBusy("all");
              start(async () => {
                const res = await recheckAllWatches();
                setBusy(null);
                if ("error" in res && res.error) return toast(res.error, { kind: "error" });
                toast(`Re-checking ${"count" in res ? res.count : ""} products in the background. Refresh in a minute or two.`);
                setTimeout(() => router.refresh(), 4000);
              });
            }}
          >
            {anySearching ? "Checking…" : busy === "all" ? "Starting…" : "Re-check all"}
          </button>
        </div>
      )}
      <ul className="lines">
        {rows.map((w) => {
          const best = w.best;
          const prev = w.history.length >= 2 ? w.history[w.history.length - 2] : null;
          const change = best && prev && prev > 0 ? (best.price - prev) / prev : null;
          const belowTarget = best && w.targetPrice != null && best.price <= w.targetPrice;
          const saving = best && w.payPrice && w.payPrice > 0 ? (w.payPrice - best.price) / w.payPrice : null;
          const stale = w.status === "searching" && w.lastCheckedAt && Date.now() - new Date(w.lastCheckedAt).getTime() > 10 * 60_000;
          return (
            <li key={w.id} style={{ alignItems: "flex-start", gap: 12 }}>
              <div className="line-main">
                <span className="line-title">{w.query}</span>
                <span className="small muted">
                  {best ? (
                    <>
                      Lowest found {money(best.price)} / {best.unit}{best.seller ? ` at ${best.seller}` : ""}
                      {best.url && <> · <a href={best.url} target="_blank" rel="noopener noreferrer">listing</a></>}
                    </>
                  ) : w.status === "failed" ? "The last check failed." : w.status === "searching" && !stale ? "Checking…" : "No priced options found yet."}
                  {w.payPrice != null && <> · You pay {money(w.payPrice)}</>}
                  {w.targetPrice != null && <> · Flag below {money(w.targetPrice)}</>}
                  {" · "}Checked {ago(w.lastCheckedAt)}
                </span>
              </div>
              <div className="row wrap" style={{ gap: 8, flex: "none", justifyContent: "flex-end" }}>
                <Spark values={w.history.slice(-8)} />
                {belowTarget ? (
                  <span className="pill pill-good">Below your price</span>
                ) : saving != null && saving > 0.05 ? (
                  <span className="pill pill-good">Save {Math.round(saving * 100)}%</span>
                ) : change != null && Math.abs(change) >= 0.01 ? (
                  <span className={`pill ${change < 0 ? "pill-good" : "pill-warn"}`}>{change < 0 ? "▼" : "▲"} {Math.abs(Math.round(change * 100))}% since last check</span>
                ) : best ? (
                  <span className="pill">No change</span>
                ) : null}
                {canEdit && (
                  <>
                    <button className="btn btn-sm" disabled={pending || w.status === "searching"} onClick={() => run(w.id, () => recheckWatch(w.id), "Checked.")}>
                      {busy === w.id ? "Checking…" : "Re-check"}
                    </button>
                    <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => run(w.id, () => stopWatching(w.id), "Removed from the watchlist.")}>Stop</button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
