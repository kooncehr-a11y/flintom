import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";
import { queryKey } from "@/lib/sourcing";
import type { SourcingOption } from "@/lib/sourcing";
import { PriceCheckButton } from "./price-check";
import { WatchSearch } from "./watch-search";
import { Watchlist, type WatchRow } from "./watchlist";
import { canPurchase } from "@/lib/supabase/server";

export const maxDuration = 300;

type Bar = { label: string; value: number; note?: string; limit?: number | null };

function Bars({ rows, empty }: { rows: Bar[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.limit ?? 0)));
  if (!rows.length) return <p className="small muted">{empty}</p>;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.map((r) => {
        const over = r.limit != null && r.value > r.limit;
        return (
          <div key={r.label} className="stack" style={{ gap: 4 }} title={`${r.label}: ${money(r.value)}${r.limit != null ? ` of ${money(r.limit)} budget` : ""}`}>
            <div className="row between small">
              <span>{r.label}</span>
              <span className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                {money(r.value)}{r.limit != null ? ` of ${money(r.limit)}` : ""}{r.note ? ` · ${r.note}` : ""}
              </span>
            </div>
            <div style={{ position: "relative", height: 10, background: "var(--line-soft)", borderRadius: 0 }}>
              <div style={{ width: `${(r.value / max) * 100}%`, height: "100%", background: over ? "var(--bad)" : "var(--accent)", borderRadius: 0 }} />
              {r.limit != null && <div aria-hidden="true" style={{ position: "absolute", top: -3, bottom: -3, left: `calc(${(r.limit / max) * 100}% - 1px)`, width: 2, background: "var(--ink-2)" }} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default async function InsightsPage() {
  const { supabase, user, profile } = await requireUser();
  if (profile.role === "staff") redirect("/new");

  const now = new Date();
  const start6 = new Date(now.getFullYear(), now.getMonth() - 5, 1);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [{ data: lines }, { data: departments }, { data: invoices }, { data: prices }, { data: items }, { count }] = await Promise.all([
    supabase
      .from("requisition_lines")
      .select("item_id, description, qty, est_unit_price, items(vendors(name)), requisitions!inner(status, decided_at, auto_approved, source, departments(name))")
      .eq("requisitions.status", "approved")
      .gte("requisitions.decided_at", start6.toISOString()),
    supabase.from("departments").select("name, monthly_budget").order("name"),
    supabase.from("invoices").select("status, flags, total, created_at"),
    supabase.from("item_prices").select("item_id, price, source, seller, observed_at").order("observed_at", { ascending: false }).limit(1000),
    supabase.from("items").select("id, name, unit, last_price"),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);

  type L = { item_id: string | null; description: string; qty: number; est_unit_price: number | null; items: { vendors: { name: string } | null } | null; requisitions: { decided_at: string; auto_approved: boolean; source: string; departments: { name: string } | null } };
  const rows = (lines ?? []) as unknown as L[];
  const amt = (l: L) => Number(l.qty) * Number(l.est_unit_price ?? 0);

  // Spend by month (last 6)
  const months = [...Array(6)].map((_, i) => new Date(now.getFullYear(), now.getMonth() - 5 + i, 1));
  const byMonth = months.map((m) => {
    const next = new Date(m.getFullYear(), m.getMonth() + 1, 1);
    const v = rows.filter((l) => { const d = new Date(l.requisitions.decided_at); return d >= m && d < next; }).reduce((s, l) => s + amt(l), 0);
    return { label: m.toLocaleDateString("en-US", { month: "short" }), value: v };
  });
  const thisMonth = rows.filter((l) => new Date(l.requisitions.decided_at) >= monthStart);
  const monthTotal = thisMonth.reduce((s, l) => s + amt(l), 0);

  const sumBy = (list: L[], key: (l: L) => string) => {
    const m = new Map<string, number>();
    for (const l of list) m.set(key(l), (m.get(key(l)) ?? 0) + amt(l));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const budgets = new Map((departments ?? []).map((d) => [d.name, d.monthly_budget == null ? null : Number(d.monthly_budget)]));
  const byDept: Bar[] = sumBy(thisMonth.filter((l) => l.requisitions.departments), (l) => l.requisitions.departments!.name).map(([label, value]) => ({ label, value, limit: budgets.get(label) ?? null }));
  const byVendor: Bar[] = sumBy(thisMonth, (l) => l.items?.vendors?.name ?? "No vendor yet").slice(0, 6).map(([label, value]) => ({ label, value }));
  const topItems: Bar[] = sumBy(rows.filter((l) => new Date(l.requisitions.decided_at) >= new Date(now.getTime() - 90 * 864e5)), (l) => l.description).slice(0, 6).map(([label, value]) => ({ label, value }));

  // Automation stats this month
  const reqIds = new Set<string>();
  const autoCount = thisMonth.filter((l) => l.requisitions.auto_approved || l.requisitions.source === "restock").length;

  // Invoice catches
  const flags = (invoices ?? []).flatMap((i) => (i.flags as { kind: string; message: string }[]) ?? []);
  const priceUps = flags.filter((f) => f.kind === "price_up").length;
  const overbills = flags.filter((f) => f.kind === "over_received" || f.kind === "over_ordered" || f.kind === "not_on_order").length;

  // Price changes: latest vs previous recorded price per item
  const hist = new Map<string, { price: number; source: string; at: string }[]>();
  for (const p of prices ?? []) {
    const h = hist.get(p.item_id) ?? [];
    if (h.length < 2) h.push({ price: Number(p.price), source: p.source, at: p.observed_at });
    hist.set(p.item_id, h);
  }
  const itemName = new Map((items ?? []).map((i) => [i.id, i]));
  const changes = [...hist.entries()]
    .filter(([, h]) => h.length === 2 && h[1]!.price > 0 && h[0]!.price !== h[1]!.price)
    .map(([id, h]) => ({ name: itemName.get(id)?.name ?? "Item", from: h[1]!.price, to: h[0]!.price, pct: (h[0]!.price - h[1]!.price) / h[1]!.price }))
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, 6);

  // Price watch: latest web check per catalog item
  const keys = (items ?? []).map((i) => queryKey(`${i.name} (${i.unit})`));
  const { data: watch } = keys.length
    ? await supabase.from("sourcing_results").select("query_key, options, searched_at, status").in("query_key", keys)
    : { data: [] as { query_key: string; options: SourcingOption[]; searched_at: string; status: string }[] };
  const watchRows = (items ?? [])
    .map((i) => {
      const w = (watch ?? []).find((r) => r.query_key === queryKey(`${i.name} (${i.unit})`));
      if (!w || w.status !== "ready") return null;
      const best = ((w.options ?? []) as SourcingOption[])[0];
      if (!best || i.last_price == null) return null;
      const sameUnit = best.unit_label.toLowerCase().replace(/s$/, "") === i.unit.toLowerCase().replace(/s$/, "");
      const saving = sameUnit ? (Number(i.last_price) - best.unit_price) / Number(i.last_price) : null;
      return { id: i.id, name: i.name, unit: i.unit, ours: Number(i.last_price), best, saving, at: w.searched_at };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => (b.saving ?? -1) - (a.saving ?? -1));
  const searching = (watch ?? []).some((w) => w.status === "searching");

  const [{ data: watches }, { data: checks }] = await Promise.all([
    supabase.from("price_watch").select("id, query, pay_price, target_price, status, last_checked_at").order("created_at", { ascending: false }),
    supabase.from("price_watch_checks").select("watch_id, checked_at, best_price, unit_label, seller, url").order("checked_at", { ascending: false }).limit(400),
  ]);
  const checksBy = new Map<string, NonNullable<typeof checks>>();
  for (const c of checks ?? []) {
    const l = checksBy.get(c.watch_id) ?? [];
    l.push(c);
    checksBy.set(c.watch_id, l);
  }
  const watchlist: WatchRow[] = (watches ?? []).map((w) => {
    const cs = checksBy.get(w.id) ?? [];
    const latest = cs[0];
    return {
      id: w.id,
      query: w.query,
      payPrice: w.pay_price == null ? null : Number(w.pay_price),
      targetPrice: w.target_price == null ? null : Number(w.target_price),
      status: w.status as WatchRow["status"],
      lastCheckedAt: w.last_checked_at,
      best: latest && latest.best_price != null ? { price: Number(latest.best_price), unit: latest.unit_label ?? "unit", seller: latest.seller, url: latest.url } : null,
      history: cs.filter((c) => c.best_price != null).map((c) => Number(c.best_price)).reverse(),
    };
  });
  const canWatch = canPurchase(profile.role);

  // What photo reading costs Flintom. Shown only to the app's owner (FLINTOM_OWNER_EMAILS), never to customers.
  const owners = (process.env.FLINTOM_OWNER_EMAILS ?? "kooncehr@gmail.com").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const isOwner = !!user.email && owners.includes(user.email.toLowerCase());
  const aiFrom = monthStart.toISOString();
  const { data: usage } = isOwner
    ? await supabase.from("ai_usage").select("kind, cost_usd, created_at").gte("created_at", aiFrom).limit(20000)
    : { data: null };
  const aiKinds: Record<string, string> = { restock: "Shelf photos", rec_sheet: "Rec sheets", receiving: "Packing slips and invoices", import: "Imports", sourcing: "Supplier and price searches", photo_test: "Photo tests" };
  const aiByKind = new Map<string, { calls: number; cost: number }>();
  for (const u of usage ?? []) {
    const k = aiByKind.get(u.kind) ?? { calls: 0, cost: 0 };
    k.calls++;
    k.cost += Number(u.cost_usd);
    aiByKind.set(u.kind, k);
  }
  const aiTotal = [...aiByKind.values()].reduce((s, k) => s + k.cost, 0);
  void reqIds;

  return (
    <>
      <Nav current="/insights" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell">
        <div className="page-head">
                    <h1>{money(monthTotal)} approved this month</h1>
          <p className="small muted">Estimated from approved requests at catalog prices. Invoices may differ.</p>
        </div>

        <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
          {[
            { k: "Items approved automatically", v: `${autoCount} of ${thisMonth.length}`, sub: "this month, no manager step" },
            { k: "Price increases caught", v: String(priceUps), sub: "on checked invoices" },
            { k: "Billing problems caught", v: String(overbills), sub: "over-billed or not ordered" },
            { k: "Cheaper options found", v: String(watchRows.filter((w) => (w.saving ?? 0) > 0.05).length), sub: "from the latest price check" },
          ].map((t) => (
            <div key={t.k} className="card card-pad stack" style={{ gap: 2 }}>
              <span className="small muted">{t.k}</span>
              <strong style={{ fontSize: 34, fontWeight: 600, letterSpacing: "-.03em", lineHeight: 1.1 }}>{t.v}</strong>
              <span className="small muted">{t.sub}</span>
            </div>
          ))}
        </div>

        <div className="row wrap" style={{ alignItems: "stretch", gap: 16 }}>
          <section className="card card-pad stack" style={{ flex: "1 1 340px" }}>
            <h2>Spend by month</h2>
            <div className="row" style={{ alignItems: "flex-end", gap: 10, height: 150 }} role="img" aria-label={byMonth.map((m) => `${m.label} ${money(m.value)}`).join(", ")}>
              {byMonth.map((m) => {
                const max = Math.max(1, ...byMonth.map((x) => x.value));
                return (
                  <div key={m.label} className="stack" style={{ flex: 1, alignItems: "center", gap: 6, height: "100%", justifyContent: "flex-end" }} title={`${m.label}: ${money(m.value)}`}>
                    <div style={{ width: "100%", maxWidth: 36, height: `${Math.max(2, (m.value / max) * 110)}px`, background: "var(--accent)", borderRadius: 0 }} />
                    <span className="small muted">{m.label}</span>
                  </div>
                );
              })}
            </div>
            <p className="small muted">This month so far: {money(byMonth[5]!.value)}</p>
          </section>
          <section className="card card-pad stack" style={{ flex: "1 1 340px" }}>
            <h2>Departments vs budget</h2>
            <Bars rows={byDept} empty="Nothing approved this month yet." />
            {byDept.some((d) => d.limit != null) && <p className="small muted">The dark tick is the monthly budget. Red means over.</p>}
          </section>
        </div>

        <div className="row wrap" style={{ alignItems: "stretch", gap: 16 }}>
          <section className="card card-pad stack" style={{ flex: "1 1 340px" }}>
            <h2>Top vendors this month</h2>
            <Bars rows={byVendor} empty="No orders this month yet." />
          </section>
          <section className="card card-pad stack" style={{ flex: "1 1 340px" }}>
            <h2>Top items, last 90 days</h2>
            <Bars rows={topItems} empty="No approved items yet." />
          </section>
        </div>

        <section className="card card-pad stack" aria-labelledby="watchlist" style={{ gap: 14 }}>
          <div className="stack" style={{ gap: 2 }}>
            <h2 id="watchlist">Price watch</h2>
            <span className="small muted">Search the web for any product and keep an eye on it. Web prices are a lead to check, not a quote, and vendor contract prices won't show up here.</span>
          </div>
          {canWatch ? <WatchSearch /> : <p className="small muted">Purchasing can search and add products.</p>}
          <Watchlist rows={watchlist} canEdit={canWatch} />
        </section>

        <section className="card" aria-labelledby="watch">
          <div className="card-head">
            <div className="stack" style={{ gap: 2 }}>
              <h2 id="watch">Your top items vs the web</h2>
              <span className="small muted">Checks the web for your 5 biggest-spend items. Savings are shown only when the unit matches yours.</span>
            </div>
            <PriceCheckButton running={searching} />
          </div>
          {watchRows.length === 0 ? (
            <p className="card-pad small muted">{searching ? "Checking prices… refresh in a minute or two." : "No price checks yet. Run one to compare your prices with the web."}</p>
          ) : (
            <ul className="lines">
              {watchRows.map((w) => (
                <li key={w.id} style={{ alignItems: "flex-start" }}>
                  <div className="line-main">
                    <span className="line-title">{w.name}</span>
                    <span className="small muted">
                      You pay {money(w.ours)} / {w.unit} · best found {money(w.best.unit_price)} / {w.best.unit_label} at {w.best.seller} ·{" "}
                      <a href={w.best.url} target="_blank" rel="noopener noreferrer">listing</a>
                    </span>
                  </div>
                  {w.saving == null ? (
                    <span className="pill">Different unit, compare</span>
                  ) : w.saving > 0.05 ? (
                    <span className="pill pill-good">Save {Math.round(w.saving * 100)}%</span>
                  ) : (
                    <span className="pill">You're at or below market</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {isOwner && (
          <section className="card card-pad stack" aria-labelledby="aicost">
            <div>
              <h2 id="aicost">AI cost this month: {money(aiTotal)}</h2>
              <p className="small muted">What Claude calls cost at list price. Only you see this. A photo can take more than one call.</p>
            </div>
            {aiByKind.size === 0 ? (
              <p className="small muted">Nothing recorded yet. Costs are recorded from now on.</p>
            ) : (
              <div className="tbl-wrap">
                <table className="t">
                  <thead><tr><th scope="col" style={{ width: "46%" }}>What</th><th scope="col" className="num">Calls</th><th scope="col" className="num">Cost</th><th scope="col" className="num">Per call</th></tr></thead>
                  <tbody>
                    {[...aiByKind.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([k, v]) => (
                      <tr key={k}>
                        <th scope="row">{aiKinds[k] ?? k}</th>
                        <td className="num">{v.calls}</td>
                        <td className="num">{money(v.cost)}</td>
                        <td className="num">${(v.cost / v.calls).toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <section className="card card-pad stack" aria-labelledby="changes">
          <h2 id="changes">Recent price changes</h2>
          {changes.length === 0 ? (
            <p className="small muted">No price changes recorded yet. They come from invoices, catalog edits and supplier picks.</p>
          ) : (
            <div className="tbl-wrap">
              <table className="t">
                <thead><tr><th scope="col" style={{ width: "46%" }}>Item</th><th scope="col" className="num" style={{ width: "18%" }}>Was</th><th scope="col" className="num" style={{ width: "18%" }}>Now</th><th scope="col" className="num" style={{ width: "18%" }}>Change</th></tr></thead>
                <tbody>
                  {changes.map((c) => (
                    <tr key={c.name}>
                      <th scope="row">{c.name}</th>
                      <td className="num">{money(c.from)}</td>
                      <td className="num">{money(c.to)}</td>
                      <td className="num" style={{ color: c.pct > 0 ? "var(--bad)" : "var(--good)", fontWeight: 600 }}>{c.pct > 0 ? "▲" : "▼"} {Math.abs(Math.round(c.pct * 100))}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
