import { requireUser } from "@/lib/auth";
import { AppNav } from "@/components/app-nav";
import { RealtimeRefresher } from "@/components/realtime-refresher";
import { RefreshOnNavigate } from "@/components/refresh-on-navigate";
import { CurrentUserProvider } from "@/lib/current-user";
import { LocaleProvider } from "@/lib/i18n/provider";
import { getLocale } from "@/lib/i18n/server";

// Data is read fresh on every request (cookie-session queries, no caching
// across users), so opt the whole app segment out of static prerendering.
export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await requireUser();
  const locale = getLocale();

  return (
    <CurrentUserProvider profile={profile}>
      <LocaleProvider locale={locale}>
        <div className="min-h-screen bg-muted/20">
          <RealtimeRefresher />
          <RefreshOnNavigate />
          <AppNav />
          <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
        </div>
      </LocaleProvider>
    </CurrentUserProvider>
  );
}
