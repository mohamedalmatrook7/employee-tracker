/**
 * Focused regression test for the duplicate-folder / orphan-file bugs
 * found during real Google Drive testing on feature/application-pdfs.
 * Runs against a LOCAL Supabase instance and the shared mock Drive server
 * (scripts/_lib/mock-drive-server.mjs), which now behaves closer to real
 * Drive: multiple same-named folders are allowed, pre-generated ids via
 * generateIds are supported and enforced, and every endpoint has a small
 * artificial delay so concurrent requests actually interleave.
 *
 *   supabase start && supabase db reset && npm run build
 *   node --env-file=.env.local scripts/test-drive-folder-concurrency.mjs
 *
 * Covers:
 *   - 5 PDFs uploaded at once on a brand-new connection -> exactly one
 *     folder at each level (root "Sahl", per-user, per-application)
 *   - two different users uploading at the same time share one root "Sahl"
 *     folder (but get their own per-user folders, correctly)
 *   - a root folder trashed directly in Drive is recreated exactly once,
 *     even when two uploads race to notice it's gone
 *   - cancelling an upload after the PUT succeeds but before confirm
 *     trashes the real Drive file instead of orphaning it
 *   - a PUT that fails outright (never reaches Drive) leaves nothing in
 *     Drive to orphan, and deleting the pending row is a no-op on Drive
 *   - a retried upload (fails once, then succeeds) leaves exactly one
 *     Drive file and one "ready" row, never two
 *   - an upload abandoned long enough ago to count as stale gets swept up
 *     (Drive file trashed, row removed) the next time the application's
 *     page loads
 *   - two files with the same name in one application: sweeping an
 *     abandoned one never trashes a same-named file that's already ready
 *     (cleanup is keyed by the appProperty tying a Drive file to its own
 *     row, never by name)
 *   - deleting a single file, and deleting a whole application (including
 *     one of its files being an abandoned/never-confirmed upload), trashes
 *     exactly the right Drive files and only removes the DB rows after
 *     Drive confirms
 */
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { chromium } from "playwright-core";
import { startMockDrive } from "./_lib/mock-drive-server.mjs";

const ADMIN_PROFILE_ID = "00000000-0000-0000-0000-000000000001";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
  console.error("Missing Supabase env vars. Run with: node --env-file=.env.local scripts/test-drive-folder-concurrency.mjs");
  process.exit(1);
}
if (!SUPABASE_URL.includes("127.0.0.1") && !SUPABASE_URL.includes("localhost")) {
  console.error("Refusing to run against a non-local Supabase URL:", SUPABASE_URL);
  process.exit(1);
}

const admin = createSupabaseClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

let failures = 0;
function check(name, condition, detail) {
  const ok = !!condition;
  if (!ok) failures += 1;
  console.log(`${ok ? "  ok " : "FAIL"} — ${name}${detail && !ok ? ` (${detail})` : ""}`);
}

function makeTestPdf(name, sizeBytes = 2000) {
  const header = Buffer.from("%PDF-1.4\n");
  const filler = Buffer.alloc(Math.max(0, sizeBytes - header.length - 10), 0x41);
  const footer = Buffer.from("\n%%EOF");
  return Buffer.concat([header, filler, footer]).subarray(0, sizeBytes);
}

