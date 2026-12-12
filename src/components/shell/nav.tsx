"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Briefcase, FileText, Gauge, KeyRound, Mail, Menu, Search, Send, Settings, Users, Workflow, Globe, X } from "lucide-react";
import { cn } from "@/components/cn";

/** Every page. Modules own their page; the nav is fixed so nobody edits this file concurrently. */
const NAV = [
  { href: "/", label: "Overview", icon: Gauge },
  { href: "/browse", label: "Browse jobs", icon: Globe },
  { href: "/jobs", label: "My jobs", icon: Briefcase },
  { href: "/searches", label: "Searches", icon: Search },
  { href: "/applications", label: "Applications", icon: Send },
  { href: "/contacts", label: "Contacts", icon: Users, coldEmail: true },
  { href: "/outreach", label: "Cold email", icon: Mail, coldEmail: true },
  { href: "/profile", label: "Profile & CVs", icon: FileText },
  { href: "/keys", label: "AI keys", icon: KeyRound },
  { href: "/runs", label: "Runs", icon: Workflow, admin: true },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar({ footer, dryRun, coldEmail, admin }: { footer: ReactNode; dryRun: boolean; coldEmail: boolean; admin: boolean }) {
  const path = usePathname();
  // Small screens: the nav and footer fold behind a Menu button instead of a cut-off sideways strip.
  const [open, setOpen] = useState(false);
  return (
    <aside className="border-b border-border bg-surface lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-56 lg:flex-col lg:border-b-0 lg:border-r">
      <div className="flex items-center justify-between px-4 py-4">
        <Link href="/" className="text-[15px] font-semibold tracking-tight">
          Jobingo
        </Link>
        <div className="flex items-center gap-2">
          {dryRun ? (
            <span title="DRY_RUN=true: nothing is submitted or sent" className="rounded border border-tone-amber/30 bg-tone-amber/10 px-1 font-mono text-[10px] uppercase text-tone-amber">
              Dry run
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="main-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg lg:hidden"
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
      </div>
      <nav id="main-nav" className={cn(open ? "grid" : "hidden", "grid-cols-2 gap-1 px-2 pb-2 sm:grid-cols-3 lg:flex lg:flex-1 lg:flex-col")}>
        {NAV.filter((n) => (coldEmail || !("coldEmail" in n)) && (admin || !("admin" in n))).map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px]",
                active ? "bg-surface-3 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>
      <div className={cn(open ? "block" : "hidden", "border-t border-border px-4 py-3 text-2xs text-subtle lg:block")}>{footer}</div>
    </aside>
  );
}
