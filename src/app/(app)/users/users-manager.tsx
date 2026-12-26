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
  Pencil,
  MoreHorizontal,
} from "lucide-react";
import { toast } from "sonner";

import {
  createUserAccount,
  disableUser,
  enableUser,
  generatePasswordResetLink,
  resendInviteLink,
  updateUserAccount,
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

const ARABIC_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

// Accepts 8-digit local numbers, +973/00973-prefixed numbers, and Arabic-Indic
// digits. Returns digits-only with the 973 country code, or null if invalid.
function normalizeBahrainWhatsApp(raw: string): string | null {
  const withWesternDigits = raw.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS[d] ?? d);
  let digits = withWesternDigits.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 8) digits = `973${digits}`;
  if (digits.length !== 11 || !digits.startsWith("973")) return null;
  return digits;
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
  const [username, setUsername] = useState("");
  const [position, setPosition] = useState("");
  const [email, setEmail] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [editUsername, setEditUsername] = useState("");
  const [editPosition, setEditPosition] = useState("");
  const [saving, setSaving] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{
    title: string;
    link: string;
    username?: string | null;
  } | null>(null);
  const [disabling, setDisabling] = useState<UserRow | null>(null);
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [whatsappError, setWhatsappError] = useState(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    const res = await createUserAccount({ fullName, username, position, email });
    setCreating(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    setAddOpen(false);
    setFullName("");
    setUsername("");
    setPosition("");
    setEmail("");
    router.refresh();
    if (res.link) {
      setWhatsappNumber("");
      setWhatsappError(false);
      setLinkDialog({ title: t("users.inviteLinkTitle"), link: res.link, username });
    }
  }

  function openEdit(u: UserRow) {
    setEditing(u);
    setEditUsername(u.username ?? "");
    setEditPosition(u.position ?? "");
  }

  async function handleEditSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    const res = await updateUserAccount({
      id: editing.id,
      username: editUsername,
      position: editPosition,
    });
    setSaving(false);
    if (res.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t("users.updated"));
    setEditing(null);
    router.refresh();
  }

  async function handleResend(u: UserRow) {
    const res = await resendInviteLink(u.id);
    if (res.error || !res.link) {
      toast.error(res.error ?? "Could not generate a link.");
      return;
    }
    setWhatsappNumber("");
    setWhatsappError(false);
    setLinkDialog({ title: t("users.inviteLinkTitle"), link: res.link, username: u.username });
  }

  async function handleResetPassword(u: UserRow) {
    const res = await generatePasswordResetLink(u.id);
    if (res.error || !res.link) {
      toast.error(res.error ?? "Could not generate a link.");
      return;
    }
    setWhatsappNumber("");
    setWhatsappError(false);
    setLinkDialog({ title: t("users.resetLinkTitle"), link: res.link, username: u.username });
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

  function whatsappHref(link: string, username?: string | null, number?: string) {
    const text = username ? `${username}\n${link}` : link;
    const trimmed = (number ?? "").trim();
    if (!trimmed) {
      return { href: `https://wa.me/?text=${encodeURIComponent(text)}`, valid: true };
    }
    const normalized = normalizeBahrainWhatsApp(trimmed);
    if (!normalized) return { href: "", valid: false };
    return { href: `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`, valid: true };
  }

  function renderActions(u: UserRow) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0">
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">{t("common.actions")}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => openEdit(u)}>
            <Pencil className="h-4 w-4" />
            {t("common.edit")}
          </DropdownMenuItem>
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
        <>
          {/* Table on sm+ screens */}
          <div className="hidden rounded-lg border bg-background sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("common.name")}</TableHead>
                  <TableHead>{t("users.username")}</TableHead>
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
                    <TableCell dir="ltr">{u.username || "—"}</TableCell>
                    <TableCell dir="ltr">{u.email || t("users.noEmail")}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(u.status)}>
                        {t(`users.status.${u.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-end">{renderActions(u)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Stacked cards below sm */}
          <div className="grid gap-3 sm:hidden">
            {users.map((u) => (
              <div key={u.id} className="min-w-0 rounded-lg border bg-background p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium" dir="auto">
                      <span className="truncate">{u.full_name || "—"}</span>
                      {u.role === "admin" && (
                        <Badge variant="outline">{t("users.admin")}</Badge>
                      )}
                    </div>
                    <p className="truncate text-sm text-muted-foreground" dir="ltr">
                      {u.username || "—"}
                    </p>
                    <p className="truncate text-sm text-muted-foreground" dir="ltr">
                      {u.email || t("users.noEmail")}
                    </p>
                    <Badge variant={statusVariant(u.status)}>
                      {t(`users.status.${u.status}`)}
                    </Badge>
                  </div>
                  {renderActions(u)}
                </div>
              </div>
            ))}
          </div>
        </>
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
              <Label htmlFor="user-username">{t("users.username")}</Label>
              <Input
                id="user-username"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase())}
                dir="ltr"
                required
              />
              <p className="text-xs text-muted-foreground">{t("users.usernameHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-position">
                {t("common.position")} <span className="text-muted-foreground">{t("common.optional")}</span>
              </Label>
              <Input
                id="user-position"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                dir="auto"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-email">
                {t("common.email")} <span className="text-muted-foreground">{t("common.optional")}</span>
              </Label>
              <Input
                id="user-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                dir="ltr"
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

      {/* Edit user */}
      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("users.editTitle")}</DialogTitle>
            <DialogDescription>{t("users.editDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditSave} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-username">{t("users.username")}</Label>
              <Input
                id="edit-username"
                value={editUsername}
                onChange={(e) => setEditUsername(e.target.value.toLowerCase())}
                dir="ltr"
                required
              />
              <p className="text-xs text-muted-foreground">{t("users.usernameHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-position">
                {t("common.position")} <span className="text-muted-foreground">{t("common.optional")}</span>
              </Label>
              <Input
                id="edit-position"
                value={editPosition}
                onChange={(e) => setEditPosition(e.target.value)}
                dir="auto"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t("common.saving") : t("common.saveChanges")}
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
          <div className="space-y-2">
            <Label htmlFor="whatsapp-number">
              {t("users.whatsappNumber")}{" "}
              <span className="text-muted-foreground">{t("common.optional")}</span>
            </Label>
            <Input
              id="whatsapp-number"
              value={whatsappNumber}
              onChange={(e) => {
                setWhatsappNumber(e.target.value);
                setWhatsappError(false);
              }}
              type="tel"
              inputMode="tel"
              dir="ltr"
              placeholder="+973 3666 6151"
            />
            {whatsappError && (
              <p className="text-xs text-destructive">{t("users.whatsappNumberInvalid")}</p>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              type="button"
              variant="outline"
              onClick={() => linkDialog && copyLink(linkDialog.link)}
            >
              <Copy className="h-4 w-4" />
              {t("users.copyLink")}
            </Button>
            <Button type="button" asChild>
              <a
                href={
                  linkDialog
                    ? whatsappHref(linkDialog.link, linkDialog.username, whatsappNumber).href
                    : "#"
                }
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (!linkDialog) return;
                  const { valid } = whatsappHref(linkDialog.link, linkDialog.username, whatsappNumber);
                  if (!valid) {
                    e.preventDefault();
                    setWhatsappError(true);
                  }
                }}
              >
                <MessageCircle className="h-4 w-4" />
                {t("users.shareWhatsApp")}
              </a>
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
