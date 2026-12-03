"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Input, Modal, Segmented, Skeleton, Tabs } from "@/shared/ui/antd";
import { PageContainer, PageHeader } from "@/shared/ui";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { SessionView } from "@/shared/contracts/platform";
import { usePlatformSession } from "@/features/platform/identity/SessionProvider";

import type { OperatorAudit, OperatorListing, OperatorReport } from "./types";
import { CurationPanel } from "./CurationPanel";

/** The backend's `require_operator` needs both permissions (identity/service.py). */
export function isOperatorSession(session: SessionView | null): boolean {
  const permissions = new Set(session?.permissions ?? []);
  return permissions.has("platform.operator") && permissions.has("catalog.moderate");
}

type ModalState = {
  kind: "report" | "listing";
  id: string;
  decision: string;
  title: string;
};

const LISTING_STATES = [
  { label: "Approved", value: "approved" },
  { label: "Suspended", value: "suspended" },
  { label: "Removed", value: "removed" },
] as const;

const REPORT_REASON_LABELS: Record<string, string> = {
  copyright: "Copyright",
  unsafe: "Unsafe content",
  misleading: "Misleading",
  abuse: "Abuse",
  other: "Other",
};

/**
 * O1 Reports and takedowns (spec section 3). There is no separate appeals
 * endpoint: an appeal is a listing in state `appealed`, decided through the
 * same listing decision route the backend documents.
 */
