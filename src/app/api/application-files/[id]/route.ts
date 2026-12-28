import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { findOrphanDriveFileId, loadOwnedApplicationFile } from "@/lib/application-files/server";
import { trashDriveFile } from "@/lib/google-drive/client";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

const bodySchema = z.object({ driveFileId: z.string().min(1).nullable().optional() });

// DELETE /api/application-files/[id] — moves the Drive file to trash, then
// removes the DB row. If Drive can't be reached, nothing is deleted.
//
// The row delete itself uses the service-role client: migration 0011
// intentionally doesn't grant `authenticated` DELETE on application_files
// (a direct REST delete would remove the record but leave the PDF
// orphaned in Drive forever). Ownership is already verified above via the
// RLS-scoped select in loadOwnedApplicationFile, so this never deletes a
// row the caller doesn't own. See CLAUDE.md.
export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  const { supabase, file } = await loadOwnedApplicationFile(params.id);
  if (!file) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);

  const driveFileId =
    file.drive_file_id ??
    (await findOrphanDriveFileId(supabase, file, parsed.success ? parsed.data.driveFileId : null));

  if (driveFileId) {
    try {
      await trashDriveFile(driveFileId);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "drive_unreachable" },
        { status: 502 }
      );
    }
  }

  const serviceRole = createServiceRoleClient();
  const { error } = await serviceRole
    .from("application_files")
    .delete()
    .eq("id", file.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  revalidatePath(`/applications/${file.application_id}`);
  return NextResponse.json({});
}
