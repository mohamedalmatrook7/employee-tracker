import "server-only";

import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { decryptToken, encryptToken } from "./crypto";
import {
  DRIVE_API_BASE,
  DRIVE_FILE_SCOPE,
  DRIVE_UPLOAD_BASE,
  OAUTH_AUTH_URL,
  OAUTH_TOKEN_URL,
  getDriveEnv,
} from "./config";

export type DriveStatus =
  | { connected: false; configured: boolean }
  | {
      connected: true;
      configured: true;
      accountEmail: string;
      connectedAt: string | null;
      error: string | null;
    };

/**
 * Loads the single connection row with the service-role client — this
 * table has zero RLS policies for `authenticated`/`anon`, so only
 * service_role can ever read it. Documented exception in CLAUDE.md.
 */
async function loadConnectionRow() {
  const serviceRole = createServiceRoleClient();
  const { data } = await serviceRole
    .from("google_drive_connection")
    .select("*")
    .eq("id", "singleton")
    .maybeSingle();
  return data;
}

export async function getDriveStatus(): Promise<DriveStatus> {
  const env = getDriveEnv();
  if (!env) return { connected: false, configured: false };

  const row = await loadConnectionRow();
  if (!row || row.status !== "connected" || !row.refresh_token_encrypted) {
    return { connected: false, configured: true };
  }
  return {
    connected: true,
    configured: true,
    accountEmail: row.account_email ?? env.accountEmail,
    connectedAt: row.connected_at,
    error: row.last_error,
  };
}

export function buildAuthUrl(redirectUri: string, state: string): string {
  const env = getDriveEnv();
  if (!env) throw new Error("Google Drive is not configured.");
  const params = new URLSearchParams({
    client_id: env.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_FILE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    login_hint: env.accountEmail,
  });
  return `${OAUTH_AUTH_URL}?${params.toString()}`;
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
};

async function postForm(url: string, body: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message =
      typeof json.error_description === "string"
        ? json.error_description
        : typeof json.error === "string"
          ? json.error
          : `Google request failed (${res.status}).`;
    throw new Error(message);
  }
  return json;
}

