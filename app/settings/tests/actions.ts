"use server";

import Anthropic from "@anthropic-ai/sdk";
import { ai } from "@/lib/ai";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser, canApprove } from "@/lib/supabase/server";
import { scanShelf } from "@/lib/shelf-scan";
import { scoreTest, type Expected } from "@/lib/shelf-score";

const addSchema = z.object({
  name: z.string().trim().min(1).max(80),
  image: z.string().min(100).max(1_500_000),
  strips: z.array(z.string().min(100)).max(4),
  expected: z.array(z.object({ name: z.string().trim().min(1).max(120), missing: z.number().int().min(0).max(500) })).max(60),
});

export async function addShelfTest(input: z.infer<typeof addSchema>) {
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) return { error: "Give it a name and a photo." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can add photo tests." };
  const { error } = await supabase.from("shelf_tests").insert({ property_id: profile.property_id, ...parsed.data });
  if (error) return { error: "Couldn't save the test." };
  revalidatePath("/settings/tests");
  return { ok: true as const };
}

export async function deleteShelfTest(id: string) {
  if (!z.string().uuid().safeParse(id).success) return { error: "Invalid test." };
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can remove photo tests." };
  await supabase.from("shelf_tests").delete().eq("id", id);
  revalidatePath("/settings/tests");
  return { ok: true as const };
}

/** Run the shelf reader on every test photo and score it against the known answers. */
export async function runShelfTests() {
  const { supabase, profile } = await requireUser();
  if (!canApprove(profile.role)) return { error: "Only managers can run photo tests." };
  if (!process.env.ANTHROPIC_API_KEY) return { error: "Photo reading isn't set up." };
  const [{ data: tests }, { data: catalog }] = await Promise.all([
    supabase.from("shelf_tests").select("id, image, strips, expected"),
    supabase.from("items").select("name, unit").order("name").limit(400),
  ]);
  const known = (catalog ?? []).map((c, n) => ({ n, name: c.name, unit: c.unit }));
  const { data: sizeRows } = await supabase.from("product_sizes").select("key, width_in").limit(2000);
  const sizes = new Map((sizeRows ?? []).map((r) => [r.key as string, Number(r.width_in)]));
  const anthropic = ai("photo_test");
  const outcomes = await Promise.allSettled(
    (tests ?? []).map(async (t) => {
      const r = await scanShelf(anthropic, t.image, "image/jpeg", (t.strips as string[]) ?? [], known, false, undefined, sizes);
      const result = scoreTest(t.expected as Expected[], r.lines.map((l) => ({ label: l.index != null ? known[l.index]?.name ?? l.label : l.label, missing: l.missing })));
      const score = result.total ? result.hits / result.total : 1;
      await supabase
        .from("shelf_tests")
        .update({ last_result: { ...result, layout: r.layout }, last_score: score, last_run_at: new Date().toISOString() })
        .eq("id", t.id);
      return score;
    }),
  );
  const scores = outcomes.filter((o): o is PromiseFulfilledResult<number> => o.status === "fulfilled").map((o) => o.value);
  revalidatePath("/settings/tests");
  return { ok: true as const, ran: scores.length, failed: outcomes.length - scores.length, average: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0 };
}
