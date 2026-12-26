"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import Image from "next/image";

import { createClient } from "@/lib/supabase/client";
import { useI18n } from "@/lib/i18n/provider";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";

export default function SetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <SetPasswordForm />
    </Suspense>
  );
}

/**
 * Renders a plain password form on GET — it does NOT touch the invite/
 * recovery token until the form is submitted. A WhatsApp (or any chat app)
 * link preview fetches the page on GET only, so verifying on load would let
 * the preview silently consume a single-use token before the real user ever
 * opens it.
 */
function SetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      toast.error(t("setPassword.tooShort"));
      return;
    }
    if (password !== confirm) {
      toast.error(t("setPassword.mismatch"));
      return;
    }

    const tokenHash = searchParams.get("token_hash");
    const type = searchParams.get("type");
    if (!tokenHash || !type) {
      toast.error(t("setPassword.invalidLink"));
      return;
    }

    setLoading(true);
    const supabase = createClient();

    const { error: verifyError } = await supabase.auth.verifyOtp({
      type: type as "invite" | "recovery",
      token_hash: tokenHash,
    });
    if (verifyError) {
      setLoading(false);
      toast.error(t("setPassword.expiredOrUsed"));
      return;
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });
    setLoading(false);
    if (updateError) {
      toast.error(updateError.message);
      return;
    }

    setDone(true);
    setTimeout(() => {
      router.replace("/dashboard");
      router.refresh();
    }, 1200);
  }

  if (done) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">{t("setPassword.doneTitle")}</CardTitle>
          <CardDescription>{t("setPassword.doneDesc")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="items-center text-center">
        <Image
          src="/logo_moe.png"
          alt=""
          width={3192}
          height={493}
          priority
          className="h-10 w-auto sm:h-12"
        />
        <CardTitle className="text-xl">{t("setPassword.title")}</CardTitle>
        <CardDescription>{t("setPassword.desc")}</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit}>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="password">{t("setPassword.newPassword")}</Label>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              showLabel={t("login.showPassword")}
              hideLabel={t("login.hidePassword")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm">{t("setPassword.confirmPassword")}</Label>
            <PasswordInput
              id="confirm"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              showLabel={t("login.showPassword")}
              hideLabel={t("login.hidePassword")}
            />
          </div>
        </CardContent>
        <CardFooter>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t("common.working") : t("setPassword.submit")}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
