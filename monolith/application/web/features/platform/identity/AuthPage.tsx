"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { PlatformApiError, loadSession, platformFetch, setSession } from "@/shared/api/platform";
import { BrandLogo, Button, Field, fieldClass } from "@/shared/ui";
import type { SessionView } from "@/shared/contracts/platform";
import { useOptionalPlatformSession } from "./SessionProvider";
import { TurnstileWidget, type TurnstileHandle } from "./TurnstileWidget";
import { authErrorMessage, errorMessage } from "./auth-errors";
import { rememberSignupEmail, takeSignupEmail } from "./signup-handoff";
import { safeReturnPath } from "../shell/routes";
import { LegalFooter } from "../legal/LegalPage";
import { FeedbackLink } from "../feedback/FeedbackLink";
import { SignupConsent, EMPTY_CONSENT, type ConsentState } from "../legal/SignupConsent";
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
  // Public auth pages render without SessionProvider (their route group is bare).
  // When a provider is present (tests, or a future composed layout) the page still
  // reads the session so a signed-in visitor is redirected away from the form.
  const sessionState = useOptionalPlatformSession();
  const session = sessionState?.session ?? null;
  const accept = sessionState?.accept ?? ((value: SessionView) => setSession(value));
  const urlError = useSearchParams().get("error");
  const nextParam = useSearchParams().get("next");
  // The `connect` intent: an account-only surface sent the desktop's signed-in
  // local owner here on purpose. The form must render for them, while a plain
  // visit keeps the signed-in redirect (0.0.8).
  const connectIntent = useSearchParams().get("connect") === "1";
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [reset, setReset] = useState(false);
  // After sign-up the user is not signed in. The screen says to check email, and sign-in is one click away.
  const [checkEmail, setCheckEmail] = useState(false);
  const signup = mode === "signup";
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState<ConsentState>(EMPTY_CONSENT);
  const formRef = useRef<HTMLFormElement>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // True when this page itself just signed the user in, so the submit handler
  // owns the redirect target and the gate below must not race it.
  const [selfSignedIn, setSelfSignedIn] = useState(false);

  // /signin and /signup are signed-out-only screens. A signed-in session is
  // replaced for the product immediately, so Back navigation never returns to
  // a rendered auth form (0.0.8: the form stayed up under the signed-in
  // banner, and every Back landed back on it). The one exception is the
  // deliberate `connect` intent for the desktop's signed-in local owner.
  const signedInGate =
    !!session?.user && !selfSignedIn && !(connectIntent && session.user.local_owner === true);
  useEffect(() => {
    if (!signedInGate) return;
    const target = nextParam ? safeReturnPath(nextParam) : "/learn/today";
    router.replace(["/signin", "/signup"].includes(target) ? "/learn/today" : target);
  }, [signedInGate, nextParam, router]);

  // Applied after mount so the server and first client render agree.
  useEffect(() => {
    if (signup) return;
    const apply = () => {
      const remembered = takeSignupEmail();
      if (!remembered) return;
      setEmail(remembered);
      const password = formRef.current?.elements.namedItem("password");
      if (password instanceof HTMLInputElement) password.focus();
    };
    apply();
  }, [signup]);
  // Google sends a failed sign-in back here as ?error=<code>.
  const shownError =
    error ?? authErrorMessage(urlError, undefined, {}, (key, values) => t(key, values));
  // The sign-up challenge is opt-in per deployment: the flag must be explicitly
  // true/1 and a site key must be configured. There is no fallback key.
  const turnstileKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
  const turnstileOn =
    /^(1|true)$/i.test((process.env.NEXT_PUBLIC_TURNSTILE_ENABLED ?? "").trim()) &&
    turnstileKey !== "";
  const signupChallenge = signup && !recovery && turnstileOn;
  // A first Google sign-in creates an account, so the backend only accepts it when
  // the same two required boxes as the email path are ticked here. Unticked must
  // send no flag at all, so a new Google account stays refused. Sign-in is unchanged.
  const googleStartHref =
    signup && consent.serviceAccepted && consent.ageConfirmed
      ? "/api/v1/auth/google/start?consent=1"
      : "/api/v1/auth/google/start";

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
          t("Recovery request accepted. If the account is eligible, check your email."),
        );
      } else {
        // Only a widget rendered for this sign-up can yield a token; a stale
        // form field never sends one while the flag is off.
        const challenge = signupChallenge ? (turnstile.current?.token() ?? "") : "";
        if (signup) {
          // The response never signs the user in. It is the same for new and existing addresses.
          await platformFetch<{ status: string }>("/auth/signup", {
            method: "POST",
            body: {
              email: data.get("email"),
              password: data.get("password"),
              display_name: data.get("display_name"),
              age_confirmed: consent.ageConfirmed,
              optional_consents: [...consent.optional],
              ...(challenge ? { challenge_token: challenge } : {}),
            },
          });
          setCheckEmail(true);
          rememberSignupEmail(String(data.get("email") ?? ""));
        } else {
          const value = await platformFetch<SessionView>("/auth/login", {
            method: "POST",
            body: {
              email: data.get("email"),
              password: data.get("password"),
            },
          });
          accept(value);
          setSelfSignedIn(true);
          // A requested product page wins over the workspace default; otherwise keep the old landing.
          const requested = nextParam ?? new URLSearchParams(window.location.search).get("next");
          router.replace(
            requested ? safeReturnPath(requested) : value.tenant ? "/learn/today" : "/workspaces",
          );
        }
      }
    } catch (cause) {
      // A rejected submit spends the single-use Turnstile token: start a fresh challenge.
      turnstile.current?.reset();
      // Only a rejected sign-in means wrong credentials. The same `unauthenticated`
      // code means an expired session on other calls (verification, Google, reset),
      // so this wording is mapped here instead of in the shared auth-error table.
      const rejectedCredentials =
        !signup &&
        !recovery &&
        !reset &&
        cause instanceof PlatformApiError &&
        cause.code === "unauthenticated";
      setError(
        rejectedCredentials
          ? t("Invalid email or password.")
          : errorText(cause, t("The request could not be completed. Please retry."), (key, values) =>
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
    : reset
      ? t("Choose a new password for your account.")
      : recovery
        ? t("Request recovery instructions using your account email.")
        : signup
          ? t("Start with a personal workspace. Organizations are optional.")
          : t("Sign in to your course workspace.");

  // The card keeps one heading and swaps its purpose in place: sign in, recovery, reset, check
  // email. Without moving focus the reader stays on the control that no longer exists, so put it
  // on the heading that names the new state. The first render is skipped so the mount-time field
  // focus wins.
  const shownHeading = useRef<string | null>(null);
  useEffect(() => {
    if (shownHeading.current === null) {
      shownHeading.current = title;
      return;
    }
    if (shownHeading.current === title) return;
    shownHeading.current = title;
    titleRef.current?.focus();
  }, [title]);

  if (signedInGate) {
    // Until router.replace lands, show only the neutral card: no form, no
    // signed-in banner, no recovery state.
    return (
      <div className={styles.page}>
        <section className={styles.card} aria-labelledby="auth-title" aria-busy="true">
          <div className={styles.brandRow}>
            <BrandLogo variant="full" height={44} label={t("MyTutorOS")} />
          </div>
          <h1 id="auth-title" className={styles.title}>
            {t("Checking your session…")}
          </h1>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <section className={styles.card} aria-labelledby="auth-title">
        <div className={styles.brandRow}>
          <BrandLogo variant="full" height={44} label={t("MyTutorOS")} />
        </div>
        <h1 id="auth-title" ref={titleRef} tabIndex={-1} className={styles.title}>
          {title}
        </h1>
        <p className={styles.subtitle}>{subtitle}</p>
        {checkEmail ? (
          <div className={styles.form}>
            <p className={styles.notice} role="status">
              {t(
                "You can sign in now and verify your email later. Publishing, inviting learners, uploading files and accepting invitations need a verified email.",
              )}
            </p>
            <Button
              variant="primary"
              block
              href={nextParam ? `/signin?next=${encodeURIComponent(safeReturnPath(nextParam))}` : "/signin"}
            >
              {t("Sign in")}
            </Button>
          </div>
        ) : (
          <form
            ref={formRef}
            className={styles.form}
            onSubmit={event => void submit(event)}
            aria-busy={busy}
          >
            {signup && !recovery ? (
              <Field label={t("Display name")}>
                <input
                  className={fieldClass("md")}
                  name="display_name"
                  autoComplete="name"
                  required
                  maxLength={120}
                  disabled={busy}
                />
              </Field>
            ) : null}
            {reset ? (
              <Field label={t("Recovery token")}>
                <input
                  className={fieldClass("md")}
                  name="token"
                  autoComplete="off"
                  required
                  disabled={busy}
                />
              </Field>
            ) : (
              <Field label={t("Email")}>
                <input
                  className={fieldClass("md")}
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={320}
                  disabled={busy}
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                />
              </Field>
            )}
            {!recovery || reset ? (
              <Field
                label={t("Password")}
                hint={signup && !recovery ? t("Use at least 12 characters.") : undefined}
              >
                <input
                  className={fieldClass("md")}
                  name="password"
                  type="password"
                  autoComplete={signup || reset ? "new-password" : "current-password"}
                  required
                  minLength={signup || reset ? 12 : undefined}
                  maxLength={1024}
                  disabled={busy}
                />
              </Field>
            ) : null}
            {signupChallenge ? <TurnstileWidget ref={turnstile} siteKey={turnstileKey} /> : null}
            {shownError ? (
              <p id="auth-error" className={styles.error} role="alert">
                {shownError}
              </p>
            ) : null}
            {notice ? (
              <p className={styles.notice} role="status">
                {notice}
              </p>
            ) : null}
            {signup ? (
              <SignupConsent
                className={styles.consent}
                disabled={busy}
                value={consent}
                onChange={setConsent}
              />
            ) : null}
            <Button
              type="submit"
              variant="primary"
              block
              loading={busy}
              disabled={
                busy ||
                (!!session?.user && !(connectIntent && session.user.local_owner === true)) ||
                (signup && !recovery && !(consent.serviceAccepted && consent.ageConfirmed))
              }
              aria-describedby={shownError ? "auth-error" : undefined}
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
          <>
            <Button variant="secondary" block href={googleStartHref}>
              {t("Continue with Google")}
            </Button>
            <p className={styles.consent}>
              {t("By continuing with Google, you agree to our")}{" "}
              <Link href="/terms" target="_blank" rel="noreferrer">
                {t("Terms of Service")}
              </Link>{" "}
              {t("and")}{" "}
              <Link href="/privacy" target="_blank" rel="noreferrer">
                {t("Privacy Policy")}
              </Link>
              .
            </p>
          </>
        ) : null}
        {!checkEmail ? (
          <div className={styles.links}>
            <Button variant="ghost" size="sm" href={signup ? "/signin" : "/signup"}>
              {signup ? t("Already have an account? Sign in") : t("Create an account")}
            </Button>
            {!signup ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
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
                variant="ghost"
                size="sm"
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
        <FeedbackLink />
        <LegalFooter className={styles.legal} />
      </section>
    </div>
  );
}
