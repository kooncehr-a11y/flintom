import Link from "next/link";
import { canApprove, canPurchase, type Role } from "@/lib/supabase/server";
import { signOut } from "./actions";
import { CameraIcon, CartIcon, ChartIcon, GearIcon, HomeIcon, InboxIcon, ListIcon, Logo } from "./icons";

type NavLink = { href: string; label: string; icon: React.ReactNode; badge?: number };

/**
 * Two surfaces, one app.
 * Computer: a sidebar with the whole dashboard (approvals, purchasing, insights, settings).
 * Phone: a short tab bar for what happens on the floor (take a photo, see your requests, quick approvals).
 */
export function Nav({ current, name, role, pendingCount }: { current: string; name: string; role: Role; pendingCount?: number }) {
  const office = role !== "staff";
  const desk: NavLink[] = [
    ...(office ? [{ href: "/dashboard", label: "Overview", icon: <HomeIcon /> }] : []),
    { href: "/new", label: "New request", icon: <CameraIcon /> },
    { href: "/my", label: "My requests", icon: <ListIcon /> },
    ...(canApprove(role) ? [{ href: "/approvals", label: "Approvals", icon: <InboxIcon />, badge: pendingCount || 0 }] : []),
    ...(canPurchase(role) || role === "manager" ? [{ href: "/purchasing", label: "Purchasing", icon: <CartIcon /> }] : []),
    ...(office ? [{ href: "/insights", label: "Insights", icon: <ChartIcon /> }] : []),
  ];
  const phone: NavLink[] = [
    { href: "/new", label: "Request", icon: <CameraIcon /> },
    { href: "/my", label: "My requests", icon: <ListIcon /> },
    ...(canApprove(role) ? [{ href: "/approvals", label: "Approve", icon: <InboxIcon />, badge: pendingCount || 0 }] : []),
    ...(office ? [{ href: "/dashboard", label: "Dashboard", icon: <HomeIcon /> }] : []),
  ];
  const isCurrent = (href: string) => current === href || (href !== "/" && current.startsWith(href + "/"));

  return (
    <>
      {/* Computer */}
      <aside className="sidebar" aria-label="Main">
        <Link href={office ? "/dashboard" : "/new"} className="brand sidebar-brand">
          <Logo />
          <span>Flintom Reqs</span>
        </Link>
        <nav className="side-nav">
          {desk.map((l) => (
            <Link key={l.href} href={l.href} aria-current={isCurrent(l.href) ? "page" : undefined}>
              <span className="side-icon">{l.icon}</span>
              <span className="side-label">{l.label}</span>
              {l.badge ? <span className="badge" aria-label={`${l.badge} waiting`}>{l.badge}</span> : null}
            </Link>
          ))}
        </nav>
        <div className="side-foot">
          {office && (
            <Link href="/settings" className="side-link" aria-current={isCurrent("/settings") ? "page" : undefined}>
              <span className="side-icon"><GearIcon size={18} /></span>
              <span className="side-label">Settings</span>
            </Link>
          )}
          <div className="side-who">
            <span className="avatar" aria-hidden="true">{initials(name)}</span>
            <span className="who-text">
              <span className="who-name">{name}</span>
              <span className="who-role">{role}</span>
            </span>
            <form action={signOut}>
              <button className="btn btn-ghost btn-sm side-out">Sign out</button>
            </form>
          </div>
        </div>
      </aside>

      {/* Phone */}
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/new" className="brand">
            <Logo />
            <span>Flintom Reqs</span>
          </Link>
          <div className="who">
            {office && (
              <Link href="/settings" className="btn btn-ghost btn-icon-sm" aria-label="Settings">
                <GearIcon size={20} />
              </Link>
            )}
            <span className="avatar" aria-hidden="true">{initials(name)}</span>
            <form action={signOut}>
              <button className="btn btn-ghost btn-sm">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <nav className="tabbar" aria-label="Main" style={{ gridTemplateColumns: `repeat(${phone.length}, 1fr)` }}>
        {phone.map((l) => (
          <Link key={l.href} href={l.href} aria-current={isCurrent(l.href) ? "page" : undefined}>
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
