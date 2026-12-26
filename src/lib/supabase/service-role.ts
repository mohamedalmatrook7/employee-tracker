import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";

/**
 * Service-role Supabase client — bypasses RLS entirely. Server-only, and
 * reserved for user administration (creating/disabling users, generating
 * invite/recovery links). Never use this for normal app data reads/writes;
 * those must go through the cookie-session client in `@/lib/supabase/server`
 * so RLS enforces per-user isolation.
 */
export function createServiceRoleClient() {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    }
  );
}