async function makeUser(label, password = "Password123!") {
  // Usernames must match [a-z0-9._]{3,30} — strip anything else (test
  // labels like "two-a" have a hyphen, which the DB check constraint
  // rejects; an insert failure here was previously silent and left a
  // dangling auth user with no profile row at all).
  const safeLabel = label.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const email = `pw-conc-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const { error: profileError } = await admin.from("profiles").insert({
    id: data.user.id,
    full_name: `Conc Test ${label}`,
    email,
    username: `conc_${safeLabel}_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`,
    role: "user",
    is_active: true,
  });
  if (profileError) throw new Error(`profile insert failed for ${label}: ${profileError.message}`);
  return { id: data.user.id, email, password };
}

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

function encryptToken(plaintext, encryptionKey) {
  const key = Buffer.from(encryptionKey, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map((b) => b.toString("base64")).join(".");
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

/** Full upload-session -> PUT -> confirm round trip over plain HTTP. Returns the application_files id and the real Drive file id. */
async function uploadFile(baseUrl, cookie, applicationId, fileName, bytes = makeTestPdf(fileName)) {
  const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ applicationId, fileName, sizeBytes: bytes.length }),
  });
  const sessionJson = await sessionRes.json();
  if (!sessionRes.ok) return { error: sessionJson.error, status: sessionRes.status };

  const putRes = await fetch(sessionJson.uploadUrl, {
    method: "PUT",
    headers: { "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}` },
    body: bytes,
  });
  if (!putRes.ok) return { fileId: sessionJson.fileId, uploadUrl: sessionJson.uploadUrl, putFailed: true };
  const putJson = await putRes.json();

  const confirmRes = await fetch(`${baseUrl}/api/application-files/${sessionJson.fileId}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ driveFileId: putJson.id }),
  });
  const confirmJson = await confirmRes.json().catch(() => ({}));
  return {
    fileId: sessionJson.fileId,
    uploadUrl: sessionJson.uploadUrl,
    driveFileId: putJson.id,
    confirmed: confirmRes.ok,
    confirmError: confirmJson.error,
  };
}

async function makeEmployeeAndApp(ownerId, contentLabel) {
  const { data: employee, error: empError } = await admin
    .from("employees")
    .insert({ supervisor_id: ADMIN_PROFILE_ID, name: `Concurrency Test Employee ${Date.now()}-${Math.random().toString(36).slice(2, 6)}` })
    .select("id")
    .single();
  if (empError) throw new Error(`employee insert failed: ${empError.message}`);
  const { data: application, error: appError } = await admin
    .from("applications")
    .insert({ supervisor_id: ownerId, employee_id: employee.id, content: contentLabel, application_date: "2026-01-01" })
    .select("id")
    .single();
  if (appError) throw new Error(`application insert failed: ${appError.message}`);
  return { employee, application };
}

async function main() {
  const mock = await startMockDrive({ delayMs: 25 });
  const encryptionKey = crypto.randomBytes(32).toString("base64");
  const port = 4323;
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

  const cleanupUserIds = [];
  const cleanupAppIds = [];
  let browser;

  try {
    await waitForServer(baseUrl);
    console.log(`Next app on ${baseUrl}`);

    // Start from a guaranteed-clean slate — a prior run that crashed before
    // its own cleanup ran could otherwise leave a stale drive_folders row
    // pointing at a folder id from a mock server instance that no longer
    // exists, which would make this run's very first lookup think the
    // folder needs recreating instead of starting fresh.
    await admin.from("drive_folders").delete().neq("key", "__never__");

    await admin.from("google_drive_connection").upsert({
      id: "singleton",
      account_email: "mock-drive@example.com",
      refresh_token_encrypted: encryptToken("refresh-token-correct", encryptionKey),
      status: "connected",
      last_error: null,
      connected_at: new Date().toISOString(),
    });

    console.log("\n5 PDFs uploaded at once on a new connection");
    {
      const user = await makeUser("five");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { employee, application } = await makeEmployeeAndApp(user.id, "Five at once");
      cleanupAppIds.push(application.id);

      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) => uploadFile(baseUrl, cookie, application.id, `Five-${i}.pdf`))
      );
      check("all 5 concurrent uploads confirmed", results.every((r) => r.confirmed), JSON.stringify(results.map((r) => r.confirmError)));

      const rootCount = mock.countByNameAndParent("Sahl", "root");
      check("exactly one root Sahl folder", rootCount === 1, `count=${rootCount}`);

      const { data: profile } = await admin.from("profiles").select("username").eq("id", user.id).single();
      const rootFolder = Array.from(mock.items.values()).find((f) => f.name === "Sahl" && f.parents.includes("root") && !f.trashed);
      const userFolderCount = rootFolder ? mock.countByNameAndParent(profile.username, rootFolder.id) : -1;
      check("exactly one per-user folder", userFolderCount === 1, `count=${userFolderCount}`);

      const userFolder = rootFolder && Array.from(mock.items.values()).find((f) => f.name === profile.username && f.parents.includes(rootFolder.id) && !f.trashed);
      const appFolderName = Array.from(mock.items.values()).find((f) => f.parents.includes(userFolder?.id ?? "__none__"))?.name;
      const appFolderCount = userFolder && appFolderName ? mock.countByNameAndParent(appFolderName, userFolder.id) : -1;
      check("exactly one per-application folder", appFolderCount === 1, `count=${appFolderCount}`);

      void employee;
    }

    console.log("\nTwo users uploading at the same time share one root Sahl folder");
    {
      // Deliberately reuses the root folder the previous scenario already
      // established (realistic — by the time concurrent uploads happen,
      // the root almost always already exists) and asserts the count
      // *stays* at one instead of growing, rather than resetting to a
      // from-scratch state (which would also require resetting the mock's
      // own Drive state, since only the DB pointer, not the real folder,
      // can be "reset").
      const userA = await makeUser("two-a");
      const userB = await makeUser("two-b");
      cleanupUserIds.push(userA.id, userB.id);
      const cookieA = await cookieHeaderFor(userA.email, userA.password);
      const cookieB = await cookieHeaderFor(userB.email, userB.password);
      const { application: appA } = await makeEmployeeAndApp(userA.id, "Two users A");
      const { application: appB } = await makeEmployeeAndApp(userB.id, "Two users B");
      cleanupAppIds.push(appA.id, appB.id);

      const [resA, resB] = await Promise.all([
        uploadFile(baseUrl, cookieA, appA.id, "TwoUsers-A.pdf"),
        uploadFile(baseUrl, cookieB, appB.id, "TwoUsers-B.pdf"),
      ]);
      check("both users' concurrent uploads confirmed", resA.confirmed && resB.confirmed, JSON.stringify([resA.confirmError, resB.confirmError]));
      check("exactly one root Sahl folder shared by both users", mock.countByNameAndParent("Sahl", "root") === 1);

      const rootFolder = Array.from(mock.items.values()).find((f) => f.name === "Sahl" && f.parents.includes("root") && !f.trashed);
      const { data: profileA } = await admin.from("profiles").select("username").eq("id", userA.id).single();
      const { data: profileB } = await admin.from("profiles").select("username").eq("id", userB.id).single();
      check("each user still gets their own distinct per-user folder", profileA.username !== profileB.username);
      check("user A's folder exists exactly once", mock.countByNameAndParent(profileA.username, rootFolder.id) === 1);
      check("user B's folder exists exactly once", mock.countByNameAndParent(profileB.username, rootFolder.id) === 1);
    }

    console.log("\nA root folder trashed directly in Drive is recreated exactly once");
    {
      const rootRow = await admin.from("drive_folders").select("drive_folder_id").eq("key", "root").maybeSingle();
      const rootFolderId = rootRow.data.drive_folder_id;
      mock.items.get(rootFolderId).trashed = true; // simulate trashing it directly in Drive

      const user = await makeUser("recreate");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Recreate root");
      cleanupAppIds.push(application.id);

      // Two concurrent uploads racing to notice the root is gone.
      const [r1, r2] = await Promise.all([
        uploadFile(baseUrl, cookie, application.id, "Recreate-1.pdf"),
        uploadFile(baseUrl, cookie, application.id, "Recreate-2.pdf"),
      ]);
      check("both uploads succeed after the root folder is recreated", r1.confirmed && r2.confirmed, JSON.stringify([r1.confirmError, r2.confirmError]));
      const liveRootCount = mock.countByNameAndParent("Sahl", "root");
      check("exactly one live (non-trashed) root Sahl folder after recreation", liveRootCount === 1, `count=${liveRootCount}`);
    }

    console.log("\nCancelling after the PUT succeeds trashes the real Drive file (no orphan)");
    {
      const user = await makeUser("cancel");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Cancel mid-confirm");
      cleanupAppIds.push(application.id);

      const bytes = makeTestPdf("cancel.pdf");
      const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "CancelMidConfirm.pdf", sizeBytes: bytes.length }),
      });
      const { fileId, uploadUrl } = await sessionRes.json();
      const putRes = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}` }, body: bytes });
      const putJson = await putRes.json();

      // Cancel instead of confirming — same as a user clicking Cancel in
      // that window, passing along the Drive id the browser already knows.
      const delRes = await fetch(`${baseUrl}/api/application-files/${fileId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ driveFileId: putJson.id }),
      });
      check("cancel-delete succeeds", delRes.ok);
      check("the real Drive file was trashed, not orphaned", mock.items.get(putJson.id)?.trashed === true);
      const { data: row } = await admin.from("application_files").select("id").eq("id", fileId).maybeSingle();
      check("the DB row is gone", !row);
    }

    console.log("\nA PUT that fails outright leaves nothing in Drive to orphan");
    {
      const user = await makeUser("failput");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Failed PUT");
      cleanupAppIds.push(application.id);

      const bytes = makeTestPdf("fail.pdf");
      const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "FAIL-outright.pdf", sizeBytes: bytes.length }),
      });
      const { fileId, uploadUrl } = await sessionRes.json();
      const putRes = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}` }, body: bytes });
      check("the PUT itself fails (mock rejects FAIL- names)", !putRes.ok);

      const delRes = await fetch(`${baseUrl}/api/application-files/${fileId}`, { method: "DELETE", headers: { Cookie: cookie } });
      check("deleting the never-uploaded pending row succeeds", delRes.ok);
      const { data: row } = await admin.from("application_files").select("id").eq("id", fileId).maybeSingle();
      check("the DB row is gone and nothing needed trashing", !row);
    }

    console.log("\nRetry after a failure leaves exactly one Drive file and one ready row");
    {
      const user = await makeUser("retry");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Retry once");
      cleanupAppIds.push(application.id);

      const bytes = makeTestPdf("retry.pdf");
      const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "FAIL-ONCE-retry.pdf", sizeBytes: bytes.length }),
      });
      const { fileId, uploadUrl } = await sessionRes.json();
      const firstPut = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}` }, body: bytes });
      check("first PUT attempt fails (FAIL-ONCE)", !firstPut.ok);

      // Resume exactly like the client does: query the offset, then PUT the
      // remainder (here, the whole file again since nothing was received).
      const offsetRes = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes */${bytes.length}` } });
      const receivedSoFar = offsetRes.status === 200 ? bytes.length : 0;
      const secondPut = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Range": `bytes ${receivedSoFar}-${bytes.length - 1}/${bytes.length}` },
        body: bytes.subarray(receivedSoFar),
      });
      check("retry PUT succeeds", secondPut.ok);
      const secondPutJson = await secondPut.json();

      const confirmRes = await fetch(`${baseUrl}/api/application-files/${fileId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ driveFileId: secondPutJson.id }),
      });
      check("confirm succeeds after retry", confirmRes.ok);

      const { data: rows } = await admin.from("application_files").select("id, status").eq("application_id", application.id);
      check("exactly one application_files row for the retried upload", rows?.length === 1, `rows=${JSON.stringify(rows)}`);
      check("that row is ready", rows?.[0]?.status === "ready");
    }

    console.log("\nAn upload abandoned long enough ago is swept up on next page load");
    {
      const user = await makeUser("stale");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Stale pending sweep");
      cleanupAppIds.push(application.id);

      // Simulate a successful-PUT-but-never-confirmed upload: insert the
      // "pending" row first (so its id is known), seed the matching Drive
      // file directly (as if the PUT had finished) tagged with that row's
      // id — exactly what a real PUT would have stamped on via
      // createResumableUploadSession's appProperties — then age the row
      // past the staleness cutoff.
      const { data: profile } = await admin.from("profiles").select("username").eq("id", user.id).single();
      await uploadFile(baseUrl, cookie, application.id, "warm-up-folder.pdf"); // ensures the app's folder exists
      const appFolder = Array.from(mock.items.values()).find(
        (f) => f.mimeType === "application/vnd.google-apps.folder" && Array.from(mock.items.values()).some((u) => u.name === profile.username && f.parents.includes(u.id))
      );
      const folderForApp = appFolder
        ?? Array.from(mock.items.values()).find((f) => f.mimeType === "application/vnd.google-apps.folder" && f.name !== "Sahl" && f.name !== profile.username);

      const orphanBytes = makeTestPdf("orphan.pdf");
      const { data: staleRow } = await admin
        .from("application_files")
        .insert({ supervisor_id: user.id, application_id: application.id, file_name: "StaleOrphan.pdf", size_bytes: orphanBytes.length })
        .select("id")
        .single();
      mock.seedFile("stale-orphan-drive-id", {
        name: "StaleOrphan.pdf",
        mimeType: "application/pdf",
        bytes: orphanBytes,
        parents: [folderForApp.id],
        appProperties: { applicationFileId: staleRow.id },
      });
      const staleCreatedAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      await admin.from("application_files").update({ created_at: staleCreatedAt }).eq("id", staleRow.id);

      const pageRes = await fetch(`${baseUrl}/applications/${application.id}`, { headers: { Cookie: cookie } });
      // (app)/loading.tsx wraps this route in an automatic Suspense
      // boundary, so Next streams the response: headers/shell arrive (and
      // pageRes.ok flips true) before the page's own async work — including
      // the awaited sweepStalePendingFiles call — has necessarily finished.
      // Reading the full body forces the stream (and therefore the render,
      // and therefore the sweep) to complete before we check the DB.
      await pageRes.text();
      check("application page loads fine while sweeping", pageRes.ok);

      const { data: afterSweep } = await admin.from("application_files").select("id").eq("id", staleRow.id).maybeSingle();
      check("the stale pending row is removed", !afterSweep);
      check("its orphaned Drive file was trashed", mock.items.get("stale-orphan-drive-id")?.trashed === true);
    }

    console.log("\nTwo files with the same name: only the abandoned one is swept, the ready one is untouched");
    {
      // The exact risk this test guards against: if cleanup matched Drive
      // files by name+folder instead of by the appProperty tying a file to
      // its own row, a stale sweep (or cancel, or delete) could trash the
      // WRONG same-named file — including one that's already "ready" and
      // in active use.
      const user = await makeUser("samename");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Same file name twice");
      cleanupAppIds.push(application.id);
      const sharedName = "Duplicate.pdf";

      const ready = await uploadFile(baseUrl, cookie, application.id, sharedName, makeTestPdf("ready-copy"));
      check("the ready file confirmed", ready.confirmed, ready.confirmError);

      // A second upload, same file name, same application — PUT succeeds,
      // confirm never runs (simulating an abandoned tab), then aged past
      // the staleness cutoff.
      const abandonedBytes = makeTestPdf("abandoned-copy");
      const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ applicationId: application.id, fileName: sharedName, sizeBytes: abandonedBytes.length }),
      });
      const { fileId: abandonedFileId, uploadUrl: abandonedUploadUrl } = await sessionRes.json();
      const abandonedPut = await fetch(abandonedUploadUrl, {
        method: "PUT",
        headers: { "Content-Range": `bytes 0-${abandonedBytes.length - 1}/${abandonedBytes.length}` },
        body: abandonedBytes,
      });
      const abandonedPutJson = await abandonedPut.json();
      check("the abandoned same-named file's PUT succeeded", abandonedPut.ok);

      await admin
        .from("application_files")
        .update({ created_at: new Date(Date.now() - 30 * 60 * 1000).toISOString() })
        .eq("id", abandonedFileId);

      const pageRes = await fetch(`${baseUrl}/applications/${application.id}`, { headers: { Cookie: cookie } });
      await pageRes.text(); // force the stream (and the sweep inside it) to finish — see above
      check("application page loads fine while sweeping", pageRes.ok);

      check("the abandoned same-named file was trashed", mock.items.get(abandonedPutJson.id)?.trashed === true);
      check("the ready same-named file was NOT trashed", mock.items.get(ready.driveFileId)?.trashed === false);
      const { data: readyRow } = await admin.from("application_files").select("id, status").eq("id", ready.fileId).maybeSingle();
      check("the ready row still exists and is still ready", readyRow?.status === "ready");
      const { data: abandonedRow } = await admin.from("application_files").select("id").eq("id", abandonedFileId).maybeSingle();
      check("the abandoned row was removed", !abandonedRow);
    }

    console.log("\nDeleting a single file trashes exactly that Drive file");
    {
      const user = await makeUser("del1");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Delete one file");
      cleanupAppIds.push(application.id);

      const keep = await uploadFile(baseUrl, cookie, application.id, "KeepMe.pdf");
      const remove = await uploadFile(baseUrl, cookie, application.id, "RemoveMe.pdf");
      check("both files confirmed before delete", keep.confirmed && remove.confirmed);

      const delRes = await fetch(`${baseUrl}/api/application-files/${remove.fileId}`, { method: "DELETE", headers: { Cookie: cookie } });
      check("delete succeeds", delRes.ok);
      check("the removed file's Drive copy is trashed", mock.items.get(remove.driveFileId)?.trashed === true);
      check("the kept file's Drive copy is untouched", mock.items.get(keep.driveFileId)?.trashed === false);
      const { data: keepRow } = await admin.from("application_files").select("id").eq("id", keep.fileId).maybeSingle();
      check("the kept file's DB row still exists", !!keepRow);
    }

    console.log("\nDeleting a whole application trashes every one of its Drive files, including an abandoned upload");
    {
      browser = await chromium.launch();
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();

      const user = await makeUser("delapp");
      cleanupUserIds.push(user.id);
      const cookie = await cookieHeaderFor(user.email, user.password);
      const { application } = await makeEmployeeAndApp(user.id, "Delete whole application");
      cleanupAppIds.push(application.id);

      const ready1 = await uploadFile(baseUrl, cookie, application.id, "App-Ready-1.pdf");
      const ready2 = await uploadFile(baseUrl, cookie, application.id, "App-Ready-2.pdf");
      check("both files confirmed before deleting the application", ready1.confirmed && ready2.confirmed);

      // An abandoned upload for the same application — exactly the
      // incident scenario: PUT succeeded, confirm never ran.
      const abandonedBytes = makeTestPdf("abandoned.pdf");
      const sessionRes = await fetch(`${baseUrl}/api/application-files/upload-session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ applicationId: application.id, fileName: "App-Abandoned.pdf", sizeBytes: abandonedBytes.length }),
      });
      const { uploadUrl: abandonedUploadUrl } = await sessionRes.json();
      const abandonedPut = await fetch(abandonedUploadUrl, {
        method: "PUT",
        headers: { "Content-Range": `bytes 0-${abandonedBytes.length - 1}/${abandonedBytes.length}` },
        body: abandonedBytes,
      });
      const abandonedPutJson = await abandonedPut.json();
      check("the abandoned file's PUT succeeded (it's really in Drive)", abandonedPut.ok);

      await context.addCookies([
        ...cookie.split("; ").map((pair) => {
          const idx = pair.indexOf("=");
          return { name: pair.slice(0, idx), value: pair.slice(idx + 1), domain: "127.0.0.1", path: "/" };
        }),
        // The UI defaults to Arabic; force English so the English aria-labels below match.
        { name: "locale", value: "en", domain: "127.0.0.1", path: "/" },
      ]);
      await page.goto(`${baseUrl}/applications/${application.id}?from=applications`);
      await page.waitForTimeout(500);
      await page.getByLabel("Delete application").click();
      await page.getByRole("button", { name: "Delete", exact: true }).last().click();
      await page.waitForURL(/\/applications$/, { timeout: 10000 });

      check("App-Ready-1.pdf was trashed", mock.items.get(ready1.driveFileId)?.trashed === true);
      check("App-Ready-2.pdf was trashed", mock.items.get(ready2.driveFileId)?.trashed === true);
      check("the abandoned (never-confirmed) upload was also trashed — the exact bug from the incident", mock.items.get(abandonedPutJson.id)?.trashed === true);
      const { data: appRow } = await admin.from("applications").select("id").eq("id", application.id).maybeSingle();
      check("the application row is gone", !appRow);
      const { data: fileRows } = await admin.from("application_files").select("id").eq("application_id", application.id);
      check("all its file rows are gone", (fileRows?.length ?? 0) === 0);

      await page.close();
      await context.close();
    }

    console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
    if (failures > 0) {
      console.error("\n--- next server output (tail) ---\n" + getOutput().split("\n").slice(-100).join("\n"));
    }
    process.exitCode = failures === 0 ? 0 : 1;
  } finally {
    if (browser) await browser.close();
    child.kill();
    mock.server.close();

    // Clean up every bit of test data this run created.
    try {
      for (const id of cleanupAppIds) {
        await admin.from("application_files").delete().eq("application_id", id);
        await admin.from("applications").delete().eq("id", id);
      }
      const { data: emps } = await admin.from("employees").select("id, name").ilike("name", "Concurrency Test Employee%");
      for (const e of emps ?? []) {
        await admin.from("applications").delete().eq("employee_id", e.id);
        await admin.from("employees").delete().eq("id", e.id);
      }
      for (const id of cleanupUserIds) {
        await admin.from("profiles").delete().eq("id", id);
        await admin.auth.admin.deleteUser(id).catch(() => {});
      }
      await admin.from("google_drive_connection").delete().eq("id", "singleton");
      await admin.from("drive_folders").delete().neq("key", "__never__");
    } catch (err) {
      console.error("cleanup error:", err);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
