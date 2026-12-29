"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";
import { applicationSchema, feedbackSchema } from "@/lib/validation";
import { resolveManagement } from "@/lib/managements-helpers";
import type { createClient } from "@/lib/supabase/server";

type ActionResult = { error?: string; id?: string };
type DB = ReturnType<typeof createClient>;

/**
 * Revalidate every page that shows an application's derived state, so status
 * changes (e.g. adding feedback flips pending → done) show up everywhere: the
 * dashboard, the owning employee's page and the related management's page.
 */
async function revalidateAppPaths(supabase: DB, id: string) {
  const { data } = await supabase
    .from("applications")
    .select("employee_id, management_id")
    .eq("id", id)
    .maybeSingle();

  revalidatePath("/dashboard");
  revalidatePath("/employees");
  revalidatePath("/managements");
  revalidatePath(`/applications/${id}`);
  if (data?.employee_id) revalidatePath(`/employees/${data.employee_id}`);
  if (data?.management_id) revalidatePath(`/managements/${data.management_id}`);
}

export async function createApplication(values: unknown): Promise<ActionResult> {
  const parsed = applicationSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase, user, profile } = await requireUser();
  const v = parsed.data;

  // Employees are a shared list — just confirm it exists (RLS already
  // scopes the select to active users, so this also fails for anyone
  // disabled mid-session).
  const { data: employee } = await supabase
    .from("employees")
    .select("id")
    .eq("id", v.employee_id)
    .maybeSingle();
  if (!employee) return { error: "Employee not found." };

  const mgmt = await resolveManagement(
    supabase,
    user.id,
    profile.role === "admin",
    v.management_id ?? null,
    v.management_name ?? null
  );

  const { data, error } = await supabase
    .from("applications")
    .insert({
      supervisor_id: user.id,
      employee_id: v.employee_id,
      management_id: mgmt.management_id,
      management_name: mgmt.management_name,
      student_name: v.student_name?.trim() || null,
      student_cpr: v.student_cpr?.trim() || null,
      school_name: v.school_name?.trim() || null,
      content: v.content,
      application_date: v.application_date,
    })
    .select("id")
    .single();

  if (error) return { error: error.message };
  revalidatePath("/dashboard");
  revalidatePath("/employees");
  revalidatePath("/managements");
  revalidatePath(`/employees/${v.employee_id}`);
  if (mgmt.management_id) revalidatePath(`/managements/${mgmt.management_id}`);
  return { id: data.id };
}

export async function updateApplication(
  id: string,
  values: unknown
): Promise<ActionResult> {
  const parsed = applicationSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase, user, profile } = await requireUser();
  const v = parsed.data;

  const mgmt = await resolveManagement(
    supabase,
    user.id,
    profile.role === "admin",
    v.management_id ?? null,
    v.management_name ?? null
  );

  const { error } = await supabase
    .from("applications")
    .update({
      employee_id: v.employee_id,
      management_id: mgmt.management_id,
      management_name: mgmt.management_name,
      student_name: v.student_name?.trim() || null,
      student_cpr: v.student_cpr?.trim() || null,
      school_name: v.school_name?.trim() || null,
      content: v.content,
      application_date: v.application_date,
    })
    .eq("id", id);

  if (error) return { error: error.message };
  revalidatePath("/dashboard");
  revalidatePath("/employees");
  revalidatePath("/managements");
  revalidatePath(`/applications/${id}`);
  revalidatePath(`/employees/${v.employee_id}`);
  if (mgmt.management_id) revalidatePath(`/managements/${mgmt.management_id}`);
  return { id };
}

export async function deleteApplication(
  id: string,
  employeeId?: string
): Promise<ActionResult> {
  const { supabase } = await requireUser();
  // Capture the links before deleting so we can refresh the related pages.
  const { data: existing } = await supabase
    .from("applications")
    .select("employee_id, management_id")
    .eq("id", id)
    .maybeSingle();

  // Trash every attached PDF in Drive first. If Drive can't be reached,
  // delete nothing — the DB rows survive so the files aren't orphaned.
  // Rows that never got confirmed (status "pending", drive_file_id null)
  // can still have real bytes in Drive — the PUT can succeed even when
  // confirm never does — so those are looked up by their own
  // `applicationFileId` appProperty in the application's folder instead of
  // being skipped (not by file name — two files in one application can
  // share a name). Without this, deleting the whole application would
  // silently discard those rows without ever trashing their (unknown to
  // us) Drive files, leaving them orphaned forever with nothing left
  // pointing at them.
  const { data: files } = await supabase
    .from("application_files")
    .select("id, application_id, supervisor_id, drive_file_id")
    .eq("application_id", id);
  if (files && files.length > 0) {
    const { trashDriveFile } = await import("@/lib/google-drive/client");
    const { findOrphanDriveFileId } = await import("@/lib/application-files/server");
    try {
      for (const f of files) {
        const driveFileId = f.drive_file_id ?? (await findOrphanDriveFileId(supabase, f));
        if (driveFileId) await trashDriveFile(driveFileId);
      }
    } catch (err) {
      return {
        error:
          err instanceof Error
            ? err.message
            : "Could not remove the attached files from Drive.",
      };
    }

    // Delete the file rows with the service-role client: migration 0011
    // doesn't grant `authenticated` DELETE on application_files (see
    // CLAUDE.md), and a `applications_block_delete_with_files` trigger
    // blocks deleting the application below until its files are gone —
    // deleting is no longer left to `on delete cascade`.
    const { createServiceRoleClient } = await import("@/lib/supabase/service-role");
    const serviceRole = createServiceRoleClient();
    const { error: filesDeleteError } = await serviceRole
      .from("application_files")
      .delete()
      .eq("application_id", id);
    if (filesDeleteError) return { error: filesDeleteError.message };
  }

  const { error } = await supabase.from("applications").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/dashboard");
  revalidatePath("/employees");
  revalidatePath("/managements");
  const empId = existing?.employee_id ?? employeeId;
  if (empId) revalidatePath(`/employees/${empId}`);
  if (existing?.management_id)
    revalidatePath(`/managements/${existing.management_id}`);
  return {};
}

/** Create or edit feedback. Setting feedback_text flips status to "done". */
export async function saveFeedback(
  id: string,
  values: unknown
): Promise<ActionResult> {
  const parsed = feedbackSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase } = await requireUser();

  const { error } = await supabase
    .from("applications")
    .update({
      feedback_text: parsed.data.feedback_text,
      feedback_date: parsed.data.feedback_date,
    })
    .eq("id", id);

  if (error) return { error: error.message };
  await revalidateAppPaths(supabase, id);
  return { id };
}

/** Clear feedback, returning the application to "pending". */
export async function clearFeedback(id: string): Promise<ActionResult> {
  const { supabase } = await requireUser();
  const { error } = await supabase
    .from("applications")
    .update({ feedback_text: null, feedback_date: null })
    .eq("id", id);
  if (error) return { error: error.message };
  await revalidateAppPaths(supabase, id);
  return { id };
}
