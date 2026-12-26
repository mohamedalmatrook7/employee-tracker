"use client";

import { useState } from "react";
import { MoreHorizontal, Pencil, Plus, School as SchoolIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { createSchool, renameSchool, deleteSchool } from "@/lib/actions/schools";
import { useSchools } from "@/lib/use-schools";
import { useI18n } from "@/lib/i18n/provider";
import { useCurrentUser } from "@/lib/current-user";
import type { School } from "@/lib/database.types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/empty-state";
import { ConfirmDialog } from "@/components/confirm-dialog";

export function SchoolsManager() {
  const { t } = useI18n();
  const { isAdmin } = useCurrentUser();
  const schools = useSchools();
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<School | null>(null);
  const [editName, setEditName] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleting, setDeleting] = useState<School | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setAdding(true);
    const res = await createSchool({ name });
    setAdding(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t("schools.added"));
    setNewName("");
  }

  async function handleRename() {
    if (!editing) return;
    setSavingEdit(true);
    const res = await renameSchool(editing.id, { name: editName.trim() });
    setSavingEdit(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t("schools.renamed"));
    setEditing(null);
  }

  function renderActions(s: School) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0">
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">{t("common.actions")}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setEditing(s);
              setEditName(s.name);
            }}
          >
            <Pencil className="h-4 w-4" />
            {t("common.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => setDeleting(s)}
          >
            <Trash2 className="h-4 w-4" />
            {t("common.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div className="space-y-6">
      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("schools.addCard")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAdd} className="flex gap-2">
              <Input
                placeholder={t("schools.namePlaceholder")}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={300}
                dir="auto"
              />
              <Button type="submit" disabled={adding || !newName.trim()}>
                <Plus className="h-4 w-4" />
                {t("common.add")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {schools === null ? (
        <div className="space-y-2 rounded-lg border bg-background p-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded bg-muted/60" />
          ))}
        </div>
      ) : schools.length === 0 ? (
        <EmptyState
          icon={SchoolIcon}
          title={t("schools.none.title")}
          description={t("schools.none.desc")}
        />
      ) : (
        <>
          {/* Table on sm+ screens */}
          <div className="hidden rounded-lg border bg-background sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("common.name")}</TableHead>
                  {isAdmin && (
                    <TableHead className="w-16 text-end">
                      {t("common.actions")}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {schools.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium" dir="auto">
                      {s.name}
                    </TableCell>
                    {isAdmin && (
                      <TableCell className="text-end">{renderActions(s)}</TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Stacked cards below sm */}
          <div className="grid gap-3 sm:hidden">
            {schools.map((s) => (
              <div key={s.id} className="min-w-0 rounded-lg border bg-background p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate font-medium" dir="auto">
                    {s.name}
                  </p>
                  {isAdmin && renderActions(s)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("schools.renameTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="editSchoolName">{t("common.name")}</Label>
            <Input
              id="editSchoolName"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              maxLength={300}
              dir="auto"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleRename();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={handleRename} disabled={savingEdit || !editName.trim()}>
              {savingEdit ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("schools.deleteTitle", { name: deleting?.name ?? "" })}
        description={t("schools.deleteDesc")}
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          if (!deleting) return;
          const res = await deleteSchool(deleting.id);
          if (res.error) {
            const message = res.error === "IN_USE" ? t("common.inUse") : res.error;
            toast.error(message);
            throw new Error(message);
          }
          toast.success(t("schools.deleted"));
        }}
      />
    </div>
  );
}
