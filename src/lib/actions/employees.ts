"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { employeeSchema } from "@/lib/validation";

type ActionResult = { error?: string; id?: string };

function normalize(values: { name: string; position?: string; email?: string }) {
  return {
    name: values.name.trim(),
    position: values.position?.trim() ? values.position.trim() : null,
    email: values.email?.trim() ? values.email.trim() : null,
  };
}

/** Employees are a shared reference list — only the admin may change them. */
export async function createEmployee(values: unknown): Promise<ActionResult> {
  const parsed = employeeSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase, user } = await requireAdmin();

  const { data, error } = await supabase
    .from("employees")
    .insert({ supervisor_id: user.id, ...normalize(parsed.data) })
    .select("id")
    .single();

  if (error) return { error: error.message };
  revalidatePath("/employees");
  revalidatePath("/dashboard");
  return { id: data.id };
}

export async function updateEmployee(
  id: string,
  values: unknown
): Promise<ActionResult> {
  const parsed = employeeSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const { supabase } = await requireAdmin();

  const { error } = await supabase
    .from("employees")
    .update(normalize(parsed.data))
    .eq("id", id);

  if (error) return { error: error.message };
  revalidatePath("/employees");
  revalidatePath(`/employees/${id}`);
  revalidatePath("/dashboard");
  return { id };
}

export async function deleteEmployee(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  // A BEFORE DELETE trigger blocks this while any user's records reference it.
  const { error } = await supabase.from("employees").delete().eq("id", id);
  if (error) {
    return {
      error: error.code === "P0001" ? "IN_USE" : error.message,
    };
  }
  revalidatePath("/employees");
  revalidatePath("/dashboard");
  return {};
}
