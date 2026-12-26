import Image from "next/image";

import { LocaleProvider } from "@/lib/i18n/provider";
import { getLocale } from "@/lib/i18n/server";
import { LanguageToggle } from "@/components/language-toggle";
import { InstallAppButton } from "@/components/install-app-button";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = getLocale();

  return (
    <LocaleProvider locale={locale}>
      <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-muted/20 p-4">
        <Image
          src="/logo_moe.png"
          alt=""
          width={3192}
          height={493}
          priority
          className="h-10 w-auto sm:h-12"
        />
        <div className="flex w-full max-w-sm items-center justify-between">
          <LanguageToggle />
          <InstallAppButton />
        </div>
        <div className="w-full max-w-sm">{children}</div>
      </div>
    </LocaleProvider>
  );
}
