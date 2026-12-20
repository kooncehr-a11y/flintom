/** Each department keeps the same color everywhere (dots, bars), assigned in a fixed order by name. */
const SLOTS = ["var(--d1)", "var(--d2)", "var(--d3)", "var(--d4)", "var(--d5)", "var(--d6)", "var(--d7)", "var(--d8)"];
export function deptColors(departments: { id: string; name: string }[]) {
  const sorted = [...departments].sort((a, b) => a.name.localeCompare(b.name));
  return new Map(sorted.map((d, i) => [d.id, SLOTS[i % SLOTS.length]]));
}
