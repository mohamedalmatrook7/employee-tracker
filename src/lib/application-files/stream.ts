import "server-only";

import { fetchDriveFileContent } from "@/lib/google-drive/client";
import type { ApplicationFile } from "@/lib/database.types";

/** Streams a ready file's bytes straight from Drive, forwarding Range support. Caller must have already verified ownership (loadOwnedApplicationFile). */
export async function streamApplicationFile(
  file: ApplicationFile,
  rangeHeader: string | null,
  disposition: "inline" | "attachment"
): Promise<Response> {
  if (file.status !== "ready" || !file.drive_file_id) {
    return new Response("Not found.", { status: 404 });
  }

  let upstream: Response;
  try {
    upstream = await fetchDriveFileContent(file.drive_file_id, rangeHeader);
  } catch {
    return new Response("Google Drive isn't reachable right now.", { status: 502 });
  }

  if (!upstream.ok && upstream.status !== 206) {
    return new Response("Could not read the file from Drive.", {
      status: upstream.status === 404 ? 404 : 502,
    });
  }

  // RFC 5987 encoding so Arabic (and other non-ASCII) file names survive —
  // the plain `filename=` fallback must stay pure ASCII, since Headers only
  // accepts ByteString values and would throw on a raw Arabic character.
  const encodedName = encodeURIComponent(file.file_name);
  const asciiFallback = file.file_name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const headers = new Headers();
  headers.set("Content-Type", "application/pdf");
  headers.set(
    "Content-Disposition",
    `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
  );
  headers.set("Cache-Control", "no-store");
  for (const key of ["content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(key);
    if (value) headers.set(key, value);
  }
  if (!headers.has("Accept-Ranges")) headers.set("Accept-Ranges", "bytes");

  return new Response(upstream.body, { status: upstream.status, headers });
}
