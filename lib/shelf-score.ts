/** Compare the reader's order with the known right answer for a test photo. */
export type Expected = { name: string; missing: number };
export type GotLine = { label: string; missing: number };
export type TestResult = {
  lines: { name: string; expected: number; got: number; matched: string | null }[];
  extras: { label: string; missing: number }[];
  hits: number;
  total: number;
  unitsOff: number;
};

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9%]+/g, " ").split(" ").filter((w) => w.length > 1));
function similarity(a: string, b: string) {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / Math.min(A.size, B.size);
}

export function scoreTest(expected: Expected[], got: GotLine[]): TestResult {
  const used = new Set<number>();
  const lines = expected.map((e) => {
    let best = -1;
    let bestSim = 0;
    got.forEach((g, i) => {
      const sim = similarity(e.name, g.label);
      if (!used.has(i) && sim > bestSim) {
        bestSim = sim;
        best = i;
      }
    });
    const match = bestSim >= 0.5 ? got[best] : undefined;
    if (match) used.add(best);
    return { name: e.name, expected: e.missing, got: match?.missing ?? 0, matched: match?.label ?? null };
  });
  const extras = got.filter((g, i) => !used.has(i) && g.missing > 0).map((g) => ({ label: g.label, missing: g.missing }));
  const hits = lines.filter((l) => l.expected === l.got).length;
  const unitsOff = lines.reduce((s, l) => s + Math.abs(l.expected - l.got), 0) + extras.reduce((s, x) => s + x.missing, 0);
  return { lines, extras, hits, total: lines.length + extras.length, unitsOff };
}
