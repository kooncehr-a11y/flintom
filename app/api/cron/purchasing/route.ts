import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { runAutoPurchasing } from "@/lib/auto-purchase";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

/**
 * Called every 15 minutes by the database scheduler (pg_cron). Sends auto-purchasing orders that have reached their
 * order-day cutoff. Calling it early can't send anything early: what's due is worked out here, and the database
 * only orders lines that aren't on a PO yet. If CRON_SECRET is set, the call must carry it.
 */
async function run(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  if (!key) return NextResponse.json({ ok: false, reason: "SUPABASE_SERVICE_ROLE_KEY isn't set, so scheduled sends are off. Orders still go out when someone opens the app." }, { status: 503 });
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: props, error } = await supabase.from("properties").select("id").eq("auto_order_send", true);
  if (error) return NextResponse.json({ ok: false, reason: "couldn't read properties" }, { status: 500 });
  const sent: Record<string, string[]> = {};
  for (const p of props ?? []) {
    try {
      sent[p.id] = await runAutoPurchasing(supabase, p.id, { service: true });
    } catch (e) {
      console.error("cron auto-purchase failed", p.id, e);
    }
  }
  return NextResponse.json({ ok: true, properties: props?.length ?? 0, sent });
}

export const GET = run;
export const POST = run;
