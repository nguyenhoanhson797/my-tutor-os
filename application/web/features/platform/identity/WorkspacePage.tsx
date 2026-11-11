"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { loadSession, platformFetch } from "@/shared/api/platform";
import type { SessionView } from "@/shared/contracts/platform";
import { Badge, Button, PageContainer, PageHeader } from "@/shared/ui";
import { Input } from "@/shared/ui/antd";
import { usePlatformSession } from "./SessionProvider";

import { InlineAlert } from "@/shared/ui";
type Workspace = { id: string; name: string; kind: string; role: string };
export function WorkspacePage() {
  const { t } = useTranslation();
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
    <PageContainer>
      <PageHeader
        eyebrow={t("YOUR WORKSPACES")}
        title={t("A home for every learning journey.")}
        description={t("Choose where to learn and create. Workspace access is checked by the server on every request.")}
      />

      {error ? (
        <InlineAlert appearance="surface" tone="danger"
          className="mt-4 rounded-control border border-destructive/30 bg-destructive-surface px-3 py-2 text-sm text-destructive-soft-foreground"
        >
          {error}
        </InlineAlert>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="mt-4 rounded-control border border-success/30 bg-success-surface px-3 py-2 text-sm text-success-foreground"
        >
          {notice}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-with-field-wide">
        <div className="space-y-4">
          {!emailVerified ? (
            <section className="rounded-card border border-warning/40 bg-warning-surface p-card">
              <p className="text-sm leading-6 text-warning-foreground">
                {t("Your email is not verified. Email delivery depends on the configured provider, and local messages go to the mail sink.")}
              </p>
              <Button
                size="sm"
                className="mt-3"
                disabled={busy}
                onClick={() => void verification()}
              >
                {t("Request verification email")}
              </Button>
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-label text-warning-foreground">
                  {t("I have a verification token")}
                </summary>
                <form
                  className="mt-2 flex flex-wrap items-end gap-2"
                  onSubmit={event => void confirmVerification(event)}
                >
                  <label className="min-w-64 flex-1 text-sm">
                    <span className="mb-1 block font-label text-warning-foreground">
                      {t("Verification token")}
                    </span>
                    <Input name="token" required autoComplete="off" disabled={busy} />
                  </label>
                  <Button type="submit" disabled={busy}>
                    {t("Verify email")}
                  </Button>
                </form>
              </details>
            </section>
          ) : null}

          {loading ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Loading workspaces…")}
            </p>
          ) : error && !rows.length ? (
            <Button
              onClick={() => {
                setLoading(true);
                setRetry(value => value + 1);
              }}
            >
              {t("Retry workspaces")}
            </Button>
          ) : !rows.length ? (
            <p className="rounded-card border border-border bg-card p-card text-sm text-muted-foreground shadow-card">
              {t("No workspace memberships are available. Contact your administrator or create an organization below.")}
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
                          {row.kind === "personal" ? t("Personal") : t("Organization")}
                        </p>
                        {active ? <Badge tone="success">{t("Active")}</Badge> : null}
                      </div>
                      <h2 className="mt-1 truncate text-lg font-heading text-foreground">
                        {row.name}
                      </h2>
                      <p className="mt-0.5 text-sm text-muted-foreground">{t("Your role: {{role}}", { role: row.role })}</p>
                    </div>
                    <Button
                      className="w-full sm:w-52"
                      variant={active ? "soft" : "primary"}
                      disabled={busy}
                      onClick={() => void switchWorkspace(row.id)}
                    >
                      {active ? t("Continue in workspace") : t("Select workspace")}
                    </Button>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <section className="h-fit rounded-card border border-border bg-card p-panel shadow-card">
          <h2 className="text-base font-heading text-foreground">{t("Create an organization")}</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {t("Keep a team’s courses separate from your personal workspace.")}
          </p>
          <form onSubmit={event => void create(event)} className="mt-4 space-y-3">
            <label className="block text-sm">
              <span className="mb-1 block font-label text-foreground">{t("Organization name")}</span>
              <Input name="name" required maxLength={160} disabled={busy} />
            </label>
            <Button block type="submit" disabled={busy}>
              {t("Create organization")}
            </Button>
          </form>
        </section>
      </div>
    </PageContainer>
  );
}
