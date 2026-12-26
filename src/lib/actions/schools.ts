"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { schoolSchema } from "@/lib/validation";

type ActionResult = { error?: string };

/** Schools are a shared reference list — only the admin may change them. */
export async function createSchool(values: unknown): Promise<ActionResult> {
  const parsed = schoolSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase } = await requireAdmin();

  const { error } = await supabase
    .from("schools")
    .insert({ name: parsed.data.name });

  if (error) {
    if (error.code === "23505") {
      return { error: "A school with that name already exists." };
    }
    return { error: error.message };
  }
  revalidatePath("/schools");
  return {};
}

export async function renameSchool(
  id: string,
  values: unknown
): Promise<ActionResult> {
  const parsed = schoolSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase } = await requireAdmin();

  const { error } = await supabase
    .from("schools")
    .update({ name: parsed.data.name })
    .eq("id", id);

  if (error) {
    if (error.code === "23505") {
      return { error: "A school with that name already exists." };
    }
    return { error: error.message };
  }
  revalidatePath("/schools");
  return {};
}

export async function deleteSchool(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  // A BEFORE DELETE trigger blocks this while any user's records reference it.
  const { error } = await supabase.from("schools").delete().eq("id", id);
  if (error) {
    return {
      error: error.code === "P0001" ? "IN_USE" : error.message,
    };
  }
  revalidatePath("/schools");
  return {};
}
