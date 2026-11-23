"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { errorMessage } from "../../identity/auth-errors";
import { usePlatformSession } from "../../identity/SessionProvider";
import { isEmailVerified, VERIFICATION_REASON } from "../../identity/verification";
import { Skeleton } from "@/shared/ui";
import { BrandLogo } from "@/shared/ui";
import { LegalFooter } from "../../legal/LegalPage";
import identity from "../../identity/identity.module.css";
import styles from "../sharing.module.css";

type InviteState = "valid" | "expired" | "accepted" | "invalid";
// "checking" while the read-only pre-check is in flight. "unknown" when the pre-check
// failed, which falls back to the Accept button and its own error mapping.
type Precheck = "checking" | "unknown" | InviteState;

function isInviteState(value: unknown): value is InviteState {
  return value === "valid" || value === "expired" || value === "accepted" || value === "invalid";
}

// Accepting is an explicit button press. Link previews and prefetchers must not
// consume a one-time invitation. The pre-check is a GET that consumes nothing.
export function InviteAcceptPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const router = useRouter();
  const locked = !isEmailVerified(session);
  const [precheck, setPrecheck] = useState<Precheck>("checking");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<{ message: string; signIn: boolean; terminal: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    async function check() {
      try {
        const view = await platformFetch<{ state?: unknown }>(`/invites/${encodeURIComponent(token)}`);
        if (current) setPrecheck(isInviteState(view.state) ? view.state : "unknown");
      } catch {
        if (current) setPrecheck("unknown");
      }
    }
    void check();
    return () => {
      current = false;
    };
  }, [token]);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await platformFetch(`/invites/${encodeURIComponent(token)}/accept`, { method: "POST" });
      setDone(true);
      // Leave the one-time token behind: the learner lands on their courses, where the new course appears.
      router.replace("/learn/today");
    } catch (cause) {
      const status = cause instanceof PlatformApiError ? cause.status : null;
      const signIn = status === 401;
      // An unknown, expired, used or revoked token cannot succeed on retry, so the page stops offering Accept.
      const terminal = status === 404 || status === 410;
      setError({
        message: signIn
          ? t("Sign in with the invited account to accept this invitation.")
          : status === 404
            ? t("This invitation is invalid or has expired.")
            : errorMessage(cause, t("The invitation could not be accepted. Please retry.")),
        signIn,
        terminal,
      });
    } finally {
      setBusy(false);
    }
  }

  // A dead link is shown as dead before Accept is ever offered.
  const deadMessage =
    precheck === "invalid"
      ? t("This invitation is invalid or has expired.")
      : precheck === "expired"
        ? t("This invitation has expired. Ask the person who invited you for a new one.")
        : precheck === "accepted"
          ? t("This invitation was already accepted.")
          : null;
  const terminalMessage = error?.terminal ? error.message : deadMessage;

  return <div className={identity.page}>
    <section className={identity.card} aria-labelledby="invite-title">
      <div className={identity.brandRow}>
        <BrandLogo variant="full" height={44} label={t("MyTutorOS")} />
      </div>
      <h1 id="invite-title" className={identity.title}>{t("Course invitation")}</h1>
      {done ? (
        <p role="status" className={styles.notice}>{t("You now have access to this course.")} <Link href="/learn/today">{t("Go to my courses")}</Link></p>
      ) : terminalMessage ? (
        <>
          <p role="alert" className={styles.error}>{terminalMessage}</p>
          <p><Link href="/learn/today">{t("Go to Today")}</Link></p>
        </>
      ) : precheck === "checking" ? (
        <div role="status" aria-live="polite" aria-busy="true">
          <p className={styles.muted}>{t("Checking this invitation…")}</p>
          <Skeleton className="mt-3 h-4 w-3/4" />
        </div>
      ) : (
        <>
          <p className={styles.muted}>{t("Accept to join this private course with your verified account.")}</p>
          {error && <p role="alert" className={styles.error}>{error.message}</p>}
          {session?.user ? (
            error?.signIn ? (
              // The server answered 401: the session is gone, so the only useful offer is sign-in.
              <Link className={identity.primary} href="/signin">{t("Sign in to accept")}</Link>
            ) : locked ? (
              // A signed-in learner with an unverified email cannot accept yet; say so instead of
              // offering a button whose only outcome is a refusal.
              <p className={styles.muted}>
                {t(VERIFICATION_REASON.accept)}{" "}
                <Link href="/verify-email">{t("Verify your email")}</Link>
              </p>
            ) : (
              <button className={identity.primary} disabled={busy} onClick={() => void accept()} type="button">{t("Accept invitation")}</button>
            )
          ) : (
            // Signed out: accepting needs an account first, so the only offer is sign-in. The
            // one-time token is never copied into `next`; the invitation link itself is the way back.
            <Link className={identity.primary} href="/signin">
              {t("Sign in to accept")}
            </Link>
          )}
        </>
      )}
      <LegalFooter className={identity.legal} />
    </section>
  </div>;
}
