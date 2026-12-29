import { notFound } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { sweepStalePendingFiles } from "@/lib/application-files/server";
import { ApplicationDetail } from "./application-detail";

export const metadata = { title: "Application" };

export default async function ApplicationDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const { supabase } = await requireUser();

  const { data: application } = await supabase
    .from("applications")
    .select("*")
    .eq("id", params.id)
    .maybeSingle();

  if (!application) notFound();

  // Clean up any upload abandoned long enough ago to be certain it was
  // never going to finish — see sweepStalePendingFiles.
  await sweepStalePendingFiles(supabase, application.id);

  const { data: employee } = await supabase
    .from("employees")
    .select("*")
    .eq("id", application.employee_id)
    .maybeSingle();

  const { data: files } = await supabase
    .from("application_files")
    .select("*")
    .eq("application_id", application.id)
    .order("created_at");

  return (
    <ApplicationDetail
      application={application}
      employee={employee ?? null}
      files={files ?? []}
    />
  );
}
