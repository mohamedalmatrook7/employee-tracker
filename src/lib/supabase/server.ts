import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import type { Database } from "@/lib/database.types";

/**
 * Cookie-session Supabase client for Server Components, Server Actions and
 * Route Handlers (including PDF/Excel/print routes). Runs as the
 * signed-in user — every query is subject to RLS. This must be the only
 * client used for normal app data access; use
 * `@/lib/supabase/service-role` only for user administration.
 */
export function createClient() {
  const cookieStore = cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component that can't set cookies (no
            // response to attach to) — middleware refreshes the session on
            // every request, so this is safe to ignore.
          }
        },
      },
    }
  );
}
