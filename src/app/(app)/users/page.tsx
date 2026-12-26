import { requireAdmin } from "@/lib/auth";
import { listUsers } from "@/lib/actions/users";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/page-header";
import { UsersManager } from "./users-manager";

export const metadata = { title: "Users" };

export default async function UsersPage() {
  const { user } = await requireAdmin();
  const t = getT();
  const { users, error } = await listUsers();

  return (
    <div>
      <PageHeader title={t("users.title")} description={t("users.subtitle")} />
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : (
        <UsersManager users={users ?? []} currentUserId={user.id} />
      )}
    </div>
  );
}
