"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { managementSchema } from "@/lib/validation";

type ActionResult = { error?: string };

/** Managements are a shared reference list — only the admin may change them. */
export async function createManagement(
  values: unknown
): Promise<ActionResult> {
  const parsed = managementSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase, user } = await requireAdmin();

  const { error } = await supabase
    .from("managements")
    .insert({ supervisor_id: user.id, name: parsed.data.name });

  if (error) {
    if (error.code === "23505") {
      return { error: "A management with that name already exists." };
    }
    return { error: error.message };
  }
  revalidatePath("/managements");
  return {};
}

export async function renameManagement(
  id: string,
  values: unknown
): Promise<ActionResult> {
  const parsed = managementSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase } = await requireAdmin();

  const { error } = await supabase
    .from("managements")
    .update({ name: parsed.data.name })
    .eq("id", id);

  if (error) {
    if (error.code === "23505") {
      return { error: "A management with that name already exists." };
    }
    return { error: error.message };
  }

  // Refresh denormalized snapshots on applications still linked to this one.
  await supabase
    .from("applications")
    .update({ management_name: parsed.data.name })
    .eq("management_id", id);
  await supabase
    .from("incoming_cases")
    .update({ management_name: parsed.data.name })
    .eq("management_id", id);

  revalidatePath("/managements");
  revalidatePath("/dashboard");
  return {};
}

export async function deleteManagement(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  // A BEFORE DELETE trigger blocks this while any user's records reference it.
  const { error } = await supabase.from("managements").delete().eq("id", id);
  if (error) {
    return {
      error: error.code === "P0001" ? "IN_USE" : error.message,
    };
  }
  revalidatePath("/managements");
  return {};
}
