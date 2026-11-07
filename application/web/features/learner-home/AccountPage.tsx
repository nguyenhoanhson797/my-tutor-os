"use client";

import Link from "next/link";
import { useState } from "react";
import { Brain, Download, ShieldAlert, UserRound } from "lucide-react";
import { Button, Card, Input, Tag } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { invalidateSession, platformFetch } from "@/features/platform/api";
import { usePlatformSession } from "@/features/platform/identity/SessionProvider";

export function AccountPage() {
  const { t } = useTranslation();
  const { session } = usePlatformSession();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"status" | "alert">("status");

  const user = session?.user;
  const canExport = !!password && confirmation === "EXPORT" && !busy;
  const canDelete = !!password && confirmation === "DELETE" && !busy;

  async function perform(operation: "export" | "delete") {
    setBusy(true);
    setMessage("");
    try {
      const data = await platformFetch<unknown>(`/account/${operation}`, {
        method: "POST",
        body: { password, confirmation },
      });
      setPassword("");
      setConfirmation("");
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
    <main className="mx-auto w-full max-w-3xl px-4 py-6 lg:px-6">
      <h1 className="text-2xl font-semibold text-foreground">{t("Account and data")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t(
          "Export your personal learning records, or disable your account and request deletion. Organization-owned instruction remains. Published instruction may require a privacy review. Isolated backups expire after 30 days.",
        )}
      </p>

      <Card
        variant="outlined"
        className="mt-5 border-border bg-card shadow-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <UserRound size={18} aria-hidden="true" className="text-primary" />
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
                <Tag color="success" className="m-0">
                  {t("Verified")}
                </Tag>
              ) : (
                <Tag color="warning" className="m-0">
                  {t("Unverified")}
                </Tag>
              )}
            </dd>
          </div>
        </dl>
      </Card>

      <Card
        variant="outlined"
        className="mt-4 border-border bg-card shadow-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Brain size={18} aria-hidden="true" className="text-primary" />
          {t("What your agent knows")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("See what your agent remembers about you. Correct it, export it or delete it.")}
        </p>
        <Link
          href="/account/memory"
          className="mt-3 inline-block text-sm font-semibold text-primary underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("Open what your agent knows")}
        </Link>
      </Card>

      <Card
        variant="outlined"
        className="mt-4 border-[var(--destructive)]/30 bg-card"
        styles={{ body: { padding: 20 } }}
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <ShieldAlert size={18} aria-hidden="true" className="text-destructive" />
          {t("Danger zone")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("This action cannot be undone. Confirm with your current password.")}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="account-password" className="block text-xs font-medium text-foreground">
              {t("Current password")}
            </label>
            <Input.Password
              id="account-password"
              autoComplete="current-password"
              value={password}
              onChange={event => setPassword(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="account-confirmation" className="block text-xs font-medium text-foreground">
              {t("Type EXPORT or DELETE")}
            </label>
            <Input
              id="account-confirmation"
              value={confirmation}
              onChange={event => setConfirmation(event.target.value)}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            icon={<Download size={16} />}
            disabled={!canExport}
            onClick={() => void perform("export")}
          >
            {t("Export my data")}
          </Button>
          <Button danger disabled={!canDelete} onClick={() => void perform("delete")}>
            {t("Delete my account")}
          </Button>
        </div>
        {message ? (
          <p
            role={messageKind}
            className={`mt-3 text-sm ${
              messageKind === "alert"
                ? "text-destructive"
                : "text-success-foreground"
            }`}
          >
            {message}
          </p>
        ) : null}
      </Card>
    </main>
  );
}
