"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Copy,
  MessageCircle,
  Plus,
  UserX,
  UserCheck,
  KeyRound,
  MoreHorizontal,
} from "lucide-react";
import { toast } from "sonner";

import {
  createUserAccount,
  disableUser,
  enableUser,
  generatePasswordResetLink,
  resendInviteLink,
  type UserRow,
} from "@/lib/actions/users";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  Dialog,
  DialogContent,
  DialogDescription,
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
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";

function statusVariant(status: UserRow["status"]) {
  if (status === "active") return "done" as const;
  if (status === "disabled") return "destructive" as const;
  return "pending" as const;
}

export function UsersManager({
  users,
  currentUserId,
}: {
  users: UserRow[];
  currentUserId: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [addOpen, setAddOpen] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [creating, setCreating] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{ title: string; link: string } | null>(
    null
  );
  const [disabling, setDisabling] = useState<UserRow | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    const res = await createUserAccount({ fullName, email });
    setCreating(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setAddOpen(false);
    setFullName("");
    setEmail("");
    router.refresh();
    if (res.link) {
      setLinkDialog({ title: t("users.inviteLinkTitle"), link: res.link });
    }
  }

  async function handleResend(u: UserRow) {
    if (!u.email) return;
    const res = await resendInviteLink(u.email);
    if (res.error || !res.link) {
      toast.error(res.error ?? "Could not generate a link.");
      return;
    }
    setLinkDialog({ title: t("users.inviteLinkTitle"), link: res.link });
  }

  async function handleResetPassword(u: UserRow) {
    if (!u.email) return;
    const res = await generatePasswordResetLink(u.email);
    if (res.error || !res.link) {
      toast.error(res.error ?? "Could not generate a link.");
      return;
    }
    setLinkDialog({ title: t("users.resetLinkTitle"), link: res.link });
  }

  async function handleEnable(u: UserRow) {
    const res = await enableUser(u.id);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t("users.enabled"));
    router.refresh();
  }

  function copyLink(link: string) {
    navigator.clipboard.writeText(link);
    toast.success(t("users.linkCopied"));
  }

  function shareWhatsApp(link: string) {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(link)}`,
      "_blank",
      "noopener,noreferrer"
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" />
          {t("users.add")}
        </Button>
      </div>

      {users.length === 0 ? (
        <EmptyState title={t("users.none.title")} description={t("users.none.desc")} />
      ) : (
        <div className="rounded-lg border bg-background">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("common.name")}</TableHead>
                <TableHead>{t("common.email")}</TableHead>
                <TableHead className="w-28">{t("common.status")}</TableHead>
                <TableHead className="w-16 text-end">{t("common.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium" dir="auto">
                    {u.full_name || "—"}
                    {u.role === "admin" && (
                      <Badge variant="outline" className="ms-2">
                        {t("users.admin")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell dir="ltr">{u.email || "—"}</TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(u.status)}>
                      {t(`users.status.${u.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-end">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8">
                          <MoreHorizontal className="h-4 w-4" />
                          <span className="sr-only">{t("common.actions")}</span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {u.status === "invited" && (
                          <DropdownMenuItem onSelect={() => handleResend(u)}>
                            <KeyRound className="h-4 w-4" />
                            {t("users.resendInvite")}
                          </DropdownMenuItem>
                        )}
                        {u.status === "active" && (
                          <DropdownMenuItem onSelect={() => handleResetPassword(u)}>
                            <KeyRound className="h-4 w-4" />
                            {t("users.sendResetLink")}
                          </DropdownMenuItem>
                        )}
                        {u.is_active ? (
                          u.id !== currentUserId && (
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onSelect={() => setDisabling(u)}
                            >
                              <UserX className="h-4 w-4" />
                              {t("users.disable")}
                            </DropdownMenuItem>
                          )
                        ) : (
                          <DropdownMenuItem onSelect={() => handleEnable(u)}>
                            <UserCheck className="h-4 w-4" />
                            {t("users.enable")}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create user */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("users.addTitle")}</DialogTitle>
            <DialogDescription>{t("users.addDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="user-name">{t("common.name")}</Label>
              <Input
                id="user-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                dir="auto"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-email">{t("common.email")}</Label>
              <Input
                id="user-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                dir="ltr"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? t("common.working") : t("users.add")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Share link */}
      <Dialog open={!!linkDialog} onOpenChange={(open) => !open && setLinkDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{linkDialog?.title}</DialogTitle>
            <DialogDescription>{t("users.linkDesc")}</DialogDescription>
          </DialogHeader>
          <Input readOnly dir="ltr" value={linkDialog?.link ?? ""} />
          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              type="button"
              variant="outline"
              onClick={() => linkDialog && copyLink(linkDialog.link)}
            >
              <Copy className="h-4 w-4" />
              {t("users.copyLink")}
            </Button>
            <Button
              type="button"
              onClick={() => linkDialog && shareWhatsApp(linkDialog.link)}
            >
              <MessageCircle className="h-4 w-4" />
              {t("users.shareWhatsApp")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!disabling}
        onOpenChange={(open) => !open && setDisabling(null)}
        title={t("users.disableTitle", { name: disabling?.full_name ?? "" })}
        description={t("users.disableDesc")}
        confirmLabel={t("users.disable")}
        onConfirm={async () => {
          if (!disabling) return;
          const res = await disableUser(disabling.id);
          if (res.error) {
            toast.error(res.error);
            throw new Error(res.error);
          }
          toast.success(t("users.disabled"));
          router.refresh();
        }}
      />
    </div>
  );
}
