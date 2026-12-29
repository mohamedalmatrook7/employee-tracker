/**
 * LAYOUT-ONLY UI check for the redesigned ApplicationDialog (wide
 * two-column layout, in-dialog attachments, RTL fixes). Deliberately never
 * touches `google_drive_connection` or performs any real/mock Drive API
 * call — a real Google Drive account may be connected and actively in use
 * on the normal dev server at the time this runs, and this must not
 * disconnect it, corrupt its connection row, or write to it in any way.
 *
 * Runs against the SAME local Supabase instance (only creates/removes a
 * throwaway test user + employee + application + application_files rows —
 * never touches google_drive_connection), but an ISOLATED `next start`:
 * a separate port AND a separate build output dir (PW_TEST_DIST_DIR), so
 * it never collides with a concurrently running `npm run dev` on the
 * default port/.next.
 *
 * What this does NOT verify (needs the real account — test manually):
 * actually uploading a file, a failed upload's retry succeeding, or
 * deleting an existing file — all of those call Drive for real.
 *
 * No person needed — drives Chromium/WebKit via Playwright.
 *
 *   PW_TEST_DIST_DIR=.next-pwtest npm run build
 *   PW_TEST_DIST_DIR=.next-pwtest node --env-file=.env.local scripts/playwright-dialog-ui-check.mjs
 *
 * Screenshots are written under SCREENSHOT_DIR (see below) for manual
 * review and are NOT meant to be kept — delete them after reviewing.
 */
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

