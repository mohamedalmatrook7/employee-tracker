"use client";

import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X, LogOut } from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/provider";
import { dirFor } from "@/lib/i18n/config";
import { useCurrentUser } from "@/lib/current-user";
import { createClient } from "@/lib/supabase/client";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { NAV_LINKS, ADMIN_NAV_LINKS } from "@/components/app-nav-links";


/**
 * Below `lg` the top nav can't fit every link without a scrollbar or
 * wrapped text, so this slide-in sidebar replaces it. Anchored to the
 * inline-start edge so it opens from the right in Arabic (RTL) and the
 * left in English (LTR) — same side as its trigger button in AppNav.
 */
export function AppSidebar() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { t, locale } = useI18n();
  const { profile, isAdmin } = useCurrentUser();
  const rtl = dirFor(locale) === "rtl";

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const fullName = profile.full_name || profile.email || "?";
  const allLinks = isAdmin ? [...NAV_LINKS, ...ADMIN_NAV_LINKS] : NAV_LINKS;

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("nav.openMenu")}>
          <Menu className="h-5 w-5" />
        </Button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed inset-y-0 z-50 flex w-72 max-w-[85vw] flex-col gap-1 bg-background p-4 shadow-lg outline-none transition-transform duration-200 data-[state=open]:translate-x-0",
            rtl
              ? "end-0 border-s data-[state=closed]:translate-x-full"
              : "start-0 border-e data-[state=closed]:-translate-x-full"
          )}
        >
          <DialogPrimitive.Title className="flex items-center justify-between pb-2 text-lg font-bold">
            {t("nav.appName")}
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t("nav.closeMenu")}>
                <X className="h-5 w-5" />
              </Button>
            </DialogPrimitive.Close>
          </DialogPrimitive.Title>

          <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
            {allLinks.map((link) => {
              const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
              const Icon = link.icon;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  prefetch={false}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  {t(link.labelKey)}
                </Link>
              );
            })}
          </nav>

          <div className="space-y-2 border-t pt-3">
            <p className="truncate px-1 text-sm font-medium" dir="auto">
              {fullName}
            </p>
            <LanguageToggle />
            <Button
              variant="ghost"
              className="w-full justify-start gap-3 px-3"
              onClick={handleSignOut}
            >
              <LogOut className="h-4 w-4" />
              {t("nav.signOut")}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
