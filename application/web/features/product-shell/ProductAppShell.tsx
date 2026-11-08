"use client";

import "@/features/platform/shell/theme.css";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";

import { useAppShell } from "@/context/AppShellContext";
import { invalidateSession, platformFetch, setSession } from "@/features/platform/api";
import type { SessionView } from "@/features/platform/contracts";
import { SessionProvider, usePlatformSession } from "@/features/platform/identity/SessionProvider";
import { invalidateUiContext, useUiContext } from "@/features/platform/ui-context";
import { isInvitePath, isStudioCourseRoute, signInHref } from "@/features/platform/shell/routes";
import { anonymousNav, isPublicDiscoverPath, navFromContext } from "@/features/app-shell/nav";
import { AppShell } from "@/features/app-shell/AppShell";

// Sign-in, sign-up and email verification render without the shell's chrome.
const BARE_PATHS = ["/signin", "/signup", "/verify-email"];

/** Course-scoped studio routes own their panes; list pages keep the content column. */
function isStudioCoursePath(pathname: string | null): boolean {
  return !!pathname && /^\/create\/[^/]+/.test(pathname);
}

function ProductGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useTranslation();
  const { session, loading, error, errorStatus, refresh } = usePlatformSession();
  const { context: uiContext, error: contextError, refresh: refreshContext } = useUiContext();
  const [actionError, setActionError] = useState<string | null>(null);
  const { language, setLanguage } = useAppShell();

  const bare = BARE_PATHS.includes(pathname ?? "");
  // Invitation and verification links are opened by signed-out visitors, so they render without the sign-in gate.
  const publicPage = bare || isInvitePath(pathname);
  const signedIn = !!session?.user;
  const signedOut = !loading && !error && !signedIn;
  // The marketplace is public: a signed-out visitor browses it on the anonymous
  // nav instead of being pushed to sign-in. No context is read, none is guessed.
  const publicMarket = signedOut && isPublicDiscoverPath(pathname);

  useEffect(() => {
    if (signedOut && !publicPage && !publicMarket) router.replace(signInHref(pathname));
  }, [signedOut, publicPage, publicMarket, pathname, router]);

  async function signOut() {
    setActionError(null);
    try {
      await platformFetch("/auth/logout", { method: "POST", body: {} });
      await refresh();
      invalidateUiContext();
      router.replace("/signin");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("Sign out failed. Please retry."));
    }
  }

  async function switchWorkspace(tenantId: string) {
    setActionError(null);
    try {
      const next = await platformFetch<SessionView>("/workspaces/switch", {
        method: "POST",
        body: { tenant_id: tenantId },
      });
      setSession(next);
      // One read recompiles modes, sections and capabilities for the new tenant.
      await refreshContext();
      router.refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("Could not switch workspace."));
    }
  }

  let body: React.ReactNode;
  if (loading) {
    body = <div role="status">{t("Checking your session…")}</div>;
  } else if (error) {
    // "Unable to connect" is for network and 5xx failures. Other errors show their own message.
    body = (
      <section>
        {errorStatus === null || errorStatus >= 500 ? <h1>{t("Unable to connect")}</h1> : null}
        <p role="alert">{error}</p>
        <button type="button" onClick={() => void refresh().catch(() => undefined)}>
          {t("Retry connection")}
        </button>
      </section>
    );
  } else if (publicMarket) {
    body = (
      <AppShell
        userName=""
        nav={anonymousNav()}
        language={language}
        onLanguageChange={setLanguage}
        onSignOut={() => undefined}
      >
        {children}
      </AppShell>
    );
  } else if (signedOut && !publicPage) {
    body = null;
  } else if (signedIn && !publicPage && pathname !== "/workspaces" && !session?.tenant) {
    body = (
      <section>
        <h1>{t("Choose your workspace")}</h1>
        <p>{t("Your courses and learning records stay scoped to your active workspace.")}</p>
        <Link href="/workspaces">{t("Open workspaces")}</Link>
      </section>
    );
  } else if (signedIn && contextError) {
    // Fail closed: a shell whose context cannot be read renders an error with
    // retry — never a cached nav that may grant access.
    body = (
      <section>
        <h1>{t("The workspace could not be loaded")}</h1>
        <p role="alert">
          {contextError.kind === "signed-out"
            ? t("Your session has ended. Sign in again to continue.")
            : t("The UI context service is unavailable.")}
        </p>
        <button type="button" onClick={() => void refreshContext().catch(() => undefined)}>
          {t("Retry connection")}
        </button>
      </section>
    );
  } else if (signedIn && !uiContext) {
    body = <div role="status">{t("Checking your session…")}</div>;
  } else if (signedIn && uiContext) {
    body = (
      <AppShell
        userName={session?.user?.display_name ?? ""}
        nav={navFromContext(uiContext, pathname)}
        admin={uiContext.capabilities.operate}
        onSignOut={() => void signOut()}
        onSwitchWorkspace={tenantId => void switchWorkspace(tenantId)}
        language={language}
        onLanguageChange={setLanguage}
        fullBleed={isStudioCoursePath(pathname)}
        ownHeader={isStudioCourseRoute(pathname)}
      >
        {children}
      </AppShell>
    );
  } else {
    // Signed-in visitors on bare/public pages render without the shell.
    body = children;
  }

  const content = (
    <>
      {actionError ? <p role="alert">{actionError}</p> : null}
      <div key={`${session?.user?.id ?? "anonymous"}:${session?.tenant?.id ?? "none"}`}>{body}</div>
    </>
  );

  if (!signedIn || bare) {
    return (
      <main id="platform-main" tabIndex={-1} className="h-dvh overflow-y-auto">
        {content}
      </main>
    );
  }
  return <div className="h-dvh">{content}</div>;
}

export function ProductAppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-product">
      <SessionProvider>
        <ProductGate>{children}</ProductGate>
      </SessionProvider>
    </div>
  );
}
