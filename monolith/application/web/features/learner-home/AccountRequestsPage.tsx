"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/shared/api/platform";
import { Button, Field, NativeSelect, PageContainer, PageHeader } from "@/shared/ui";

type RequestType =
  | "access"
  | "rectification"
  | "erasure"
  | "restriction"
  | "objection"
  | "withdraw_consent";

interface RightsRequestView {
  id: string;
  request_type: RequestType;
  purpose: string | null;
  received_at: string;
  acknowledge_due_at: string;
  due_at: string;
}

interface ConsentView {
  granted: boolean;
  text_version: string;
  granted_at: string | null;
  withdrawn_at: string | null;
}

const REQUEST_TYPES: RequestType[] = [
  "access",
  "rectification",
  "erasure",
  "restriction",
  "objection",
  "withdraw_consent",
];
const OPTIONAL_PURPOSES = ["ai_tutor", "product_email", "marketplace"] as const;

function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * The data-subject request log and the consent state. Opening a request records the clock
 * (the 2-working-day acknowledgement and the completion date). Access and erasure are carried
 * out through the export and delete routes on the account page; this page is the evidence.
 */
export function AccountRequestsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<RightsRequestView[]>([]);
  const [consent, setConsent] = useState<Record<string, ConsentView>>({});
  const [requestType, setRequestType] = useState<RequestType>("access");
  const [purpose, setPurpose] = useState<string>(OPTIONAL_PURPOSES[0]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"status" | "alert">("status");

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [rights, state] = await Promise.all([
          platformFetch<{ items: RightsRequestView[] }>("/rights-requests"),
          platformFetch<{ items: Record<string, ConsentView> }>("/consent"),
        ]);
        if (!active) return;
        setItems(rights.items);
        setConsent(state.items);
      } catch {
        if (!active) return;
        setMessageKind("alert");
        setMessage(t("This request could not be completed."));
      }
    })();
    return () => {
      active = false;
    };
  }, [t]);

  async function refresh() {
    const [rights, state] = await Promise.all([
      platformFetch<{ items: RightsRequestView[] }>("/rights-requests"),
      platformFetch<{ items: Record<string, ConsentView> }>("/consent"),
    ]);
    setItems(rights.items);
    setConsent(state.items);
  }
  async function open() {
    setBusy(true);
    setMessage("");
    try {
      const body: { request_type: RequestType; purpose?: string } = { request_type: requestType };
      if (requestType === "withdraw_consent") body.purpose = purpose;
      await platformFetch<RightsRequestView>("/rights-requests", { method: "POST", body });
      setMessageKind("status");
      setMessage(t("Request recorded. We will acknowledge it within two working days."));
      await refresh();
    } catch (cause) {
      setMessageKind("alert");
      setMessage(cause instanceof Error && cause.message ? cause.message : t("This request could not be completed."));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(name: string) {
    setBusy(true);
    setMessage("");
    try {
      await platformFetch("/consent", { method: "POST", body: { purpose: name, granted: false } });
      setMessageKind("status");
      setMessage(t("Consent withdrawn. Earlier processing is not affected."));
      await refresh();
    } catch (cause) {
      setMessageKind("alert");
      setMessage(cause instanceof Error && cause.message ? cause.message : t("This request could not be completed."));
    } finally {
      setBusy(false);
    }
  }

  const typeOptions = REQUEST_TYPES.map(value => ({ value, label: t(labelFor(value)) }));
  const purposeOptions = OPTIONAL_PURPOSES.map(value => ({ value, label: t(purposeLabel(value)) }));

  return (
    <PageContainer width="form">
      <PageHeader
        title={t("Your data requests")}
        description={t(
          "Open a request about your personal data and see when it is due. Export and account deletion are on the Account and data page.",
        )}
      />

      <section className="mt-5">
        <h2 className="text-base font-strong text-foreground">{t("Open a request")}</h2>
        <div className="mt-3 grid max-w-md gap-3">
          <Field label={t("Request type")}>
            <NativeSelect
              aria-label={t("Request type")}
              value={requestType}
              onChange={next => setRequestType(next)}
              options={typeOptions}
            />
          </Field>
          {requestType === "withdraw_consent" ? (
            <Field label={t("Consent to withdraw")}>
              <NativeSelect
                aria-label={t("Consent to withdraw")}
                value={purpose}
                onChange={next => setPurpose(next)}
                options={purposeOptions}
              />
            </Field>
          ) : null}
          <div>
            <Button variant="primary" loading={busy} disabled={busy} onClick={() => void open()}>
              {t("Submit request")}
            </Button>
          </div>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-base font-strong text-foreground">{t("Your requests")}</h2>
        {items.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("No requests yet.")}</p>
        ) : (
          <ul className="mt-2 grid gap-2 text-sm">
            {items.map(item => (
              <li key={item.id} className="rounded-card border border-border bg-card p-3">
                <div className="font-strong text-foreground">{t(labelFor(item.request_type))}</div>
                <div className="text-muted-foreground">
                  {t("Received")} {formatDate(item.received_at)} · {t("Acknowledge by")}{" "}
                  {formatDate(item.acknowledge_due_at)} · {t("Complete by")} {formatDate(item.due_at)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8">
        <h2 className="text-base font-strong text-foreground">{t("Optional consents")}</h2>
        <ul className="mt-2 grid gap-2 text-sm">
          {OPTIONAL_PURPOSES.map(name => {
            const row = consent[name];
            const granted = !!row?.granted;
            return (
              <li key={name} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-foreground">
                  {t(purposeLabel(name))} · {granted ? t("On") : t("Off")}
                </span>
                {granted ? (
                  <Button size="small" disabled={busy} onClick={() => void withdraw(name)}>
                    {t("Withdraw")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {message ? (
        <p role={messageKind} className={`mt-4 text-sm ${messageKind === "alert" ? "text-destructive" : "text-success"}`}>
          {message}
        </p>
      ) : null}
    </PageContainer>
  );
}

function labelFor(type: string) {
  switch (type) {
    case "access":
      return "Access my data";
    case "rectification":
      return "Correct my data";
    case "erasure":
      return "Delete my data";
    case "restriction":
      return "Restrict processing";
    case "objection":
      return "Object to processing";
    case "withdraw_consent":
      return "Withdraw an optional consent";
    default:
      return type;
  }
}

function purposeLabel(name: string) {
  switch (name) {
    case "ai_tutor":
      return "AI tutor processing";
    case "product_email":
      return "Product email";
    case "marketplace":
      return "Marketplace publishing";
    default:
      return name;
  }
}
