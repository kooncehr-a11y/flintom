/** When auto-purchasing sends each vendor's order, and what stops it. Pure functions, so they can be tested. */

export type Timing = "on_approval" | "order_day";
export type AutoSettings = { on: boolean; timing: Timing; poCap: number | null; dailyCap: number | null; pausedUntil: Date | null; tz: string; emailReady: boolean };
export type VendorAuto = { days: number[]; cutoff: string; hold: boolean; skipUntil: Date | null; email: string | null };
export type DueLine = { id: string; approvedAt: Date; amount: number };
export type VendorSchedule = { sendAt: Date | null; dueIds: string[]; dueTotal: number; waitingIds: string[]; blocked: string | null };

/** Offset of a time zone from UTC at a given moment, in minutes (Pacific in winter: -480). */
function offsetMinutes(at: Date, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** The local calendar date (y, m, d, weekday) of a moment in a time zone. */
function localDate(at: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", weekday: "short" }).formatToParts(at).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}

/** A local wall-clock time in a time zone as a real moment. */
function zoned(y: number, m: number, d: number, hh: number, mm: number, tz: string) {
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const first = new Date(guess.getTime() - offsetMinutes(guess, tz) * 60000);
  // Second pass fixes the hour around daylight-saving changes.
  return new Date(guess.getTime() - offsetMinutes(first, tz) * 60000);
}

/** The first order-day cutoff at or after a moment. No order days set means every day. */
export function nextCutoff(after: Date, days: number[], cutoff: string, tz: string): Date {
  const [hh, mm] = cutoff.split(":").map(Number);
  const start = localDate(after, tz);
  for (let k = 0; k < 8; k++) {
    const day = new Date(Date.UTC(start.y, start.m - 1, start.d + k));
    const wd = day.getUTCDay();
    if (days.length && !days.includes(wd)) continue;
    const at = zoned(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hh || 0, mm || 0, tz);
    if (at >= after) return at;
  }
  return new Date(after.getTime() + 7 * 86400_000);
}

/**
 * One vendor's schedule. A line is due at the first send time after it was approved (right away, or the vendor's next
 * order-day cutoff). Safeguards that hold the order: switch off or paused, vendor held, no order email, email not set up,
 * over the per-order limit, or over what's left of today's limit.
 */
export function scheduleVendor(lines: DueLine[], v: VendorAuto, s: AutoSettings, now: Date, spentToday: number): VendorSchedule {
  const dueAt = (l: DueLine) => {
    let t = s.timing === "on_approval" ? l.approvedAt : nextCutoff(l.approvedAt, v.days, v.cutoff, s.tz);
    if (v.skipUntil && t < v.skipUntil) t = s.timing === "on_approval" ? v.skipUntil : nextCutoff(v.skipUntil, v.days, v.cutoff, s.tz);
    if (s.pausedUntil && t < s.pausedUntil) t = s.timing === "on_approval" ? s.pausedUntil : nextCutoff(s.pausedUntil, v.days, v.cutoff, s.tz);
    return t;
  };
  const times = lines.map((l) => ({ l, at: dueAt(l) }));
  const due = times.filter((x) => x.at <= now);
  const waiting = times.filter((x) => x.at > now);
  const next = (due.length ? due : waiting).map((x) => x.at).sort((a, b) => +a - +b)[0] ?? null;
  const dueTotal = due.reduce((sum, x) => sum + x.l.amount, 0);
  const total = (due.length ? due : waiting).reduce((sum, x) => sum + x.l.amount, 0);
  const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

  let blocked: string | null = null;
  if (!s.on) blocked = "Auto-purchasing is off";
  else if (s.pausedUntil && s.pausedUntil > now && !due.length) blocked = null; // pause is already in the send time
  else if (v.hold) blocked = "On hold for this vendor";
  else if (!v.email) blocked = "No order email for this vendor";
  else if (!s.emailReady) blocked = "Email sending isn't set up yet";
  else if (s.poCap != null && total > s.poCap) blocked = `Over the ${money(s.poCap)} per-order limit`;
  else if (s.dailyCap != null && spentToday + total > s.dailyCap) blocked = `Would pass today's ${money(s.dailyCap)} limit`;

  return { sendAt: next, dueIds: due.map((x) => x.l.id), dueTotal, waitingIds: waiting.map((x) => x.l.id), blocked };
}

/** Start of today in the hotel's time zone, for the daily limit. */
export function startOfLocalDay(now: Date, tz: string) {
  const d = localDate(now, tz);
  return zoned(d.y, d.m, d.d, 0, 0, tz);
}

/** "Today 10:00 AM", "Tue 10:00 AM". */
export function whenLabel(at: Date, now: Date, tz: string) {
  const same = (a: Date) => a.toLocaleDateString("en-US", { timeZone: tz });
  const time = at.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  if (at <= now) return "now";
  if (same(at) === same(now)) return `today ${time}`;
  if (same(at) === same(new Date(now.getTime() + 86400_000))) return `tomorrow ${time}`;
  return `${at.toLocaleDateString("en-US", { timeZone: tz, weekday: "short" })} ${time}`;
}
