import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component; the proxy refreshes the session instead.
          }
        },
      },
    },
  );
}

export type Role = "staff" | "manager" | "purchasing" | "admin";

/** Signed-in user plus profile, or a redirect to /login. */
export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, full_name, role, property_id")
    .eq("id", user.id)
    .single();
  if (!profile) redirect("/login?error=no-profile");
  return { supabase, user, profile: profile as { id: string; full_name: string | null; role: Role; property_id: string } };
}

export const canApprove = (role: Role) => role === "manager" || role === "admin";
export const canPurchase = (role: Role) => role === "purchasing" || role === "admin";
