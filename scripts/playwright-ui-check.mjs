/**
 * Combined layout + functional UI check for the application PDF
 * attachments feature, against a LOCAL Supabase instance, a mock Google
 * Drive HTTP server (with real CORS enforcement, so cross-origin uploads
 * are genuinely exercised by a real browser), and a real `next start`.
 *
 * No person needed — drives Chromium/WebKit via Playwright.
 *
 *   supabase start && supabase db reset && npm run build
 *   node --env-file=.env.local scripts/playwright-ui-check.mjs
 *
 * Screenshots are written under SCREENSHOT_DIR (see below) for manual
 * review and are NOT meant to be kept — delete them after reviewing.
 */
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { chromium, webkit } from "playwright-core";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  "C:/Users/User/AppData/Local/Temp/claude/c--Users-User-employee-tracker/462b3949-2a0a-43c3-b5d9-7d57348ac1a9/scratchpad/screenshots";
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const ADMIN_PROFILE_ID = "00000000-0000-0000-0000-000000000001";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error("Missing Supabase env vars. Run with: node --env-file=.env.local scripts/playwright-ui-check.mjs");
  process.exit(1);
}
if (!SUPABASE_URL.includes("127.0.0.1") && !SUPABASE_URL.includes("localhost")) {
  console.error("Refusing to run against a non-local Supabase URL:", SUPABASE_URL);
  process.exit(1);
}

const admin = createSupabaseClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

let failures = 0;
const results = [];
function check(name, condition, detail) {
  const ok = !!condition;
  if (!ok) failures += 1;
  results.push({ name, ok, detail });
  console.log(`${ok ? "  ok " : "FAIL"} — ${name}${detail && !ok ? ` (${detail})` : ""}`);
}

function encryptToken(plaintext, encryptionKey) {
  const key = Buffer.from(encryptionKey, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString("base64")).join(".");
}

function makeTestPdf(sizeBytes) {
  const header = Buffer.from("%PDF-1.4\n");
  const filler = Buffer.alloc(Math.max(0, sizeBytes - header.length - 10), 0x41);
  const footer = Buffer.from("\n%%EOF");
  return Buffer.concat([header, filler, footer]).subarray(0, sizeBytes);
}

