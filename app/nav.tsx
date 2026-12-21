import Link from "next/link";
import { canApprove, canPurchase, createClient, type Role } from "@/lib/supabase/server";
import { signOut } from "./actions";
import { BoxIcon, TruckIcon, CameraIcon, CartIcon, ChartIcon, GearIcon, HomeIcon, InboxIcon, ListIcon, PlusIcon, Wordmark, SearchIcon, ShelfSmIcon } from "./icons";

type NavLink = { href: string; label: string; icon: React.ReactNode; badge?: number };

/**
 * Two surfaces, one app.
 * Computer: a sidebar with the whole dashboard (approvals, purchasing, insights, settings).
 * Phone: a short tab bar for what happens on the floor (take a photo, see your requests, quick approvals).
 */
export async function Nav({ current, name, role, pendingCount, actions }: { current: string; name: string; role: Role; pendingCount?: number; actions?: React.ReactNode }) {
  const supabase = await createClient();
  const { data: property } = await supabase.from("properties").select("name, auto_approve_on, auto_approve_until, auto_order_send, auto_purchase_paused_until").maybeSingle();
  const propertyName = property?.name ?? "Your property";
  const office = role !== "staff";
  const autoOn = !!property?.auto_approve_on && (!property.auto_approve_until || new Date(property.auto_approve_until) > new Date());
  const autoUntil = autoOn && property?.auto_approve_until ? untilLabel(property.auto_approve_until) : null;
  const desk: NavLink[] = [
    ...(office ? [{ href: "/dashboard", label: "Overview", icon: <HomeIcon /> }] : []),
    { href: "/my", label: "My requests", icon: <ListIcon /> },
    ...(canApprove(role) ? [{ href: "/approvals", label: "Approvals", icon: <InboxIcon />, badge: pendingCount || 0 }] : []),
    ...(canPurchase(role) || role === "manager" ? [{ href: "/purchasing", label: "Purchasing", icon: <CartIcon /> }, { href: "/receive", label: "Deliveries", icon: <TruckIcon /> }] : []),
    ...(office ? [{ href: "/insights", label: "Insights", icon: <ChartIcon /> }] : []),
  ];
  const phone: NavLink[] = [
    { href: "/new", label: "Request", icon: <CameraIcon /> },
    { href: "/my", label: "My requests", icon: <ListIcon /> },
    ...(canApprove(role) ? [{ href: "/approvals", label: "Approve", icon: <InboxIcon />, badge: pendingCount || 0 }] : []),
    ...(canPurchase(role) || role === "manager" ? [{ href: "/receive", label: "Deliveries", icon: <TruckIcon /> }] : []),
    ...(office ? [{ href: "/dashboard", label: "Dashboard", icon: <HomeIcon /> }] : []),
  ];
  const isCurrent = (href: string) => current === href || (href !== "/" && current.startsWith(href + "/"));
  const setup: NavLink[] = office
    ? [
        { href: "/settings/catalog", label: "Catalog", icon: <BoxIcon /> },
        { href: "/settings/locations", label: "Restock spots", icon: <ShelfSmIcon /> },
      ]
    : [];

  // The computer layout shows each page's title once, in the top bar; the phone shows it in the page.
  const titles: [string, string][] = [
    ["/settings/automation", "Automation"], ["/settings/catalog", "Catalog"], ["/settings/import", "Import"], ["/settings/locations", "Restock spots"],
    ["/settings/team", "Team"], ["/settings/tests", "Photo tests"], ["/settings", "Vendors"],
    ["/dashboard", "Overview"], ["/new", "New request"], ["/my", "My requests"], ["/approvals", "Approvals"], ["/purchasing", "Purchasing"],
    ["/receive", "Deliveries"], ["/insights", "Insights"], ["/search", "Search"],
  ];
  const title = titles.find(([h]) => isCurrent(h))?.[1] ?? (current.startsWith("/orders") ? "Order" : "");

  return (
    <>
      {/* Computer */}
      <aside className="sidebar" aria-label="Main">
        <Link href={office ? "/dashboard" : "/new"} className="workspace">
          <span className="ws-mark" aria-hidden="true">{initials(propertyName)}</span>
          <span className="ws-text">
            <span className="ws-name">{propertyName}</span>
            <span className="ws-sub"><Wordmark height={13} label="Flintom" /></span>
          </span>
        </Link>
        <form action="/search" className="side-search" role="search">
          <SearchIcon size={16} />
          <input name="q" type="search" placeholder="Search items, vendors, POs" aria-label="Search" />
        </form>
        <nav className="side-nav">
          {desk.map((l) => (
            <Link key={l.href} href={l.href} aria-current={isCurrent(l.href) ? "page" : undefined}>
              <span className="side-icon">{l.icon}</span>
              <span className="side-label">{l.label}</span>
              {l.badge ? <span className="badge" aria-label={`${l.badge} waiting`}>{l.badge}</span> : null}
            </Link>
          ))}
        </nav>
        {setup.length > 0 && (
          <>
            <div className="side-section">Setup</div>
            <nav className="side-nav" aria-label="Setup">
              {setup.map((l) => (
                <Link key={l.href} href={l.href} aria-current={isCurrent(l.href) ? "page" : undefined}>
                  <span className="side-icon">{l.icon}</span>
                  <span className="side-label">{l.label}</span>
                </Link>
              ))}
            </nav>
          </>
        )}
        <div className="side-foot">
          {office && (
            <Link href="/settings" className="side-link" aria-current={current === "/settings" ? "page" : undefined}>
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
      <div className="deskbar">
        <div className="crumbs">
          {title ? <h1 className="deskbar-title">{title}</h1> : <span>{propertyName}</span>}
        </div>
        {autoOn && (
          <Link href="/settings/automation" className="pill pill-accent" title="New requests within the limits are approved without a manager">
            Auto-approve on{autoUntil ? ` until ${autoUntil}` : ""}
          </Link>
        )}
        {office && property?.auto_order_send && (
          <Link href="/settings/automation" className={`pill ${property.auto_purchase_paused_until && new Date(property.auto_purchase_paused_until) > new Date() ? "pill-warn" : "pill-good"}`}>
            {property.auto_purchase_paused_until && new Date(property.auto_purchase_paused_until) > new Date() ? `Auto-purchasing paused until ${untilLabel(property.auto_purchase_paused_until)}` : "Auto-purchasing on"}
          </Link>
        )}
        {canApprove(role) && (pendingCount ?? 0) > 0 && (
          <Link href="/approvals" className="pill pill-warn">{pendingCount} waiting for approval</Link>
        )}
        {actions ?? (
          <Link href="/new" className="btn btn-primary btn-sm"><PlusIcon size={15} /> New request</Link>
        )}
      </div>

      {/* Phone */}
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/new" className="brand" aria-label="Flintom home">
            <Wordmark height={26} />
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

/** "6:00 PM" today, "Sat 9:00 AM" later. Hotel time (Pacific) since the server runs in UTC. */
export function untilLabel(iso: string) {
  const d = new Date(iso);
  const tz = "America/Los_Angeles";
  const day = (x: Date) => x.toLocaleDateString("en-US", { timeZone: tz });
  const time = d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  return day(d) === day(new Date()) ? time : `${d.toLocaleDateString("en-US", { timeZone: tz, weekday: "short" })} ${time}`;
}
