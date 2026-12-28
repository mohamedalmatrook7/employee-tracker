/**
 * Shared mock Google Drive + OAuth server used by the test scripts under
 * scripts/. Models Drive more faithfully than the very first version did
 * (which is how the duplicate-folder bug slipped through unnoticed):
 *
 *   - Folders and files share ONE id space/map, like real Drive (a folder
 *     is just a file with a special mimeType) — so trashing a folder by id
 *     works the same way trashing a file does, and a folder can be looked
 *     up by files.get just like a file.
 *   - `files.generateIds` + creating with a pre-reserved `id` is supported
 *     and enforced: you can only create a file/folder with an id that was
 *     actually reserved first, and reusing an id that's already taken
 *     returns 409 (our client treats that as success, matching Drive's own
 *     documented contract for this exact pattern).
 *   - Multiple folders with the same name/parent are allowed — real Drive
 *     does not enforce unique names, which is *why* the concurrent-upload
 *     bug was possible in the first place. A mock that silently prevented
 *     duplicates would hide the bug instead of catching it.
 *   - Every endpoint has a small artificial delay, so concurrent requests
 *     in a test actually interleave instead of resolving in strict
 *     creation order (Node's event loop can otherwise serialize "racing"
 *     requests so fast that a real race never manifests locally).
 *
 * Usage:
 *   import { startMockDrive } from "./_lib/mock-drive-server.mjs";
 *   const mock = await startMockDrive({ delayMs: 30 });
 *   // mock.port, mock.items (Map), mock.server
 *   mock.server.close();
 */
