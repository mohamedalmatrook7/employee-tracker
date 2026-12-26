import { LocaleProvider } from "@/lib/i18n/provider";
import { getLocale, getT } from "@/lib/i18n/server";
import { LanguageToggle } from "@/components/language-toggle";
import { InstallAppButton } from "@/components/install-app-button";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = getLocale();
  const t = getT(locale);

  return (
    <LocaleProvider locale={locale}>
      <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-muted/20 p-4">
        <div className="flex w-full max-w-sm items-center justify-between">
          <LanguageToggle />
          <InstallAppButton />
        </div>
        <div className="flex flex-col items-center gap-1 text-center">
          <h1 className="text-2xl font-bold tracking-tight">{t("nav.appName")}</h1>
          <p className="text-sm text-muted-foreground">{t("nav.appSubtitle")}</p>
        </div>
        <div className="w-full max-w-sm">{children}</div>
      </div>
    </LocaleProvider>
  );
}
