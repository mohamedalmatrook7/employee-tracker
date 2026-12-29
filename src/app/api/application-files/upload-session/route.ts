import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { getDriveStatus, getOrCreateApplicationFolder, createResumableUploadSession } from "@/lib/google-drive/client";
import { MAX_UPLOAD_BYTES } from "@/lib/google-drive/config";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

const bodySchema = z.object({
  applicationId: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
});

// POST /api/application-files/upload-session — creates the pending DB row
// and a Google Drive resumable upload session for one file. The browser
// then PUTs the file straight to Drive using the returned uploadUrl (never
// through this server, so Vercel's request-size limit doesn't apply).
export async function POST(request: NextRequest) {
  const { supabase, user, profile } = await requireUser();
  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "invalid_input" },
      { status: 400 }
    );
  }
  const { applicationId, fileName, sizeBytes } = parsed.data;

  if (!fileName.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json({ error: "not_pdf" }, { status: 400 });
  }

  const { data: application } = await supabase
    .from("applications")
    .select("id, application_date")
    .eq("id", applicationId)
    .maybeSingle();
  if (!application) {
    return NextResponse.json({ error: "application_not_found" }, { status: 404 });
  }

  const status = await getDriveStatus();
  if (!status.configured) {
    return NextResponse.json({ error: "not_configured" }, { status: 409 });
  }
  if (!status.connected) {
    return NextResponse.json({ error: "not_connected" }, { status: 409 });
  }

  const { data: row, error: insertError } = await supabase
    .from("application_files")
    .insert({
      supervisor_id: user.id,
      application_id: applicationId,
      file_name: fileName,
      size_bytes: sizeBytes,
    })
    .select("id")
    .single();
  if (insertError || !row) {
    return NextResponse.json(
      { error: insertError?.message ?? "insert_failed" },
      { status: 400 }
    );
  }

  try {
    const username = profile.username || user.id;
    const folderId = await getOrCreateApplicationFolder(
      username,
      application.application_date,
      application.id
    );
    const uploadUrl = await createResumableUploadSession({
      fileName,
      sizeBytes,
      parentFolderId: folderId,
      // Tags the Drive file with this row's id so it can always be found
      // again by exactly this row later (sweep/cancel/delete), even if
      // another file in the same application shares its name. See
      // findDriveFileByOwner in client.ts.
      applicationFileId: row.id,
      // The browser's own Origin, so Google enables CORS PUTs to the
      // session URI from wherever this app is actually deployed (and from
      // http://localhost:3000 in local dev) — see client.ts.
      origin: request.headers.get("origin"),
    });
    return NextResponse.json({ fileId: row.id, uploadUrl });
  } catch (err) {
    // Don't leave an orphaned pending row behind if Drive couldn't start
    // the session (full, unreachable, connection lost, etc). Migration
    // 0011 doesn't grant `authenticated` DELETE on application_files at
    // all (see CLAUDE.md) — this needs the service-role client, the same
    // as every other application_files delete in the app, or the cleanup
    // silently fails and the row sits "pending" until the next sweep.
    await createServiceRoleClient().from("application_files").delete().eq("id", row.id);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "drive_error" },
      { status: 502 }
    );
  }
}
