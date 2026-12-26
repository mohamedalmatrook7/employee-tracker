/**
 * Focused access-control test for the multi-user auth/RLS rewrite.
 * Run against a LOCAL Supabase instance only (never production):
 *
 *   supabase start
 *   supabase db reset
 *   node --env-file=.env.local scripts/test-multi-user-access.mjs
 *
 * Creates two throwaway users (A = regular, B = regular) plus uses the
 * existing admin profile, exercises the checklist from the brief, then
 * deletes the two throwaway users. Exits non-zero on any failed check.
 */
import { createClient } from "@supabase/supabase-js";

const ADMIN_ID = "00000000-0000-0000-0000-000000000001";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anonKey || !serviceKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
if (!url.includes("127.0.0.1") && !url.includes("localhost")) {
  console.error("Refusing to run against a non-local Supabase URL:", url);
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

let failures = 0;
function check(name, condition) {
  if (condition) {
    console.log(`  ok  — ${name}`);
  } else {
    console.error(`FAIL  — ${name}`);
    failures += 1;
  }
}

async function makeUser(label, password) {
  const email = `test-${label}-${Date.now()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  await admin.from("profiles").insert({
    id: data.user.id,
    full_name: `Test ${label}`,
    email,
    role: "user",
    is_active: true,
  });
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  return { id: data.user.id, email, client };
}

async function main() {
  console.log("Anon client reads nothing");
  {
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { data, error } = await anon.from("employees").select("id");
    check("anon select on employees returns no rows / errors", !!error || (data ?? []).length === 0);
  }

  const a = await makeUser("a", "Password123!");
  const b = await makeUser("b", "Password123!");

  // Seed one shared employee as admin, and one private application each for A and B.
  const { data: emp } = await admin
    .from("employees")
    .insert({ supervisor_id: ADMIN_ID, name: "Shared Test Employee" })
    .select("id")
    .single();

  const { data: appA } = await a.client
    .from("applications")
    .insert({
      supervisor_id: a.id,
      employee_id: emp.id,
      content: "A's application",
      application_date: "2026-01-01",
    })
    .select("id")
    .single();

  const { data: appB } = await b.client
    .from("applications")
    .insert({
      supervisor_id: b.id,
      employee_id: emp.id,
      content: "B's application",
      application_date: "2026-01-01",
    })
    .select("id")
    .single();

  console.log("\nPrivate record isolation");
  {
    const { data: aSeesB } = await a.client.from("applications").select("id").eq("id", appB.id);
    check("A cannot read B's application", (aSeesB ?? []).length === 0);

    const { data: bSeesA } = await b.client.from("applications").select("id").eq("id", appA.id);
    check("B cannot read A's application", (bSeesA ?? []).length === 0);

    const { error: bUpdateA } = await b.client
      .from("applications")
      .update({ content: "hacked" })
      .eq("id", appA.id);
    const { data: aStillOk } = await admin.from("applications").select("content").eq("id", appA.id).single();
    check("B cannot update A's application", aStillOk.content === "A's application");

    const { data: aOwn } = await a.client.from("applications").select("id");
    check("A's own select only returns A's rows", (aOwn ?? []).every((r) => r.id === appA.id));
  }

  console.log("\nAdmin cannot read other users' private records either");
  {
    // A throwaway admin — promoted via service role, same as the real admin
    // would be — proves the owner_only policies don't special-case role=admin.
    const admin2 = await makeUser("admin2", "Password123!");
    await admin.from("profiles").update({ role: "admin" }).eq("id", admin2.id);

    const { data: adminSeesA } = await admin2.client.from("applications").select("id").eq("id", appA.id);
    check("an admin account cannot read A's private application", (adminSeesA ?? []).length === 0);
    const { data: adminSeesB } = await admin2.client.from("applications").select("id").eq("id", appB.id);
    check("an admin account cannot read B's private application", (adminSeesB ?? []).length === 0);

    await admin.auth.admin.deleteUser(admin2.id);
  }

  console.log("\nShared lists: read yes, write no (non-admin)");
  {
    const { data: aReadsEmp } = await a.client.from("employees").select("id").eq("id", emp.id);
    check("A can read the shared employee", (aReadsEmp ?? []).length === 1);

    const { error: aWriteEmp } = await a.client
      .from("employees")
      .insert({ supervisor_id: a.id, name: "Should not be allowed" });
    check("A cannot create an employee", !!aWriteEmp);

    // RLS blocks a disallowed DELETE by matching zero rows, not by raising an
    // error — so the real assertion is that the row survives, not that the
    // call errored.
    await a.client.from("employees").delete().eq("id", emp.id);
    const { data: empStillThere } = await admin.from("employees").select("id").eq("id", emp.id);
    check("A cannot delete the shared employee", (empStillThere ?? []).length === 1);
  }

  console.log("\nDeleting an in-use shared item is blocked");
  {
    const { error } = await admin.from("employees").delete().eq("id", emp.id);
    check("admin delete of in-use employee is blocked (P0001)", error?.code === "P0001" || error?.message?.includes("in use"));
  }

  console.log("\nNormal user can't manage users or change role/is_active");
  {
    const { error: roleError } = await a.client
      .from("profiles")
      .update({ role: "admin" })
      .eq("id", a.id);
    check("A cannot grant themself admin", !!roleError);

    const { error: activeError } = await a.client
      .from("profiles")
      .update({ is_active: false })
      .eq("id", b.id);
    check("A cannot change B's is_active", !!activeError);
  }

  console.log("\nDisabled user is blocked");
  {
    await admin.from("profiles").update({ is_active: false }).eq("id", b.id);
    const { data: bAfterDisable } = await b.client.from("applications").select("id");
    check("B reads nothing once disabled", (bAfterDisable ?? []).length === 0);
    await admin.from("profiles").update({ is_active: true }).eq("id", b.id);
  }

  console.log("\nSana still owns the existing data");
  {
    const { data: sanaProfile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", ADMIN_ID)
      .single();
    check("Sana's profile is role=admin", sanaProfile?.role === "admin");
  }

  // Cleanup
  await admin.from("applications").delete().in("id", [appA.id, appB.id]);
  await admin.from("employees").delete().eq("id", emp.id);
  await admin.auth.admin.deleteUser(a.id);
  await admin.auth.admin.deleteUser(b.id);

  console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) FAILED.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
