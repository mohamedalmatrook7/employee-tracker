"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Users,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";

import { deleteEmployee } from "@/lib/actions/employees";
import type { Employee } from "@/lib/database.types";
import { useEmployeeRows } from "@/lib/use-employee-rows";
import { useI18n } from "@/lib/i18n/provider";
import { useCurrentUser } from "@/lib/current-user";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { EmployeeDialog } from "@/components/employee-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Row = Employee & { total: number; pending: number };

export function EmployeesList() {
  const router = useRouter();
  const { t } = useI18n();
  const { isAdmin } = useCurrentUser();
  const employees = useEmployeeRows();
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);

  const addAction = isAdmin ? (
    <Button onClick={() => setAddOpen(true)}>
      <Plus className="h-4 w-4" />
      {t("employees.add")}
    </Button>
  ) : undefined;

  // First client-side load — show a light skeleton instead of stale data.
  if (employees === null) {
    return (
      <div>
        <PageHeader
          title={t("employees.title")}
          description={t("employees.subtitle")}
          action={addAction}
        />
        <div className="space-y-2 rounded-lg border bg-background p-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-10 animate-pulse rounded bg-muted/60"
            />
          ))}
        </div>
        {isAdmin && <EmployeeDialog open={addOpen} onOpenChange={setAddOpen} />}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t("employees.title")}
        description={t("employees.subtitle")}
        action={addAction}
      />

      {employees.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t("employees.none.title")}
          description={t("employees.none.desc")}
          action={
            isAdmin ? (
              <Button onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" />
                {t("employees.addFirst")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Table on sm+ screens */}
          <div className="hidden rounded-lg border bg-background sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("common.name")}</TableHead>
                  <TableHead>{t("common.position")}</TableHead>
                  <TableHead className="w-28 text-center">
                    {t("employees.colApplications")}
                  </TableHead>
                  <TableHead className="w-24 text-center">
                    {t("common.pending")}
                  </TableHead>
                  {isAdmin && (
                    <TableHead className="w-16 text-end">
                      {t("common.actions")}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {employees.map((emp) => (
                  <TableRow
                    key={emp.id}
                    className="cursor-pointer"
                    onClick={() => router.push(`/employees/${emp.id}`)}
                  >
                    <TableCell className="font-medium">
                      <Link
                        href={`/employees/${emp.id}`}
                        className="flex items-center justify-center gap-1 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {emp.name}
                        <ArrowRight className="h-3 w-3 text-muted-foreground rtl:-scale-x-100" />
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {emp.position || "—"}
                    </TableCell>
                    <TableCell className="text-center">{emp.total}</TableCell>
                    <TableCell className="text-center">
                      {emp.pending > 0 ? (
                        <Badge variant="pending">{emp.pending}</Badge>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </TableCell>
                    {isAdmin && (
                      <TableCell
                        className="text-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8">
                              <MoreHorizontal className="h-4 w-4" />
                              <span className="sr-only">{t("common.actions")}</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setEditing(emp)}>
                              <Pencil className="h-4 w-4" />
                              {t("common.edit")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onSelect={() => setDeleting(emp)}
                            >
                              <Trash2 className="h-4 w-4" />
                              {t("common.delete")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Stacked cards below sm */}
          <div className="grid gap-3 sm:hidden">
            {employees.map((emp) => (
              <div
                key={emp.id}
                className="min-w-0 cursor-pointer rounded-lg border bg-background p-4"
                onClick={() => router.push(`/employees/${emp.id}`)}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Link
                      href={`/employees/${emp.id}`}
                      className="flex w-full min-w-0 items-center gap-1 font-medium hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="truncate">{emp.name}</span>
                      <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground rtl:-scale-x-100" />
                    </Link>
                    <p className="truncate text-sm text-muted-foreground">
                      {emp.position || "—"}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                      <span>
                        {t("employees.colApplications")}: {emp.total}
                      </span>
                      {emp.pending > 0 ? (
                        <Badge variant="pending">{emp.pending}</Badge>
                      ) : (
                        <span>{t("common.pending")}: 0</span>
                      )}
                    </div>
                  </div>
                  {isAdmin && (
                    <div onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0">
                            <MoreHorizontal className="h-4 w-4" />
                            <span className="sr-only">{t("common.actions")}</span>
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing(emp)}>
                            <Pencil className="h-4 w-4" />
                            {t("common.edit")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDeleting(emp)}
                          >
                            <Trash2 className="h-4 w-4" />
                            {t("common.delete")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <EmployeeDialog open={addOpen} onOpenChange={setAddOpen} />
      <EmployeeDialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
        employee={editing ?? undefined}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("employees.deleteTitle", { name: deleting?.name ?? "" })}
        description={
          deleting && deleting.total > 0
            ? t("employees.deleteWithApps", {
                name: deleting.name,
                count: deleting.total,
              })
            : t("employees.deleteDesc")
        }
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          if (!deleting) return;
          const res = await deleteEmployee(deleting.id);
          if (res.error) {
            const message =
              res.error === "IN_USE" ? t("common.inUse") : res.error;
            toast.error(message);
            throw new Error(message);
          }
          toast.success(t("employees.deleted"));
        }}
      />
    </div>
  );
}
