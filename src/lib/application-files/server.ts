import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireUser } from "@/lib/auth";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { ApplicationFile, Database } from "@/lib/database.types";
import {
  findDriveFileByOwner,
  getDriveFileMetadata,
  getOrCreateApplicationFolder,
  trashDriveFile,
} from "@/lib/google-drive/client";

/** Loads an application_files row scoped to the signed-in user via RLS — returns file: null if it doesn't exist or isn't theirs. */
export async function loadOwnedApplicationFile(id: string) {
  const ctx = await requireUser();
  const { data } = await ctx.supabase
    .from("application_files")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return { ...ctx, file: (data ?? null) as ApplicationFile | null };
}

/**
 * Resolves the Drive folder a file's application uploads into — the same
 * deterministic id every caller gets (see getOrCreateApplicationFolder).
 * Used wherever we need to independently verify or look up a Drive file
 * without trusting anything the browser supplied, e.g. confirming an
 * upload or finding an unconfirmed file left behind in Drive to trash it.
 * Returns null if the application row can't be found (e.g. already
 * deleted).
 */
export async function resolveApplicationFolderId(
  supabase: SupabaseClient<Database>,
  file: Pick<ApplicationFile, "application_id" | "supervisor_id">
): Promise<string | null> {
  const { data: application } = await supabase
    .from("applications")
    .select("application_date")
    .eq("id", file.application_id)
    .maybeSingle();
  if (!application) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("username")
    .eq("id", file.supervisor_id)
    .maybeSingle();
  return getOrCreateApplicationFolder(
    profile?.username || file.supervisor_id,
    application.application_date,
    file.application_id
  );
}

/**
 * A row with no drive_file_id yet (still "pending") can still have real
 * bytes sitting in Drive — the PUT can finish before confirm runs, and
 * confirm can fail or never happen (cancel mid-confirm, a closed tab, a
 * failed confirm the user never retried). Finds that file so callers can
 * trash it instead of leaving it orphaned, in two steps:
 *   1. If the browser already knows a driveFileId (from its own completed
 *      PUT — see cancelUpload in attachments-section.tsx), verify it
 *      actually matches this row (its own `applicationFileId` appProperty,
 *      plus the right application's folder) before trusting it — it's
 *      client-supplied and otherwise forgeable (it must not become a way to
 *      trash an arbitrary file in the shared Drive account).
 *   2. Otherwise, look it up independently by that same appProperty within
 *      the folder this application's uploads resolve to — never from
 *      client input. Matching by the row's own id (not by file name) is
 *      what keeps this safe when two files in one application share a
 *      name: every Drive file is tagged with the id of the exact row that
 *      created it at upload-session time (see createResumableUploadSession
 *      / findDriveFileByOwner), so a same-named sibling can never be
 *      mistaken for it.
 */
export async function findOrphanDriveFileId(
  supabase: SupabaseClient<Database>,
  file: Pick<ApplicationFile, "id" | "application_id" | "supervisor_id">,
  claimedDriveFileId?: string | null
): Promise<string | null> {
  const expectedFolderId = await resolveApplicationFolderId(supabase, file);
  if (!expectedFolderId) return null;

  if (claimedDriveFileId) {
    try {
      const metadata = await getDriveFileMetadata(claimedDriveFileId);
      if (
        metadata.applicationFileId === file.id &&
        metadata.parents.includes(expectedFolderId)
      ) {
        return claimedDriveFileId;
      }
    } catch {
      // Not there, or not readable — fall through to the owner lookup.
    }
  }

  const found = await findDriveFileByOwner(expectedFolderId, file.id);
  return found?.id ?? null;
}

const STALE_PENDING_MINUTES = 15;
// A pending row with no matching Drive file yet is ambiguous — it either
// never reached Drive (safe to clean up) or its upload is still genuinely
// in flight (unsafe to touch). Uploads are capped at MAX_UPLOAD_BYTES
// (500 MB) but sent as a single PUT with no guaranteed minimum throughput,
// so a slow/unstable connection can legitimately still be mid-upload well
// past 15 minutes. Only treat "no Drive file found" as abandoned once it's
// been pending for a full day — long enough that no realistic upload is
// still running — to avoid deleting the record of an upload that's about
// to finish and would otherwise become a fresh, untracked orphan the
// instant its PUT completes.
const NO_DRIVE_FILE_STALE_HOURS = 24;

/**
 * Cleans up uploads abandoned mid-flight for one application: a row still
 * "pending" a long time after it was created almost certainly means the
 * browser was closed, the tab crashed, or a failed confirm was never
 * retried. There's no cron/background-job infra in this app, so this runs
 * opportunistically whenever someone actually loads the application's own
 * page — cheap when there's nothing stale (one indexed query, no Drive
 * calls), and self-healing otherwise. Never touches a row unless either a
 * Drive file was found and successfully trashed, or it's been pending so
 * long with no matching Drive file that an active upload can be ruled out
 * (see NO_DRIVE_FILE_STALE_HOURS) — if a Drive call itself fails, that row
 * is left for the next sweep rather than risk deleting the record of a
 * file we couldn't reach.
 */
export async function sweepStalePendingFiles(
  supabase: SupabaseClient<Database>,
  applicationId: string
): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_PENDING_MINUTES * 60 * 1000).toISOString();
  const noFileCutoff = new Date(Date.now() - NO_DRIVE_FILE_STALE_HOURS * 60 * 60 * 1000).toISOString();
  const { data: stale } = await supabase
    .from("application_files")
    .select("id, application_id, supervisor_id, created_at")
    .eq("application_id", applicationId)
    .eq("status", "pending")
    .lt("created_at", cutoff);
  if (!stale || stale.length === 0) return;

  const serviceRole = createServiceRoleClient();
  for (const f of stale) {
    try {
      const driveFileId = await findOrphanDriveFileId(supabase, f);
      if (driveFileId) {
        // The PUT really did finish and land in Drive — confirm just never
        // ran. Unambiguous: safe to clean up at the normal threshold.
        await trashDriveFile(driveFileId);
        await serviceRole.from("application_files").delete().eq("id", f.id);
      } else if (f.created_at < noFileCutoff) {
        // Nothing in Drive even after a full day — the upload never
        // reached Drive at all (closed tab before the PUT started, PUT
        // failed outright and was never retried). Nothing to trash.
        await serviceRole.from("application_files").delete().eq("id", f.id);
      }
      // Otherwise: no Drive file yet, but still within the grace period —
      // leave it. It may well still be uploading.
    } catch {
      // Drive unreachable or some other transient failure — leave this row
      // for the next visit to this page instead of guessing.
    }
  }
}
