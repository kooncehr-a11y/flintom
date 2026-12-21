/**
 * Usage, delivery times and self-setting pars. Pure functions: the loader in forecast-data.ts feeds them.
 *
 * Usage comes from restock counts: between two counts, used = earlier count + delivered in between − later count.
 * Without enough counts it falls back to how much was ordered. Delivery time = PO sent → received.
 */

const DAY = 86_400_000;

export type Count = { at: Date; counted: number };
export type Delivery = { at: Date; qty: number };
export type Usage = { daily: number; basis: "counts" | "orders"; days: number; samples: number; confident: boolean };

/** Daily use from a run of counts at one spot, adding back what was delivered between counts. */
export function usageFromCounts(counts: Count[], deliveries: Delivery[], now = new Date(), windowDays = 42): Usage | null {
  const since = now.getTime() - windowDays * DAY;
  const cs = counts.filter((c) => c.at.getTime() >= since).sort((a, b) => +a.at - +b.at);
  let used = 0, days = 0, samples = 0;
  for (let i = 1; i < cs.length; i++) {
    const a = cs[i - 1], b = cs[i];
    const span = (+b.at - +a.at) / DAY;
    if (span < 0.25) continue; // two photos minutes apart say nothing about use
    const delivered = deliveries.filter((d) => d.at > a.at && d.at <= b.at).reduce((s, d) => s + d.qty, 0);
    const u = a.counted + delivered - b.counted;
    if (u < 0) continue; // a delivery we didn't see; skip rather than guess
    used += u; days += span; samples++;
  }
  if (!samples || days <= 0) return null;
  return { daily: used / days, basis: "counts", days: Math.round(days * 10) / 10, samples, confident: samples >= 2 && days >= 3 };
}

/** Fallback: what was ordered for this spot over the window, per day. Rough, since orders lag use. */
export function usageFromOrders(orders: Delivery[], now = new Date(), windowDays = 28): Usage | null {
  const since = now.getTime() - windowDays * DAY;
  const os = orders.filter((o) => o.at.getTime() >= since);
  if (!os.length) return null;
  const first = Math.min(...os.map((o) => +o.at));
  const span = Math.max(1, (now.getTime() - first) / DAY);
  const total = os.reduce((s, o) => s + o.qty, 0);
  return { daily: total / span, basis: "orders", days: Math.round(span * 10) / 10, samples: os.length, confident: span >= 14 && os.length >= 3 };
}

export type LeadTime = { avg: number; worst: number; n: number; fromHistory: boolean };

/** Days from PO sent to received. Worst = 90th percentile (the slowest one with fewer than 5 orders). */
export function leadTime(pos: { sent: Date; received: Date }[], fallbackDays: number | null): LeadTime {
  const d = pos.map((p) => (+p.received - +p.sent) / DAY).filter((x) => x >= 0 && x < 60).sort((a, b) => a - b);
  if (!d.length) {
    const f = fallbackDays ?? 2;
    return { avg: f, worst: f + 1, n: 0, fromHistory: false };
  }
  const avg = d.reduce((s, x) => s + x, 0) / d.length;
  const worst = d.length < 5 ? d[d.length - 1] : d[Math.min(d.length - 1, Math.ceil(d.length * 0.9) - 1)];
  return { avg: Math.round(avg * 10) / 10, worst: Math.round(worst * 10) / 10, n: d.length, fromHistory: true };
}

/** Days between orders to this vendor: from its order days (Tue & Fri ≈ 3.5), or daily if none are set. */
export function reviewDays(orderDays: number[], timing: "on_approval" | "order_day" = "order_day") {
  if (timing === "on_approval" || !orderDays.length) return 1;
  return 7 / orderDays.length;
}

export type Suggestion = { par: number; cover: number; safety: number; why: string };

/**
 * Full = enough to last until the next delivery after the next order, plus a buffer for a slow delivery.
 * cover = typical delivery time + days between orders; buffer = daily use × (slowest − typical delivery), at least one day.
 */
export function suggestPar(u: Usage, lt: LeadTime, review: number, unit = ""): Suggestion {
  const cover = lt.avg + review;
  const safetyDays = Math.max(1, lt.worst - lt.avg);
  const par = Math.max(1, Math.ceil(u.daily * cover + u.daily * safetyDays - 1e-9));
  const per = u.daily >= 10 ? Math.round(u.daily) : Math.round(u.daily * 10) / 10;
  const why =
    `Uses about ${per}${unit ? ` ${unit}` : ""} a day` +
    ` · ${lt.fromHistory ? `delivery takes about ${fmtDays(lt.avg)}` : `delivery assumed ${fmtDays(lt.avg)}`}` +
    `${review > 1 ? `, ordered every ${fmtDays(review)}` : ", ordered daily"}` +
    ` · covers ${fmtDays(cover + safetyDays)} with a ${fmtDays(safetyDays)} buffer`;
  return { par, cover, safety: safetyDays, why };
}

export const fmtDays = (d: number) => {
  const r = Math.round(d * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)} day${r === 1 ? "" : "s"}`;
};

/** A PO is late once it's been out longer than this vendor's slowest normal delivery (plus a day of grace). */
export function isLate(sent: Date, lt: LeadTime, now = new Date()) {
  return (+now - +sent) / DAY > lt.worst + 1;
}
