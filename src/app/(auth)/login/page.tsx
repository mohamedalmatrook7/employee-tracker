"use client";

import { Suspense, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n/provider";
import { signInWithIdentifier } from "@/lib/actions/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useI18n();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (searchParams.get("error") === "disabled") {
      toast.error(t("login.disabled"));
    }
  }, [searchParams, t]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const { ok } = await signInWithIdentifier(identifier, password);
    if (!ok) {
      setLoading(false);
      toast.error(t("login.invalidCredentials"));
      return;
    }
    const redirectedFrom = searchParams.get("redirectedFrom");
    router.replace(redirectedFrom || "/dashboard");
    router.refresh();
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
        <CardTitle className="text-xl">{t("login.title")}</CardTitle>
        <CardDescription>{t("login.desc")}</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit}>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="identifier">{t("login.identifier")}</Label>
            <Input
              id="identifier"
              type="text"
              autoComplete="username"
              dir="ltr"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">{t("login.password")}</Label>
              <Link
                href="/forgot-password"
                className="text-xs text-muted-foreground underline-offset-4 hover:underline"
              >
                {t("login.forgotPassword")}
              </Link>
            </div>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              showLabel={t("login.showPassword")}
              hideLabel={t("login.hidePassword")}
            />
          </div>
        </CardContent>
        <CardFooter>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t("login.loggingIn") : t("login.submit")}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
