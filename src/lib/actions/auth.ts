"use server";

import { createClient } from "@/lib/supabase/server";
import { resolveLoginEmail } from "@/lib/auth/resolve-login-email";

/**
 * Signs in with a username-or-email identifier. Resolves the identifier to
 * an email server-side (see resolveLoginEmail) and signs in with the
 * cookie-session client so the session cookies land on this response —
 * the browser never sees the resolved email.
 *
 * Returns the same generic failure for an unknown username, a wrong
 * password, and a disabled account, so none of those can be distinguished
 * from the outside.
 */
export async function signInWithIdentifier(
  identifier: string,
  password: string
): Promise<{ ok: boolean }> {
  const email = await resolveLoginEmail(identifier);
  if (!email) return { ok: false };

  const supabase = createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error || !data.user) return { ok: false };

  const { data: profile } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    return { ok: false };
  }

  return { ok: true };
}
