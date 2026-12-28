import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { loadOwnedApplicationFile, resolveApplicationFolderId } from "@/lib/application-files/server";
import { getDriveFileMetadata } from "@/lib/google-drive/client";

const bodySchema = z.object({ driveFileId: z.string().min(1) });

// POST /api/application-files/[id]/confirm — called by the browser once its
// direct-to-Drive upload finishes. Independently re-checks with Google
// Drive that the file is really there, really a PDF, and in the right
// folder before marking the row "ready". Writing drive_file_id/status
// needs the service-role client: migration 0011 intentionally doesn't
// grant `authenticated` write access to those columns, so a user can never
// self-confirm a forged file id. See CLAUDE.md.
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const { supabase: userSupabase, file } = await loadOwnedApplicationFile(params.id);
  if (!file) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (file.status === "ready") return NextResponse.json({});

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  let metadata;
  try {
    metadata = await getDriveFileMetadata(parsed.data.driveFileId);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "drive_error" },
      { status: 502 }
    );
  }

  if (metadata.mimeType !== "application/pdf") {
    return NextResponse.json({ error: "not_pdf" }, { status: 400 });
  }

  // The driveFileId came from the browser and is otherwise forgeable — a
  // user could try to point their own pending row at a Drive file created
  // by a *different* row (e.g. another already-confirmed file in the same
  // application). Every file is tagged at session-creation time with the
  // applicationFileId of the row that started it (see
  // createResumableUploadSession), so this is what actually proves the
  // file belongs to this row, not just name/folder matching.
  if (metadata.applicationFileId !== file.id) {
    return NextResponse.json({ error: "wrong_file" }, { status: 400 });
  }

  // Confirm it landed in the folder we actually created for this
  // application, not some other Drive location.
  const expectedFolderId = await resolveApplicationFolderId(userSupabase, file);
  if (expectedFolderId && !metadata.parents.includes(expectedFolderId)) {
    return NextResponse.json({ error: "wrong_folder" }, { status: 400 });
  }

  const serviceRole = createServiceRoleClient();
  const { error } = await serviceRole
    .from("application_files")
    .update({
      drive_file_id: metadata.id,
      status: "ready",
      size_bytes: metadata.size,
    })
    .eq("id", file.id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  revalidatePath(`/applications/${file.application_id}`);
  return NextResponse.json({});
}
