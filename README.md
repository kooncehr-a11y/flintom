# Flintom Reqs

Paper rec sheets and restock photos → manager approval → one order sheet per vendor.

Built with Next.js (App Router), Supabase (Postgres + Auth + row-level security) and the Claude API (vision + tool use).

## How it works

1. **Rec sheet:** staff photograph the paper requisition. `/api/parse` sends the photo with the property's catalog to Claude, which returns structured lines matched to catalog items. Uncertain lines are flagged for the requester to confirm.
2. **Restock:** a location (e.g. "Lobby café fridge") has full-stock (par) amounts. Staff photograph the shelf; Claude counts what's visible; the app orders the gap. `submit_restock` caps every line at par, and restocks at auto-approve locations skip approval.
3. **Approval:** managers see budget-to-date, repeat-order and unmatched-item warnings, can adjust quantities, then approve or deny.
4. **Purchasing:** approved lines are grouped by vendor and matching items added together. Download as CSV (opens in Excel / Google Sheets) or mark a PO as sent.

## Roles

`staff` submit · `manager` approve · `purchasing` order · `admin` all. New sign-ups join the demo property as `admin` (see `handle_new_user` in `supabase/migrations/0001_init.sql`) so one person can try every step. Change that before real users join.

## Setup

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev
```

Environment variables:

| Name | Where |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |
| `ANTHROPIC_API_KEY` | Server only. Set in Vercel, never commit it. |

Database: `supabase/migrations/` (schema + RLS) and `supabase/seed.sql` (sample departments, vendors, items, one restock location). Sample data is made up.
