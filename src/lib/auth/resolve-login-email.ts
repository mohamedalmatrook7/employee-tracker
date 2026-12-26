import "server-only";

import { createServiceRoleClient } from "@/lib/supabase/service-role";

const USERNAME_RE = /^[a-z0-9._]{3,30}$/;

/**
 * Resolves a "username or email" login identifier to the email
 * `signInWithPassword` actually needs, without ever sending that email to
 * the browser. A user created without a real address (see
 * createUserAccount) has `profiles.email = null` and only a generated
 * internal address on `auth.users` — the service-role admin API is the
 * only way to read that, since it's not exposed through RLS.
 */
export async function resolveLoginEmail(
  identifier: string
): Promise<string | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) return trimmed;

  const username = trimmed.toLowerCase();
  if (!USERNAME_RE.test(username)) return null;

  const serviceRole = createServiceRoleClient();
  const { data: profile } = await serviceRole
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();
  if (!profile) return null;

  const { data } = await serviceRole.auth.admin.getUserById(profile.id);
  return data.user?.email ?? null;
}
