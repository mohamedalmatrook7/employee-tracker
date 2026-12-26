"use client";

import { useEffect, useState } from "react";
import { Download, Languages } from "lucide-react";

import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The install-instructions dialog always opens in English (LTR) with its own
 * toggle to Arabic (RTL) and back — independent of the site's language, which
 * only controls the "Install app" button label itself.
 */
const DIALOG_STRINGS = {
  en: {
    iosTitle: "Install this app",
    iosStep1: "Open this site in Safari.",
    iosStep2: "Tap the Share icon.",
    iosStep3: 'Scroll down and tap "Add to Home Screen".',
    manualTitle: "Install this app",
    manualSteps:
      'Open your browser\'s menu and look for "Install app" or "Add to Home screen".',
    gotIt: "Got it",
    switchTo: "العربية",
  },
  ar: {
    iosTitle: "تثبيت التطبيق",
    iosStep1: "افتح الموقع عبر متصفح Safari.",
    iosStep2: "اضغط على أيقونة المشاركة (Share).",
    iosStep3: 'مرّر لأسفل واختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).',
    manualTitle: "تثبيت التطبيق",
    manualSteps:
      'افتح قائمة المتصفح وابحث عن خيار "تثبيت التطبيق" أو "إضافة إلى الشاشة الرئيسية".',
    gotIt: "حسنًا",
    switchTo: "English",
  },
} as const;

type DialogLocale = keyof typeof DIALOG_STRINGS;

/** Non-standard event Chrome/Edge/Android fire when the app is installable. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function isIOS(): boolean {
  const ua = window.navigator.userAgent;
  // iPadOS 13+ reports as "MacIntel" but, unlike a real Mac, has touch points.
  const isIPadOS =
    window.navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || isIPadOS;
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari's own (non-standard) flag.
    (window.navigator as { standalone?: boolean }).standalone === true
  );
}

/**
 * "Install app" button. Shows the real browser install prompt where
 * available (Chrome/Edge/Android), a Safari "Add to Home Screen" dialog on
 * iOS/iPadOS, and brief manual steps everywhere else. Hidden once the app is
 * already running installed.
 */
export function InstallAppButton() {
  const { t } = useI18n();
  const [installed, setInstalled] = useState(true); // assume installed until checked, to avoid a flash
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [iosDialogOpen, setIosDialogOpen] = useState(false);
  const [manualDialogOpen, setManualDialogOpen] = useState(false);
  // Dialog always opens in English regardless of the site language.
  const [dialogLocale, setDialogLocale] = useState<DialogLocale>("en");
  const d = DIALOG_STRINGS[dialogLocale];
  const dialogDir = dialogLocale === "ar" ? "rtl" : "ltr";

  function toggleDialogLocale() {
    setDialogLocale((l) => (l === "en" ? "ar" : "en"));
  }

  useEffect(() => {
    setInstalled(isStandalone());
    setIos(isIOS());

    function onBeforeInstallPrompt(e: Event) {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    }
    function onAppInstalled() {
      setInstalled(true);
      setDeferredPrompt(null);
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (installed) return null;

  async function handleClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      return;
    }
    if (ios) {
      setDialogLocale("en");
      setIosDialogOpen(true);
      return;
    }
    setDialogLocale("en");
    setManualDialogOpen(true);
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={handleClick}>
        <Download className="h-4 w-4" />
        {t("pwa.install")}
      </Button>

      <Dialog open={iosDialogOpen} onOpenChange={setIosDialogOpen}>
        <DialogContent dir={dialogDir}>
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2">
              {d.iosTitle}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-xs font-normal"
                onClick={toggleDialogLocale}
              >
                <Languages className="h-3.5 w-3.5" />
                {d.switchTo}
              </Button>
            </DialogTitle>
            <DialogDescription asChild>
              <ol className="list-decimal space-y-1.5 ps-5 text-start">
                <li>{d.iosStep1}</li>
                <li>{d.iosStep2}</li>
                <li>{d.iosStep3}</li>
              </ol>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setIosDialogOpen(false)}>{d.gotIt}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={manualDialogOpen} onOpenChange={setManualDialogOpen}>
        <DialogContent dir={dialogDir}>
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2">
              {d.manualTitle}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-xs font-normal"
                onClick={toggleDialogLocale}
              >
                <Languages className="h-3.5 w-3.5" />
                {d.switchTo}
              </Button>
            </DialogTitle>
            <DialogDescription>{d.manualSteps}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setManualDialogOpen(false)}>
              {d.gotIt}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
