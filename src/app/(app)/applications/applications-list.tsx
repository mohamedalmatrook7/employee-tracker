"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpDown, ClipboardList, Paperclip, Search } from "lucide-react";

import { formatDate, truncate } from "@/lib/format";
import { useApplications } from "@/lib/use-applications";
import { useLiveOptions } from "@/lib/use-live-options";
import { useI18n } from "@/lib/i18n/provider";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";

export type { ApplicationRow } from "@/lib/use-applications";

export function ApplicationsList({
  initialStatus,
  initialManagement,
}: {
  initialStatus: "pending" | "done" | "all";
  initialManagement?: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const applications = useApplications();
  // The full managements list (live from the managements table), so the filter
  // offers every management — even ones with no applications yet.
  const { managements: managementRows } = useLiveOptions();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>(initialStatus);
  const [managementFilter, setManagementFilter] = useState<string>(
    initialManagement?.trim() || "all"
  );
  const [sortAsc, setSortAsc] = useState(false);

  // Every management name (from the table), unioned with any name that appears
  // on an application (covers legacy free-text entries), sorted Arabic-aware.
  const managements = useMemo(() => {
    const set = new Set<string>();
    for (const m of managementRows) {
      const name = m.name?.trim();
      if (name) set.add(name);
    }
    for (const a of applications ?? []) {
      const name = a.management_name?.trim();
      if (name) set.add(name);
    }
    return Array.from(set).sort((x, y) => x.localeCompare(y, "ar"));
  }, [managementRows, applications]);

  const visible = useMemo(() => {
    let rows = (applications ?? []).slice();
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (a) =>
          a.content.toLowerCase().includes(q) ||
          (a.employees?.name ?? "").toLowerCase().includes(q) ||
          (a.management_name ?? "").toLowerCase().includes(q) ||
          (a.student_name ?? "").toLowerCase().includes(q) ||
          (a.student_cpr ?? "").toLowerCase().includes(q)
      );
    }
    if (statusFilter !== "all") {
      rows = rows.filter((a) => a.status === statusFilter);
    }
    if (managementFilter !== "all") {
      rows = rows.filter(
        (a) => (a.management_name?.trim() ?? "") === managementFilter
      );
    }
    rows.sort((a, b) => {
      const cmp = a.application_date.localeCompare(b.application_date);
      return sortAsc ? cmp : -cmp;
    });
    return rows;
  }, [applications, search, statusFilter, managementFilter, sortAsc]);

  // First client-side load — show a light skeleton instead of stale data.
  if (applications === null) {
    return (
      <div className="space-y-2 rounded-lg border bg-background p-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-10 animate-pulse rounded bg-muted/60" />
        ))}
      </div>
    );
  }

  const total = applications.length;

  function fileCount(a: (typeof visible)[number]) {
    return a.application_files?.filter((f) => f.status === "ready").length ?? 0;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("applications.searchPlaceholder")}
            className="h-9 w-[220px] ps-8"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-[160px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.allStatuses")}</SelectItem>
            <SelectItem value="pending">{t("common.pending")}</SelectItem>
            <SelectItem value="done">{t("common.done")}</SelectItem>
          </SelectContent>
        </Select>
        {managements.length > 0 && (
          <Select value={managementFilter} onValueChange={setManagementFilter}>
            <SelectTrigger className="h-9 w-[200px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("common.allManagements")}</SelectItem>
              {managements.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {total === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={t("applications.none.title")}
          description={t("applications.none.desc")}
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title={t("applications.noMatch.title")}
          description={t("applications.noMatch.desc")}
        />
      ) : (
        <>
          {/* Table on sm+ screens */}
          <div className="hidden rounded-lg border bg-background sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-36">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 hover:text-foreground"
                      onClick={() => setSortAsc((s) => !s)}
                    >
                      {t("common.date")}
                      <ArrowUpDown className="h-3.5 w-3.5" />
                    </button>
                  </TableHead>
                  <TableHead>{t("common.employee")}</TableHead>
                  <TableHead>{t("common.management")}</TableHead>
                  <TableHead>{t("common.content")}</TableHead>
                  <TableHead className="w-28">{t("common.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((a) => (
                  <TableRow
                    key={a.id}
                    className="cursor-pointer"
                    onClick={() =>
                      router.push(`/applications/${a.id}?from=applications`)
                    }
                  >
                    <TableCell className="whitespace-nowrap" dir="ltr">
                      {formatDate(a.application_date)}
                    </TableCell>
                    <TableCell className="font-medium">
                      {a.employees?.name ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground" dir="auto">
                      {a.management_name || "—"}
                    </TableCell>
                    <TableCell dir="auto">{truncate(a.content, 60)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={a.status} />
                        {fileCount(a) > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Paperclip className="h-3.5 w-3.5" />
                            {fileCount(a)}
                          </span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Stacked cards below sm */}
          <div className="grid gap-3 sm:hidden">
            {visible.map((a) => (
              <div
                key={a.id}
                className="min-w-0 cursor-pointer rounded-lg border bg-background p-4"
                onClick={() =>
                  router.push(`/applications/${a.id}?from=applications`)
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {a.employees?.name ?? "—"}
                      </span>
                      <span className="whitespace-nowrap text-sm text-muted-foreground" dir="ltr">
                        {formatDate(a.application_date)}
                      </span>
                    </div>
                    <p className="truncate text-sm text-muted-foreground" dir="auto">
                      {a.management_name || "—"}
                    </p>
                    <p className="break-words text-sm" dir="auto">
                      {truncate(a.content, 60)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <StatusBadge status={a.status} />
                    {fileCount(a) > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Paperclip className="h-3.5 w-3.5" />
                        {fileCount(a)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
