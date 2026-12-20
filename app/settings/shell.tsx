import { redirect } from "next/navigation";
import { Nav } from "../nav";
import { requireUser } from "@/lib/supabase/server";
import { SettingsTabs } from "./tabs";

/** Shared frame for settings pages; staff are sent back to requests. */
export async function settingsFrame(current: string, title: string, opts: { adminOnly?: boolean } = {}) {
  const ctx = await requireUser();
  if (ctx.profile.role === "staff" || (opts.adminOnly && ctx.profile.role !== "admin")) redirect("/settings");
  const { count } = await ctx.supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending");
  const Frame = ({ children }: { children: React.ReactNode }) => (
    <>
      <Nav current="/settings" name={ctx.profile.full_name ?? "You"} role={ctx.profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <div className="page-head">
          <span className="eyebrow">Settings</span>
          <h1>{title}</h1>
        </div>
        <SettingsTabs current={current} role={ctx.profile.role} />
        {children}
      </main>
    </>
  );
  return { ...ctx, Frame };
}
