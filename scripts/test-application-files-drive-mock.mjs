/**
 * Focused end-to-end test for application PDF attachments + the central
 * Google Drive connection, against a LOCAL Supabase instance and a mock
 * Google Drive HTTP server (no real Google account involved). Never run
 * against a non-local Supabase URL.
 *
 *   supabase start
 *   supabase db reset
 *   npm run build
 *   node --env-file=.env.local scripts/test-application-files-drive-mock.mjs
 *
 * What it covers (see REPORT for the full checklist):
 *   - owner can create an app, upload a PDF (resumable session -> confirm),
 *     view, download (Range-aware) and delete it
 *   - another signed-in user, the admin, a disabled user and a signed-out
 *     visitor can't reach the file or its record
 *   - non-PDF and oversized files are rejected before any Drive call
 *   - Arabic file names survive upload + Content-Disposition
 *   - OAuth callback rejects a wrong `state` and a non-approved Google
 *     account, and never persists a connection for either
 *   - a revoked refresh token flips the connection to "error" and the
 *     next upload attempt fails with a clear message
 *   - the app still boots and /users still renders with Google Drive env
 *     vars completely unset
 *   - no response body ever contains the raw refresh/access token
 *
 * Spawns a real `next start` (the already-built app) on a scratch port, so
 * this exercises the real route handlers, not a reimplementation.
 */
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { startMockDrive } from "./_lib/mock-drive-server.mjs";

const ADMIN_PROFILE_ID = "00000000-0000-0000-0000-000000000001";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
if (!SUPABASE_URL.includes("127.0.0.1") && !SUPABASE_URL.includes("localhost")) {
  console.error("Refusing to run against a non-local Supabase URL:", SUPABASE_URL);
  process.exit(1);
}

let failures = 0;
function check(name, condition) {
  if (condition) {
    console.log(`  ok  — ${name}`);
  } else {
    console.error(`FAIL  — ${name}`);
    failures += 1;
  }
}

const admin = createSupabaseClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

