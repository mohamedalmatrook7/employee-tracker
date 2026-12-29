import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";

import { requireAdmin } from "@/lib/auth";
import { OAUTH_STATE_COOKIE, getDriveEnv } from "@/lib/google-drive/config";
import {
  exchangeCodeForTokens,
  getAboutForToken,
  saveConnection,
} from "@/lib/google-drive/client";

// GET /api/google-drive/callback — Google redirects here after the admin
// consents. Admin-only (requireAdmin also covers "signed out mid-flow").
export async function GET(request: NextRequest) {
  await requireAdmin();

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  const redirect = (params: Record<string, string>) => {
    const target = new URL("/users", url.origin);
    for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
    return NextResponse.redirect(target);
  };

  const cookieStore = cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  cookieStore.delete(OAUTH_STATE_COOKIE);

  if (oauthError) {
    return redirect({ drive_error: "denied" });
  }
  if (!code || !state || !expectedState || state !== expectedState) {
    return redirect({ drive_error: "state" });
  }

  const env = getDriveEnv();
  if (!env) {
    return redirect({ drive_error: "not_configured" });
  }

  try {
    const redirectUri = `${url.origin}/api/google-drive/callback`;
    const tokens = await exchangeCodeForTokens(code, redirectUri);
    if (!tokens.refresh_token) {
      // Google only returns a refresh token on first consent (access_type
      // offline + prompt consent should always trigger this, but guard
      // anyway) — without it we can't mint access tokens later.
      return redirect({ drive_error: "no_refresh_token" });
    }

    const about = await getAboutForToken(tokens.access_token);
    if (about.email.toLowerCase() !== env.accountEmail.toLowerCase()) {
      return redirect({ drive_error: "wrong_account" });
    }

    await saveConnection({
      accountEmail: about.email,
      refreshToken: tokens.refresh_token,
    });

    return redirect({ drive_connected: "1" });
  } catch {
    return redirect({ drive_error: "unknown" });
  }
}
