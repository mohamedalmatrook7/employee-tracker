"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  ClipboardList,
  CalendarDays,
  Bell,
  Users,
  Building2,
  Inbox,
  School,
  UserCog,
  LogOut,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";
import { useCurrentUser } from "@/lib/current-user";
import { createClient } from "@/lib/supabase/client";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const links = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard },
  { href: "/incoming-cases", labelKey: "nav.incomingCases", icon: Inbox },
  { href: "/applications", labelKey: "nav.applications", icon: ClipboardList },
  { href: "/events", labelKey: "nav.events", icon: CalendarDays },
  { href: "/notices", labelKey: "nav.notices", icon: Bell },
  { href: "/employees", labelKey: "nav.employees", icon: Users },
  { href: "/managements", labelKey: "nav.managements", icon: Building2 },
];

const adminLinks = [
  { href: "/schools", labelKey: "nav.schools", icon: School },
  { href: "/users", labelKey: "nav.users", icon: UserCog },
];

export function AppNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();
  const { profile, isAdmin } = useCurrentUser();

  const fullName = profile.full_name || profile.email || "?";
  const initials = fullName
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const allLinks = isAdmin ? [...links, ...adminLinks] : links;

  return (
    <header className="sticky top-0 z-40 border-b bg-background">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
        <nav className="flex items-center gap-1 overflow-x-auto">
          {allLinks.map((link) => {
            const active =
              pathname === link.href || pathname.startsWith(`${link.href}/`);
            const Icon = link.icon;
            return (
              <Link
                key={link.href}
                href={link.href}
                // Don't prefetch/cache these routes — always fetch fresh on
                // click so lists never show a stale (pre-change) snapshot.
                prefetch={false}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-secondary text-secondary-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{t(link.labelKey)}</span>
              </Link>
            );
          })}
        </nav>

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
    </header>
  );
}
