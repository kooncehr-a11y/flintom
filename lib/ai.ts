import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";

/** List prices in USD per million tokens (Claude pricing page, Dec 2026). Haiku 5.5 is the rate for prompts up to 100K tokens. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};
const WEB_SEARCH_EACH = 0.01; // $10 per 1,000 searches

export function costOf(model: string, u: Anthropic.Usage): number {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"];
  const m = 1_000_000;
  return (
    (u.input_tokens * p.input) / m +
    (u.output_tokens * p.output) / m +
    ((u.cache_read_input_tokens ?? 0) * p.cacheRead) / m +
    ((u.cache_creation_input_tokens ?? 0) * p.cacheWrite) / m +
    (u.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_EACH
  );
}

/**
 * A Claude client that records what every call cost, against the signed-in user's property.
 * `kind` says what the call was for (restock, rec_sheet, receiving, import, sourcing, size, test).
 * Recording never gets in the way: if it fails (no signed-in user, as in scheduled jobs), the call still returns.
 */
export function ai(kind: string): Anthropic {
  const client = new Anthropic();
  const create = client.messages.create.bind(client.messages) as (...args: unknown[]) => Promise<Anthropic.Message>;
  (client.messages as unknown as { create: unknown }).create = async (...args: unknown[]) => {
    const msg = await create(...args);
    try {
      const u = msg.usage;
      if (u) {
        const cost = costOf(msg.model, u);
        console.info(`ai-usage ${kind} ${msg.model} in=${u.input_tokens} out=${u.output_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} $${cost.toFixed(4)}`);
        const supabase = await createClient();
        await supabase.rpc("log_ai_usage", {
          p_kind: kind,
          p_model: msg.model,
          p_input: u.input_tokens,
          p_output: u.output_tokens,
          p_cache_read: u.cache_read_input_tokens ?? 0,
          p_cache_write: u.cache_creation_input_tokens ?? 0,
          p_cost: Math.round(cost * 100000) / 100000,
        });
      }
    } catch (e) {
      console.warn("ai-usage: not recorded", e);
    }
    return msg;
  };
  return client;
}

/**
 * A plain message when Claude can't be reached for account reasons (no credits, bad key), or null for other errors.
 * These never fix themselves on a retry, so callers stop at once and show this instead of "try again".
 */
export function aiUnavailable(e: unknown): string | null {
  const err = e as { status?: number; message?: string } | null;
  const m = String(err?.message ?? "");
  if (/credit balance is too low/i.test(m)) return "Photo reading is paused: the AI account is out of credits. An admin needs to add credits in the Claude Console.";
  if (err?.status === 401 || err?.status === 403 || /invalid x-api-key|authentication/i.test(m)) return "Photo reading is paused: the AI key isn't working. An admin needs to check the API key.";
  return null;
}
