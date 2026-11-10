"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PlatformApiError, platformFetch } from "../api";
import { errorMessage } from "./auth-errors";
import { usePlatformSession } from "./SessionProvider";
import { isEmailVerified } from "./verification";
import { Button } from "@/shared/ui";
import styles from "./identity.module.css";

type Result = { kind: "idle" } | { kind: "sent" } | { kind: "limited" } | { kind: "failed"; message: string };

// Shown to signed-in accounts whose email is not verified. Private drafts stay
// available. The actions listed here stay blocked until the email is verified.
export function VerificationBanner() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const [result, setResult] = useState<Result>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  if (!session?.user || isEmailVerified(session)) return null;

  async function resend() {
    setBusy(true);
    setResult({ kind: "idle" });
    try {
      await platformFetch("/auth/verification/request", { method: "POST", body: {} });
      setResult({ kind: "sent" });
    } catch (cause) {
      if (cause instanceof PlatformApiError && cause.status === 429) setResult({ kind: "limited" });
      else setResult({ kind: "failed", message: errorMessage(cause, "The verification email could not be sent. Please retry.") });
    } finally {
      setBusy(false);
    }
  }

  return <section className={styles.banner} aria-labelledby="verification-banner-title">
    <h2 id="verification-banner-title" className={styles.bannerTitle}>{t("Verify your email")}</h2>
    <p>{t("Your email is not verified. You can still create and edit private draft courses. Publishing, inviting learners, uploading files, and accepting invitations stay blocked until your email is verified.")}</p>
    <div><Button type="button" variant="primary" disabled={busy} onClick={() => void resend()}>{t("Resend verification email")}</Button></div>
    {result.kind === "sent" && <p role="status">{t("Check your email")}</p>}
    {result.kind === "limited" && <p role="alert">{t("Too many verification emails were requested. Wait a few minutes, then try again.")}</p>}
    {result.kind === "failed" && <p role="alert">{result.message}</p>}
  </section>;
}
