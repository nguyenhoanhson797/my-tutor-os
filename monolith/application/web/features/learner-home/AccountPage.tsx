"use client";

import Link from "next/link";
import { useState } from "react";
import { Brain, Download, ShieldAlert, UserRound } from "lucide-react";
import { Button, Card, Input } from "@/shared/ui/antd";
import { Badge, PageContainer, PageHeader } from "@/shared/ui";
import { useTranslation } from "react-i18next";

import { invalidateSession, platformFetch } from "@/shared/api/platform";
import { usePlatformSession } from "@/features/platform/identity/SessionProvider";

export function AccountPage() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const [exportPassword, setExportPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"status" | "alert">("status");
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<{ kind: "status" | "alert"; text: string } | null>(null);

  const user = session?.user;
  const canExport = !!exportPassword && !busy;
  const canDelete = !!deletePassword && deleteConfirmation === "DELETE" && !busy;

  async function requestVerification() {
    setVerifying(true);
    setVerification(null);
    try {
      await platformFetch("/auth/verification/request", { method: "POST", body: {} });
      setVerification({ kind: "status", text: t("Verification request accepted. Check your email.") });
    } catch (cause) {
      setVerification({
        kind: "alert",
        text: cause instanceof Error && cause.message ? cause.message : t("This request could not be completed."),
      });
    } finally {
      setVerifying(false);
    }
  }

  async function perform(operation: "export" | "delete", password: string, confirmation: string) {
    setBusy(true);
    setMessage("");
    try {
      const data = await platformFetch<unknown>(`/account/${operation}`, {
        method: "POST",
        body: { password, confirmation },
      });
      if (operation === "export") {
        setExportPassword("");
      } else {
        setDeletePassword("");
        setDeleteConfirmation("");
      }
      setMessageKind("status");
      if (operation === "export") {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = "account-export.json";
        link.click();
        URL.revokeObjectURL(url);
        setMessage(t("Your account export is ready. Store it privately."));
      } else {
        invalidateSession();
        setMessage(
          t(
            "Your account is disabled. Deletion processing and any required content review will continue. Backups expire within 30 days.",
          ),
        );
      }
    } catch (cause) {
      setMessageKind("alert");
      setMessage(cause instanceof Error && cause.message ? cause.message : t("This request could not be completed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageContainer width="form">
      <PageHeader
        title={t("Account and data")}
        description={t(
          "Export your personal learning records, or disable your account and request deletion. Organization-owned instruction remains. Published instruction may require a privacy review. Isolated backups expire after 30 days.",
        )}
      />

      <Card
        variant="outlined"
        className="mt-5 border-border bg-card shadow-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
          <UserRound size={18} aria-hidden="true" className="text-brand-text" />
          {t("Profile")}
        </h2>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">{t("Display name")}</dt>
            <dd className="text-foreground">{user?.display_name || t("Not set")}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t("Email")}</dt>
            <dd className="flex flex-wrap items-center gap-2 text-foreground">
              {user?.email || t("Not set")}
              {user?.email_verified ? (
                <Badge tone="success">{t("Verified")}</Badge>
              ) : (
                <>
                  <Badge tone="warning">{t("Unverified")}</Badge>
                  <Button size="small" disabled={verifying} onClick={() => void requestVerification()}>
                    {t("Request verification email")}
                  </Button>
                </>
              )}
            </dd>
            {verification ? (
              <p
                role={verification.kind}
                className={`mt-1 text-xs ${verification.kind === "alert" ? "text-destructive" : "text-success"}`}
              >
                {verification.text}
              </p>
            ) : null}
          </div>
        </dl>
      </Card>

      <Card
        variant="outlined"
        className="mt-4 border-border bg-card shadow-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
          <Brain size={18} aria-hidden="true" className="text-brand-text" />
          {t("What your agent knows")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("See what your agent remembers about you. Correct it, export it or delete it.")}
        </p>
        <Link
          href="/account/memory"
          className="mt-3 inline-block text-sm font-strong text-brand-text underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("Open what your agent knows")}
        </Link>
      </Card>

      <Card
        variant="outlined"
        className="mt-4 border-border bg-card shadow-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
          <ShieldAlert size={18} aria-hidden="true" className="text-brand-text" />
          {t("Your data requests")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Ask for access, correction, deletion or a restriction, and see when each is due.")}
        </p>
        <Link
          href="/account/requests"
          className="mt-3 inline-block text-sm font-strong text-brand-text underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("Open your data requests")}
        </Link>
      </Card>

      <Card
        variant="outlined"
        className="mt-4 border-border bg-card shadow-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
          <Download size={18} aria-hidden="true" className="text-brand-text" />
          {t("Export your data")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Download a copy of your personal learning records. Confirm with your current password.")}
        </p>
        <div className="mt-4 max-w-sm">
          <label htmlFor="account-export-password" className="block text-xs font-label text-foreground">
            {t("Current password")}
          </label>
          <Input.Password
            id="account-export-password"
            autoComplete="current-password"
            value={exportPassword}
            onChange={event => setExportPassword(event.target.value)}
          />
        </div>
        <div className="mt-4">
          <Button
            icon={<Download size={16} />}
            disabled={!canExport}
            onClick={() => void perform("export", exportPassword, "EXPORT")}
          >
            {t("Export my data")}
          </Button>
        </div>
      </Card>

      <Card
        variant="outlined"
        className="mt-4 border-destructive/30 bg-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
          <ShieldAlert size={18} aria-hidden="true" className="text-destructive" />
          {t("Danger zone")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("This action cannot be undone. Confirm with your current password.")}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="account-delete-password" className="block text-xs font-label text-foreground">
              {t("Current password")}
            </label>
            <Input.Password
              id="account-delete-password"
              autoComplete="current-password"
              value={deletePassword}
              onChange={event => setDeletePassword(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="account-delete-confirmation" className="block text-xs font-label text-foreground">
              {t("Type DELETE")}
            </label>
            <Input
              id="account-delete-confirmation"
              value={deleteConfirmation}
              onChange={event => setDeleteConfirmation(event.target.value)}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button danger disabled={!canDelete} onClick={() => void perform("delete", deletePassword, deleteConfirmation)}>
            {t("Delete my account")}
          </Button>
        </div>
      </Card>

      {message ? (
        <p
          role={messageKind}
          className={`mt-4 text-sm ${
            messageKind === "alert"
              ? "text-destructive"
              : "text-success"
          }`}
        >
          {message}
        </p>
      ) : null}
    </PageContainer>
  );
}