async function makeUser(label, password, role = "user") {
  const email = `test-${label}-${Date.now()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  await admin.from("profiles").insert({
    id: data.user.id,
    full_name: `Test ${label}`,
    email,
    username: `test_${label}_${Date.now().toString(36)}`,
    role,
    is_active: true,
  });
  return { id: data.user.id, email, password };
}

/** Signs in with the real @supabase/ssr storage adapter (same one the app uses) so the resulting cookie jar is byte-for-byte what a browser would hold. */
async function cookieHeaderFor(email, password) {
  const jar = new Map();
  const supabase = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => Array.from(jar.entries()).map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) jar.set(name, value);
      },
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
}

// ---------------------------------------------------------------------
// AES-256-GCM matching src/lib/google-drive/crypto.ts exactly, so we can
// seed a "connected" row directly without driving a real OAuth consent
// screen for every scenario. The OAuth callback route itself is still
// exercised separately (see testOAuthCallback below).
// ---------------------------------------------------------------------
function encryptToken(plaintext, encryptionKey) {
  const key = Buffer.from(encryptionKey, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString("base64")).join(".");
}

// ---------------------------------------------------------------------
// Next.js app under test
// ---------------------------------------------------------------------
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

const MINIMAL_PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

async function main() {
  const mock = await startMockDrive();
  const encryptionKey = crypto.randomBytes(32).toString("base64");
  const port = 4199;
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

  try {
    await waitForServer(baseUrl);
    console.log(`Next app on ${baseUrl}`);

    const owner = await makeUser("owner", "Password123!");
    const other = await makeUser("other", "Password123!");
    const disabled = await makeUser("disabled", "Password123!");
    await admin.from("profiles").update({ is_active: false }).eq("id", disabled.id);
    const testAdmin = await makeUser("admin", "Password123!", "admin");

    const { data: employee } = await admin
      .from("employees")
      .insert({ supervisor_id: ADMIN_PROFILE_ID, name: "Mock Drive Test Employee" })
      .select("id")
      .single();

    const { data: application } = await admin
      .from("applications")
      .insert({
        supervisor_id: owner.id,
        employee_id: employee.id,
        content: "Attachment test application",
        application_date: "2026-01-01",
      })
      .select("id")
      .single();

    // Seed a connected Drive connection directly (the OAuth callback path
    // itself is exercised separately below).
    await admin.from("google_drive_connection").upsert({
      id: "singleton",
      account_email: "mock-drive@example.com",
      refresh_token_encrypted: encryptToken("refresh-token-correct", encryptionKey),
      status: "connected",
      connected_at: new Date().toISOString(),
    });

    const ownerCookie = await cookieHeaderFor(owner.email, owner.password);
    const otherCookie = await cookieHeaderFor(other.email, other.password);
    const disabledCookie = await cookieHeaderFor(disabled.email, disabled.password);
    const adminCookie = await cookieHeaderFor(testAdmin.email, testAdmin.password);

    console.log("\nUpload validation");
    {
      const res = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "notes.txt", sizeBytes: 100 }),
      });
      const json = await res.json();
      check("non-PDF file name rejected", res.status === 400 && json.error === "not_pdf");
    }
    {
      const res = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "huge.pdf", sizeBytes: 600 * 1024 * 1024 }),
      });
      check("oversized file rejected", res.status === 400);
    }

    console.log("\nFull upload -> confirm -> view -> download -> delete (owner, Arabic file name)");
    const arabicName = "تقرير-الطالب.pdf";
    let fileId, viewBody, downloadHeaders;
    {
      const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ applicationId: application.id, fileName: arabicName, sizeBytes: MINIMAL_PDF.length }),
      });
      const sessionJson = await sessionRes.json();
      check("upload-session created", sessionRes.status === 200 && !!sessionJson.uploadUrl);
      fileId = sessionJson.fileId;

      const putRes = await fetch(sessionJson.uploadUrl, {
        method: "PUT",
        headers: { "Content-Range": `bytes 0-${MINIMAL_PDF.length - 1}/${MINIMAL_PDF.length}` },
        body: MINIMAL_PDF,
      });
      const putJson = await putRes.json();
      check("direct-to-Drive PUT succeeded", putRes.status === 200 && !!putJson.id);

      const confirmRes = await fetch(`${baseUrl}/api/application-files/${fileId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ driveFileId: putJson.id }),
      });
      check("confirm marks the file ready", confirmRes.status === 200);

      const viewRes = await fetch(`${baseUrl}/api/application-files/${fileId}/view`, {
        headers: { Cookie: ownerCookie },
      });
      viewBody = Buffer.from(await viewRes.arrayBuffer());
      downloadHeaders = viewRes.headers;
      check("owner can view the file", viewRes.status === 200 && viewBody.equals(MINIMAL_PDF));
      check(
        "Arabic file name survives in Content-Disposition",
        (downloadHeaders.get("content-disposition") || "").includes(encodeURIComponent(arabicName))
      );

      const rangeRes = await fetch(`${baseUrl}/api/application-files/${fileId}/download`, {
        headers: { Cookie: ownerCookie, Range: "bytes=0-3" },
      });
      check("Range requests are honored (206)", rangeRes.status === 206);
    }

    console.log("\nAccess control");
    {
      const res = await fetch(`${baseUrl}/api/application-files/${fileId}/view`, { headers: { Cookie: otherCookie } });
      check("a different user can't view the file", res.status === 404);
    }
    {
      const res = await fetch(`${baseUrl}/api/application-files/${fileId}/view`, { headers: { Cookie: adminCookie } });
      check("the admin can't view another user's file either", res.status === 404);
    }
    {
      const res = await fetch(`${baseUrl}/api/application-files/${fileId}/view`, {
        headers: { Cookie: disabledCookie },
        redirect: "manual",
      });
      check("a disabled user is redirected away (not served the file)", res.status >= 300 && res.status < 400);
    }
    {
      const res = await fetch(`${baseUrl}/api/application-files/${fileId}/view`, { redirect: "manual" });
      check("a signed-out visitor is redirected to /login", res.status >= 300 && res.status < 400);
    }
    {
      const res = await fetch(`${baseUrl}/api/application-files/${fileId}`, { method: "DELETE", headers: { Cookie: otherCookie } });
      check("a different user can't delete the file", res.status === 404);
    }

    console.log("\nDelete (owner)");
    {
      const res = await fetch(`${baseUrl}/api/application-files/${fileId}`, { method: "DELETE", headers: { Cookie: ownerCookie } });
      check("owner can delete the file", res.status === 200);
      const { data } = await admin.from("application_files").select("id").eq("id", fileId).maybeSingle();
      check("row is gone from the database", !data);
    }

    console.log("\nOAuth callback: wrong state and wrong account are rejected");
    {
      const res = await fetch(`${baseUrl}/api/google-drive/callback?code=good-code&state=bogus`, {
        headers: { Cookie: adminCookie },
        redirect: "manual",
      });
      const location = res.headers.get("location") || "";
      check("missing/mismatched state redirects with drive_error=state", location.includes("drive_error=state"));
    }
    {
      // Set the oauth-state cookie ourselves (same value the admin-only
      // startGoogleDriveConnect action would have set) so this exercises
      // the callback's account-email check specifically, independent of
      // the state check above.
      const res = await fetch(`${baseUrl}/api/google-drive/callback?code=wrong-account-code&state=test-state-value`, {
        headers: { Cookie: `${adminCookie}; gdrive_oauth_state=test-state-value` },
        redirect: "manual",
      });
      const location = res.headers.get("location") || "";
      check("wrong Google account redirects with drive_error=wrong_account", location.includes("drive_error=wrong_account"));
      const { data: conn } = await admin.from("google_drive_connection").select("account_email").eq("id", "singleton").maybeSingle();
      check("connection still shows the original (approved) account after the rejected attempt", conn?.account_email === "mock-drive@example.com");
    }

    console.log("\nA revoked refresh token surfaces a clear error instead of failing silently");
    {
      await admin
        .from("google_drive_connection")
        .update({ refresh_token_encrypted: encryptToken("refresh-token-revoked", encryptionKey) })
        .eq("id", "singleton");
      const res = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "another.pdf", sizeBytes: 10 }),
      });
      check("upload fails with a clear error once the refresh token is revoked", res.status === 502);
      const { data: conn } = await admin.from("google_drive_connection").select("status").eq("id", "singleton").maybeSingle();
      check("connection flips to status=error so the admin sees the warning", conn?.status === "error");
      // Restore a working connection for the rest of the suite.
      await admin
        .from("google_drive_connection")
        .update({ refresh_token_encrypted: encryptToken("refresh-token-correct", encryptionKey), status: "connected" })
        .eq("id", "singleton");
    }

    console.log("\nMissing env vars don't break the app");
    {
      const noEnvPort = port + 1;
      const noEnvBase = `http://127.0.0.1:${noEnvPort}`;
      const { child: child2 } = spawnNext(noEnvPort, {
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
        GOOGLE_DRIVE_ACCOUNT_EMAIL: "",
        DRIVE_TOKEN_ENCRYPTION_KEY: "",
      });
      try {
        await waitForServer(noEnvBase);
        const loginRes = await fetch(`${noEnvBase}/login`);
        check("app still boots with no Google env vars", loginRes.status === 200);
        const usersRes = await fetch(`${noEnvBase}/users`, { headers: { Cookie: adminCookie } });
        check("/users still renders with no Google env vars", usersRes.status === 200);
      } finally {
        child2.kill();
      }
    }

    console.log("\nTokens never leak in responses or logs");
    {
      const statusCheckRes = await fetch(`${baseUrl}/users`, { headers: { Cookie: adminCookie } });
      const html = await statusCheckRes.text();
      check(
        "refresh/access tokens never appear in a rendered page",
        !html.includes("refresh-token-correct") && !html.includes("access-token-correct")
      );
      const serverLog = getOutput();
      check(
        "refresh/access tokens never appear in server stdout/stderr",
        !serverLog.includes("refresh-token-correct") && !serverLog.includes("access-token-correct")
      );
    }

    // Cleanup throwaway users (keep the shared employee for visibility, it's harmless).
    for (const u of [owner, other, disabled, testAdmin]) {
      await admin.auth.admin.deleteUser(u.id).catch(() => {});
    }

    console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
    if (failures > 0) {
      console.error("\n--- next server output (tail) ---\n" + getOutput().split("\n").slice(-60).join("\n"));
    }
    process.exitCode = failures === 0 ? 0 : 1;
  } finally {
    child.kill();
    mock.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
