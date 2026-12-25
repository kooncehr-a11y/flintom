import { NextResponse } from "next/server";
import { aiUnavailable } from "@/lib/ai";
import { z } from "zod";
import { canApprove, canPurchase, createClient } from "@/lib/supabase/server";
import { readSupplierDoc } from "@/lib/import-read";

export const maxDuration = 120;

const bodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("image"), data: z.string().min(100), media_type: z.enum(["image/jpeg", "image/png", "image/webp"]).default("image/jpeg") }),
  z.object({ kind: z.literal("pdf"), data: z.string().min(100) }),
  z.object({ kind: z.literal("text"), text: z.string().min(10) }),
]);

// POST /api/import/read → read one supplier document into vendor + products + prices (nothing is saved)
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !(canApprove(profile.role) || canPurchase(profile.role))) return NextResponse.json({ error: "Only managers and purchasing can set up the catalog." }, { status: 403 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "Photo reading isn't set up." }, { status: 503 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const size = parsed.data.kind === "text" ? parsed.data.text.length : parsed.data.data.length * 0.75;
  if (size > 4_000_000) return NextResponse.json({ error: "That file is too large. Upload it in smaller pieces." }, { status: 413 });

  try {
    return NextResponse.json(await readSupplierDoc(parsed.data));
  } catch (e) {
    if (e instanceof Error && e.message === "too_long") return NextResponse.json({ error: "That file has too many products to read at once. Upload fewer pages at a time." }, { status: 422 });
    console.error("import read failed", e);
    { const down = aiUnavailable(e); if (down) return NextResponse.json({ error: down }, { status: 503 }); }
    return NextResponse.json({ error: "Couldn't read that file. Try a clearer photo or a smaller PDF." }, { status: 502 });
  }
}
