import { requireAdmin } from "@/lib/auth";
import { listUsers } from "@/lib/actions/users";
import { getGoogleDriveStatus } from "@/lib/actions/google-drive";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { UsersManager } from "./users-manager";
import { GoogleDriveSection } from "./google-drive-section";

export const metadata = { title: "Users" };

export default async function UsersPage() {
  const { user } = await requireAdmin();
  const t = getT();
  const { users, error } = await listUsers();
  const driveStatus = await getGoogleDriveStatus();

  return (
    <div className="space-y-6">
      <PageHeader title={t("users.title")} description={t("users.subtitle")} />
      <GoogleDriveSection status={driveStatus} />
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : (
        <UsersManager users={users ?? []} currentUserId={user.id} />
      )}
    </div>
  );
}
