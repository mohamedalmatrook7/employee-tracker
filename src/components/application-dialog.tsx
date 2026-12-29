"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  createApplication,
  updateApplication,
} from "@/lib/actions/applications";
import { applicationSchema } from "@/lib/validation";
import { todayISO } from "@/lib/format";
import { useI18n } from "@/lib/i18n/provider";
import { useCurrentUser } from "@/lib/current-user";
import { useLiveOptions } from "@/lib/use-live-options";
import { useSchoolOptions } from "@/lib/use-school-options";
import type { Application, ApplicationFile } from "@/lib/database.types";
import {
  ManagementCombobox,
  type ManagementValue,
} from "@/components/management-combobox";
import { CreatableSelect } from "@/components/creatable-select";
import { AttachmentsSection } from "@/components/attachments-section";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface EmployeeOption {
  id: string;
  name: string;
}

interface ApplicationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-select and lock the employee (e.g. from an employee's page). */
  lockedEmployeeId?: string;
  /** Provide to edit an existing application; omit to create. */
  application?: Application;
  /** Already-uploaded files, when editing — fetched server-side by the caller (same pattern as the detail page). */
  initialFiles?: ApplicationFile[];
}

export function ApplicationDialog({
  open,
  onOpenChange,
  lockedEmployeeId,
  application,
  initialFiles,
}: ApplicationDialogProps) {
  const router = useRouter();
  const { t, dir } = useI18n();
  const { isAdmin } = useCurrentUser();
  const isEdit = !!application;

  // Live dropdowns: fetched fresh on the client so a deleted employee/management
  // is never shown — not even a stale server snapshot for one frame.
  const { employees, managements } = useLiveOptions();
  // Shared, live school list (fixed events schools ∪ notices ∪ applications).
  const schools = useSchoolOptions();

  const [employeeId, setEmployeeId] = useState("");
  const [management, setManagement] = useState<ManagementValue>({
    id: null,
    name: "",
  });
  const [studentName, setStudentName] = useState("");
  const [studentCpr, setStudentCpr] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [content, setContent] = useState("");
  const [applicationDate, setApplicationDate] = useState(todayISO());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Set once a brand-new application is created, so attachments can start
  // uploading against a real id while the dialog stays open. Not used in
  // edit mode, where `application.id` is already the real id.
  const [createdId, setCreatedId] = useState<string | null>(null);

  const savedId = application?.id ?? createdId;
  const hasBeenSaved = !!savedId;

  // Reset the form whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    if (application) {
      setEmployeeId(application.employee_id);
      setManagement({
        id: application.management_id,
        name: application.management_name ?? "",
      });
      setStudentName(application.student_name ?? "");
      setStudentCpr(application.student_cpr ?? "");
      setSchoolName(application.school_name ?? "");
      setContent(application.content);
      setApplicationDate(application.application_date.slice(0, 10));
    } else {
      setEmployeeId(lockedEmployeeId ?? "");
      setManagement({ id: null, name: "" });
      setStudentName("");
      setStudentCpr("");
      setSchoolName("");
      setContent("");
      setApplicationDate(todayISO());
      setCreatedId(null);
    }
    setErrors({});
  }, [open, application, lockedEmployeeId]);

  // Always include the current value so an edited application shows its own
  // school even if it isn't (yet) among the fetched sources.
  const schoolOptions = useMemo(() => {
    const set = new Set<string>(schools);
    if (schoolName.trim()) set.add(schoolName.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ar"));
  }, [schools, schoolName]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      employee_id: employeeId,
      management_id: management.id,
      management_name: management.name,
      student_name: studentName,
      student_cpr: studentCpr,
      school_name: schoolName,
      content,
      application_date: applicationDate,
    };
    const parsed = applicationSchema.safeParse(payload);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        fieldErrors[issue.path[0] as string] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    setSaving(true);
    const res = hasBeenSaved
      ? await updateApplication(savedId!, payload)
      : await createApplication(payload);
    setSaving(false);

    if (res.error) {
      toast.error(res.error);
      return;
    }
    toast.success(hasBeenSaved ? t("appDialog.updated") : t("appDialog.added"));
    router.refresh();

    if (isEdit) {
      // True edit of an already-existing application — same behavior as
      // before this change.
      onOpenChange(false);
      return;
    }
    // Add flow: create the application first, then let attachments upload
    // against the real id (AttachmentsSection picks this up automatically).
    // Stay open until the user closes — uploads may still be in progress.
    if (!hasBeenSaved && res.id) setCreatedId(res.id);
  }

  const closeLabel = !isEdit && hasBeenSaved ? t("common.close") : t("common.cancel");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100%-2rem)] max-w-lg flex-col gap-0 overflow-hidden p-0 md:max-w-[700px] lg:max-w-[1050px]">
        <DialogHeader className="shrink-0 border-b px-6 py-4">
          <DialogTitle>
            {isEdit ? t("appDialog.editTitle") : t("appDialog.addTitle")}
          </DialogTitle>
          <DialogDescription>
            {isEdit ? t("appDialog.editDesc") : t("appDialog.addDesc")}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          dir={dir}
          className="flex flex-1 flex-col overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto px-6 py-4">
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="employee">{t("common.employee")}</Label>
                <Select
                  value={employeeId}
                  onValueChange={setEmployeeId}
                  disabled={!!lockedEmployeeId}
                >
                  <SelectTrigger id="employee">
                    <SelectValue placeholder={t("appDialog.selectEmployee")} />
                  </SelectTrigger>
                  <SelectContent>
                    {employees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.employee_id && (
                  <p className="text-sm text-destructive">{errors.employee_id}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label>{t("common.managementDepartment")}</Label>
                <ManagementCombobox
                  managements={managements}
                  value={management}
                  onChange={setManagement}
                  allowCreate={isAdmin}
                />
                <p className="text-xs text-muted-foreground">
                  {t("appDialog.managementHint")}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="student-name">{t("appDialog.studentName")}</Label>
                <Input
                  id="student-name"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  dir="auto"
                />
                {errors.student_name && (
                  <p className="text-sm text-destructive">
                    {errors.student_name}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="student-cpr">{t("appDialog.studentCpr")}</Label>
                <Input
                  id="student-cpr"
                  value={studentCpr}
                  onChange={(e) => setStudentCpr(e.target.value)}
                  inputMode="numeric"
                  dir="ltr"
                  className="text-end"
                />
                {errors.student_cpr && (
                  <p className="text-sm text-destructive">{errors.student_cpr}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="application-school">
                  {t("appDialog.school")}
                </Label>
                <CreatableSelect
                  id="application-school"
                  options={schoolOptions}
                  value={schoolName}
                  onChange={setSchoolName}
                  placeholder={t("noticeDialog.selectSchool")}
                  optionsHeading={t("noticeDialog.schoolsHeading")}
                  allowCreate={isAdmin}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="applicationDate">
                  {t("appDialog.applicationDate")}
                </Label>
                <Input
                  id="applicationDate"
                  type="date"
                  value={applicationDate}
                  onChange={(e) => setApplicationDate(e.target.value)}
                />
                {errors.application_date && (
                  <p className="text-sm text-destructive">
                    {errors.application_date}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="content">{t("common.content")}</Label>
                <Textarea
                  id="content"
                  placeholder={t("appDialog.contentPlaceholder")}
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
                {errors.content && (
                  <p className="text-sm text-destructive">{errors.content}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label>{t("attachments.title")}</Label>
                <AttachmentsSection
                  applicationId={savedId ?? null}
                  initialFiles={isEdit ? initialFiles ?? [] : []}
                  scrollList
                />
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 border-t px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {closeLabel}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving
                ? t("common.saving")
                : hasBeenSaved
                  ? t("common.saveChanges")
                  : t("appDialog.addTitle")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
