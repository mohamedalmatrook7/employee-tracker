import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/middleware";

export function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Run on every path except static assets and the files that must stay
     * reachable without login: the PWA manifest, the apple touch icon, and
     * the icons directory (so the install prompt works from /login too).
     */
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|apple-icon.png|icons/|logo_moe.png).*)",
  ],
};
