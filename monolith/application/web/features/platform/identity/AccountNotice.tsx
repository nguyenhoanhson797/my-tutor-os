"use client";

import { useTranslation } from "react-i18next";

import { Button, EmptyState } from "@/shared/ui";

import { connectSignInHref } from "../shell/routes";

/**
 * The account-only notice, shown instead of an empty state when a surface's
 * data genuinely needs an account (signed out, or the desktop's local owner):
 * one short line plus a primary Sign in action. The `connect` intent keeps the
 * form open for the signed-in local owner (routes.ts).
 */
export function AccountNotice({
  message,
  returnPath,
  className,
}: {
  message: string;
  returnPath: string | null;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <EmptyState
      brand
      title={message}
      className={className}
      action={
        <Button variant="primary" href={connectSignInHref(returnPath)}>
          {t("Sign in")}
        </Button>
      }
    />
  );
}