// ---------------------------------------------------------------------
// Mock Google Drive server — same contract as
// scripts/test-application-files-drive-mock.mjs, plus real CORS
// enforcement on the resumable-upload endpoints (tied to whatever Origin
// was present when the session was created) and configurable upload
// failure/slowness for UI testing.
// ---------------------------------------------------------------------
function startMockDrive() {
  const folders = new Map([["root", { name: "root", parent: null }]]);
  const files = new Map();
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
    const auth = req.headers.authorization || "";

    try {
      if (req.method === "POST" && url.pathname === "/token") {
        const body = (await readBody(req)).toString("utf8");
        const params = new URLSearchParams(body);
        if (params.get("client_id") !== "test-client-id" || params.get("client_secret") !== "test-client-secret") {
          res.writeHead(401, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "invalid_client" }));
        }
        if (params.get("grant_type") === "authorization_code") {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(
            JSON.stringify({ access_token: "access-token-correct", refresh_token: "refresh-token-correct", expires_in: 3600 })
          );
        }
        if (params.get("grant_type") === "refresh_token") {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ access_token: "access-token-correct", expires_in: 3600 }));
        }
        res.writeHead(400, {});
        return res.end();
      }

      if (req.method === "GET" && url.pathname === "/drive/v3/about") {
        void auth;
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({ user: { emailAddress: "mock-drive@example.com" }, storageQuota: { limit: "1000000000", usage: "250000000" } })
        );
      }

      if (req.method === "GET" && url.pathname === "/drive/v3/files") {
        const q = url.searchParams.get("q") || "";
        const nameMatch = /name = '([^']*)'/.exec(q);
        const parentMatch = /'([^']*)' in parents/.exec(q);
        const name = nameMatch ? nameMatch[1].replace(/\\'/g, "'") : null;
        const parent = parentMatch ? parentMatch[1] : null;
        const found = Array.from(folders.entries()).find(([, f]) => f.name === name && f.parent === parent);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ files: found ? [{ id: found[0], name: found[1].name }] : [] }));
      }

      if (req.method === "POST" && url.pathname === "/drive/v3/files" && url.searchParams.get("fields") === "id") {
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        const id = `folder-${seq++}`;
        folders.set(id, { name: body.name, parent: body.parents?.[0] ?? null });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ id }));
      }

      if (req.method === "POST" && url.pathname === "/upload/drive/v3/files") {
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        const sessionId = `session-${seq++}`;
        const origin = req.headers.origin || null;
        if (process.env.QUICK) console.error("[mock] session create, Origin header =", JSON.stringify(origin));
        const name = body.name;
        let failRemaining = 0;
        let delayMs = 0;
        if (name.startsWith("FAIL-ONCE-")) failRemaining = 1;
        else if (name.startsWith("FAIL-")) failRemaining = Infinity;
        if (name.startsWith("SLOW-")) delayMs = 2500;
        sessions.set(sessionId, {
          total: Number(req.headers["x-upload-content-length"]),
          mimeType: req.headers["x-upload-content-type"] || body.mimeType,
          name,
          parents: body.parents || [],
          buf: null,
          received: 0,
          allowedOrigin: origin,
          failRemaining,
          delayMs,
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
        // Real CORS: only reflect the origin that created this session.
        const allow = session && session.allowedOrigin && session.allowedOrigin === reqOrigin ? reqOrigin : null;
        if (process.env.QUICK) console.error(`[mock] ${req.method} ${url.pathname} reqOrigin=${JSON.stringify(reqOrigin)} session.allowedOrigin=${JSON.stringify(session?.allowedOrigin)} allow=${JSON.stringify(allow)}`);

        if (req.method === "OPTIONS") {
          res.writeHead(allow ? 204 : 403, corsHeaders(allow));
          return res.end();
        }
        if (!session) {
          res.writeHead(404, corsHeaders(allow));
          return res.end();
        }
        if (!allow) {
          // Real Google would reject with no CORS headers; the browser
          // turns that into an opaque network error before we even get here.
          res.writeHead(403, {});
          return res.end();
        }

        const range = req.headers["content-range"] || "";
        const queryMatch = /^bytes \*\/(\d+)$/.exec(range);
        if (queryMatch) {
          if (session.received >= session.total) {
            res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders(allow) });
            return res.end(JSON.stringify(finalizeFile(session, files, sessionId)));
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
          if (session.delayMs) await new Promise((r) => setTimeout(r, session.delayMs));
          res.writeHead(200, { "Content-Type": "application/json", ...corsHeaders(allow) });
          return res.end(JSON.stringify(finalizeFile(session, files, sessionId)));
        }
        res.writeHead(308, { Range: `bytes=0-${session.received - 1}`, ...corsHeaders(allow) });
        return res.end();
      }

      const metaMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && metaMatch && url.searchParams.get("alt") !== "media") {
        const file = files.get(metaMatch[1]);
        if (!file || file.trashed) {
          res.writeHead(404, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "not_found" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({ id: metaMatch[1], name: file.name, mimeType: file.mimeType, size: String(file.bytes.length), parents: file.parents })
        );
      }

      if (req.method === "PATCH" && metaMatch) {
        const file = files.get(metaMatch[1]);
        if (!file) {
          res.writeHead(404, {});
          return res.end();
        }
        const body = JSON.parse((await readBody(req)).toString("utf8"));
        if (body.trashed) file.trashed = true;
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ id: metaMatch[1] }));
      }

      if (req.method === "GET" && metaMatch && url.searchParams.get("alt") === "media") {
        const file = files.get(metaMatch[1]);
        if (!file || file.trashed) {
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

  function finalizeFile(session, filesMap, sessionId) {
    const id = `file-${sessionId}`;
    filesMap.set(id, { name: session.name, mimeType: session.mimeType, bytes: session.buf ?? Buffer.alloc(0), parents: session.parents, trashed: false });
    return { id, name: session.name, mimeType: session.mimeType, size: String(session.received) };
  }

  /** Pre-seed a "ready" file directly (bypasses the upload flow) for fast test fixtures. */
  function seedFile(id, { name, mimeType, bytes, parents }) {
    files.set(id, { name, mimeType, bytes, parents: parents || [], trashed: false });
  }

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, files, folders, seedFile }));
  });
}

function waitForServer(baseUrl, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    (async function poll() {
      try {
        const res = await fetch(`${baseUrl}/login`);
        if (res.status < 500) return resolve();
      } catch {
        // not up yet
      }
      if (Date.now() - start > timeoutMs) return reject(new Error("Next server didn't start in time"));
      setTimeout(poll, 300);
    })();
  });
}

