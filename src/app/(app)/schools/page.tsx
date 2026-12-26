import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { getT } from "@/lib/i18n/server";
import { SchoolsManager } from "./schools-manager";

export const metadata = { title: "Schools" };

export default async function SchoolsPage() {
  await requireAdmin();
  const t = getT();

  return (
    <div>
      <PageHeader title={t("schools.title")} description={t("schools.subtitle")} />
      <SchoolsManager />
    </div>
  );
}
