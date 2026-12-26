"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CalendarDays,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { deleteEvent } from "@/lib/actions/events";
import { useEvents, type EventRow } from "@/lib/use-events";
import { useI18n } from "@/lib/i18n/provider";
import { truncate } from "@/lib/format";
import { Button } from "@/components/ui/button";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { EventDialog } from "@/components/event-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { Event } from "@/lib/database.types";

export function EventsList() {
  const router = useRouter();
  const { t } = useI18n();
  const events = useEvents();
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<EventRow | null>(null);
  const [deleting, setDeleting] = useState<EventRow | null>(null);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!events) return [];
    if (!q) return events;
    return events.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        (e.month ?? "").toLowerCase().includes(q) ||
        (e.target_group ?? "").toLowerCase().includes(q) ||
        (e.employees?.name ?? "").toLowerCase().includes(q)
    );
  }, [events, search]);

  // First client-side load — show a light skeleton instead of stale data.
  if (events === null) {
    return (
      <div>
        <PageHeader
          title={t("events.title")}
          description={t("events.subtitle")}
          action={
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              {t("events.add")}
            </Button>
          }
        />
        <div className="space-y-2 rounded-lg border bg-background p-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded bg-muted/60" />
          ))}
        </div>
        <EventDialog open={addOpen} onOpenChange={setAddOpen} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t("events.title")}
        description={t("events.subtitle")}
        action={
          <Button onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" />
            {t("events.add")}
          </Button>
        }
      />

      {events.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t("events.none.title")}
          description={t("events.none.desc")}
          action={
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              {t("events.addFirst")}
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("events.searchPlaceholder")}
              className="h-9 w-[240px] ps-8"
              dir="auto"
            />
          </div>

          {visible.length === 0 ? (
            <EmptyState
              title={t("events.noMatch.title")}
              description={t("events.noMatch.desc")}
            />
          ) : (
            <>
              {/* Table on sm+ screens */}
              <div className="hidden rounded-lg border bg-background sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-28">
                        {t("events.colMonth")}
                      </TableHead>
                      <TableHead>{t("events.colProgram")}</TableHead>
                      <TableHead className="w-40">
                        {t("events.colPeriod")}
                      </TableHead>
                      <TableHead>{t("events.colTarget")}</TableHead>
                      <TableHead className="w-40">
                        {t("events.colResponsible")}
                      </TableHead>
                      <TableHead className="w-16 text-end">
                        {t("common.actions")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((ev) => (
                      <TableRow
                        key={ev.id}
                        className="cursor-pointer"
                        onClick={() => router.push(`/events/${ev.id}`)}
                      >
                        <TableCell
                          className="whitespace-nowrap text-muted-foreground"
                          dir="auto"
                        >
                          {ev.month || "—"}
                        </TableCell>
                        <TableCell className="font-medium" dir="auto">
                          <Link
                            href={`/events/${ev.id}`}
                            className="inline-flex items-center gap-1 hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {truncate(ev.name, 70)}
                            <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground rtl:-scale-x-100" />
                          </Link>
                        </TableCell>
                        <TableCell
                          className="whitespace-nowrap text-muted-foreground"
                          dir="auto"
                        >
                          {ev.period || "—"}
                        </TableCell>
                        <TableCell className="text-muted-foreground" dir="auto">
                          {ev.target_group || "—"}
                        </TableCell>
                        <TableCell dir="auto">
                          {ev.employees?.name || (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell
                          className="text-end"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                                <span className="sr-only">
                                  {t("common.actions")}
                                </span>
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => setEditing(ev)}>
                                <Pencil className="h-4 w-4" />
                                {t("common.edit")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onSelect={() => setDeleting(ev)}
                              >
                                <Trash2 className="h-4 w-4" />
                                {t("common.delete")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Stacked cards below sm */}
              <div className="grid gap-3 sm:hidden">
                {visible.map((ev) => (
                  <div
                    key={ev.id}
                    className="min-w-0 cursor-pointer rounded-lg border bg-background p-4"
                    onClick={() => router.push(`/events/${ev.id}`)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <Link
                          href={`/events/${ev.id}`}
                          className="flex w-full min-w-0 items-center gap-1 font-medium hover:underline"
                          dir="auto"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="truncate">{ev.name}</span>
                          <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground rtl:-scale-x-100" />
                        </Link>
                        <p className="text-sm text-muted-foreground" dir="auto">
                          {ev.month || "—"}
                          {ev.period ? ` · ${ev.period}` : ""}
                        </p>
                        <p className="truncate text-sm text-muted-foreground" dir="auto">
                          {ev.target_group || "—"}
                        </p>
                        <p className="truncate text-sm text-muted-foreground" dir="auto">
                          {ev.employees?.name || "—"}
                        </p>
                      </div>
                      <div onClick={(e) => e.stopPropagation()}>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 shrink-0"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                              <span className="sr-only">
                                {t("common.actions")}
                              </span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setEditing(ev)}>
                              <Pencil className="h-4 w-4" />
                              {t("common.edit")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onSelect={() => setDeleting(ev)}
                            >
                              <Trash2 className="h-4 w-4" />
                              {t("common.delete")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <EventDialog open={addOpen} onOpenChange={setAddOpen} />
      <EventDialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
        event={(editing as unknown as Event) ?? undefined}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("events.deleteTitle")}
        description={t("events.deleteDesc")}
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          if (!deleting) return;
          const res = await deleteEvent(deleting.id);
          if (res.error) {
            toast.error(res.error);
            throw new Error(res.error);
          }
          toast.success(t("events.deleted"));
        }}
      />
    </div>
  );
}
