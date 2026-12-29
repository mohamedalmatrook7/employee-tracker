"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, HardDrive } from "lucide-react";
import { toast } from "sonner";

import {
  disconnectGoogleDrive,
  startGoogleDriveConnect,
  type DriveStatusView,
} from "@/lib/actions/google-drive";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/confirm-dialog";

function formatBytes(bytes: number | null | undefined) {
  if (bytes == null) return null;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

export function GoogleDriveSection({ status }: { status: DriveStatusView }) {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [connecting, setConnecting] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  useEffect(() => {
    const err = searchParams.get("drive_error");
    const ok = searchParams.get("drive_connected");
    if (err) {
      const message =
        err === "denied"
          ? t("googleDrive.error.denied")
          : err === "wrong_account"
            ? t("googleDrive.error.wrongAccount")
            : err === "not_configured"
              ? t("googleDrive.error.notConfigured")
              : err === "no_refresh_token"
                ? t("googleDrive.error.noRefreshToken")
                : err === "state"
                  ? t("googleDrive.error.state")
                  : t("googleDrive.error.unknown");
      toast.error(message);
      router.replace("/users");
    } else if (ok) {
      toast.success(t("googleDrive.connected"));
      router.replace("/users");
      router.refresh();
    }
  }, [searchParams, router, t]);

  async function handleConnect() {
    setConnecting(true);
    const res = await startGoogleDriveConnect();
    setConnecting(false);
    if (res.error || !res.url) {
      toast.error(res.error ?? t("googleDrive.error.unknown"));
      return;
    }
    window.location.href = res.url;
  }

  if (!status.configured) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <HardDrive className="h-4 w-4" />
            {t("googleDrive.title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {t("googleDrive.notConfigured")}
          </p>
        </CardContent>
      </Card>
    );
  }

  const freeLabel = formatBytes(status.freeBytes);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <HardDrive className="h-4 w-4" />
          {t("googleDrive.title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {status.connected ? (
          <>
            <div className="space-y-1 text-sm">
              <p>
                <span className="text-muted-foreground">{t("googleDrive.connectedAs")}: </span>
                <span dir="ltr">{status.accountEmail}</span>
              </p>
              {freeLabel && (
                <p>
                  <span className="text-muted-foreground">{t("googleDrive.freeSpace")}: </span>
                  <span dir="ltr">{freeLabel}</span>
                </p>
              )}
            </div>
            {status.error && (
              <p className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {t("googleDrive.connectionError")}
              </p>
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleConnect} disabled={connecting}>
                {connecting ? t("common.working") : t("googleDrive.reconnect")}
              </Button>
              <Button
                variant="ghost"
                className="text-destructive"
                onClick={() => setDisconnectOpen(true)}
              >
                {t("googleDrive.disconnect")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("googleDrive.notConnected")}</p>
            <Button onClick={handleConnect} disabled={connecting}>
              {connecting ? t("common.working") : t("googleDrive.connect")}
            </Button>
          </>
        )}
      </CardContent>

      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title={t("googleDrive.disconnectTitle")}
        description={t("googleDrive.disconnectDesc")}
        confirmLabel={t("googleDrive.disconnect")}
        onConfirm={async () => {
          const res = await disconnectGoogleDrive();
          if (res.error) {
            toast.error(res.error);
            throw new Error(res.error);
          }
          toast.success(t("googleDrive.disconnected"));
          router.refresh();
        }}
      />
    </Card>
  );
}
