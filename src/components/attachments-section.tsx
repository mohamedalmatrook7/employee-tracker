"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  Eye,
  FileText,
  Loader2,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";

import type { ApplicationFile } from "@/lib/database.types";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";

const MAX_BYTES = 500 * 1024 * 1024;

function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

type LocalUpload = {
  clientId: string;
  fileId: string | null;
  fileName: string;
  sizeBytes: number;
  progress: number;
  // "staged": picked before the application exists yet (no network call
  // made — see the add-dialog flow in application-dialog.tsx). Everything
  // else is the normal immediate-upload flow.
  status: "staged" | "uploading" | "error" | "confirming";
  uploadUrl: string | null;
  file: File;
  errorKey: string | null;
  // Set as soon as the PUT to Drive finishes, *before* confirm runs — lets
  // cancelUpload trash the real Drive file even if the user cancels (or
  // confirm fails) in the window between "Drive has the bytes" and "our
  // row says ready". Without this, that file would be a silent orphan.
  driveFileId: string | null;
};

function putRange(
  uploadUrl: string,
  file: File,
  start: number,
  signal: AbortSignal,
  onProgress: (loaded: number) => void
): Promise<{ status: number; driveFileId?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    const total = file.size;
    xhr.setRequestHeader("Content-Range", `bytes ${start}-${total - 1}/${total}`);
    xhr.upload.onprogress = (e) => onProgress(start + e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body = JSON.parse(xhr.responseText) as { id?: string };
          resolve({ status: xhr.status, driveFileId: body.id });
        } catch {
          resolve({ status: xhr.status });
        }
      } else {
        reject(new Error(`upload_failed`));
      }
    };
    xhr.onerror = () => reject(new Error("network_error"));
    xhr.onabort = () => reject(new DOMException("aborted", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(file.slice(start));
  });
}

function queryUploadOffset(uploadUrl: string, total: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Range", `bytes */${total}`);
    xhr.onload = () => {
      if (xhr.status === 308) {
        const range = xhr.getResponseHeader("Range");
        const match = range ? /bytes=0-(\d+)/.exec(range) : null;
        resolve(match ? Number(match[1]) + 1 : 0);
      } else if (xhr.status >= 200 && xhr.status < 300) {
        resolve(total);
      } else {
        reject(new Error("status_failed"));
      }
    };
    xhr.onerror = () => reject(new Error("network_error"));
    xhr.send();
  });
}

