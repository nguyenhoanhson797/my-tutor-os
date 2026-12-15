"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { BrandLogo, Button } from "@/shared/ui";
import { errorMessage } from "./auth-errors";
import * as SessionIdentity from "./SessionProvider";
import { isEmailVerified } from "./verification";
import { signInHref } from "../shell/routes";
import { LegalFooter } from "../legal/LegalPage";
import { FeedbackLink } from "../feedback/FeedbackLink";
import styles from "./identity.module.css";

type Outcome = { state: "done" } | { state: "failed"; message: string };
type Resend = { ok: boolean; message: string };

/** Verification renders without SessionProvider; read it when one is mounted. */
function useOptionalIdentitySession() {
  const read = SessionIdentity.useOptionalPlatformSession ?? SessionIdentity.usePlatformSession;
  return read();
}

// Confirms the one-time verification token from the emailed link. A dead or incomplete link is not
// a dead end: the page offers the way out (sign in, or a fresh link when the visitor already is).
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const session = useOptionalIdentitySession()?.session ?? null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [resend, setResend] = useState<Resend | null>(null);
  const [sending, setSending] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);

  // A fresh link needs the signed-in account: the endpoint issues a token for the session user.
  const canResend = !!session?.user && !isEmailVerified(session);
  const signedIn = !!session?.user;

  useEffect(() => {
    if (!token) return;
    let active = true;
    platformFetch("/auth/verification/confirm", { method: "POST", body: { token } })
      .then(() => {
        if (!active) return;
        setOutcome({ state: "done" });
        // The token is single-use. Drop it from the address bar once it is spent.
        router.replace("/verify-email");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setOutcome({
          state: "failed",
          message: errorMessage(cause, t("The verification could not be completed. Please retry."), t),
        });
        // A rejected token is spent or invalid: a reload cannot succeed, so the address bar keeps
        // the clean path. A network or server failure keeps the link, so a reload can retry it.
        if (cause instanceof PlatformApiError && cause.status >= 400 && cause.status < 500) {
          router.replace("/verify-email");
        }
      });
    return () => {
      active = false;
    };
    // Keyed on the token only. A new router object must not cancel the request, because the server
    // has already spent the single-use token by the time the response arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Every result replaces the only control on the page, so focus follows it: a keyboard or
  // screen-reader user hears the outcome instead of landing on <body>.
  useEffect(() => {
    if (outcome || resend) messagesRef.current?.focus();
  }, [outcome, resend]);

  async function requestNewLink() {
    setSending(true);
    setResend(null);
    try {
      await platformFetch("/auth/verification/request", { method: "POST", body: {} });
      setResend({ ok: true, message: t("Verification request accepted. Check your email.") });
    } catch (cause) {
      const limited = cause instanceof PlatformApiError && cause.code === "rate_limited";
      setResend({
        ok: false,
        message: limited
          ? t("Too many verification emails were requested. Wait a few minutes, then try again.")
          : errorMessage(cause, t("Verification request failed."), t),
      });
    } finally {
      setSending(false);
    }
  }

  const done = outcome?.state === "done";

  return (
    <div className={styles.page}>
      <section className={styles.card} aria-labelledby="verify-title">
        <div className={styles.brandRow}>
          <BrandLogo variant="full" height={44} />
        </div>
        <h1 id="verify-title" className={styles.title}>
          {t("Verify your email")}
        </h1>
        <div ref={messagesRef} tabIndex={-1} className={styles.messages}>
          {!token && !outcome && (
            <p className={styles.error} role="alert">
              {t("This verification link is incomplete. Open the link from your email again.")}
            </p>
          )}
          {token && !outcome && (
            <p className={styles.subtitle} aria-busy="true">
              {t("Checking your link…")}
            </p>
          )}
          {done && (
            <p className={styles.notice} role="status">
              {t("Your email is verified. You can now create courses, accept invites, and upload files.")}
            </p>
          )}
          {outcome?.state === "failed" && (
            <p className={styles.error} role="alert">
              {outcome.message}
            </p>
          )}
          {resend ? (
            <p className={resend.ok ? styles.notice : styles.error} role={resend.ok ? "status" : "alert"}>
              {resend.message}
            </p>
          ) : null}
        </div>
        {done ? (
          <Button variant="primary" block href="/learn/today">
            {t("Continue learning")}
          </Button>
        ) : canResend ? (
          <Button
            type="button"
            variant="secondary"
            block
            loading={sending}
            disabled={sending}
            onClick={() => void requestNewLink()}
          >
            {t("Resend verification email")}
          </Button>
        ) : !signedIn && (outcome || !token) ? (
          <Button variant="secondary" block href={signInHref("/verify-email")}>
            {t("Sign in")}
          </Button>
        ) : null}
        <FeedbackLink />
        <LegalFooter className={styles.legal} />
      </section>
    </div>
  );
}