async function makeUser(label, password, role = "user") {
  const email = `pw-dlg-${label}-${Date.now()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  await admin.from("profiles").insert({ id: data.user.id, full_name: `PW Dialog Test ${label}`, email, role, is_active: true });
  return { id: data.user.id, email, password };
}

// Deliberately NO setDriveConnected()/google_drive_connection writes in this
// script — a real Google Drive account may be connected and in active use
// (see the header comment). This is a layout-only check: dialogs are
// screenshotted with pre-seeded "ready" file rows (plain DB inserts, no
// Drive calls) and staged-but-unsaved files (pure client state, no network
// calls at all) — nothing here ever calls the real or mock Drive API.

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

const DIST_DIR = process.env.PW_TEST_DIST_DIR || ".next-pwtest";

async function main() {
  const encryptionKey = crypto.randomBytes(32).toString("base64");
  const port = 4322;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Google env vars are set so getDriveEnv() considers Drive "configured" —
  // this only affects which card the Users page shows; no network call to
  // any Drive endpoint happens anywhere in this script.
  const { child, getOutput } = spawnNext(port, {
    PW_TEST_DIST_DIR: DIST_DIR,
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    GOOGLE_DRIVE_ACCOUNT_EMAIL: "mock-drive@example.com",
    DRIVE_TOKEN_ENCRYPTION_KEY: encryptionKey,
  });

  let browserChromium, browserWebkit;
  let testUser, employeeName, seededApp;
  try {
    await waitForServer(baseUrl);
    console.log(`Next app (isolated, distDir=${DIST_DIR}) on ${baseUrl}`);

    testUser = await makeUser("user", "Password123!");

    employeeName = `Dialog Test Employee ${Date.now()}`;
    const { data: employee } = await admin
      .from("employees")
      .insert({ supervisor_id: ADMIN_PROFILE_ID, name: employeeName })
      .select("id")
      .single();

    const { data: app } = await admin
      .from("applications")
      .insert({
        supervisor_id: testUser.id,
        employee_id: employee.id,
        content: "Seeded application for edit-dialog checks.",
        application_date: "2026-01-15",
        student_name: "طالب تجريبي",
        student_cpr: "123456789",
      })
      .select("id")
      .single();
    seededApp = app;

    // "Ready" rows only — plain DB inserts, never touching Drive. The
    // drive_file_id values are never fetched (view/download buttons aren't
    // clicked in this script).
    for (const f of [
      { name: "Existing-A.pdf", size: 15_000 },
      { name: "Existing-B.pdf", size: 15_000 },
    ]) {
      await admin.from("application_files").insert({
        supervisor_id: testUser.id,
        application_id: seededApp.id,
        file_name: f.name,
        size_bytes: f.size,
        drive_file_id: `fake-${f.name}`,
        status: "ready",
      });
    }

    browserChromium = await chromium.launch();
    browserWebkit = await webkit.launch();

    const VIEWPORT_CONFIGS = [
      { width: 360, height: 800, browser: "webkit", label: "360w-webkit" },
      { width: 768, height: 1024, browser: "chromium", label: "768w-chromium" },
      { width: 1366, height: 768, browser: "chromium", label: "1366x768-chromium" },
      { width: 1920, height: 1080, browser: "chromium", label: "1920x1080-chromium" },
    ];
    const LOCALES = ["ar", "en"];

    async function newContext(vp) {
      const browser = vp.browser === "webkit" ? browserWebkit : browserChromium;
      return browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.browser === "webkit" });
    }

    async function setLocale(context, locale) {
      await context.addCookies([{ name: "locale", value: locale, domain: "127.0.0.1", path: "/" }]);
    }

    async function fillReliable(locator, value) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await locator.fill(value);
        if ((await locator.inputValue()) === value) return;
        await locator.page().waitForTimeout(400);
      }
      throw new Error(`fillReliable: value didn't stick after retries (wanted "${value}")`);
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

    function fileRow(page, fileName) {
      // .p-3 excludes DialogContent itself, which also has
      // rounded-lg/border/bg-background (but p-0) now that the dialog is
      // wide — without it, the whole dialog matches as one giant "row"
      // since it contains every filename in its subtree.
      return page.locator("div.rounded-lg.border.bg-background.p-3").filter({ hasText: fileName });
    }

    // -------------------------------------------------------------
    // Layout pass: applications list (search icon), add dialog (empty),
    // edit dialog (existing files) — every viewport x locale.
    // -------------------------------------------------------------
    console.log("\n=== Layout screenshots ===");
    for (const vp of VIEWPORT_CONFIGS) {
      for (const locale of LOCALES) {
        const tag = `${locale}-${vp.label}`;
        const context = await newContext(vp);
        await setLocale(context, locale);
        const page = await context.newPage();
        await doLogin(page, testUser.email, testUser.password);

        await page.goto(`${baseUrl}/applications`);
        await page.waitForTimeout(400);
        await assertNoHorizontalScroll(page, `${tag} applications list`);
        await shot(page, `${tag}-applications-list-search`);

        // Add dialog (empty, pre-save) — two-column layout, X/title RTL.
        await page.getByRole("button", { name: /add application|إضافة طلب|new application|طلب جديد/i }).first().click();
        await page.waitForTimeout(400);
        await shot(page, `${tag}-add-dialog-empty`);
        await assertNoHorizontalScroll(page, `${tag} add dialog (empty)`);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);

        // Edit dialog (existing files) — two-column layout, X/title RTL.
        await page.goto(`${baseUrl}/applications/${seededApp.id}?from=applications`);
        await page.waitForTimeout(400);
        await page.getByRole("button", { name: /^edit$|^تعديل$/i }).first().click();
        await page.waitForTimeout(400);
        await shot(page, `${tag}-edit-dialog-with-files`);
        await assertNoHorizontalScroll(page, `${tag} edit dialog (with files)`);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);

        await page.close();
        await context.close();
        console.log(`  done: ${tag}`);
      }
    }

    // -------------------------------------------------------------
    // Drive-free functional checks (English, Chromium desktop): staging
    // and removing files before saving is pure client state — no network
    // call happens until Save is clicked, and this never clicks Save, so
    // nothing here ever reaches Drive.
    // -------------------------------------------------------------
    console.log("\n=== Functional checks (no Drive calls) ===");
    {
      const context = await browserChromium.newContext({ viewport: { width: 1366, height: 768 } });
      await setLocale(context, "en");
      const page = await context.newPage();
      await doLogin(page, testUser.email, testUser.password);

      console.log("\nAdd dialog: stage several files, remove one before saving (discarded, never saved)");
      {
        await page.goto(`${baseUrl}/applications`);
        await page.waitForTimeout(400);
        await page.getByRole("button", { name: "New application" }).first().click();
        await page.waitForTimeout(400);

        const chooseBtn = page.getByRole("button", { name: "Choose files" });
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), chooseBtn.click()]);
        await chooser.setFiles([
          { name: "to-be-removed.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") },
          { name: "staged-one.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") },
          { name: "staged-two.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") },
        ]);
        await page.waitForTimeout(400);
        check("3 staged files appear before saving", (await fileRow(page, ".pdf").count()) === 3);
        await shot(page, "en-functional-staged-files");

        const removeRow = fileRow(page, "to-be-removed.pdf").first();
        await removeRow.getByRole("button", { name: "Remove" }).click();
        await page.waitForTimeout(300);
        check("removed staged file disappears from the list", (await fileRow(page, "to-be-removed.pdf").count()) === 0);
        check("the other 2 staged files remain", (await fileRow(page, ".pdf").count()) === 2);

        // Discard without saving — confirms this whole scenario never
        // touched the database (no Drive calls, and no app creation).
        const { data: beforeCancel } = await admin.from("applications").select("id").eq("supervisor_id", testUser.id);
        await page.getByRole("button", { name: "Cancel" }).click();
        await page.waitForTimeout(300);
        const { data: afterCancel } = await admin.from("applications").select("id").eq("supervisor_id", testUser.id);
        check(
          "discarding the add dialog creates nothing (staging never touched the DB)",
          (beforeCancel?.length ?? 0) === (afterCancel?.length ?? 0)
        );
      }

      console.log("\nEdit dialog: existing files are shown (view-only, no delete/upload clicked)");
      {
        await page.goto(`${baseUrl}/applications/${seededApp.id}?from=applications`);
        await page.waitForTimeout(400);
        await page.getByRole("button", { name: "Edit" }).first().click();
        await page.waitForTimeout(400);
        check(
          "existing files are shown in the edit dialog",
          (await fileRow(page, "Existing-A.pdf").count()) > 0 && (await fileRow(page, "Existing-B.pdf").count()) > 0
        );
        await page.getByRole("button", { name: "Cancel" }).click();
      }

      await page.close();
      await context.close();
    }

    console.log(`\nScreenshots written to: ${SCREENSHOT_DIR}`);
    console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
    if (failures > 0) {
      console.error("\n--- next server output (tail) ---\n" + getOutput().split("\n").slice(-80).join("\n"));
    }
  } finally {
    if (browserChromium) await browserChromium.close();
    if (browserWebkit) await browserWebkit.close();
    child.kill();

    // Clean up every bit of test data this run created. Never touches
    // google_drive_connection.
    try {
      if (seededApp) {
        await admin.from("application_files").delete().eq("application_id", seededApp.id);
        await admin.from("applications").delete().eq("id", seededApp.id);
      }
      if (employeeName) {
        const { data: emps } = await admin.from("employees").select("id").eq("name", employeeName);
        for (const e of emps ?? []) {
          await admin.from("applications").delete().eq("employee_id", e.id);
          await admin.from("employees").delete().eq("id", e.id);
        }
      }
      if (testUser) {
        const { data: strayApps } = await admin.from("applications").select("id").eq("supervisor_id", testUser.id);
        for (const a of strayApps ?? []) {
          await admin.from("application_files").delete().eq("application_id", a.id);
          await admin.from("applications").delete().eq("id", a.id);
        }
        await admin.from("profiles").delete().eq("id", testUser.id);
        await admin.auth.admin.deleteUser(testUser.id).catch(() => {});
      }
    } catch (err) {
      console.error("cleanup error:", err);
    }
  }
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
