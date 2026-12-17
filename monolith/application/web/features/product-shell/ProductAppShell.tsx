"use client";

import "@/features/platform/shell/theme.css";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";

import { useAppShell } from "@/context/AppShellContext";
import {
  getSession,
  loadSession,
  platformFetch,
  setSession,
  subscribeSession,
} from "@/shared/api/platform";
import type { SessionView } from "@/shared/contracts/platform";
import { SessionProvider, usePlatformSession } from "@/features/platform/identity/SessionProvider";
import { UnverifiedEmailBanner } from "@/features/platform/identity/UnverifiedEmailBanner";
import { invalidateUiContext, loadUiContext, useUiContext } from "@/features/platform/ui-context";
import {
  isInvitePath,
  isLessonPlayerRoute,
  isStudioCourseRoute,
  signInHref,
} from "@/features/platform/shell/routes";
import { anonymousNav, isPublicDiscoverPath, navFromContext } from "@/features/app-shell/nav";
import { AppShell } from "@/features/app-shell/AppShell";
import { AgentActivityProvider } from "@/shared/agent-activity/AgentActivityProvider";
import { createHttpActivityAdapter } from "@/shared/agent-activity/httpAdapter";
import { Button, InlineAlert } from "@/shared/ui";
import { ShellSkeleton } from "./ShellSkeleton";

// Sign-in, sign-up, email verification and the legal pages render without the
// shell's chrome: the legal pages must be readable before an account exists.
const BARE_PATHS = ["/signin", "/signup", "/verify-email", "/privacy", "/terms", "/licenses"];

/** Course-scoped studio routes own their panes; list pages keep the content column. */
function isStudioCoursePath(pathname: string | null): boolean {
  return !!pathname && /^\/create\/courses\/[^/]+/.test(pathname);
}

/** Settings owns its nav rail and scroller inside the shell, like the studio. */
function isSettingsPath(pathname: string | null): boolean {
  return pathname === "/settings" || !!pathname?.startsWith("/settings/");
}

/** The agent home docks Today's context to the window's right edge. */
function isAgentHomePath(pathname: string | null): boolean {
  return pathname === "/learn/today";
}

/** Gate states render no shell chrome, so they carry their own centred card. */
function GateNotice({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <section className="w-full max-w-md space-y-4 rounded-card border border-border bg-card p-panel text-center shadow-card">
        {title ? <h1 className="text-xl font-heading text-foreground">{title}</h1> : null}
        {children}
      </section>
    </div>
  );
}

function CheckingSession() {
  return <ShellSkeleton />;
}

function ProductGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useTranslation();
  const { session, loading, error, errorStatus, refresh } = usePlatformSession();
  // The context is only for a signed-in shell. On a fresh install the
  // mt_session cookie only exists once the session read has answered (the
  // desktop's local owner is created by that very read), so this read starts
  // after a session resolves; when the session is signed out or failed there
  // is no context to fetch and a failed gate stays a failed gate (and no
  // second, pointless failed request is sent during an outage). The session
  // provider's bootstrap read usually answers both halves at once and seeds
  // this store, so this hook's own request only fires when bootstrap omitted
  // the context (signed out, older backend, or compilation failed) — the
  // fail-closed behavior below is unchanged in those cases.
  const { context: uiContext, error: contextError, refresh: refreshContext } = useUiContext({
    enabled: !loading && !!session?.user,
  });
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

  // The context is fetched on /signin while signed out, so it is cached as a
  // signed-out error. Sign-in moves with router.replace and the shell never
  // remounts: without this one re-read the destination keeps "Your session has
  // ended" until a full reload. Retried once per sign-in, so a session that really
  // did end still fails closed.
  const retriedSignedOutContext = useRef(false);
  useEffect(() => {
    if (!signedIn) {
      retriedSignedOutContext.current = false;
      return;
    }
    if (contextError?.kind !== "signed-out" || retriedSignedOutContext.current) return;
    retriedSignedOutContext.current = true;
    void loadUiContext(true).catch(() => undefined);
  }, [signedIn, contextError]);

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
  if (publicPage) {
    // Sign-in, legal, verification and invitation pages must render even when
    // the local API is still starting: nothing about them needs a session, and
    // a privacy policy that waits on the API is a blank legal page.
    body = children;
  } else if (loading) {
    body = <CheckingSession />;
  } else if (error) {
    // "Unable to connect" is for network and 5xx failures. Other errors show their own message.
    body = (
      <GateNotice
        title={errorStatus === null || errorStatus >= 500 ? t("Unable to connect") : undefined}
      >
        <InlineAlert appearance="plain" tone="info">
          {error}
        </InlineAlert>
        <Button onClick={() => void refresh().catch(() => undefined)}>{t("Retry connection")}</Button>
      </GateNotice>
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
    // The redirect effect is about to send this visitor to sign-in; keep the
    // shell frame painted instead of flashing an empty window.
    body = <CheckingSession />;
  } else if (signedIn && !publicPage && pathname !== "/workspaces" && !session?.tenant) {
    body = (
      <GateNotice title={t("Choose your workspace")}>
        <p className="text-sm text-muted-foreground">
          {t("Your courses and learning records stay scoped to your active workspace.")}
        </p>
        <Link
          href="/workspaces"
          className="inline-block font-label text-brand-text underline underline-offset-4 hover:no-underline"
        >
          {t("Open workspaces")}
        </Link>
      </GateNotice>
    );
  } else if (signedIn && contextError) {
    // Fail closed: a shell whose context cannot be read renders an error with
    // retry — never a cached nav that may grant access.
    body = (
      <GateNotice title={t("The workspace could not be loaded")}>
        <InlineAlert appearance="plain" tone="info">
          {contextError.kind === "signed-out"
            ? t("Your session has ended. Sign in again to continue.")
            : t("The UI context service is unavailable.")}
        </InlineAlert>
        <Button onClick={() => void refreshContext().catch(() => undefined)}>
          {t("Retry connection")}
        </Button>
      </GateNotice>
    );
  } else if (signedIn && !uiContext) {
    body = <CheckingSession />;
  } else if (signedIn && uiContext) {
    // The lesson player owns the window like the builder: its compact lesson bar
    // replaces the global top bar, and the page sizes its own panes.
    const lessonPlayer = isLessonPlayerRoute(pathname);
    // Every studio surface draws the one studio bar and hides the product top
    // bar, so search and account move into the studio bar's overflow menu.
    body = (
      <AppShell
        userName={session?.user?.display_name ?? ""}
        nav={navFromContext(uiContext, pathname)}
        admin={uiContext.capabilities.operate}
        localOwner={session?.user?.local_owner === true}
        onSignOut={() => void signOut()}
        onSwitchWorkspace={tenantId => void switchWorkspace(tenantId)}
        language={language}
        onLanguageChange={setLanguage}
        fullBleed={isStudioCoursePath(pathname) || isSettingsPath(pathname) || lessonPlayer}
        edgeToEdge={isAgentHomePath(pathname)}
        ownHeader={isStudioCourseRoute(pathname) || lessonPlayer}
        chromeless={isStudioCourseRoute(pathname) || lessonPlayer}
      >
        {/* Padded pages only: the studio, the agent home and the lesson player size
            themselves, so a standing banner above their content would push their own
            viewport maths out. */}
        {!isStudioCoursePath(pathname) &&
        !isSettingsPath(pathname) &&
        !isAgentHomePath(pathname) &&
        !lessonPlayer ? (
          <UnverifiedEmailBanner className="mb-4" />
        ) : null}
        {children}
      </AppShell>
    );
  } else {
    // Signed-in visitors on bare/public pages render without the shell.
    body = children;
  }

  const content = (
    <>
      {actionError ? (
        <InlineAlert appearance="surface" tone="danger" className="bg-destructive-surface px-4 py-2 text-center text-sm text-destructive-soft-foreground">
          {actionError}
        </InlineAlert>
      ) : null}
      <div key={`${session?.user?.id ?? "anonymous"}:${session?.tenant?.id ?? "none"}`}>{body}</div>
    </>
  );

  // A public market route already renders inside AppShell, which owns the one <main>.
  if (bare || (!signedIn && !publicMarket)) {
    return (
      <main id="platform-main" tabIndex={-1} className="h-dvh overflow-y-auto">
        {content}
      </main>
    );
  }
  return <div className="h-dvh">{content}</div>;
}

/**
 * The activity drawer, mounted once for the signed-in shell and keyed by
 * the account: signing out or switching workspace remounts it closed, so
 * one owner's trace can never sit open under another owner's session. The
 * drawer chunk itself stays lazy behind the provider's opener.
 */
function ActivityShell({ children }: { children: React.ReactNode }) {
  const { session } = usePlatformSession();
  const adapter = useMemo(() => createHttpActivityAdapter(), []);
  if (!session?.user) return <>{children}</>;
  return (
    <AgentActivityProvider
      key={`${session.user.id}:${session.tenant?.id ?? "none"}`}
      adapter={adapter}
    >
      {children}
    </AgentActivityProvider>
  );
}

export function ProductAppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-product">
      <SessionProvider>
        <ActivityShell>
          <ProductGate>{children}</ProductGate>
        </ActivityShell>
      </SessionProvider>
    </div>
  );
}

/**
 * The public Marketplace shell. A signed-out visitor paints the anonymous
 * catalog chrome immediately - no SessionProvider, no gate to wait on, no
 * skeleton - while one quiet session read in the background upgrades a
 * signed-in visitor to the product shell. A failed read leaves the catalog up.
 *
 * The read is the plain session endpoint (`loadSession`), never the gate's
 * `/ui/bootstrap` aggregate: the catalog needs the account, not the compiled
 * context, and a signed-in visitor that answers here mounts ProductAppShell,
 * whose own gate reads the context. A cached session from an earlier route
 * renders the signed-in shell on the first paint, without an anonymous flash.
 */
export function DiscoverShell({ children }: { children: React.ReactNode }) {
  const session = useSyncExternalStore(subscribeSession, getSession, () => null);
  const signedIn = !!session?.user;

  useEffect(() => {
    if (signedIn) return;
    void loadSession().catch(() => undefined);
  }, [signedIn]);

  if (signedIn) return <ProductAppShell>{children}</ProductAppShell>;
  return <AnonymousMarketShell>{children}</AnonymousMarketShell>;
}

/** The Marketplace chrome before any account is known: one nav pill and sign-in actions. */
export function AnonymousMarketShell({ children }: { children: React.ReactNode }) {
  const { language, setLanguage } = useAppShell();
  const nav = useMemo(() => anonymousNav(), []);
  return (
    <div className="mt-product">
      <AppShell
        userName=""
        nav={nav}
        language={language}
        onLanguageChange={setLanguage}
        onSignOut={() => undefined}
      >
        {children}
      </AppShell>
    </div>
  );
}
