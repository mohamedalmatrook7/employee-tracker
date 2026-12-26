import Image from "next/image";
import Link from "next/link";
import {
  ClipboardList,
  Users,
  Building2,
  Bell,
  ArrowRight,
  Mail,
} from "lucide-react";

import { requireUser } from "@/lib/auth";
import { formatDate, truncate } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { InstallAppButton } from "@/components/install-app-button";
import { ManagementBreakdown } from "./management-breakdown";
import { IncomingCasesBreakdown } from "./incoming-cases-breakdown";

export const metadata = { title: "Dashboard" };

type AppRow = {
  id: string;
  content: string;
  application_date: string;
  status: "pending" | "done";
  management_name: string | null;
  employee_id: string;
  employees: { name: string } | null;
};

type IncomingCaseRow = {
  id: string;
  management_name: string | null;
};

export default async function DashboardPage() {
  const { supabase, profile } = await requireUser();
  const t = getT();

  const [
    { data: apps },
    { count: employeeCount },
    { count: noticeCount },
    { count: managementCount },
    { data: incomingCases },
  ] = await Promise.all([
    supabase
      .from("applications")
      .select(
        "id, content, application_date, status, management_name, employee_id, employees(name)"
      )
      .order("application_date", { ascending: false }),
    supabase.from("employees").select("id", { count: "exact", head: true }),
    supabase.from("notices").select("id", { count: "exact", head: true }),
    supabase.from("managements").select("id", { count: "exact", head: true }),
    supabase.from("incoming_cases").select("id, management_name"),
  ]);

  const applications = (apps ?? []) as unknown as AppRow[];
  const total = applications.length;
  const pending = applications.filter((a) => a.status === "pending").length;

  const recentPending = applications
    .filter((a) => a.status === "pending")
    .slice(0, 5);

  // Per-management breakdown.
  const byManagement = new Map<
    string,
    {
      name: string;
      managementName: string | null;
      pending: number;
      done: number;
      total: number;
    }
  >();
  for (const a of applications) {
    const managementName = a.management_name?.trim() || null;
    const name = managementName || t("dashboard.unassigned");
    const row =
      byManagement.get(name) ??
      { name, managementName, pending: 0, done: 0, total: 0 };
    row.total += 1;
    if (a.status === "pending") row.pending += 1;
    else row.done += 1;
    byManagement.set(name, row);
  }
  const breakdown = Array.from(byManagement.values()).sort(
    (a, b) => b.total - a.total
  );

  // Per-management breakdown for incoming cases.
  const casesByManagement = new Map<
    string,
    { name: string; managementName: string | null; total: number }
  >();
  for (const c of (incomingCases ?? []) as unknown as IncomingCaseRow[]) {
    const managementName = c.management_name?.trim() || null;
    const name = managementName || t("dashboard.unassigned");
    const row =
      casesByManagement.get(name) ?? { name, managementName, total: 0 };
    row.total += 1;
    casesByManagement.set(name, row);
  }
  const caseBreakdown = Array.from(casesByManagement.values()).sort(
    (a, b) => b.total - a.total
  );

  return (
    <div className="space-y-6">
      {/* Ministry logo */}
      <div className="flex justify-center">
        <Image
          src="/logo_moe.png"
          alt={t("profile.group")}
          width={3192}
          height={493}
          priority
          className="h-12 w-auto sm:h-16"
        />
      </div>

      {/* Supervisor header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {t("dashboard.welcome", {
              name: profile.full_name || profile.email || "",
            })}
          </h1>
          <div className="mt-2 space-y-0.5 text-sm text-muted-foreground">
            {profile.position && <p>{profile.position}</p>}
            {profile.email && (
              <p className="flex min-w-0 items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 break-all" dir="ltr">{profile.email}</span>
              </p>
            )}
          </div>
        </div>
        <InstallAppButton />
      </div>

      {/* Stat cards — each links to a filtered view */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t("dashboard.totalApplications")}
          value={total}
          icon={ClipboardList}
          href="/applications"
        />
        <StatCard
          label={t("dashboard.totalNotices")}
          value={noticeCount ?? 0}
          icon={Bell}
          href="/notices"
        />
        <StatCard
          label={t("dashboard.employees")}
          value={employeeCount ?? 0}
          icon={Users}
          href="/employees"
        />
        <StatCard
          label={t("dashboard.managements")}
          value={managementCount ?? 0}
          icon={Building2}
          href="/managements"
        />
      </div>

      {total === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={t("dashboard.empty.title")}
          description={t("dashboard.empty.desc")}
          action={
            <Button asChild>
              <Link href="/employees">
                <Users className="h-4 w-4" />
                {t("dashboard.goToEmployees")}
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {/* Breakdown charts, side by side and equal width at every size */}
          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {t("dashboard.byManagement")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ManagementBreakdown data={breakdown} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  {t("dashboard.casesByManagement")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <IncomingCasesBreakdown data={caseBreakdown} />
              </CardContent>
            </Card>
          </div>

          {/* Recent pending, full width below the charts */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">
                {t("dashboard.recentPending")}
              </CardTitle>
              {pending > recentPending.length && (
                <Link
                  href="/applications?status=pending"
                  className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                >
                  {t("dashboard.viewAll")}
                  <ArrowRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
                </Link>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {recentPending.length === 0 ? (
                <p className="px-6 pb-6 text-sm text-muted-foreground">
                  {t("dashboard.caughtUp")}
                </p>
              ) : (
                <>
                  {/* Table on sm+ screens */}
                  <Table className="hidden sm:table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("common.employee")}</TableHead>
                      <TableHead>{t("common.content")}</TableHead>
                      <TableHead className="w-28">{t("common.date")}</TableHead>
                      <TableHead className="w-24">
                        {t("common.status")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentPending.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="font-medium">
                          <Link
                            href={`/applications/${a.id}`}
                            className="hover:underline"
                          >
                            {a.employees?.name ?? "—"}
                          </Link>
                        </TableCell>
                        <TableCell className="text-muted-foreground" dir="auto">
                          {truncate(a.content, 40)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap" dir="ltr">
                          {formatDate(a.application_date)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={a.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                  {/* Stacked cards below sm */}
                  <div className="grid gap-3 p-4 sm:hidden">
                    {recentPending.map((a) => (
                      <Link
                        key={a.id}
                        href={`/applications/${a.id}`}
                        className="min-w-0 space-y-1.5 rounded-lg border p-3 hover:bg-secondary/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium">
                            {a.employees?.name ?? "—"}
                          </span>
                          <StatusBadge status={a.status} />
                        </div>
                        <p className="truncate text-sm text-muted-foreground" dir="auto">
                          {truncate(a.content, 40)}
                        </p>
                        <p className="text-xs text-muted-foreground" dir="ltr">
                          {formatDate(a.application_date)}
                        </p>
                      </Link>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
  accent,
  href,
}: {
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  accent?: string;
  href: string;
}) {
  return (
    <Link href={href} className="group block">
      <Card className="transition-colors group-hover:border-primary/40 group-hover:bg-muted/40">
        <CardContent className="flex items-center justify-between p-6">
          <div>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className={`mt-1 text-3xl font-bold ${accent ?? ""}`}>{value}</p>
          </div>
          <Icon className={`h-8 w-8 ${accent ?? "text-muted-foreground"}`} />
        </CardContent>
      </Card>
    </Link>
  );
}