import http from "node:http";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startMockDrive({ delayMs = 20 } = {}) {
  const items = new Map(); // id -> { id, name, mimeType, parents, trashed, bytes }
  items.set("root", { id: "root", name: "root", mimeType: "application/vnd.google-apps.folder", parents: [], trashed: false, bytes: null });
  const reservedIds = new Set();
  const sessions = new Map();
  let seq = 1;

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
    });
  }

  function corsHeaders(origin) {
    if (!origin) return {};
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Content-Range, X-Upload-Content-Type, X-Upload-Content-Length",
      "Access-Control-Expose-Headers": "Range, Location",
    };
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    await delay(delayMs);

    try {
      if (req.method === "POST" && url.pathname === "/token") {
        const body = (await readBody(req)).toString("utf8");
        const params = new URLSearchParams(body);
        if (params.get("client_id") !== "test-client-id" || params.get("client_secret") !== "test-client-secret") {
          res.writeHead(401, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "invalid_client" }));
        }
        if (params.get("grant_type") === "authorization_code") {
          const code = params.get("code");
          const wrong = code === "wrong-account-code";
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(
            JSON.stringify({
              access_token: wrong ? "access-token-wrong" : "access-token-correct",
              refresh_token: wrong ? "refresh-token-wrong" : "refresh-token-correct",
              expires_in: 3600,
            })
          );
        }
        if (params.get("grant_type") === "refresh_token") {
          const rt = params.get("refresh_token");
          if (rt === "refresh-token-revoked") {
            res.writeHead(400, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: "invalid_grant", error_description: "Token has been revoked." }));
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ access_token: "access-token-correct", expires_in: 3600 }));
        }
        res.writeHead(400, {});
        return res.end();
      }

      if (req.method === "GET" && url.pathname === "/drive/v3/about") {
        const token = (req.headers.authorization || "").replace("Bearer ", "");
        const email = token === "access-token-wrong" ? "someone-else@example.com" : "mock-drive@example.com";
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ user: { emailAddress: email }, storageQuota: { limit: "1000000000", usage: "250000000" } }));
      }

      if (req.method === "GET" && url.pathname === "/drive/v3/files/generateIds") {
        const count = Math.max(1, Number(url.searchParams.get("count")) || 1);
        const ids = Array.from({ length: count }, () => {
          const id = `gen-${seq++}-${Math.random().toString(36).slice(2, 8)}`;
          reservedIds.add(id);
          return id;
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ids }));
      }

      if (req.method === "GET" && url.pathname === "/drive/v3/files" && !url.pathname.includes("generateIds")) {
        const q = url.searchParams.get("q") || "";
        const nameMatch = /name = '([^']*)'/.exec(q);
        const parentMatch = /'([^']*)' in parents/.exec(q);
        const appPropMatch = /appProperties has \{ key='([^']*)' and value='([^']*)' \}/.exec(q);
        const name = nameMatch ? nameMatch[1].replace(/\\'/g, "'") : null;
        const parent = parentMatch ? parentMatch[1] : null;
        const matches = Array.from(items.values()).filter((f) => {
          if (f.trashed) return false;
          if (parent && !f.parents.includes(parent)) return false;
          if (appPropMatch) return f.appProperties?.[appPropMatch[1]] === appPropMatch[2];
          return f.name === name;
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ files: matches.map((f) => ({ id: f.id, name: f.name })) }));
      }

      if (req.method === "POST" && url.pathname === "/drive/v3/files" && url.searchParams.get("fields") === "id") {
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        if (body.id) {
          // Real Drive: the id must have been reserved via generateIds, and
          // re-using one that's already a real file is a conflict — our
          // client treats that conflict as success (idempotent create).
          if (!reservedIds.has(body.id)) {
            res.writeHead(400, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: "id not reserved via generateIds" }));
          }
          if (items.has(body.id)) {
            res.writeHead(409, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ error: "already_exists" }));
          }
        }
        const id = body.id || `folder-${seq++}`;
        items.set(id, {
          id,
          name: body.name,
          mimeType: body.mimeType || "application/vnd.google-apps.folder",
          parents: body.parents || [],
          trashed: false,
          bytes: null,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ id }));
      }

      if (req.method === "POST" && url.pathname === "/upload/drive/v3/files") {
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        const sessionId = `session-${seq++}`;
        const origin = req.headers.origin || null;
        const name = body.name;
        let failRemaining = 0;
        let extraDelayMs = 0;
        if (name.startsWith("FAIL-ONCE-")) failRemaining = 1;
        else if (name.startsWith("FAIL-")) failRemaining = Infinity;
        if (name.startsWith("SLOW-")) extraDelayMs = 1500;
        sessions.set(sessionId, {
          total: Number(req.headers["x-upload-content-length"]),
          mimeType: req.headers["x-upload-content-type"] || body.mimeType,
          name,
          parents: body.parents || [],
          appProperties: body.appProperties || null,
          buf: null,
          received: 0,
          allowedOrigin: origin,
          failRemaining,
          extraDelayMs,
        });
        res.writeHead(200, {
          Location: `http://127.0.0.1:${server.address().port}/upload-session/${sessionId}`,
          ...corsHeaders(origin),
        });
        return res.end();
      }

      if (url.pathname.startsWith("/upload-session/")) {
        const sessionId = url.pathname.split("/").pop();
        const session = sessions.get(sessionId);
        const reqOrigin = req.headers.origin || null;
        // CORS only applies to browsers. A request with no Origin header at
        // all (a plain server-to-server fetch, like the non-browser test
        // scripts use) isn't a cross-origin browser request and proceeds
        // normally — only an Origin that's present but doesn't match the
        // one the session was created with gets rejected, same as real
        // Drive would reject a genuine cross-origin browser PUT.
        let blocked = false;
        let allowOrigin = null;
        if (reqOrigin) {
          if (session && session.allowedOrigin === reqOrigin) {
            allowOrigin = reqOrigin;
          } else {
            blocked = true;
          }
        }

        if (req.method === "OPTIONS") {
          res.writeHead(blocked ? 403 : 204, corsHeaders(allowOrigin));
          return res.end();
        }
        if (!session) {
          res.writeHead(404, corsHeaders(allowOrigin));
          return res.end();
        }
        if (blocked) {
          res.writeHead(403, {});
          return res.end();
        }
        const allow = allowOrigin;

        const range = req.headers["content-range"] || "";
        const queryMatch = /^bytes \*\/(\d+)$/.exec(range);
        if (queryMatch) {
          if (session.received >= session.total) {
            res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders(allow) });
            return res.end(JSON.stringify(await finalizeFile(session)));
          }
          res.writeHead(308, { ...(session.received > 0 ? { Range: `bytes=0-${session.received - 1}` } : {}), ...corsHeaders(allow) });
          return res.end();
        }

        const putMatch = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
        const body = await readBody(req);

        if (session.failRemaining > 0) {
          session.failRemaining -= 1;
          res.writeHead(500, corsHeaders(allow));
          return res.end();
        }

        if (!session.buf) session.buf = Buffer.alloc(session.total);
        const start = putMatch ? Number(putMatch[1]) : 0;
        body.copy(session.buf, start);
        session.received = Math.max(session.received, start + body.length);

        if (session.received >= session.total) {
          if (session.extraDelayMs) await delay(session.extraDelayMs);
          res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders(allow) });
          return res.end(JSON.stringify(await finalizeFile(session)));
        }
        res.writeHead(308, { Range: `bytes=0-${session.received - 1}`, ...corsHeaders(allow) });
        return res.end();
      }

      const metaMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && metaMatch && url.searchParams.get("alt") !== "media") {
        const file = items.get(metaMatch[1]);
        if (!file) {
          res.writeHead(404, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "not_found" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            size: file.bytes ? String(file.bytes.length) : undefined,
            parents: file.parents,
            trashed: file.trashed,
            appProperties: file.appProperties || undefined,
          })
        );
      }

      if (req.method === "PATCH" && metaMatch) {
        const file = items.get(metaMatch[1]);
        if (!file) {
          res.writeHead(404, {});
          return res.end();
        }
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        if (typeof body.trashed === "boolean") file.trashed = body.trashed;
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ id: file.id }));
      }

      if (req.method === "GET" && metaMatch && url.searchParams.get("alt") === "media") {
        const file = items.get(metaMatch[1]);
        if (!file || file.trashed || !file.bytes) {
          res.writeHead(404, {});
          return res.end();
        }
        const rangeHeader = req.headers.range;
        if (rangeHeader) {
          const m = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
          const start = Number(m[1]);
          const end = m[2] ? Number(m[2]) : file.bytes.length - 1;
          res.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${file.bytes.length}`, "Content-Length": String(end - start + 1) });
          return res.end(file.bytes.subarray(start, end + 1));
        }
        res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": String(file.bytes.length) });
        return res.end(file.bytes);
      }

      res.writeHead(404, {});
      res.end();
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(err) }));
    }
  });

  async function finalizeFile(session) {
    const id = `file-${seq++}`;
    items.set(id, {
      id,
      name: session.name,
      mimeType: session.mimeType,
      parents: session.parents,
      appProperties: session.appProperties || null,
      trashed: false,
      bytes: session.buf ?? Buffer.alloc(0),
    });
    return { id, name: session.name, mimeType: session.mimeType, size: String(session.received) };
  }

  /** Pre-seed a "ready" file directly (bypasses the upload flow) for fast test fixtures. */
  function seedFile(id, { name, mimeType, bytes, parents, appProperties }) {
    items.set(id, { id, name, mimeType, parents: parents || [], appProperties: appProperties || null, trashed: false, bytes });
  }

  /** Counts non-trashed items matching a name+parent — the core assertion for "exactly one folder" tests. */
  function countByNameAndParent(name, parentId) {
    return Array.from(items.values()).filter((f) => !f.trashed && f.name === name && f.parents.includes(parentId)).length;
  }

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port, items, seedFile, countByNameAndParent };
}
