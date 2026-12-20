"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addShelfTest, deleteShelfTest, runShelfTests } from "./actions";
import { photoStrips, shrinkPhoto } from "../../new/photo";
import { useToast } from "../../toast";
import type { TestResult } from "@/lib/shelf-score";

export type TestRow = {
  id: string;
  name: string;
  expected: { name: string; missing: number }[];
  last_result: (TestResult & { layout?: string }) | null;
  last_score: number | null;
  last_run_at: string | null;
};

/** "Poppi, 4" per line → [{ name: "Poppi", missing: 4 }] */
function parseExpected(text: string) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/^(.*?)[,:\-–\s]+(\d+)\s*$/);
      return m ? { name: m[1].trim(), missing: Number(m[2]) } : null;
    })
    .filter((x): x is { name: string; missing: number } => !!x && !!x.name);
}

export function TestBench({ tests }: { tests: TestRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [running, startRun] = useTransition();
  const [saving, startSave] = useTransition();
  const [name, setName] = useState("");
  const [answer, setAnswer] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const ran = tests.filter((t) => t.last_score != null);
  const avg = ran.length ? ran.reduce((s, t) => s + (t.last_score ?? 0), 0) / ran.length : null;

  function add() {
    if (!file) return;
    const expected = parseExpected(answer);
    startSave(async () => {
      const { base64 } = await shrinkPhoto(file, 1400);
      const strips = await photoStrips(file);
      const res = await addShelfTest({ name, image: base64, strips, expected });
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast(`Added “${name}”`);
      setName("");
      setAnswer("");
      setFile(null);
      router.refresh();
    });
  }

  function runAll() {
    startRun(async () => {
      const res = await runShelfTests();
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      if ("ran" in res) toast(`Ran ${res.ran} test${res.ran === 1 ? "" : "s"}: ${Math.round((res.average ?? 0) * 100)}% of lines exactly right${res.failed ? ` · ${res.failed} failed to run` : ""}`);
      router.refresh();
    });
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card-head">
          <div className="stack" style={{ gap: 2 }}>
            <h2>{avg == null ? "No runs yet" : `${Math.round(avg * 100)}% of lines exactly right`}</h2>
            <span className="small muted">{tests.length} test photo{tests.length === 1 ? "" : "s"}</span>
          </div>
          <button className="btn btn-primary" disabled={running || !tests.length} onClick={runAll}>
            {running ? "Running… (1–3 min)" : "Run all tests"}
          </button>
        </div>
        {tests.length === 0 ? (
          <p className="card-pad muted">Add a photo below with what's actually missing in it.</p>
        ) : (
          <ul className="lines">
            {tests.map((t) => {
              const r = t.last_result;
              return (
                <li key={t.id} style={{ alignItems: "flex-start" }}>
                  <div className="line-main">
                    <span className="line-title">
                      {t.name}
                      {t.last_score != null && (
                        <span className={`pill ${t.last_score === 1 ? "pill-good" : t.last_score >= 0.5 ? "pill-warn" : "pill-bad"}`} style={{ marginLeft: 8 }}>
                          {r ? `${r.hits} of ${r.total} right · ${r.unitsOff} units off` : ""}
                        </span>
                      )}
                    </span>
                    {r ? (
                      <div className="stack small" style={{ gap: 2 }}>
                        {r.lines.map((l) => (
                          <span key={l.name} style={{ color: l.expected === l.got ? "var(--good)" : "var(--bad)" }}>
                            {l.expected === l.got ? "✓" : "✗"} {l.name}: should order {l.expected}, ordered {l.got}
                            {l.matched && l.matched.toLowerCase() !== l.name.toLowerCase() ? ` (read as “${l.matched}”)` : ""}
                          </span>
                        ))}
                        {r.extras.map((x) => (
                          <span key={x.label} style={{ color: "var(--bad)" }}>✗ Ordered {x.missing} {x.label}, not actually missing</span>
                        ))}
                      </div>
                    ) : (
                      <span className="small muted">Missing: {t.expected.map((e) => `${e.name} ${e.missing}`).join(", ") || "nothing"}</span>
                    )}
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={async () => { await deleteShelfTest(t.id); router.refresh(); }}>Remove</button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card card-pad stack">
        <h2>Add a test photo</h2>
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Grab-and-go cooler, Sunday AM" />
        </label>
        <label className="field">
          Photo
          <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="field">
          What's actually missing, one per line
          <textarea rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={"Poppi strawberry lemon, 4\nGranola parfait, 1"} />
          <span className="small muted">Only list what should be ordered. Anything else it orders counts as a mistake.</span>
        </label>
        <button className="btn btn-primary" disabled={saving || !name.trim() || !file} onClick={add}>
          {saving ? "Saving…" : "Add test"}
        </button>
      </section>
    </div>
  );
}