export function AttachmentsSection({
  applicationId,
  initialFiles,
  scrollList = false,
}: {
  /** Null before the application is saved — picked files are staged locally and start uploading automatically once this becomes a real id (see the effect below). */
  applicationId: string | null;
  initialFiles: ApplicationFile[];
  /** Constrain the file list to its own scroll area (dialog usage) instead of growing with the page (detail-page usage). */
  scrollList?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [uploads, setUploads] = useState<LocalUpload[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [deleting, setDeleting] = useState<ApplicationFile | null>(null);
  const controllers = useRef<Map<string, AbortController>>(new Map());
  const inputRef = useRef<HTMLInputElement>(null);
  // Guards the "start uploading staged files" effect below so it only ever
  // fires once per application id — without this, React's Strict Mode
  // (on by default, active under `next dev`) double-invokes effects on
  // mount specifically to catch exactly this kind of non-idempotent side
  // effect, which was silently uploading every staged file twice.
  const startedUploadsForAppId = useRef<string | null>(null);
  const uploadsRef = useRef<LocalUpload[]>([]);
  uploadsRef.current = uploads;

  const readyFiles = initialFiles.filter((f) => f.status === "ready");

  const updateUpload = useCallback((clientId: string, patch: Partial<LocalUpload>) => {
    setUploads((prev) =>
      prev.map((u) => (u.clientId === clientId ? { ...u, ...patch } : u))
    );
  }, []);

  async function beginRealUpload(clientId: string, file: File, appId: string) {
    try {
      const res = await fetch("/api/application-files/upload-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: appId,
          fileName: file.name,
          sizeBytes: file.size,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        updateUpload(clientId, { status: "error", errorKey: json.error ?? "unknown" });
        return;
      }
      updateUpload(clientId, { status: "uploading", fileId: json.fileId, uploadUrl: json.uploadUrl });
      await runUpload(clientId, json.fileId, json.uploadUrl, file, 0);
    } catch {
      updateUpload(clientId, { status: "error", errorKey: "unknown" });
    }
  }

  // The add dialog creates the application only after the user picks files,
  // so applicationId starts null and files are staged (see startUpload).
  // Once the application is actually created, start the real uploads for
  // everything staged so far — same upload path as always, just deferred.
  //
  // The `startedUploadsForAppId` guard is set synchronously as the very
  // first thing inside the branch, before any `await`. React Strict Mode
  // runs this effect body twice on mount (by design, to catch exactly this
  // class of non-idempotent side effect) — the second invocation sees the
  // ref already set to this applicationId and does nothing, so every
  // staged file starts uploading exactly once no matter how many times the
  // effect itself is invoked.
  useEffect(() => {
    if (applicationId && startedUploadsForAppId.current !== applicationId) {
      startedUploadsForAppId.current = applicationId;
      const staged = uploadsRef.current.filter((u) => u.status === "staged");
      setUploads((prev) =>
        prev.map((u) => (u.status === "staged" ? { ...u, status: "uploading" as const } : u))
      );
      for (const u of staged) beginRealUpload(u.clientId, u.file, applicationId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId]);

  async function startUpload(file: File) {
    const clientId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      toast.error(t("attachments.errorNotPdf"));
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error(t("attachments.errorTooLarge"));
      return;
    }

    const local: LocalUpload = {
      clientId,
      fileId: null,
      fileName: file.name,
      sizeBytes: file.size,
      progress: 0,
      status: applicationId ? "uploading" : "staged",
      uploadUrl: null,
      file,
      errorKey: null,
      driveFileId: null,
    };
    setUploads((prev) => [...prev, local]);

    if (!applicationId) return; // staged — picked up by the effect above once saved
    await beginRealUpload(clientId, file, applicationId);
  }

  async function runUpload(
    clientId: string,
    fileId: string,
    uploadUrl: string,
    file: File,
    startAt: number
  ) {
    const controller = new AbortController();
    controllers.current.set(clientId, controller);
    try {
      const result = await putRange(uploadUrl, file, startAt, controller.signal, (loaded) => {
        updateUpload(clientId, { progress: Math.min(100, Math.round((loaded / file.size) * 100)) });
      });
      if (!result.driveFileId) {
        updateUpload(clientId, { status: "error", errorKey: "unknown" });
        return;
      }
      // The bytes are in Drive now, whether or not confirm below succeeds —
      // record the id immediately so a Cancel click in this window has a
      // real id to trash instead of leaving an orphan (a closed tab/crash
      // in this same window is instead caught by the server-side stale-
      // pending sweep, since there's no client state left to act on then).
      updateUpload(clientId, { status: "confirming", progress: 100, driveFileId: result.driveFileId });
      const confirmRes = await fetch(`/api/application-files/${fileId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveFileId: result.driveFileId }),
      });
      const confirmJson = await confirmRes.json();
      if (!confirmRes.ok) {
        updateUpload(clientId, { status: "error", errorKey: confirmJson.error ?? "unknown" });
        return;
      }
      setUploads((prev) => prev.filter((u) => u.clientId !== clientId));
      toast.success(t("attachments.uploaded"));
      router.refresh();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return; // cancelled — handled by cancelUpload
      }
      updateUpload(clientId, { status: "error", errorKey: "unknown" });
    } finally {
      controllers.current.delete(clientId);
    }
  }

  async function retryUpload(upload: LocalUpload) {
    if (!upload.fileId || !upload.uploadUrl) {
      startUpload(upload.file);
      setUploads((prev) => prev.filter((u) => u.clientId !== upload.clientId));
      return;
    }
    updateUpload(upload.clientId, { status: "uploading", errorKey: null });
    try {
      const offset = await queryUploadOffset(upload.uploadUrl, upload.file.size);
      await runUpload(upload.clientId, upload.fileId, upload.uploadUrl, upload.file, offset);
    } catch {
      updateUpload(upload.clientId, { status: "error", errorKey: "unknown" });
    }
  }

  async function cancelUpload(upload: LocalUpload) {
    controllers.current.get(upload.clientId)?.abort();
    setUploads((prev) => prev.filter((u) => u.clientId !== upload.clientId));
    if (upload.fileId) {
      // Pass along the Drive id if the PUT had already finished (even
      // though confirm hasn't run yet) — otherwise the server has no way
      // to know a real file is already sitting in Drive for this row.
      await fetch(`/api/application-files/${upload.fileId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveFileId: upload.driveFileId }),
      }).catch(() => {});
    }
  }

  function handleFiles(fileList: FileList | null) {
    if (!fileList) return;
    Array.from(fileList).forEach((file) => startUpload(file));
  }

  function errorMessage(key: string | null) {
    switch (key) {
      case "not_pdf":
        return t("attachments.errorNotPdf");
      case "not_connected":
      case "not_configured":
        return t("attachments.errorNotConnected");
      case "wrong_folder":
        return t("attachments.errorUnknown");
      default:
        return key?.toLowerCase().includes("space") || key?.toLowerCase().includes("quota")
          ? t("attachments.errorDriveFull")
          : t("attachments.errorUnknown");
    }
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
          dragOver ? "border-primary bg-primary/5" : "border-muted-foreground/25"
        }`}
      >
        <UploadCloud className="h-8 w-8 text-muted-foreground" />
        <p className="hidden text-sm text-muted-foreground sm:block">
          {t("attachments.dragDrop")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => inputRef.current?.click()}
        >
          {t("attachments.chooseFiles")}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {(uploads.length > 0 || readyFiles.length > 0) && (
        <div className={scrollList ? "max-h-64 space-y-2 overflow-y-auto pe-1" : "space-y-2"}>
          {/* Uploading / staged items */}
          {uploads.map((u) => (
            <div
              key={u.clientId}
              className="flex min-w-0 items-center gap-3 rounded-lg border bg-background p-3"
            >
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-medium" dir="auto">
                  {u.fileName}
                </p>
                {u.status === "error" ? (
                  <p className="text-xs text-destructive">{errorMessage(u.errorKey)}</p>
                ) : u.status === "staged" ? (
                  <p className="text-xs text-muted-foreground" dir="ltr">
                    {formatBytes(u.sizeBytes)} · {t("attachments.readyToUpload")}
                  </p>
                ) : (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${u.status === "confirming" ? 100 : u.progress}%` }}
                    />
                  </div>
                )}
              </div>
              {u.status === "error" ? (
                <Button variant="ghost" size="icon" onClick={() => retryUpload(u)}>
                  <RotateCcw className="h-4 w-4" />
                  <span className="sr-only">{t("attachments.retry")}</span>
                </Button>
              ) : u.status === "staged" ? null : (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
              )}
              <Button variant="ghost" size="icon" onClick={() => cancelUpload(u)}>
                <X className="h-4 w-4" />
                <span className="sr-only">
                  {u.status === "staged" ? t("common.remove") : t("attachments.cancel")}
                </span>
              </Button>
            </div>
          ))}

          {/* Ready files — a single row on desktop, stacked on phones. A
              `flex-wrap` row looks the same at a glance, but a flex item's
              intrinsic (unbroken) content width can still force the row
              wider than its container even with `truncate` + `min-w-0` —
              an actual flex-col/flex-row breakpoint switch doesn't have
              that failure mode, since each state is a real single line. */}
          {readyFiles.map((f) => (
            <div
              key={f.id}
              className="flex flex-col gap-3 rounded-lg border bg-background p-3 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 items-center gap-3">
                <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate text-sm font-medium" dir="auto">
                    {f.file_name}
                  </p>
                  <p className="text-xs text-muted-foreground" dir="ltr">
                    {formatBytes(f.size_bytes)} · {formatDateTime(f.created_at)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 gap-1 sm:ms-auto">
                <Button variant="ghost" size="icon" asChild>
                  <a href={`/api/application-files/${f.id}/view`} target="_blank" rel="noreferrer">
                    <Eye className="h-4 w-4" />
                    <span className="sr-only">{t("attachments.view")}</span>
                  </a>
                </Button>
                <Button variant="ghost" size="icon" asChild>
                  <a href={`/api/application-files/${f.id}/download`} download>
                    <Download className="h-4 w-4" />
                    <span className="sr-only">{t("common.download")}</span>
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-destructive"
                  onClick={() => setDeleting(f)}
                >
                  <Trash2 className="h-4 w-4" />
                  <span className="sr-only">{t("common.delete")}</span>
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("attachments.deleteTitle")}
        description={t("attachments.deleteDesc")}
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          if (!deleting) return;
          const res = await fetch(`/api/application-files/${deleting.id}`, {
            method: "DELETE",
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            const message =
              typeof json.error === "string" && json.error.toLowerCase().includes("reach")
                ? t("attachments.errorDriveUnreachable")
                : t("attachments.errorUnknown");
            toast.error(message);
            throw new Error(message);
          }
          toast.success(t("attachments.deleted"));
          router.refresh();
        }}
      />
    </div>
  );
}
