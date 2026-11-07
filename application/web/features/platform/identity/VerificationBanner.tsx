"use client";

import { useState } from "react";
import { PlatformApiError, platformFetch } from "../api";
import { errorMessage } from "./auth-errors";
import { usePlatformSession } from "./SessionProvider";
import { isEmailVerified } from "./verification";
import styles from "./identity.module.css";

type Result = { kind: "idle" } | { kind: "sent" } | { kind: "limited" } | { kind: "failed"; message: string };

// Shown to signed-in accounts whose email is not verified. Private drafts stay
// available. The actions listed here stay blocked until the email is verified.
export function VerificationBanner() {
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
    <h2 id="verification-banner-title" className={styles.bannerTitle}>Verify your email</h2>
    <p>Your email is not verified. You can still create and edit private draft courses. Publishing, inviting learners, uploading files, and accepting invitations stay blocked until your email is verified.</p>
    <div><button className={styles.primary} type="button" disabled={busy} onClick={() => void resend()}>Resend verification email</button></div>
    {result.kind === "sent" && <p role="status">Check your email</p>}
    {result.kind === "limited" && <p role="alert">Too many verification emails were requested. Wait a few minutes, then try again.</p>}
    {result.kind === "failed" && <p role="alert">{result.message}</p>}
  </section>;
}
