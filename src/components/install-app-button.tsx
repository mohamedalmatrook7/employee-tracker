"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";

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
      setIosDialogOpen(true);
      return;
    }
    setManualDialogOpen(true);
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={handleClick}>
        <Download className="h-4 w-4" />
        {t("pwa.install")}
      </Button>

      <Dialog open={iosDialogOpen} onOpenChange={setIosDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("pwa.iosTitle")}</DialogTitle>
            <DialogDescription asChild>
              <ol className="list-decimal space-y-1.5 ps-5 text-start">
                <li>{t("pwa.iosStep1")}</li>
                <li>{t("pwa.iosStep2")}</li>
                <li>{t("pwa.iosStep3")}</li>
              </ol>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setIosDialogOpen(false)}>
              {t("pwa.gotIt")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={manualDialogOpen} onOpenChange={setManualDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("pwa.manualTitle")}</DialogTitle>
            <DialogDescription>{t("pwa.manualSteps")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setManualDialogOpen(false)}>
              {t("pwa.gotIt")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
