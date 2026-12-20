import Link from "next/link";
import type { Role } from "@/lib/supabase/server";
import { signOut } from "./actions";
import { CameraIcon, CartIcon, ChartIcon, GearIcon, InboxIcon, Logo } from "./icons";

export function Nav({ current, name, role, pendingCount }: { current: string; name: string; role: Role; pendingCount?: number }) {
  const links = [
    { href: "/new", label: "Request", icon: <CameraIcon /> },
    { href: "/approvals", label: "Approvals", icon: <InboxIcon />, badge: pendingCount || 0 },
    { href: "/purchasing", label: "Purchasing", icon: <CartIcon /> },
    ...(role !== "staff" ? [{ href: "/insights", label: "Insights", icon: <ChartIcon /> }] : []),
  ];
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/new" className="brand">
            <Logo />
            <span>Flintom Reqs</span>
          </Link>
          <nav className="nav nav-top" aria-label="Main">
            {links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
                {l.label}
                {l.badge ? <span className="badge" aria-label={`${l.badge} waiting`}>{l.badge}</span> : null}
              </Link>
            ))}
          </nav>
          <div className="who">
            {role !== "staff" && (
              <Link href="/settings" className="btn btn-ghost btn-icon-sm" aria-label="Settings" aria-current={current === "/settings" ? "page" : undefined}>
                <GearIcon size={20} />
              </Link>
            )}
            <span className="avatar" aria-hidden="true">{initials(name)}</span>
            <span className="who-text">
              <span className="who-name">{name}</span>
              <span className="who-role">{role}</span>
            </span>
            <form action={signOut}>
              <button className="btn btn-ghost btn-sm">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <nav className="tabbar" aria-label="Main" style={{ gridTemplateColumns: `repeat(${links.length}, 1fr)` }}>
        {links.map((l) => (
          <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
            <span className="tab-icon">
              {l.icon}
              {l.badge ? <span className="badge badge-dot" aria-label={`${l.badge} waiting`}>{l.badge}</span> : null}
            </span>
            <span>{l.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
}

export function EmptyState({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">{icon}</span>
      <strong>{title}</strong>
      {children && <p className="muted small">{children}</p>}
    </div>
  );
}
