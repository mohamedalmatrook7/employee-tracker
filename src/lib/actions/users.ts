"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { requireAdmin } from "@/lib/auth";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { z } from "zod";

export type UserStatus = "invited" | "active" | "disabled";

export type UserRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: "admin" | "user";
  is_active: boolean;
  status: UserStatus;
};

function siteOrigin() {
  // Prefer the request's own origin (works for any deployment/preview URL)
  // over a hardcoded env var.
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : process.env.NEXT_PUBLIC_SITE_URL ?? "";
}

/** List every user with their invited/active/disabled status. Admin only. */
export async function listUsers(): Promise<{ users?: UserRow[]; error?: string }> {
  const { supabase } = await requireAdmin();

  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id, full_name, email, role, is_active")
    .order("full_name");
  if (error) return { error: error.message };

  // last_sign_in_at lives on auth.users, not profiles — only the service-role
  // client can read it, to tell "invited" (never signed in) from "active".
  const serviceRole = createServiceRoleClient();
  const signedInIds = new Set<string>();
  let page = 1;
  for (;;) {
    const { data, error: listError } = await serviceRole.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (listError) break;
    for (const u of data.users) {
      if (u.last_sign_in_at) signedInIds.add(u.id);
    }
    if (data.users.length < 200) break;
    page += 1;
  }

  const users: UserRow[] = (profiles ?? []).map((p) => ({
    ...p,
    status: !p.is_active ? "disabled" : signedInIds.has(p.id) ? "active" : "invited",
  }));

  return { users };
}

const createUserSchema = z.object({
  fullName: z.string().trim().min(1, "Name is required").max(200),
  email: z.string().trim().email("Enter a valid email"),
});

/**
 * Creates an auth.users row (confirmed, no password yet) plus the matching
 * profiles row, both via the service-role client (profiles has no INSERT
 * policy for `authenticated` — only service_role can create one). If the
 * profile insert fails, the just-created auth user is deleted again so a
 * half-finished signup never lingers as an unusable, profile-less account.
 *
 * Returns a one-time set-password link built from the token's hashed_token,
 * never Supabase's own action_link (which would verify the token on first
 * GET — exactly what a chat-app link preview would trigger).
 *
 * Uses a "recovery" link, not "invite": `createUser` sets `email_confirm:
 * true` so the account is already confirmed, and GoTrue's `generateLink`
 * rejects type "invite" for an already-confirmed user ("A user with this
 * email address has already been registered"). "recovery" works for any
 * existing user regardless of confirmation state, so it covers this first
 * link the same way it covers later resets.
 */
export async function createUserAccount(
  values: unknown
): Promise<{ link?: string; error?: string }> {
  const parsed = createUserSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  await requireAdmin();
  const { fullName, email } = parsed.data;
  const serviceRole = createServiceRoleClient();

  const { data: created, error: createError } =
    await serviceRole.auth.admin.createUser({
      email,
      email_confirm: true,
    });
  if (createError || !created.user) {
    return { error: createError?.message ?? "Could not create the user." };
  }

  const { error: profileError } = await serviceRole.from("profiles").insert({
    id: created.user.id,
    full_name: fullName,
    email,
    role: "user",
    is_active: true,
  });
  if (profileError) {
    // Roll back the orphaned auth user — without a profile row it can never
    // pass requireUser()/RLS, so leaving it around would just be a broken,
    // unusable account with no way to retry under the same email.
    await serviceRole.auth.admin.deleteUser(created.user.id);
    return { error: profileError.message };
  }

  const link = await buildSetPasswordLink(serviceRole, "recovery", email);
  revalidatePath("/users");
  if (!link) {
    return {
      error:
        "User created, but the link failed to generate. Use \"Resend invite link\" from the list.",
    };
  }
  return { link };
}

/** A fresh set-password link for a user who never set a password, or whose link expired. */
export async function resendInviteLink(
  email: string
): Promise<{ link?: string; error?: string }> {
  await requireAdmin();
  const serviceRole = createServiceRoleClient();
  const link = await buildSetPasswordLink(serviceRole, "recovery", email);
  if (!link) return { error: "Could not generate a new link." };
  return { link };
}

/** A password-reset link for an existing, already-active user. */
export async function generatePasswordResetLink(
  email: string
): Promise<{ link?: string; error?: string }> {
  await requireAdmin();
  const serviceRole = createServiceRoleClient();
  const link = await buildSetPasswordLink(serviceRole, "recovery", email);
  if (!link) return { error: "Could not generate a reset link." };
  return { link };
}

async function buildSetPasswordLink(
  serviceRole: ReturnType<typeof createServiceRoleClient>,
  type: "invite" | "recovery",
  email: string
): Promise<string | null> {
  const { data, error } = await serviceRole.auth.admin.generateLink({
    type,
    email,
  });
  if (error || !data.properties?.hashed_token) return null;

  const origin = siteOrigin();
  const params = new URLSearchParams({
    token_hash: data.properties.hashed_token,
    type,
  });
  return `${origin}/set-password?${params.toString()}`;
}

export async function disableUser(id: string): Promise<{ error?: string }> {
  const { user } = await requireAdmin();
  if (id === user.id) {
    return { error: "You can't disable your own account." };
  }
  const serviceRole = createServiceRoleClient();
  const { error } = await serviceRole
    .from("profiles")
    .update({ is_active: false })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/users");
  return {};
}

export async function enableUser(id: string): Promise<{ error?: string }> {
  await requireAdmin();
  const serviceRole = createServiceRoleClient();
  const { error } = await serviceRole
    .from("profiles")
    .update({ is_active: true })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/users");
  return {};
}
