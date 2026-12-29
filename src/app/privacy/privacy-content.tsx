"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Languages } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/**
 * This page has its own English/Arabic toggle, independent of the site
 * locale — same pattern as install-app-button.tsx (see CLAUDE.md i18n
 * exception). It has to be readable by anyone who opens the link, signed
 * in or not, regardless of what locale their browser/cookie is set to.
 */
const STRINGS = {
  en: {
    dir: "ltr" as const,
    switchTo: "العربية",
    title: "Privacy",
    backToLogin: "Back to login",
    intro:
      "This page explains, in plain terms, what this system actually does with your data. It isn't a legal policy and doesn't claim any Ministry approval or formal legal compliance — just a plain description of the code's behavior.",
    sections: [
      {
        heading: "What data is stored",
        body: "User accounts (name, optional email, username and position), the applications, incoming cases, notices, events and visit schedules each supervisor enters, and any PDF files uploaded as attachments to an application.",
      },
      {
        heading: "Where it's stored",
        body: "Everything above is stored in this system's Supabase database. Uploaded PDF attachments are stored separately, in one central Google Drive account that belongs to the system's administrator — not in each user's own Google account.",
      },
      {
        heading: "How Google Drive is used",
        body: 'The system only uses Google Drive\'s "drive.file" access scope, which only lets it see and manage the specific files it creates itself through this app — it cannot browse, read or touch any other file already in that Drive account.',
      },
      {
        heading: "No selling, no ads",
        body: "Data is never sold, and is never used for advertising or profiling.",
      },
      {
        heading: "Who can see what",
        body: "Inside the app, every supervisor only ever sees their own applications, cases, notices, events and attachments — not anyone else's. Shared reference lists (employees, managements, schools) are visible to every active user but only editable by the administrator.",
      },
      {
        heading: "Who can open the uploaded files",
        body: "Because attachments are stored in the administrator's own Google Drive account, the owner of that Drive account is technically able to open any uploaded file directly from Drive, outside of this app.",
      },
      {
        heading: "How files are deleted",
        body: "Deleting an attachment (or deleting the application it belongs to) moves the file to that Google Drive account's trash and removes its record from the database. If Drive can't be reached at that moment, nothing is deleted, so a file is never silently orphaned.",
      },
      {
        heading: "Contact",
        body: "Questions about this page or your data can be sent to sanaalderazi0@gmail.com.",
      },
    ],
  },
  ar: {
    dir: "rtl" as const,
    switchTo: "English",
    title: "الخصوصية",
    backToLogin: "العودة لتسجيل الدخول",
    intro:
      "توضّح هذه الصفحة، بعبارات بسيطة، ما يفعله هذا النظام فعليًا ببياناتك. هي ليست سياسة قانونية ولا تدّعي أي اعتماد من الوزارة أو امتثالًا قانونيًا رسميًا — إنها فقط وصف مباشر لسلوك الكود.",
    sections: [
      {
        heading: "البيانات المخزَّنة",
        body: "حسابات المستخدمين (الاسم، البريد الإلكتروني الاختياري، اسم المستخدم والمسمى الوظيفي)، والطلبات والحالات الواردة والإشعارات والفعاليات وجداول الزيارات التي يُدخلها كل مشرف، وأي ملفات PDF تُرفع كمرفقات لطلب ما.",
      },
      {
        heading: "أين تُخزَّن",
        body: "كل ما سبق يُخزَّن في قاعدة بيانات Supabase الخاصة بهذا النظام. أما ملفات PDF المرفقة فتُخزَّن بشكل منفصل، في حساب Google Drive مركزي واحد يخص مسؤول النظام — وليس في حساب Google الخاص بكل مستخدم.",
      },
      {
        heading: "كيف يُستخدم Google Drive",
        body: "يستخدم النظام فقط نطاق الوصول \"drive.file\" في Google Drive، والذي يسمح له برؤية وإدارة الملفات التي ينشئها بنفسه عبر هذا التطبيق فقط — ولا يمكنه تصفّح أو قراءة أو لمس أي ملف آخر موجود مسبقًا في ذلك الحساب.",
      },
      {
        heading: "لا بيع ولا إعلانات",
        body: "لا تُباع البيانات أبدًا، ولا تُستخدم للإعلانات أو التنميط.",
      },
      {
        heading: "من يرى ماذا",
        body: "داخل التطبيق، يرى كل مشرف طلباته وحالاته وإشعاراته وفعالياته ومرفقاته الخاصة فقط — وليس بيانات أي شخص آخر. القوائم المرجعية المشتركة (الموظفون، الإدارات، المدارس) مرئية لكل مستخدم نشط، لكن التعديل عليها مقتصر على المسؤول.",
      },
      {
        heading: "من يستطيع فتح الملفات المرفوعة",
        body: "بما أن المرفقات تُخزَّن في حساب Google Drive الخاص بالمسؤول، فإن صاحب ذلك الحساب قادر تقنيًا على فتح أي ملف مرفوع مباشرة من Drive، خارج هذا التطبيق.",
      },
      {
        heading: "كيف تُحذف الملفات",
        body: "حذف مرفق (أو حذف الطلب الذي يتبع له) ينقل الملف إلى سلة مهملات حساب Google Drive ذاك ويزيل سجله من قاعدة البيانات. إذا تعذّر الوصول إلى Drive في تلك اللحظة، لا يُحذف شيء، حتى لا يُترك أي ملف يتيمًا دون علم.",
      },
      {
        heading: "التواصل",
        body: "يمكن إرسال أي استفسار حول هذه الصفحة أو بياناتك إلى sanaalderazi0@gmail.com.",
      },
    ],
  },
} as const;

export function PrivacyContent() {
  const [locale, setLocale] = useState<keyof typeof STRINGS>("ar");
  const s = STRINGS[locale];

  return (
    <div
      dir={s.dir}
      className="flex min-h-screen flex-col items-center gap-6 bg-muted/20 p-4 py-10"
    >
      <Image
        src="/logo_moe.png"
        alt=""
        width={3192}
        height={493}
        priority
        className="h-10 w-auto sm:h-12"
      />
      <div className="flex w-full max-w-2xl items-center justify-between">
        <Link href="/login" className="text-sm text-muted-foreground hover:underline">
          {s.backToLogin}
        </Link>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
        >
          <Languages className="h-4 w-4" />
          {s.switchTo}
        </Button>
      </div>

      <Card className="w-full max-w-2xl">
        <CardContent className="space-y-6 p-6">
          <h1 className="text-2xl font-bold tracking-tight">{s.title}</h1>
          <p className="text-sm text-muted-foreground">{s.intro}</p>
          <div className="space-y-5">
            {s.sections.map((section) => (
              <div key={section.heading} className="space-y-1">
                <h2 className="text-sm font-semibold">{section.heading}</h2>
                <p className="text-sm text-muted-foreground">{section.body}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
