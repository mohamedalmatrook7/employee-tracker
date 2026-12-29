"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import crypto from "node:crypto";

import { requireAdmin } from "@/lib/auth";
import {
  buildAuthUrl,
  disconnectDrive,
  getDriveFreeSpace,
  getDriveStatus,
} from "@/lib/google-drive/client";
import { OAUTH_STATE_COOKIE } from "@/lib/google-drive/config";

export type DriveStatusView = {
  configured: boolean;
  connected: boolean;
  accountEmail?: string;
  connectedAt?: string | null;
  error?: string | null;
  freeBytes?: number | null;
  limitBytes?: number | null;
};

export async function getGoogleDriveStatus(): Promise<DriveStatusView> {
  await requireAdmin();
  const status = await getDriveStatus();
  if (!status.connected) {
    return { configured: status.configured, connected: false };
  }
  const space = await getDriveFreeSpace();
  return {
    configured: true,
    connected: true,
    accountEmail: status.accountEmail,
    connectedAt: status.connectedAt,
    error: status.error,
    freeBytes: space?.freeBytes ?? null,
    limitBytes: space?.limitBytes ?? null,
  };
}

function siteOrigin() {
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : process.env.NEXT_PUBLIC_SITE_URL ?? "";
}

/** Starts the OAuth flow. The browser must navigate (not fetch) to the returned URL. */
export async function startGoogleDriveConnect(): Promise<{
  url?: string;
  error?: string;
}> {
  await requireAdmin();
  const state = crypto.randomBytes(24).toString("hex");
  try {
    cookies().set(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    });
  } catch {
    return { error: "Could not start the connection. Try again." };
  }
  const redirectUri = `${siteOrigin()}/api/google-drive/callback`;
  try {
    return { url: buildAuthUrl(redirectUri, state) };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Google Drive is not configured.",
    };
  }
}

export async function disconnectGoogleDrive(): Promise<{ error?: string }> {
  await requireAdmin();
  await disconnectDrive();
  revalidatePath("/users");
  return {};
}