export async function exchangeCodeForTokens(
  code: string,
  redirectUri: string
): Promise<TokenResponse> {
  const env = getDriveEnv();
  if (!env) throw new Error("Google Drive is not configured.");
  const json = await postForm(OAUTH_TOKEN_URL, {
    code,
    client_id: env.clientId,
    client_secret: env.clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  return json as unknown as TokenResponse;
}

/** Fetches a fresh access token from the stored refresh token. No access token is ever persisted — only the refresh token, encrypted. */
async function getAccessToken(): Promise<string> {
  const env = getDriveEnv();
  if (!env) throw new Error("Google Drive is not configured.");
  const row = await loadConnectionRow();
  if (!row?.refresh_token_encrypted) {
    throw new Error("Google Drive is not connected.");
  }
  const refreshToken = decryptToken(row.refresh_token_encrypted, env.encryptionKey);
  try {
    const json = await postForm(OAUTH_TOKEN_URL, {
      refresh_token: refreshToken,
      client_id: env.clientId,
      client_secret: env.clientSecret,
      grant_type: "refresh_token",
    });
    return (json as unknown as TokenResponse).access_token;
  } catch (err) {
    // The connection is no longer usable (revoked/expired) — surface this
    // on the admin's Users page instead of failing silently next time too.
    const serviceRole = createServiceRoleClient();
    await serviceRole
      .from("google_drive_connection")
      .update({
        status: "error",
        last_error: err instanceof Error ? err.message : "Connection lost.",
      })
      .eq("id", "singleton");
    throw new Error("Google Drive connection lost. Reconnect from the Users page.");
  }
}

/** Verifies the connected account's email via Drive's `about` endpoint — used right after the OAuth callback. */
export async function getAboutForToken(
  accessToken: string
): Promise<{ email: string; freeBytes: number | null; limitBytes: number | null }> {
  const res = await fetch(
    `${DRIVE_API_BASE}/drive/v3/about?fields=user,storageQuota`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) throw new Error(`Could not read Drive account info (${res.status}).`);
  const json = (await res.json()) as {
    user?: { emailAddress?: string };
    storageQuota?: { limit?: string; usage?: string };
  };
  const email = json.user?.emailAddress;
  if (!email) throw new Error("Could not read the connected account's email.");
  const limit = json.storageQuota?.limit ? Number(json.storageQuota.limit) : null;
  const usage = json.storageQuota?.usage ? Number(json.storageQuota.usage) : null;
  const freeBytes = limit != null && usage != null ? Math.max(limit - usage, 0) : null;
  return { email, freeBytes, limitBytes: limit };
}

export async function getDriveFreeSpace(): Promise<{
  freeBytes: number | null;
  limitBytes: number | null;
} | null> {
  try {
    const accessToken = await getAccessToken();
    const info = await getAboutForToken(accessToken);
    return { freeBytes: info.freeBytes, limitBytes: info.limitBytes };
  } catch {
    return null;
  }
}

/** One Drive id reserved via generateIds — only usable as the `id` of a files.create call that follows. */
async function generateDriveId(accessToken: string): Promise<string> {
  const res = await fetch(
    `${DRIVE_API_BASE}/drive/v3/files/generateIds?count=1&space=drive`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) throw new Error(`Could not reserve a Drive id (${res.status}).`);
  const json = (await res.json()) as { ids?: string[] };
  const id = json.ids?.[0];
  if (!id) throw new Error("Drive did not return a generated id.");
  return id;
}

async function driveFolderIsUsable(folderId: string, accessToken: string): Promise<boolean> {
  const res = await fetch(
    `${DRIVE_API_BASE}/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,trashed`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Could not check the Drive folder (${res.status}).`);
  const json = (await res.json()) as { trashed?: boolean };
  return !json.trashed;
}

async function createFolderWithId(
  id: string,
  name: string,
  parentId: string,
  accessToken: string
): Promise<void> {
  const res = await fetch(`${DRIVE_API_BASE}/drive/v3/files?fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id,
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    }),
  });
  // A pre-generated id we just reserved ourselves "already existing" can
  // only mean a stale leftover from an earlier crashed attempt at the same
  // id — Drive still has the folder, so this counts as success.
  if (res.ok || res.status === 409) return;
  const text = await res.text().catch(() => "");
  throw new Error(`Could not create Drive folder (${res.status}). ${text}`.trim());
}

/**
 * Resolves the Drive folder id for a stable logical key ("root",
 * "user:<username>", "app:<applicationId>"), creating it at most once no
 * matter how many requests — on this or other server instances — ask for
 * it at the same time.
 *
 * Concurrent callers race on `drive_folders`' primary key (a real DB
 * uniqueness constraint, visible across every server instance) instead of
 * Drive's own search, which is only eventually consistent — searching
 * right after a concurrent create can still return no results, which is
 * exactly how simultaneous uploads used to produce multiple "Sahl"
 * folders. Exactly one request's INSERT succeeds and actually creates the
 * Drive folder (with an id reserved up front via generateIds); every other
 * request's INSERT hits the unique-key conflict and just reuses the
 * winner's id instead of also creating one.
 *
 * If the stored folder was since trashed or deleted directly in Drive,
 * it's recreated exactly once: the recreate is a compare-and-swap on the
 * row (old id -> new id), so a concurrent second recreate attempt loses
 * the swap and reuses the first one's new folder instead of creating yet
 * another.
 */
