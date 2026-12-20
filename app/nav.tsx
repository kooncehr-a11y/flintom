import Link from "next/link";
import type { Role } from "@/lib/supabase/server";
import { signOut } from "./actions";

export function Nav({ current, name, role, pendingCount }: { current: string; name: string; role: Role; pendingCount?: number }) {
  const links = [
    { href: "/new", label: "New request" },
    { href: "/approvals", label: pendingCount ? `Approvals (${pendingCount})` : "Approvals" },
    { href: "/purchasing", label: "Purchasing" },
  ];
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="row wrap">
          <Link href="/new" className="brand">Flintom Reqs</Link>
          <nav className="nav" aria-label="Main">
            {links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="who">
          <span>{name} · {role}</span>
          <form action={signOut}>
            <button className="btn" style={{ minHeight: 36 }}>Sign out</button>
          </form>
        </div>
      </div>
    </header>
  );
}
