"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";
import { useCurrentUser } from "@/lib/current-user";
import { createClient } from "@/lib/supabase/client";
import { LanguageToggle } from "@/components/language-toggle";
import { AppSidebar } from "@/components/app-sidebar";
import { NAV_LINKS, ADMIN_NAV_LINKS, type NavLink } from "@/components/app-nav-links";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function NavLinkItem({
  link,
  active,
  t,
}: {
  link: NavLink;
  active: boolean;
  t: (key: string) => string;
}) {
  const Icon = link.icon;
  return (
    <Link
      href={link.href}
      // Don't prefetch/cache these routes — always fetch fresh on click so
      // lists never show a stale (pre-change) snapshot.
      prefetch={false}
      className={cn(
        "flex items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors",
        active
          ? "bg-secondary text-secondary-foreground"
          : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {t(link.labelKey)}
    </Link>
  );
}

export function AppNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { t, locale } = useI18n();
  const { profile, isAdmin } = useCurrentUser();

  const containerRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  // Starts false (sidebar) so there's never a flash of an overflowing nav
  // before the first measurement — measured synchronously before paint.
  const [fits, setFits] = useState(false);

  const fullName = profile.full_name || profile.email || "?";
  const initials = fullName
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const allLinks = isAdmin ? [...NAV_LINKS, ...ADMIN_NAV_LINKS] : NAV_LINKS;

  // The desktop nav must stay on one line with no wrap and no scrollbar —
  // wherever the full nav (app name + every link + language toggle +
  // account button, all unwrapped) wouldn't fit on one line, fall back to
  // the sidebar instead. Measured against an off-screen replica (`shadowRef`)
  // of that exact content, since the visible row itself hides/shows based
  // on the very value we're computing.
  useLayoutEffect(() => {
    const container = containerRef.current;
    const shadow = shadowRef.current;
    if (!container || !shadow) return;

    function measure() {
      const available = container!.clientWidth;
      const needed = shadow!.scrollWidth;
      setFits(needed <= available);
    }

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => ro.disconnect();
  }, [allLinks.length, fullName, locale]);

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-40 border-b bg-background">
      {/* Full viewport width, not max-w-6xl like `main` — the nav needs every
          pixel it can get to stay on one line on wide-but-not-huge admin
          screens; capping it to the content column's width would force the
          sidebar even when there's plenty of room either side. */}
      <div ref={containerRef} className="flex h-14 items-center gap-x-6 px-4">
        {!fits && <AppSidebar />}
        {fits && <span className="text-base font-bold">{t("nav.appName")}</span>}

        {fits && (
          <nav className="flex flex-nowrap items-center gap-1">
            {allLinks.map((link) => (
              <NavLinkItem
                key={link.href}
                link={link}
                active={pathname === link.href || pathname.startsWith(`${link.href}/`)}
                t={t}
              />
            ))}
          </nav>
        )}

        <div className="ms-auto flex items-center gap-2">
          <LanguageToggle />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="flex items-center gap-2 px-2"
                aria-label={t("nav.account")}
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                  {initials || "?"}
                </span>
                <span className="hidden text-sm font-medium md:inline">
                  {fullName}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="flex flex-col">
                <span>{fullName}</span>
                {profile.email && (
                  <span className="text-xs font-normal text-muted-foreground" dir="ltr">
                    {profile.email}
                  </span>
                )}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={handleSignOut}>
                <LogOut className="h-4 w-4" />
                {t("nav.signOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Off-screen replica of the full-nav header content (app name + every
          link + language toggle + account button, all unwrapped), used only
          to measure whether it fits on one line. The outer wrapper is a
          normal in-flow block (not `position: fixed`) with `height: 0` and
          `overflow: hidden` — that reliably contains the absolutely
          positioned, naturally-wide replica inside it without ever leaking
          into the page's own scrollable area. (A `position: fixed` wrapper
          was tried first but doesn't get clipped the same way, and its
          block-direction alignment under `dir="rtl"` pushed it to a
          negative x offset that *did* leak into `document.scrollWidth`.) */}
      <div aria-hidden style={{ position: "relative", height: 0, overflow: "hidden" }}>
        <div
          ref={shadowRef}
          dir="ltr"
          className="absolute start-0 top-0 flex w-max flex-nowrap items-center gap-x-6 whitespace-nowrap px-4"
        >
          <span className="text-base font-bold">{t("nav.appName")}</span>
          <nav className="flex flex-nowrap items-center gap-1">
            {allLinks.map((link) => (
              <span
                key={link.href}
                className="flex items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium"
              >
                <link.icon className="h-4 w-4 shrink-0" />
                {t(link.labelKey)}
              </span>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <span className="flex items-center gap-2 px-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold">
                {initials || "?"}
              </span>
              <span className="text-sm font-medium">{fullName}</span>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
