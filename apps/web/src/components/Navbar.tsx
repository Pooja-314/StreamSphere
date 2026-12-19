"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/format";

const viewerLinks = [["/browse", "Home"], ["/movies", "Movies"], ["/series", "Series"], ["/documentaries", "Documentaries"], ["/genres", "Genres"], ["/my-list", "My List"]];

export function Navbar() {
  const { user, logout } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const staff = user ? [
    can(user.role, "CONTENT_EDITOR") && ["/studio", "Studio"],
    can(user.role, "MEDIA_OPS") && ["/media-ops", "Media Ops"],
    can(user.role, "SUBSCRIPTION_SUPPORT") && ["/support", "Support"],
    can(user.role, "MEDIA_OPS") && ["/admin/incidents", "Incidents"],
    user.role === "ADMIN" && ["/admin", "Admin"],
  ].filter(Boolean) as string[][] : [];
  const link = (href: string, label: string) => (
    <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined}
      className={`rounded px-2 py-1 text-sm transition hover:text-white ${path === href || (href !== "/admin" && path.startsWith(href + "/")) ? "font-semibold text-white" : "text-zinc-400"}`}>{label}</Link>
  );
  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-ink/85 backdrop-blur">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:rounded focus:bg-white focus:px-3 focus:py-1 focus:text-black">Skip to content</a>
      <nav className="flex h-16 items-center gap-4 px-4 sm:px-8" aria-label="Main">
        <Link href={user ? "/browse" : "/"} className="text-xl font-black tracking-tight"><span className="text-brand">Stream</span>Sphere</Link>
        <div className="hidden flex-1 items-center gap-1 lg:flex">
          {user && viewerLinks.map(([h, l]) => link(h, l))}
          {staff.length > 0 && <span className="mx-2 h-5 w-px bg-line" aria-hidden />}
          {staff.map(([h, l]) => link(h, l))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {user && <Link href="/search" className="btn-ghost px-3" aria-label="Search">⌕ <span className="hidden sm:inline">Search</span></Link>}
          {user ? (
            <>
              <Link href="/account" className="hidden text-sm text-zinc-300 hover:text-white sm:block">{user.name} <span className="text-xs text-muted">({user.role.replace("_", " ").toLowerCase()})</span></Link>
              <button className="btn-ghost" onClick={async () => { await logout(); router.push("/"); }}>Sign out</button>
            </>
          ) : (
            <>
              <Link href="/login" className="btn-ghost">Sign in</Link>
              <Link href="/register" className="btn-primary">Join now</Link>
            </>
          )}
          {user && <button className="btn-ghost px-3 lg:hidden" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(!open)}>☰<span className="sr-only">Menu</span></button>}
        </div>
      </nav>
      {open && user && (
        <div id="mobile-nav" className="flex flex-col gap-1 border-t border-line px-4 py-3 lg:hidden">
          {viewerLinks.map(([h, l]) => link(h, l))}
          {[["/playlists", "Playlists"], ["/history", "History"], ["/plans", "Plans"], ["/account", "Account"]].map(([h, l]) => link(h, l))}
          {staff.map(([h, l]) => link(h, l))}
        </div>
      )}
    </header>
  );
}
