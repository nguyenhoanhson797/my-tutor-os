"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { loadSession, platformFetch } from "@/features/platform/api";
import type { SessionView } from "@/features/platform/contracts";
import { Badge, Button } from "@/shared/ui";
import { Input } from "@/shared/ui/antd";
import { usePlatformSession } from "./SessionProvider";

type Workspace = { id: string; name: string; kind: string; role: string };
export function WorkspacePage() {
  const router = useRouter();
  const { session, accept } = usePlatformSession();
  const [rows, setRows] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    void platformFetch<{ items: Workspace[]; next_cursor: string | null }>("/workspaces").then(value => { if (active) { setRows(value.items); setError(null); } }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load workspaces."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry]);
  async function switchWorkspace(id: string) {
    setBusy(true);
    setError(null);
    try {
      const value = await platformFetch<SessionView>("/workspaces/switch", { method: "POST", body: { tenant_id: id } });
      accept(value);
      router.push("/learn/today");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Workspace selection failed.");
      await loadSession(true).then(accept).catch(() => undefined);
    } finally { setBusy(false); }
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await platformFetch<Workspace>("/workspaces", { method: "POST", body: { name, kind: "organization" } });
      form.reset();
      setNotice("Organization created. Select it below to make it your active workspace.");
      setLoading(true);
      setRetry(value => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Organization creation failed."); }
    finally { setBusy(false); }
  }
  const emailVerified = !!(session?.user && "email_verified" in session.user && session.user.email_verified === true);
  async function verification() {
    setBusy(true);
    try {
      await platformFetch("/auth/verification/request", { method: "POST", body: {} });
      setNotice("Verification request accepted. Check your configured mail service. Local development uses a mail sink and does not deliver to a real inbox.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Verification request failed."); }
    finally { setBusy(false); }
  }
  async function confirmVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = new FormData(event.currentTarget).get("token");
    setBusy(true);
    setError(null);
    try {
      await platformFetch("/auth/verification/confirm", { method: "POST", body: { token } });
      await loadSession(true).then(accept);
      setNotice("Your email is verified.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Email verification failed."); }
    finally { setBusy(false); }
  }
  return (
    <section className="mx-auto w-full max-w-6xl">
      <header>
        <p className="text-xs font-strong uppercase tracking-wide text-brand-text">
          YOUR WORKSPACES
        </p>
        <h1 className="mt-2 text-size-3xl font-heading tracking-tight text-foreground">
          A home for every learning journey.
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Choose where to learn and create. Workspace access is checked by the server on every request.
        </p>
      </header>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-control border border-destructive/30 bg-destructive-surface px-3 py-2 text-sm text-destructive-soft-foreground"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="mt-4 rounded-control border border-success/30 bg-success-surface px-3 py-2 text-sm text-success-foreground"
        >
          {notice}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          {!emailVerified ? (
            <section className="rounded-card border border-warning/40 bg-warning-surface p-card">
              <p className="text-sm leading-6 text-warning-foreground">
                Your email is not verified. Email delivery depends on the configured
                provider, and local messages go to the mail sink.
              </p>
              <Button
                size="sm"
                className="mt-3"
                disabled={busy}
                onClick={() => void verification()}
              >
                Request verification email
              </Button>
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-label text-warning-foreground">
                  I have a verification token
                </summary>
                <form
                  className="mt-2 flex flex-wrap items-end gap-2"
                  onSubmit={event => void confirmVerification(event)}
                >
                  <label className="min-w-64 flex-1 text-sm">
                    <span className="mb-1 block font-label text-warning-foreground">
                      Verification token
                    </span>
                    <Input name="token" required autoComplete="off" disabled={busy} />
                  </label>
                  <Button type="submit" disabled={busy}>
                    Verify email
                  </Button>
                </form>
              </details>
            </section>
          ) : null}

          {loading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading workspaces…
            </p>
          ) : error && !rows.length ? (
            <Button
              onClick={() => {
                setLoading(true);
                setRetry(value => value + 1);
              }}
            >
              Retry workspaces
            </Button>
          ) : !rows.length ? (
            <p className="rounded-card border border-border bg-card p-card text-sm text-muted-foreground shadow-card">
              No workspace memberships are available. Contact your administrator or
              create an organization below.
            </p>
          ) : (
            <div className="space-y-3">
              {rows.map(row => {
                const active = session?.tenant?.id === row.id;
                return (
                  <article
                    key={row.id}
                    className="flex flex-wrap items-center gap-4 rounded-card border border-border bg-card p-card shadow-card"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-strong uppercase tracking-wide text-muted-foreground">
                          {row.kind === "personal" ? "PERSONAL" : "ORGANIZATION"}
                        </p>
                        {active ? <Badge tone="success">Active</Badge> : null}
                      </div>
                      <h2 className="mt-1 truncate text-lg font-heading text-foreground">
                        {row.name}
                      </h2>
                      <p className="mt-0.5 text-sm text-muted-foreground">Your role: {row.role}</p>
                    </div>
                    <Button
                      className="w-full sm:w-52"
                      variant={active ? "soft" : "primary"}
                      disabled={busy}
                      onClick={() => void switchWorkspace(row.id)}
                    >
                      {active ? "Continue in workspace" : "Select workspace"}
                    </Button>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <section className="h-fit rounded-card border border-border bg-card p-panel shadow-card">
          <h2 className="text-base font-heading text-foreground">Create an organization</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Keep a team’s courses separate from your personal workspace.
          </p>
          <form onSubmit={event => void create(event)} className="mt-4 space-y-3">
            <label className="block text-sm">
              <span className="mb-1 block font-label text-foreground">Organization name</span>
              <Input name="name" required maxLength={160} disabled={busy} />
            </label>
            <Button block type="submit" disabled={busy}>
              Create organization
            </Button>
          </form>
        </section>
      </div>
    </section>
  );
}
