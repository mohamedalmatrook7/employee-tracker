/**
 * Creates Sana Alderazi's real Supabase Auth user, using the SAME UUID as
 * her existing `profiles` row, so none of her existing data is reassigned.
 *
 * Local (default):
 *   node --env-file=.env.local scripts/create-sana-auth-user.mjs sana@example.com
 *
 * Production (explicit, double-confirmed — DOES NOT run unless you pass
 * BOTH flags correctly):
 *   node --env-file=.env.production scripts/create-sana-auth-user.mjs \
 *     sana@example.com \
 *     --site-url=https://your-domain.example \
 *     --production --confirm=<your-project-ref>
 *
 *   <your-project-ref> is the subdomain in your Supabase project URL
 *   (https://<project-ref>.supabase.co). Typing it out is a deliberate
 *   extra step so this never runs against production by accident.
 *
 * Safe to re-run: if the auth user already exists for Sana's id, it skips
 * creation and just prints a fresh set-password link. Uses a "recovery"
 * link (not "invite") because the user is always created already
 * confirmed, and GoTrue rejects "invite" for a confirmed user.
 */
import { createClient } from "@supabase/supabase-js";

const SANA_PROFILE_ID = "00000000-0000-0000-0000-000000000001";

const rawArgs = process.argv.slice(2);
const flags = new Set();
const kv = {};
const positional = [];
for (const arg of rawArgs) {
  if (arg.startsWith("--")) {
    const [key, value] = arg.slice(2).split("=");
    if (value === undefined) flags.add(key);
    else kv[key] = value;
  } else {
    positional.push(arg);
  }
}

const email = positional[0];
const production = flags.has("production");
const confirmRef = kv.confirm;
const siteUrlArg = kv["site-url"];

if (!email) {
  console.error(
    "Usage: node --env-file=.env.local scripts/create-sana-auth-user.mjs <email> [--site-url=https://...] [--production --confirm=<project-ref>]"
  );
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const isLocalUrl = url.includes("127.0.0.1") || url.includes("localhost");

if (!isLocalUrl && !production) {
  console.error(
    "\nNEXT_PUBLIC_SUPABASE_URL does not look local (%s).\n" +
      "This script refuses to run against a non-local project unless you\n" +
      "explicitly pass --production (plus --confirm=<project-ref>). See the\n" +
      "header comment in this file for the exact production usage.\n",
    url
  );
  process.exit(1);
}

if (production) {
  if (isLocalUrl) {
    console.error("--production was passed but NEXT_PUBLIC_SUPABASE_URL is local. Aborting.");
    process.exit(1);
  }
  const host = new URL(url).hostname;
  const projectRef = host.split(".")[0];
  if (!confirmRef) {
    console.error(
      `\nRunning against production (${host}) requires --confirm=${projectRef}\n` +
        "to make sure this is intentional. Nothing was done.\n"
    );
    process.exit(1);
  }
  if (confirmRef !== projectRef) {
    console.error(
      `\n--confirm=${confirmRef} does not match this project's ref (${projectRef}). Aborting.\n`
    );
    process.exit(1);
  }
  if (!siteUrlArg) {
    console.error("\n--site-url=<https://your-domain> is required in --production mode.\n");
    process.exit(1);
  }
  console.log(`\nConfirmed: running against production project "${projectRef}".\n`);
}

const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function main() {
  const { data: existingProfile, error: profileErr } = await supabase
    .from("profiles")
    .select("id, email, role")
    .eq("id", SANA_PROFILE_ID)
    .maybeSingle();
  if (profileErr) throw profileErr;
  if (!existingProfile) {
    console.error(
      `No profile with id ${SANA_PROFILE_ID} found — run migrations first.`
    );
    process.exit(1);
  }

  const { data: existingUser } = await supabase.auth.admin.getUserById(
    SANA_PROFILE_ID
  );

  if (!existingUser?.user) {
    const { data: created, error: createErr } =
      await supabase.auth.admin.createUser({
        id: SANA_PROFILE_ID,
        email,
        email_confirm: true,
      });
    if (createErr || !created.user) {
      throw createErr ?? new Error("createUser returned no user");
    }
    console.log(`Created auth user ${created.user.id} (${email}).`);
  } else {
    console.log(`Auth user ${SANA_PROFILE_ID} already exists — reusing it.`);
  }

  // Keep profiles.email in sync so the dashboard/reports show it.
  await supabase.from("profiles").update({ email }).eq("id", SANA_PROFILE_ID);

  // "recovery", not "invite": the user above is always created already
  // confirmed (email_confirm: true), and GoTrue rejects "invite" for a
  // confirmed user ("A user with this email address has already been
  // registered"). "recovery" works regardless of confirmation state.
  const { data: linkData, error: linkErr } = await supabase.auth.admin.generateLink(
    { type: "recovery", email }
  );
  if (linkErr || !linkData.properties?.hashed_token) {
    throw linkErr ?? new Error("generateLink returned no token");
  }

  const origin = siteUrlArg ?? process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const link = `${origin}/set-password?token_hash=${linkData.properties.hashed_token}&type=recovery`;

  console.log("\nSet-password link (single use, share with Sana):\n");
  console.log(link);
  console.log("");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
