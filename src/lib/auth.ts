import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/database.types";

/**
 * Verifies the real Supabase session and loads the matching profile. Signs
 * the request out and sends it to /login if there's no session, no profile,
 * or the profile has been disabled — middleware already redirects
 * unauthenticated visitors, but every server action / route handler must
 * check this itself too (middleware can't protect server actions).
 */
export async function requireUser() {
  const supabase = createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    redirect("/login?error=disabled");
  }

  return { supabase, user, profile: profile as Profile };
}

/**
 * Like {@link requireUser}, but also requires the admin role.
 *
 * Note on `/schools` and `/users`: `(app)/loading.tsx` makes every page in
 * that segment stream behind a Suspense boundary, so by the time this
 * redirect() fires here the 200 response/loading shell has already been
 * sent — Next falls back to a `<meta http-equiv="refresh">` tag instead of
 * a real 30x, so a non-admin briefly sees the loading skeleton before
 * landing on /dashboard about a second later. Verified this never streams
 * any real data first: the redirect() throw aborts the rest of the Server
 * Component (listUsers()/the schools query never runs), so the shell sent
 * before the redirect contains no admin-only content. Avoiding the delay
 * would mean pulling these two routes out of the shared loading.tsx
 * segment — not done, since there's no actual data exposure to fix.
 */
export async function requireAdmin() {
  const ctx = await requireUser();
  if (ctx.profile.role !== "admin") {
    redirect("/dashboard");
  }
  return ctx;
}