function spawnNext(port, extraEnv) {
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
    cwd: process.cwd(),
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d.toString()));
  child.stderr.on("data", (d) => (output += d.toString()));
  return { child, getOutput: () => output };
}

async function makeUser(label, password, role = "user") {
  const email = `pw-${label}-${Date.now()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  await admin.from("profiles").insert({ id: data.user.id, full_name: `PW Test ${label}`, email, role, is_active: true });
  return { id: data.user.id, email, password };
}

async function setDriveConnected(connected, encryptionKey) {
  if (connected) {
    await admin.from("google_drive_connection").upsert({
      id: "singleton",
      account_email: "mock-drive@example.com",
      refresh_token_encrypted: encryptToken("refresh-token-correct", encryptionKey),
      status: "connected",
      last_error: null,
      connected_at: new Date().toISOString(),
    });
  } else {
    await admin.from("google_drive_connection").update({ status: "disconnected", refresh_token_encrypted: null }).eq("id", "singleton");
  }
}

async function main() {
  const mock = await startMockDrive();
  const encryptionKey = crypto.randomBytes(32).toString("base64");
  const port = 4321;
  const baseUrl = `http://127.0.0.1:${port}`;

  console.log(`Mock Drive server on 127.0.0.1:${mock.port}`);
  const { child, getOutput } = spawnNext(port, {
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    GOOGLE_DRIVE_ACCOUNT_EMAIL: "mock-drive@example.com",
    DRIVE_TOKEN_ENCRYPTION_KEY: encryptionKey,
    GOOGLE_DRIVE_API_BASE_URL: `http://127.0.0.1:${mock.port}`,
    GOOGLE_DRIVE_UPLOAD_BASE_URL: `http://127.0.0.1:${mock.port}`,
    GOOGLE_OAUTH_TOKEN_URL: `http://127.0.0.1:${mock.port}/token`,
    GOOGLE_OAUTH_AUTH_URL: `http://127.0.0.1:${mock.port}/auth`,
  });

  let browserChromium, browserWebkit;
  try {
    await waitForServer(baseUrl);
    console.log(`Next app on ${baseUrl}`);

    const testUser = await makeUser("user", "Password123!");
    const adminUser = await makeUser("admin", "Password123!", "admin");
    await setDriveConnected(true, encryptionKey);

    const employeeName = `Playwright Test Employee ${Date.now()}`;
    const { data: employee } = await admin
      .from("employees")
      .insert({ supervisor_id: ADMIN_PROFILE_ID, name: employeeName })
      .select("id")
      .single();

    const { data: seededApp } = await admin
      .from("applications")
      .insert({
        supervisor_id: testUser.id,
        employee_id: employee.id,
        content: "Layout check seeded application with several attachments.",
        application_date: "2026-01-15",
        student_name: "طالب تجريبي",
      })
      .select("id")
      .single();

    const longArabicName =
      "تقرير-تفصيلي-جدا-عن-حالة-الطالب-وولي-الأمر-والمدرسة-للفصل-الدراسي-الثاني-لعام-2026-دراسي.pdf";
    const seedPdfs = [
      { id: "seed-file-1", name: "Report.pdf" },
      { id: "seed-file-2", name: longArabicName },
      { id: "seed-file-3", name: "Second-Document.pdf" },
    ];
    for (const f of seedPdfs) {
      const bytes = makeTestPdf(20_000);
      mock.seedFile(f.id, { name: f.name, mimeType: "application/pdf", bytes, parents: ["seed-folder"] });
      await admin.from("application_files").insert({
        supervisor_id: testUser.id,
        application_id: seededApp.id,
        file_name: f.name,
        size_bytes: bytes.length,
        drive_file_id: f.id,
        status: "ready",
      });
    }

    browserChromium = await chromium.launch();
    browserWebkit = await webkit.launch();

    const VIEWPORT_CONFIGS = [
      { width: 360, height: 800, browser: "webkit", label: "360w-webkit" },
      { width: 768, height: 1024, browser: "chromium", label: "768w-chromium" },
      { width: 1366, height: 900, browser: "chromium", label: "1366w-chromium" },
    ];
    const LOCALES = ["ar", "en"];

    async function newContext(vp) {
      const browser = vp.browser === "webkit" ? browserWebkit : browserChromium;
      return browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.browser === "webkit" });
    }

    async function setLocale(context, locale) {
      await context.addCookies([{ name: "locale", value: locale, domain: "127.0.0.1", path: "/" }]);
    }

    // Fills a field and verifies the value actually stuck — client pages
    // hydrate after first paint, and a fill() that lands before hydration
    // finishes can get silently wiped out by React's first client render.
    async function fillReliable(locator, value) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await locator.fill(value);
        if ((await locator.inputValue()) === value) return;
        await locator.page().waitForTimeout(400);
      }
      throw new Error(`fillReliable: value didn't stick after retries (wanted "${value}")`);
    }

    // Polls until `fn()` returns truthy or the timeout elapses — the
    // attachments UI fires its DELETE/confirm fetch after already updating
    // local state, so the DB write can briefly lag the visible UI change.
    async function waitForCondition(fn, { timeout = 3000, interval = 150 } = {}) {
      const start = Date.now();
      for (;;) {
        const result = await fn();
        if (result) return result;
        if (Date.now() - start > timeout) return result;
        await new Promise((r) => setTimeout(r, interval));
      }
    }

    // page.waitForURL(pattern) resolves immediately if the CURRENT url
    // already matches — on a reused page (not a fresh one per test), the
    // previous application's detail URL already matches
    // /\/applications\/[0-9a-f-]+/, so it can return before the new
    // navigation even starts. Require the url to actually change too.
    async function waitForNewApplicationUrl(page, previousUrl, timeout = 10000) {
      await page.waitForURL(
        (url) => {
          const matches = url.toString() !== previousUrl && /\/applications\/[0-9a-f-]+(?:\?|$)/.test(url.toString());
          if (process.env.QUICK) {
            console.error(`[waitForNewApplicationUrl] candidate=${url.toString()} previous=${previousUrl} matches=${matches}`);
          }
          return matches;
        },
        { timeout }
      );
    }

    async function doLogin(page, email, password) {
      await page.goto(`${baseUrl}/login`);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(300);
      await fillReliable(page.locator("#identifier"), email);
      await fillReliable(page.locator("#password"), password);
      await page.getByRole("button", { name: /log in|تسجيل الدخول/i }).click();
      try {
        await page.waitForURL(/\/dashboard/, { timeout: 20000 });
        // signInWithIdentifier does router.replace() *then* router.refresh();
        // navigating away immediately can race that refresh's own fetch and
        // get cancelled with "interrupted by another navigation". Can't use
        // waitForLoadState("networkidle") here — RealtimeRefresher opens a
        // persistent Supabase Realtime WebSocket, so the page never goes
        // network-idle at all.
        await page.waitForTimeout(1000);
      } catch (err) {
        const dumpPath = path.join(SCREENSHOT_DIR, `_login-failure-${Date.now()}.png`);
        await page.screenshot({ path: dumpPath }).catch(() => {});
        console.error(`Login did not redirect. URL=${page.url()} screenshot=${dumpPath}`);
        throw err;
      }
    }

    async function assertNoHorizontalScroll(page, label) {
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      check(`no horizontal scroll: ${label}`, scrollWidth <= clientWidth + 1, `scrollWidth=${scrollWidth} clientWidth=${clientWidth}`);
    }

    async function shot(page, name) {
      const file = path.join(SCREENSHOT_DIR, `${name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      return file;
    }

    // One attachment row (uploading or ready) by file name. Scoped by the
    // row's own class combination (bg-background), not the wrapping Card
    // (bg-card) — an xpath `ancestor::div[rounded-lg]` matches both and is
    // unreliable across browser engines (WebKit vs Chromium don't agree on
    // ancestor-axis result order for `.first()`).
    function fileRow(page, fileName) {
      return page.locator("div.rounded-lg.border.bg-background").filter({ hasText: fileName });
    }

    // -------------------------------------------------------------
    // Layout pass: static pages, both locales, all three viewports.
    // -------------------------------------------------------------
    console.log("\n=== Layout screenshots ===");
    for (const vp of process.env.QUICK ? [] : VIEWPORT_CONFIGS) {
      for (const locale of LOCALES) {
        const tag = `${locale}-${vp.label}`;
        const context = await newContext(vp);
        await setLocale(context, locale);
        const page = await context.newPage();

        await doLogin(page, testUser.email, testUser.password);

        await page.goto(`${baseUrl}/applications`);
        await page.waitForSelector("text=Playwright Test Employee, body", { timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(400);
        await shot(page, `${tag}-applications-list`);
        await assertNoHorizontalScroll(page, `${tag} applications list`);

        await page.goto(`${baseUrl}/applications/${seededApp.id}?from=applications`);
        await page.waitForTimeout(500);
        await shot(page, `${tag}-application-detail`);
        await assertNoHorizontalScroll(page, `${tag} application detail`);

        // Edit dialog open on top of the detail page (with attachments behind it).
        const editButton = page.getByRole("button", { name: /^edit$|^تعديل$/i });
        if (await editButton.count()) {
          await editButton.first().click();
          await page.waitForTimeout(300);
          await shot(page, `${tag}-edit-dialog`);
          await assertNoHorizontalScroll(page, `${tag} edit dialog`);
          await page.keyboard.press("Escape");
          await page.waitForTimeout(200);
        }

        // New application -> redirects to its own (empty) attachments section.
        const beforeNewAppUrl = page.url();
        await page.goto(`${baseUrl}/applications/new`);
        // Not networkidle — the persistent Supabase Realtime WebSocket
        // (RealtimeRefresher, mounted for every signed-in page) means this
        // page never goes network-idle.
        await page.waitForTimeout(600);
        await page.locator("#employee").click();
        await page.getByRole("option", { name: employeeName }).first().click();
        await fillReliable(page.locator("#content"), `New application layout check ${tag}`);
        await page.getByRole("button", { name: /^add application$|^إضافة طلب$/i }).click();
        await waitForNewApplicationUrl(page, beforeNewAppUrl);
        await page.waitForTimeout(400);
        await shot(page, `${tag}-new-application-empty-attachments`);
        await assertNoHorizontalScroll(page, `${tag} new application (empty attachments)`);

        // Dynamic attachment states on the freshly created (empty) application.
        // 1) Drive not connected.
        await setDriveConnected(false, encryptionKey);
        const chooseBtn = page.getByRole("button", { name: /choose files|اختيار ملفات/i });
        const [chooser1] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser1.setFiles({ name: "not-connected-test.pdf", mimeType: "application/pdf", buffer: makeTestPdf(5000) });
        await page.waitForTimeout(800);
        await shot(page, `${tag}-drive-not-connected`);
        await assertNoHorizontalScroll(page, `${tag} drive not connected`);
        await setDriveConnected(true, encryptionKey);
        await page.waitForTimeout(200);

        // 2) Failed upload.
        const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser2.setFiles({ name: "FAIL-layout-test.pdf", mimeType: "application/pdf", buffer: makeTestPdf(5000) });
        await page.waitForTimeout(1000);
        await shot(page, `${tag}-failed-upload`);
        await assertNoHorizontalScroll(page, `${tag} failed upload`);

        // 3) Upload in progress (slow + oversized-ish to keep it mid-flight).
        const [chooser3] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser3.setFiles({ name: "SLOW-layout-test.pdf", mimeType: "application/pdf", buffer: makeTestPdf(2_000_000) });
        await page.waitForTimeout(500);
        await shot(page, `${tag}-upload-in-progress`);
        await assertNoHorizontalScroll(page, `${tag} upload in progress`);
        await page.waitForTimeout(3500); // let it finish so it doesn't bleed into the next iteration

        await page.close();
        await context.close();

        // Admin: Google Drive section, connected + disconnected.
        const adminContext = await newContext(vp);
        await setLocale(adminContext, locale);
        const adminPage = await adminContext.newPage();
        await doLogin(adminPage, adminUser.email, adminUser.password);

        await adminPage.goto(`${baseUrl}/users`);
        await adminPage.waitForTimeout(400);
        await shot(adminPage, `${tag}-users-drive-connected`);
        await assertNoHorizontalScroll(adminPage, `${tag} users (drive connected)`);

        await setDriveConnected(false, encryptionKey);
        await adminPage.reload();
        await adminPage.waitForTimeout(400);
        await shot(adminPage, `${tag}-users-drive-disconnected`);
        await assertNoHorizontalScroll(adminPage, `${tag} users (drive disconnected)`);
        await setDriveConnected(true, encryptionKey);

        await adminPage.close();
        await adminContext.close();

        // /privacy — public, own locale toggle, still worth checking at each viewport.
        const privacyContext = await newContext(vp);
        const privacyPage = await privacyContext.newPage();
        await privacyPage.goto(`${baseUrl}/privacy`);
        await privacyPage.waitForTimeout(300);
        await shot(privacyPage, `${tag}-privacy-default`);
        await assertNoHorizontalScroll(privacyPage, `${tag} privacy (default)`);
        const toggleBtn = privacyPage.getByRole("button", { name: /english|العربية/i });
        if (await toggleBtn.count()) {
          await toggleBtn.first().click();
          await privacyPage.waitForTimeout(200);
          await shot(privacyPage, `${tag}-privacy-toggled`);
          await assertNoHorizontalScroll(privacyPage, `${tag} privacy (toggled)`);
        }
        await privacyPage.close();
        await privacyContext.close();

        console.log(`  done: ${tag}`);
      }
    }

    // -------------------------------------------------------------
    // Functional pass (English, mix of Chromium + WebKit for the tap test).
    // -------------------------------------------------------------
    console.log("\n=== Functional checks ===");
    {
      const context = await browserChromium.newContext({ viewport: { width: 1280, height: 900 } });
      await setLocale(context, "en");
      const page = await context.newPage();
      if (process.env.QUICK) {
        page.on("response", async (res) => {
          if (res.url().includes("/api/application-files/")) {
            console.error(`[resp] ${res.status()} ${res.url()} ${await res.text().catch(() => "")}`);
          }
        });
        page.on("console", (m) => console.error("[console]", m.text()));
      }
      await doLogin(page, testUser.email, testUser.password);
      await page.goto(`${baseUrl}/applications/${seededApp.id}?from=applications`);
      await page.waitForTimeout(300);

      console.log("\nChoose-with-button upload");
      {
        const before = await admin.from("application_files").select("id").eq("application_id", seededApp.id);
        const chooseBtn = page.getByRole("button", { name: "Choose files" });
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser.setFiles({ name: "button-upload.pdf", mimeType: "application/pdf", buffer: makeTestPdf(10_000) });
        await fileRow(page, "button-upload.pdf").first().waitFor({ timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(1500);
        const after = await admin.from("application_files").select("id, status").eq("application_id", seededApp.id);
        check(
          "button-chosen file reaches ready status",
          (after.data?.length ?? 0) === (before.data?.length ?? 0) + 1 &&
            after.data?.some((f) => !before.data?.some((b) => b.id === f.id) && f.status === "ready")
        );
      }

      console.log("\nDrag-and-drop upload");
      {
        const buffer = makeTestPdf(8000);
        const base64 = buffer.toString("base64");
        const dropzone = page.locator("div.border-dashed").first();
        const dataTransfer = await page.evaluateHandle(
          ({ base64, fileName }) => {
            const byteChars = atob(base64);
            const byteNumbers = new Array(byteChars.length);
            for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
            const file = new File([new Uint8Array(byteNumbers)], fileName, { type: "application/pdf" });
            const dt = new DataTransfer();
            dt.items.add(file);
            return dt;
          },
          { base64, fileName: "drag-drop-upload.pdf" }
        );
        await dropzone.dispatchEvent("drop", { dataTransfer });
        await page.waitForTimeout(1800);
        const { data } = await admin.from("application_files").select("file_name, status").eq("application_id", seededApp.id).eq("file_name", "drag-drop-upload.pdf");
        check("drag-and-drop upload reaches ready status", data?.[0]?.status === "ready", JSON.stringify(data));
      }

      console.log("\nProgress, cancel and retry");
      {
        const chooseBtn = page.getByRole("button", { name: "Choose files" });
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser.setFiles({ name: "SLOW-progress-test.pdf", mimeType: "application/pdf", buffer: makeTestPdf(2_000_000) });
        // Over loopback the PUT itself finishes near-instantly regardless of
        // file size, so two progress-bar snapshots can't reliably differ —
        // the mock's artificial post-receipt delay (SLOW- prefix) is what
        // actually keeps the row in "uploading" for a few seconds. Assert
        // that in-progress state is real and visible instead: a progress
        // bar with a parseable, non-zero width, and a Cancel button
        // (not yet "confirming"/removed).
        await page.waitForTimeout(300);
        const row = fileRow(page, "SLOW-progress-test.pdf").first();
        const progressWidth = await row.locator(".bg-primary").first().evaluate((el) => el.style.width).catch(() => null);
        const cancelVisible = await row.getByRole("button", { name: "Cancel upload" }).count();
        check(
          "upload-in-progress row shows a live progress bar and a Cancel button",
          /^\d+%$/.test(progressWidth || "") && cancelVisible > 0,
          `width=${progressWidth} cancelVisible=${cancelVisible}`
        );

        // Cancel it.
        await row.getByRole("button", { name: "Cancel upload" }).click();
        await page.waitForTimeout(500);
        const stillThere = await page.locator("text=SLOW-progress-test.pdf").count();
        check("cancel removes the row from the UI", stillThere === 0);
        const cancelledRows = await waitForCondition(async () => {
          const { data } = await admin.from("application_files").select("id").eq("application_id", seededApp.id).eq("file_name", "SLOW-progress-test.pdf");
          return (data?.length ?? 0) === 0 ? data : null;
        });
        check("cancel removes the pending DB row", (cancelledRows?.length ?? 1) === 0);

        // Retry: fails once, then succeeds.
        const [chooser2] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser2.setFiles({ name: "FAIL-ONCE-retry-test.pdf", mimeType: "application/pdf", buffer: makeTestPdf(5000) });
        await page.waitForTimeout(1200);
        const retryRow = fileRow(page, "FAIL-ONCE-retry-test.pdf").first();
        await retryRow.getByRole("button", { name: "Retry" }).click();
        await page.waitForTimeout(1500);
        const { data: retried } = await admin.from("application_files").select("status").eq("application_id", seededApp.id).eq("file_name", "FAIL-ONCE-retry-test.pdf");
        check("retry eventually succeeds", retried?.[0]?.status === "ready", JSON.stringify(retried));
      }

      console.log("\nNew application saves first and survives a failed upload");
      {
        const beforeNewAppUrl = page.url();
        await page.goto(`${baseUrl}/applications/new`);
        // Not networkidle — the persistent Supabase Realtime WebSocket
        // (RealtimeRefresher, mounted for every signed-in page) means this
        // page never goes network-idle.
        await page.waitForTimeout(600);
        await page.locator("#employee").click();
        await page.getByRole("option", { name: employeeName }).first().click();
        const marker = `Save-first marker ${Date.now()}`;
        await fillReliable(page.locator("#content"), marker);
        await page.getByRole("button", { name: "Add application" }).click();
        await waitForNewApplicationUrl(page, beforeNewAppUrl);
        const savedUrl = page.url();
        const savedAppId = savedUrl.match(/applications\/([0-9a-f-]+)/)[1];
        const { data: savedApp } = await admin.from("applications").select("id, content").eq("id", savedAppId).maybeSingle();
        check(
          "application row exists before any upload is attempted",
          savedApp?.content === marker,
          `savedAppId=${savedAppId} savedApp=${JSON.stringify(savedApp)} marker="${marker}"`
        );

        await page.waitForTimeout(600);
        const chooseBtn = page.getByRole("button", { name: "Choose files" });
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser.setFiles({ name: "FAIL-savefirst.pdf", mimeType: "application/pdf", buffer: makeTestPdf(5000) });
        await page.waitForTimeout(1200);

        check(
          "still on the same application's page after the upload fails",
          page.url() === savedUrl,
          `expected ${savedUrl}, got ${page.url()}`
        );
        await page.waitForSelector(`text=${marker}`, { timeout: 5000 }).catch(() => {});
        const contentVisible = await page.locator(`text=${marker}`).count();
        check(
          "the application's own content is still shown after the failed upload",
          contentVisible > 0,
          `marker="${marker}" count=${contentVisible}`
        );
        const { data: stillThere } = await admin.from("applications").select("id").eq("id", savedAppId).maybeSingle();
        check("application row was never rolled back", !!stillThere);

        // Clean up this scratch application for the delete-with-files test later isn't needed; leave it.
      }

      await page.close();
      await context.close();
    }

    console.log("\nView/download via tap (WebKit)");
    {
      const context = await browserWebkit.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await setLocale(context, "en");
      const page = await context.newPage();
      await doLogin(page, testUser.email, testUser.password);
      await page.goto(`${baseUrl}/applications/${seededApp.id}?from=applications`);
      await page.waitForTimeout(500);

      const firstFileRow = fileRow(page, "Report.pdf").first();
      const viewLink = firstFileRow.getByRole("link", { name: "View" });
      const viewHref = await viewLink.getAttribute("href");
      // Tapping opens the PDF in a new tab (target=_blank), which may render
      // via the browser's native PDF viewer rather than a normal "page load"
      // — listen for the actual HTTP response instead of re-navigating.
      const [viewPage, viewResp] = await Promise.all([
        context.waitForEvent("page"),
        context.waitForEvent("response", (r) => r.url().endsWith(viewHref)),
        viewLink.tap(),
      ]);
      check(
        "tapping View opens the PDF (200, application/pdf)",
        viewResp.status() === 200 && (viewResp.headers()["content-type"] || "").includes("application/pdf")
      );
      await viewPage.close();

      const downloadLink = firstFileRow.getByRole("link", { name: "Download" });
      const [download] = await Promise.all([page.waitForEvent("download"), downloadLink.tap()]);
      check("tapping Download triggers a download", !!download);

      await page.close();
      await context.close();
    }

    console.log("\nDelete behaviors");
    {
      const context = await browserChromium.newContext({ viewport: { width: 1280, height: 900 } });
      await setLocale(context, "en");
      const page = await context.newPage();
      await doLogin(page, testUser.email, testUser.password);
      await page.goto(`${baseUrl}/applications/${seededApp.id}?from=applications`);
      await page.waitForTimeout(500);

      console.log("Delete a single file");
      {
        const { data: before } = await admin.from("application_files").select("id").eq("application_id", seededApp.id);
        const row = fileRow(page, "Second-Document.pdf").first();
        await row.getByRole("button", { name: "Delete" }).click();
        await page.getByRole("button", { name: "Delete", exact: true }).last().click();
        await page.waitForTimeout(800);
        const { data: after } = await admin.from("application_files").select("id").eq("application_id", seededApp.id);
        check("deleting one file removes only that file", (after?.length ?? 0) === (before?.length ?? 0) - 1);
        const stillThereOnPage = await page.locator("text=Second-Document.pdf").count();
        check("deleted file disappears from the UI", stillThereOnPage === 0);
        const otherStillThere = await page.locator("text=Report.pdf").count();
        check("other files remain after single-file delete", otherStillThere > 0);
      }

      console.log("Delete the whole application (with remaining files)");
      {
        // A dedicated app with an exact, known file count — the shared
        // seededApp accumulates files from earlier upload sub-tests, so its
        // count isn't deterministic enough to assert the dialog's wording.
        const { data: deleteTestApp } = await admin
          .from("applications")
          .insert({ supervisor_id: testUser.id, employee_id: employee.id, content: "Delete-with-files test", application_date: "2026-01-20" })
          .select("id")
          .single();
        const deleteTestFiles = [
          { id: "delete-test-file-1", name: "DeleteTest-A.pdf" },
          { id: "delete-test-file-2", name: "DeleteTest-B.pdf" },
        ];
        for (const f of deleteTestFiles) {
          const bytes = makeTestPdf(5000);
          mock.seedFile(f.id, { name: f.name, mimeType: "application/pdf", bytes, parents: ["seed-folder"] });
          await admin.from("application_files").insert({
            supervisor_id: testUser.id,
            application_id: deleteTestApp.id,
            file_name: f.name,
            size_bytes: bytes.length,
            drive_file_id: f.id,
            status: "ready",
          });
        }

        await page.goto(`${baseUrl}/applications/${deleteTestApp.id}?from=applications`);
        await page.waitForTimeout(500);

        const deleteAriaBtn = page.getByLabel("Delete application");
        await deleteAriaBtn.click();
        const dialogText = await page.locator("[role=dialog]").innerText();
        check(
          "delete confirmation mentions the attached file count",
          new RegExp(String(deleteTestFiles.length)).test(dialogText),
          dialogText
        );
        await page.getByRole("button", { name: "Delete", exact: true }).last().click();
        await page.waitForURL(/\/applications$/, { timeout: 10000 });
        const { data: appAfter } = await admin.from("applications").select("id").eq("id", deleteTestApp.id).maybeSingle();
        check("application row is gone after delete", !appAfter);
        const { data: filesAfter } = await admin.from("application_files").select("id").eq("application_id", deleteTestApp.id);
        check("all its file rows are gone too", (filesAfter?.length ?? 0) === 0);
        const allTrashed = deleteTestFiles.every((f) => mock.files.get(f.id)?.trashed);
        check("every remaining Drive file was actually trashed", allTrashed);
      }

      await page.close();
      await context.close();
    }

    // Cleanup throwaway users.
    for (const u of [testUser, adminUser]) {
      await admin.auth.admin.deleteUser(u.id).catch(() => {});
    }

    console.log(`\nScreenshots written to: ${SCREENSHOT_DIR}`);
    console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
    if (failures > 0) {
      console.error("\n--- next server output (tail) ---\n" + getOutput().split("\n").slice(-80).join("\n"));
    }
    process.exitCode = failures === 0 ? 0 : 1;
  } finally {
    if (browserChromium) await browserChromium.close();
    if (browserWebkit) await browserWebkit.close();
    child.kill();
    mock.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
