"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { loadSession, platformFetch } from "@/features/platform/api";
import { BrandLogo, Button } from "@/shared/ui";
import type { SessionView } from "@/features/platform/contracts";
import { usePlatformSession } from "./SessionProvider";
import { TurnstileWidget } from "./TurnstileWidget";
import { authErrorMessage, errorMessage } from "./auth-errors";
import { safeReturnPath } from "../shell/routes";
import styles from "./identity.module.css";

function errorText(
  cause: unknown,
  fallback: string,
  t: (key: string, values?: Record<string, unknown>) => string,
) {
  return errorMessage(cause, fallback, t);
}

export function AuthPage({ mode }: { mode: "signin" | "signup" }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { session, accept } = usePlatformSession();
  const urlError = useSearchParams().get("error");
  const nextParam = useSearchParams().get("next");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [reset, setReset] = useState(false);
  // After sign-up the user is not signed in. The screen says to check email, and sign-in is one click away.
  const [checkEmail, setCheckEmail] = useState(false);
  const signup = mode === "signup";
  // Google sends a failed sign-in back here as ?error=<code>.
  const shownError =
    error ?? authErrorMessage(urlError, undefined, {}, (key, values) => t(key, values));
  const turnstileKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (reset) {
        await platformFetch("/auth/recovery/confirm", {
          method: "POST",
          body: { token: data.get("token"), password: data.get("password") },
        });
        setReset(false);
        setRecovery(false);
        setNotice(
          t(
            "Password reset accepted. Previous sessions were revoked. Sign in with your new password.",
          ),
        );
        await loadSession(true).then(accept);
      } else if (recovery) {
        await platformFetch("/auth/recovery/request", {
          method: "POST",
          body: { email: data.get("email") },
        });
        setNotice(
          t(
            "Recovery request accepted. If the account is eligible, check the configured mail service. In local development, messages appear in the mail sink, not a real inbox.",
          ),
        );
      } else {
        // Turnstile writes its response into the form as a hidden field.
        const challenge = signup ? String(data.get("cf-turnstile-response") ?? "") : "";
        if (signup) {
          // The response never signs the user in. It is the same for new and existing addresses.
          await platformFetch<{ status: string }>("/auth/signup", {
            method: "POST",
            body: {
              email: data.get("email"),
              password: data.get("password"),
              display_name: data.get("display_name"),
              ...(challenge ? { challenge_token: challenge } : {}),
            },
          });
          setCheckEmail(true);
        } else {
          const value = await platformFetch<SessionView>("/auth/login", {
            method: "POST",
            body: {
              email: data.get("email"),
              password: data.get("password"),
            },
          });
          accept(value);
          // A requested product page wins over the workspace default; otherwise keep the old landing.
          const requested = nextParam ?? new URLSearchParams(window.location.search).get("next");
          router.replace(
            requested ? safeReturnPath(requested) : value.tenant ? "/learn/today" : "/workspaces",
          );
        }
      }
    } catch (cause) {
      setError(
        errorText(cause, t("The request could not be completed. Please retry."), (key, values) =>
          t(key, values),
        ),
      );
      // Refresh the pre-session token after rejected or expired requests. Never replay passwords.
      await loadSession(true).then(accept).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const title = checkEmail
    ? t("Check your email")
    : reset
      ? t("Set a new password")
      : recovery
        ? t("Recover your account")
        : signup
          ? t("Create your account")
          : t("Welcome back");
  const subtitle = checkEmail
    ? t("We sent a verification link to the address you entered, if it can be used for a new account.")
    : recovery
      ? t("Request recovery instructions using your account email.")
      : signup
        ? t("Start with a personal workspace. Organizations are optional.")
        : t("Sign in to your course workspace.");

  return (
    <div className={styles.page}>
      <section className={styles.card} aria-labelledby="auth-title">
        <div className={styles.brandRow}>
          <BrandLogo variant="full" height={44} label={t("MyTutorOS")} />
        </div>
        <h1 id="auth-title" className={styles.title}>
          {title}
        </h1>
        <p className={styles.subtitle}>{subtitle}</p>
        {session?.user ? (
          <p className={styles.notice}>
            {t("You are signed in as {{name}}.", { name: session.user.display_name })}{" "}
            <Link href="/learn/today">{t("Continue learning")}</Link>
            {t(", or sign out before using a different account.")}
          </p>
        ) : null}
        {checkEmail ? (
          <div className={styles.form}>
            <p className={styles.notice} role="status">
              {t(
                "You can sign in now and verify your email later. Publishing, inviting learners, uploading files and accepting invitations need a verified email.",
              )}
            </p>
            <Button
              variant="primary"
              href={nextParam ? `/signin?next=${encodeURIComponent(safeReturnPath(nextParam))}` : "/signin"}
            >
              {t("Sign in")}
            </Button>
          </div>
        ) : (
          <form className={styles.form} onSubmit={event => void submit(event)} aria-busy={busy}>
            {signup && !recovery ? (
              <label className={styles.field}>
                {t("Display name")}
                <input
                  name="display_name"
                  autoComplete="name"
                  required
                  maxLength={120}
                  disabled={busy}
                />
              </label>
            ) : null}
            {reset ? (
              <label className={styles.field}>
                {t("Recovery token")}
                <input name="token" autoComplete="off" required disabled={busy} />
              </label>
            ) : (
              <label className={styles.field}>
                {t("Email")}
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={320}
                  disabled={busy}
                />
              </label>
            )}
            {!recovery || reset ? (
              <label className={styles.field}>
                {t("Password")}
                <input
                  name="password"
                  type="password"
                  autoComplete={signup || reset ? "new-password" : "current-password"}
                  required
                  minLength={signup || reset ? 12 : undefined}
                  maxLength={1024}
                  disabled={busy}
                  aria-describedby={signup ? "password-guidance" : undefined}
                />
              </label>
            ) : null}
            {signup && !recovery ? (
              <p id="password-guidance" className={styles.subtitle}>
                {t(
                  "Use at least 12 characters. Your account will not become a platform administrator.",
                )}
              </p>
            ) : null}
            {signup && !recovery && turnstileKey ? (
              <TurnstileWidget siteKey={turnstileKey} />
            ) : null}
            {shownError ? (
              <p className={styles.error} role="alert">
                {shownError}
              </p>
            ) : null}
            {notice ? (
              <p className={styles.notice} role="status">
                {notice}
              </p>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              block
              loading={busy}
              disabled={busy || !!session?.user}
            >
              {busy
                ? t("Please wait…")
                : reset
                  ? t("Reset password")
                  : recovery
                    ? t("Request recovery")
                    : signup
                      ? t("Create account")
                      : t("Sign in")}
            </Button>
          </form>
        )}
        {!recovery && !checkEmail ? (
          <Button variant="secondary" block href="/api/v1/auth/google/start">
            {t("Continue with Google")}
          </Button>
        ) : null}
        {!checkEmail ? (
          <div className={styles.links}>
            <Link href={signup ? "/signin" : "/signup"}>
              {signup ? t("Already have an account? Sign in") : t("Create an account")}
            </Link>
            {!signup ? (
              <Button
                type="button"
                variant="link"
                disabled={busy}
                onClick={() => {
                  setRecovery(!recovery);
                  setReset(false);
                  setError(null);
                  setNotice(null);
                }}
              >
                {recovery ? t("Back to sign in") : t("Forgot password?")}
              </Button>
            ) : null}
            {recovery && !reset ? (
              <Button
                type="button"
                variant="link"
                disabled={busy}
                onClick={() => {
                  setReset(true);
                  setError(null);
                  setNotice(null);
                }}
              >
                {t("I have a recovery token")}
              </Button>
            ) : null}
          </div>
        ) : null}
        <p className={styles.footnote}>
          {t(
            "Your notes, reflections, and learning history stay private. Sharing a course does not share your personal learning records.",
          )}
        </p>
      </section>
    </div>
  );
}
