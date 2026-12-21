import Link from "next/link";
import type { Role } from "@/lib/supabase/server";

export function SettingsTabs({ current, role }: { current: string; role: Role }) {
  const tabs = [
    { href: "/settings", label: "Vendors" },
    { href: "/settings/automation", label: "Automation" },
    { href: "/settings/catalog", label: "Catalog" },
    { href: "/settings/import", label: "Import" },
    { href: "/settings/locations", label: "Restock spots" },
    { href: "/settings/tests", label: "Photo tests" },
    ...(role === "admin" ? [{ href: "/settings/team", label: "Team" }] : []),
  ];
  return (
    <nav className="nav subnav" aria-label="Settings sections" style={{ flexWrap: "wrap", marginBottom: 4 }}>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={current === t.href ? "page" : undefined}>{t.label}</Link>
      ))}
    </nav>
  );
}
