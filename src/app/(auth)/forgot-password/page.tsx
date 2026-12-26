"use client";

import Link from "next/link";

import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function ForgotPasswordPage() {
  const { t } = useI18n();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{t("forgotPassword.title")}</CardTitle>
        <CardDescription>{t("forgotPassword.desc")}</CardDescription>
      </CardHeader>
      <CardFooter>
        <Button asChild variant="outline" className="w-full">
          <Link href="/login">{t("forgotPassword.backToLogin")}</Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
