import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";

/** Phones land on the camera; office roles on a computer land on the dashboard. */
export default async function Home() {
  const { profile } = await requireUser();
  const ua = (await headers()).get("user-agent") ?? "";
  const phone = /iPhone|Android.+Mobile|Mobile Safari|iPod/i.test(ua);
  redirect(profile.role !== "staff" && !phone ? "/dashboard" : "/new");
}