async function getOrCreateReservedFolder(
  key: string,
  name: string,
  parentId: string,
  accessToken: string
): Promise<string> {
  const serviceRole = createServiceRoleClient();

  const { data: existing } = await serviceRole
    .from("drive_folders")
    .select("drive_folder_id")
    .eq("key", key)
    .maybeSingle();

  if (existing) {
    if (await driveFolderIsUsable(existing.drive_folder_id, accessToken)) {
      return existing.drive_folder_id;
    }
    // Trashed/deleted since — recreate, but reserve the swap *before*
    // touching Drive, the same way the fresh-creation path reserves the
    // key before creating. Generating-then-creating first (and only
    // afterwards trying to record the new id) would let every concurrent
    // recreate attempt create its own real Drive folder before any of them
    // found out they'd lost the race — exactly the bug this is fixing.
    const newId = await generateDriveId(accessToken);
    const { data: swapped } = await serviceRole
      .from("drive_folders")
      .update({ drive_folder_id: newId, updated_at: new Date().toISOString() })
      .eq("key", key)
      .eq("drive_folder_id", existing.drive_folder_id) // only if still the stale id
      .select("drive_folder_id")
      .maybeSingle();
    if (swapped?.drive_folder_id === newId) {
      // Won the swap — now it's safe to actually create the folder.
      await createFolderWithId(newId, name, parentId, accessToken);
      return newId;
    }
    // Lost the swap — someone else is recreating (or already has). Poll for
    // their result instead of creating a second folder ourselves.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const { data: current } = await serviceRole
        .from("drive_folders")
        .select("drive_folder_id")
        .eq("key", key)
        .maybeSingle();
      if (current && (await driveFolderIsUsable(current.drive_folder_id, accessToken))) {
        return current.drive_folder_id;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Timed out waiting for the Drive folder for "${key}" to be recreated.`);
  }

  // Reserve the key *before* creating anything in Drive — only the
  // request whose insert actually lands may create the folder.
  const candidateId = await generateDriveId(accessToken);
  const { error: insertError } = await serviceRole
    .from("drive_folders")
    .insert({ key, drive_folder_id: candidateId });

  if (!insertError) {
    await createFolderWithId(candidateId, name, parentId, accessToken);
    return candidateId;
  }

  // Lost the race — another request already holds this key. Its folder
  // may still be mid-creation, so poll briefly rather than handing back an
  // id nothing has created yet.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { data: winner } = await serviceRole
      .from("drive_folders")
      .select("drive_folder_id")
      .eq("key", key)
      .maybeSingle();
    if (winner && (await driveFolderIsUsable(winner.drive_folder_id, accessToken))) {
      return winner.drive_folder_id;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for the Drive folder for "${key}" to be created.`);
}

async function getOrCreateRootFolder(accessToken: string): Promise<string> {
  return getOrCreateReservedFolder("root", "Sahl", "root", accessToken);
}

/** Folder path: Sahl / <username> / <application date>-<short id>. Never student names or CPR numbers. */
export async function getOrCreateApplicationFolder(
  username: string,
  applicationDate: string,
  applicationId: string
): Promise<string> {
  const accessToken = await getAccessToken();
  const rootId = await getOrCreateRootFolder(accessToken);
  const userFolderId = await getOrCreateReservedFolder(`user:${username}`, username, rootId, accessToken);
  const shortId = applicationId.replace(/-/g, "").slice(0, 8);
  const folderName = `${applicationDate.slice(0, 10)}-${shortId}`;
  return getOrCreateReservedFolder(`app:${applicationId}`, folderName, userFolderId, accessToken);
}

/**
 * Looks up a non-trashed file by the `applicationFileId` appProperty we tag
 * every upload with at session-creation time (see
 * createResumableUploadSession) — not by name. Two files in the same
 * application can share a file name (two "Application.pdf" uploads, say),
 * so a name+folder lookup alone can't tell them apart; appProperties ties a
 * Drive file to the exact application_files row that created it, which is
 * what cleanup must key off of to avoid trashing the wrong one.
 */
export async function findDriveFileByOwner(
  folderId: string,
  applicationFileId: string
): Promise<{ id: string; mimeType: string } | null> {
  const accessToken = await getAccessToken();
  const escapedId = applicationFileId.replace(/'/g, "\\'");
  const q = encodeURIComponent(
    `appProperties has { key='applicationFileId' and value='${escapedId}' } and '${folderId}' in parents and trashed = false`
  );
  const res = await fetch(
    `${DRIVE_API_BASE}/drive/v3/files?q=${q}&fields=files(id,mimeType)&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) throw new Error(`Drive file lookup failed (${res.status}).`);
  const json = (await res.json()) as { files?: { id: string; mimeType: string }[] };
  return json.files?.[0] ?? null;
}

export async function createResumableUploadSession(params: {
  fileName: string;
  sizeBytes: number;
  parentFolderId: string;
  /**
   * The application_files row id this upload belongs to, stamped onto the
   * Drive file as an appProperty so it can always be found again by that
   * exact row — even if another file in the same application shares its
   * name. See findDriveFileByOwner.
   */
  applicationFileId: string;
  /**
   * The browser's own Origin (from the incoming upload-session request).
   * Google only allows CORS PUTs to the resulting session URI from the
   * Origin that was present when the session was *created* — since that
   * creation happens server-side, we have to forward the browser's Origin
   * through explicitly, or Google enables no origin at all and every
   * direct-to-Drive PUT from the browser fails CORS. See CLAUDE.md.
   */
  origin?: string | null;
}): Promise<string> {
  const accessToken = await getAccessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": "application/pdf",
    "X-Upload-Content-Length": String(params.sizeBytes),
  };
  if (params.origin) headers.Origin = params.origin;
  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/upload/drive/v3/files?uploadType=resumable&fields=id`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: params.fileName,
        mimeType: "application/pdf",
        parents: [params.parentFolderId],
        appProperties: { applicationFileId: params.applicationFileId },
      }),
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not start the Drive upload (${res.status}). ${text}`.trim());
  }
  const location = res.headers.get("Location") || res.headers.get("location");
  if (!location) throw new Error("Drive did not return an upload session URL.");
  return location;
}

export type DriveFileMetadata = {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  parents: string[];
  applicationFileId: string | null;
};

export async function getDriveFileMetadata(
  driveFileId: string
): Promise<DriveFileMetadata> {
  const accessToken = await getAccessToken();
  const res = await fetch(
    `${DRIVE_API_BASE}/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=id,name,size,mimeType,parents,appProperties`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) throw new Error(`Could not confirm the upload with Drive (${res.status}).`);
  const json = (await res.json()) as {
    id: string;
    name: string;
    size?: string;
    mimeType: string;
    parents?: string[];
    appProperties?: Record<string, string>;
  };
  return {
    id: json.id,
    name: json.name,
    size: json.size ? Number(json.size) : 0,
    mimeType: json.mimeType,
    parents: json.parents ?? [],
    applicationFileId: json.appProperties?.applicationFileId ?? null,
  };
}

export async function trashDriveFile(driveFileId: string): Promise<void> {
  const accessToken = await getAccessToken();
  const res = await fetch(
    `${DRIVE_API_BASE}/drive/v3/files/${encodeURIComponent(driveFileId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ trashed: true }),
    }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Could not delete the file from Drive (${res.status}).`);
  }
}

/** Streams the file's bytes from Drive, forwarding a Range header for resumable/partial playback and downloads. */
export async function fetchDriveFileContent(
  driveFileId: string,
  rangeHeader: string | null
): Promise<Response> {
  const accessToken = await getAccessToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
  if (rangeHeader) headers.Range = rangeHeader;
  return fetch(
    `${DRIVE_API_BASE}/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    { headers }
  );
}

export async function saveConnection(params: {
  accountEmail: string;
  refreshToken: string;
}): Promise<void> {
  const env = getDriveEnv();
  if (!env) throw new Error("Google Drive is not configured.");
  const serviceRole = createServiceRoleClient();
  const encrypted = encryptToken(params.refreshToken, env.encryptionKey);
  const { error } = await serviceRole.from("google_drive_connection").upsert({
    id: "singleton",
    account_email: params.accountEmail,
    refresh_token_encrypted: encrypted,
    status: "connected",
    last_error: null,
    connected_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

export async function disconnectDrive(): Promise<void> {
  const serviceRole = createServiceRoleClient();
  await serviceRole
    .from("google_drive_connection")
    .update({
      status: "disconnected",
      refresh_token_encrypted: null,
      last_error: null,
    })
    .eq("id", "singleton");
}
