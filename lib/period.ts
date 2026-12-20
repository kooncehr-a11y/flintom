/** Date ranges for the dashboard: the current period and the one before it, for comparison badges. */
export type RangeKey = "7d" | "30d" | "month" | "quarter";
export const RANGES: { key: RangeKey; label: string }[] = [
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "month", label: "This month" },
  { key: "quarter", label: "This quarter" },
];

export function period(key: string | undefined) {
  const k: RangeKey = (["7d", "30d", "month", "quarter"] as const).includes(key as RangeKey) ? (key as RangeKey) : "30d";
  const now = new Date();
  const day = 864e5;
  let start: Date;
  let prevStart: Date;
  let prevEnd: Date;
  if (k === "7d" || k === "30d") {
    const n = k === "7d" ? 7 : 30;
    start = new Date(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - (n - 1) * day);
    prevEnd = start;
    prevStart = new Date(start.getTime() - n * day);
  } else if (k === "month") {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
    prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    // Same number of days into last month, so the comparison is fair mid-month.
    prevEnd = new Date(Math.min(new Date(now.getFullYear(), now.getMonth(), 1).getTime(), prevStart.getTime() + (now.getTime() - start.getTime())));
  } else {
    const q = Math.floor(now.getMonth() / 3) * 3;
    start = new Date(now.getFullYear(), q, 1);
    prevStart = new Date(now.getFullYear(), q - 3, 1);
    prevEnd = new Date(Math.min(start.getTime(), prevStart.getTime() + (now.getTime() - start.getTime())));
  }
  const days = Math.max(1, Math.round((now.getTime() - start.getTime()) / day) + 1);
  const label = RANGES.find((r) => r.key === k)!.label;
  const prevLabel = k === "7d" ? "previous 7 days" : k === "30d" ? "previous 30 days" : k === "month" ? "same point last month" : "same point last quarter";
  return { key: k, start, prevStart, prevEnd, now, days, label, prevLabel };
}