export function OperatorConsole() {
  const { t } = useTranslation();
  const { session, loading } = usePlatformSession();
  const allowed = isOperatorSession(session);

  const [denied, setDenied] = useState(false);
  const [reports, setReports] = useState<OperatorReport[]>([]);
  const [listings, setListings] = useState<OperatorListing[]>([]);
  const [approved, setApproved] = useState<OperatorListing[]>([]);
  const [appeals, setAppeals] = useState<OperatorListing[]>([]);
  const [audit, setAudit] = useState<OperatorAudit[]>([]);
  const [listingState, setListingState] = useState<(typeof LISTING_STATES)[number]["value"]>("approved");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [modal, setModal] = useState<ModalState | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    void (async () => {
      try {
        const [reportResult, listingResult, appealResult, auditResult, approvedResult] = await Promise.all([
          platformFetch<{ items: OperatorReport[] }>("/platform-admin/reports?state=open&limit=100"),
          platformFetch<{ items: OperatorListing[] }>(
            `/platform-admin/listings?state=${encodeURIComponent(listingState)}&limit=100`,
          ),
          platformFetch<{ items: OperatorListing[] }>("/platform-admin/listings?state=appealed&limit=100"),
          platformFetch<{ items: OperatorAudit[] }>("/platform-admin/audit?limit=100"),
          // The Curation pickers may only choose approved listings, so they own one
          // independent read: switching the Listings segmented control must not starve them.
          platformFetch<{ items: OperatorListing[] }>("/platform-admin/listings?state=approved&limit=100"),
        ]);
        if (!active) return;
        setReports(reportResult.items);
        setListings(listingResult.items);
        setAppeals(appealResult.items);
        setAudit(auditResult.items);
        setApproved(approvedResult.items);
      } catch (cause) {
        if (!active) return;
        if (cause instanceof PlatformApiError && cause.status === 403) {
          setDenied(true);
          return;
        }
        setError(cause instanceof Error ? cause.message : t("Moderation queue could not be loaded."));
      }
    })();
    return () => {
      active = false;
    };
  }, [allowed, listingState, nonce, t]);

  const openModal = useCallback((next: ModalState) => {
    setReason("");
    setStatus("");
    setModal(next);
  }, []);

  async function confirm() {
    if (!modal || !reason.trim()) return;
    setBusy(true);
    setStatus("");
    try {
      const base = modal.kind === "report" ? "/platform-admin/reports" : "/platform-admin/listings";
      await platformFetch(`${base}/${encodeURIComponent(modal.id)}/decision`, {
        method: "POST",
        body: { decision: modal.decision, reason: reason.trim() },
      });
      setModal(null);
      setReason("");
      setStatus(t("Moderation action saved."));
      setNonce(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Moderation action failed."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <Skeleton active paragraph={{ rows: 6 }} aria-label={t("Loading moderation queues…")} />;
  }

  if (!allowed || denied) {
    return (
      <div className="mx-auto max-w-3xl space-y-2 py-16 text-center">
        <h1 className="text-2xl font-strong text-foreground">{t("Page not found")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("The page you are looking for does not exist.")}
        </p>
      </div>
    );
  }

  const reportsPanel = (
    <section aria-labelledby="operator-reports-heading" className="space-y-3">
      <h2 id="operator-reports-heading" className="text-lg font-strong text-foreground">
        {t("Open reports")}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("Takedown removes the listing from every public page and notifies the creator.")}
      </p>
      {reports.length ? (
        <ul className="space-y-3">
          {reports.map(report => (
            <li key={report.id} className="rounded-card border border-border bg-card p-card">
              <p className="text-sm font-label text-foreground">
                {t(REPORT_REASON_LABELS[report.reason] ?? "Other")}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{report.description}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Listing: {{id}}", { id: report.listing_id })}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  onClick={() =>
                    openModal({ kind: "report", id: report.id, decision: "dismiss", title: t("Dismiss report") })
                  }
                >
                  {t("Dismiss report")}
                </Button>
                <Button
                  danger
                  onClick={() =>
                    openModal({ kind: "report", id: report.id, decision: "takedown", title: t("Take down") })
                  }
                >
                  {t("Take down")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No open reports.")}</p>
      )}
    </section>
  );

  const listingsPanel = (
    <section aria-labelledby="operator-listings-heading" className="space-y-3">
      <h2 id="operator-listings-heading" className="text-lg font-strong text-foreground">
        {t("Listings")}
      </h2>
      <Segmented
        aria-label={t("Listing state")}
        value={listingState}
        onChange={value => setListingState(value as (typeof LISTING_STATES)[number]["value"])}
        options={LISTING_STATES.map(option => ({ label: t(option.label), value: option.value }))}
      />
      {listings.length ? (
        <ul className="space-y-3">
          {listings.map(item => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card p-card">
              <div className="min-w-0">
                <p className="truncate text-sm font-strong text-foreground">{item.title}</p>
                <p className="text-xs text-muted-foreground">
                  {t("Listing state: {{state}}", { state: t(item.state.charAt(0).toUpperCase() + item.state.slice(1)) })}
                </p>
              </div>
              {item.state === "approved" ? (
                <Button
                  danger
                  onClick={() =>
                    openModal({ kind: "listing", id: item.id, decision: "suspend", title: t("Suspend listing") })
                  }
                >
                  {t("Suspend")}
                </Button>
              ) : (
                <Button
                  onClick={() =>
                    openModal({ kind: "listing", id: item.id, decision: "restore", title: t("Restore listing") })
                  }
                >
                  {t("Restore")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No listings in this state.")}</p>
      )}
    </section>
  );

  const appealsPanel = (
    <section aria-labelledby="operator-appeals-heading" className="space-y-3">
      <h2 id="operator-appeals-heading" className="text-lg font-strong text-foreground">
        {t("Pending appeals")}
      </h2>
      {appeals.length ? (
        <ul className="space-y-3">
          {appeals.map(item => (
            <li key={item.id} className="rounded-card border border-border bg-card p-card">
              <p className="truncate text-sm font-strong text-foreground">{item.title}</p>
              <p className="text-xs text-muted-foreground">
                {t("Listing: {{id}}", { id: item.id })}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  onClick={() =>
                    openModal({ kind: "listing", id: item.id, decision: "approve", title: t("Approve appeal") })
                  }
                >
                  {t("Approve appeal")}
                </Button>
                <Button
                  danger
                  onClick={() =>
                    openModal({ kind: "listing", id: item.id, decision: "reject", title: t("Reject appeal") })
                  }
                >
                  {t("Reject appeal")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No pending appeals.")}</p>
      )}
    </section>
  );

  const auditPanel = (
    <section aria-labelledby="operator-audit-heading" className="space-y-3">
      <h2 id="operator-audit-heading" className="text-lg font-strong text-foreground">
        {t("Moderation audit")}
      </h2>
      {audit.length ? (
        <ul className="space-y-2">
          {audit.map(event => (
            <li key={event.id} className="rounded-card border border-border bg-card p-3">
              <p className="text-sm text-foreground">
                {t("{{action}}: {{previous}} → {{next}}", {
                  action: event.action,
                  previous: event.previous_state,
                  next: event.new_state,
                })}
              </p>
              <p className="text-sm text-muted-foreground">{event.reason}</p>
              <p className="text-xs text-muted-foreground">
                {new Date(event.created_at).toLocaleString()} · {t("Listing: {{id}}", { id: event.listing_id })}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No moderation actions yet.")}</p>
      )}
    </section>
  );

  return (
    <PageContainer className="space-y-4">
      <PageHeader
        className="pb-0"
        eyebrow={t("Operator")}
        title={t("Moderation")}
        description={t("Review reports, take down or restore listings, and decide appeals.")}
      />

      {error ? <Alert type="error" showIcon title={t("Action failed")} description={error} /> : null}
      {status ? <Alert type="success" showIcon title={status} /> : null}

      <Tabs
        items={[
          { key: "reports", label: t("Reports queue"), children: reportsPanel },
          { key: "listings", label: t("Listings"), children: listingsPanel },
          {
            key: "curation",
            label: t("Curation"),
            children: (
              <CurationPanel
                approved={approved.map(item => ({
                  id: item.id,
                  title: item.title,
                  creator: item.creator ?? null,
                }))}
              />
            ),
          },
          { key: "appeals", label: t("Appeals"), children: appealsPanel },
          { key: "audit", label: t("Audit log"), children: auditPanel },
        ]}
      />

      <Modal
        open={Boolean(modal)}
        title={modal?.title}
        onCancel={() => setModal(null)}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setModal(null)}>
            {t("Cancel")}
          </Button>,
          <Button key="confirm" type="primary" danger={modal?.decision !== "approve" && modal?.decision !== "restore"} disabled={!reason.trim()} loading={busy} onClick={() => void confirm()}>
            {t("Confirm")}
          </Button>,
        ]}
      >
        <label htmlFor="operator-decision-reason" className="block text-sm font-label text-foreground">
          {t("Reason (required)")}
        </label>
        <Input.TextArea
          id="operator-decision-reason"
          value={reason}
          onChange={event => setReason(event.target.value)}
          maxLength={2000}
          rows={4}
          className="!mt-2"
        />
      </Modal>
    </PageContainer>
  );
}
