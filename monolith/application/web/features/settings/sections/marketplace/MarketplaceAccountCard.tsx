"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SettingSection } from "@/features/settings/components/shared";
import { openExternal } from "@/shared/app/external-links";
import type {
  MarketplaceAccountController,
  MarketplaceAccountState,
  SignedOutNotice,
} from "@/shared/api/marketplace/account-state";
import { useMarketplaceAccount } from "@/shared/api/marketplace/useMarketplaceAccount";
import { Badge, Button, InlineAlert } from "@/shared/ui";
import MarketplacePublishInstall from "./MarketplacePublishInstall";
import type { LocalPackageOps } from "./publish-install";

export type { LocalPackageOps };

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The address as a URL when it is one a browser may be sent to. */
function webAddress(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function noticeText(notice: SignedOutNotice, t: Translate): string {
  switch (notice) {
    case "denied":
      return t("The sign-in was refused in the browser. Start again if that was a mistake.");
    case "expired":
      return t("The code expired before it was approved. Start again to get a new one.");
    case "invalid":
      return t("That code is no longer valid. Start again to get a new one.");
    case "unreachable":
      return t("The marketplace could not be reached. Check your connection and try again.");
    case "busy":
      return t("The marketplace asked for a short pause. Try again in a moment.");
    case "failed":
      return t("The marketplace could not start the sign-in. Try again later.");
    case "session-ended":
      return t("Your marketplace session ended. Sign in again to continue.");
  }
}

function storageText(kind: "desktop-secure" | "memory", t: Translate): string {
  return kind === "desktop-secure"
    ? t("Your marketplace sign-in is stored encrypted on this device.")
    : t("Your marketplace sign-in is kept in memory only. You will need to sign in again after this page reloads.");
}

function unavailableText(reason: "unset" | "invalid" | "insecure", t: Translate): string {
  if (reason === "invalid") return t("The marketplace address set for this build is not valid, so the marketplace is switched off.");
  if (reason === "insecure") return t("The marketplace address must use https, so the marketplace is switched off.");
  return t("This build has no marketplace connected.");
}

function PendingCode({
  state,
  controller,
}: {
  state: Extract<MarketplaceAccountState, { phase: "waiting" }>;
  controller: MarketplaceAccountController;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const target = webAddress(state.code.verificationUriComplete) ?? webAddress(state.code.verificationUri);
  const minutes = Math.max(1, Math.round(state.code.expiresInSeconds / 60));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state.code.userCode);
      setCopied(true);
    } catch {
      /* the code is selectable text; copying is a convenience */
    }
  };

  return (
    <div className="space-y-4 py-5">
      <div>
        <p className="text-size-compact text-muted-foreground">
          {t("Confirm this code on the marketplace page:")}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <code
            data-testid="marketplace-user-code"
            className="select-all rounded-control bg-muted px-3 py-2 font-mono text-size-lg tracking-widest text-foreground"
          >
            {state.code.userCode}
          </code>
          <Button
            variant="secondary"
            size="sm"
            icon={copied ? <Check size={14} /> : <Copy size={14} />}
            onClick={() => void copy()}
          >
            {copied ? t("Copied") : t("Copy code")}
          </Button>
        </div>
      </div>
      {target && (
        <div className="space-y-2">
          <Button
            variant="primary"
            icon={<ExternalLink size={14} />}
            onClick={() => {
              if (!openExternal(target.toString())) setBlocked(true);
            }}
          >
            {t("Open the marketplace page")}
          </Button>
          <p className="text-size-xs text-muted-foreground">
            {t("Opens {{host}} in your browser.", { host: target.host })}
          </p>
          {blocked && (
            <p role="alert" className="text-size-xs text-warning">
              {t("This window cannot open your browser. Open {{address}} yourself and enter the code.", {
                address: state.code.verificationUri,
              })}
            </p>
          )}
        </div>
      )}
      <p role="status" className="text-size-compact text-muted-foreground">
        {t("Waiting for you to approve the sign-in…")}{" "}
        {t("The code expires in about {{minutes}} minutes.", { minutes })}
      </p>
      <Button variant="ghost" size="sm" onClick={() => controller.cancelSignIn()}>
        {t("Cancel")}
      </Button>
    </div>
  );
}

function SignedIn({
  state,
  controller,
  loadLocalPackage,
}: {
  state: Extract<MarketplaceAccountState, { phase: "signed-in" }>;
  controller: MarketplaceAccountController;
  loadLocalPackage?: () => Promise<LocalPackageOps>;
}) {
  const { t, i18n } = useTranslation();
  const { account, session } = state;
  const until = new Date(session.refresh_token_expires_at);
  const untilText = Number.isNaN(until.getTime()) ? "" : until.toLocaleDateString(i18n.language);
  return (
    <div className="space-y-4 py-5">
      <div>
        <div data-testid="marketplace-account-name" className="text-size-sm font-label text-foreground">
          {account.display_name || account.email}
        </div>
        <div data-testid="marketplace-account-email" className="mt-1 text-size-compact text-muted-foreground">
          {account.email}
        </div>
        {account.roles.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {account.roles.map(role => (
              <Badge key={role} tone={role === "creator" ? "violet" : "neutral"}>
                {role === "creator" ? t("Creator") : t("Buyer")}
              </Badge>
            ))}
          </div>
        )}
      </div>
      {(session.device_name || untilText) && (
        <p className="text-size-compact text-muted-foreground">
          {session.device_name ? t("Signed in on {{device}}.", { device: session.device_name }) : null}{" "}
          {untilText ? t("Stays signed in until {{date}}, or until you sign out.", { date: untilText }) : null}
        </p>
      )}
      <p className="text-size-xs text-muted-foreground">{storageText(state.storage, t)}</p>
      <Button variant="secondary" onClick={() => void controller.signOut()}>
        {t("Sign out of the marketplace")}
      </Button>
      {controller.client && loadLocalPackage && (
        <MarketplacePublishInstall client={controller.client} loadLocal={loadLocalPackage} />
      )}
    </div>
  );
}

/**
 * The marketplace account: a separate sign-in from this device's own account, through the
 * marketplace's device-code flow. Nothing here touches the local session.
 */
export default function MarketplaceAccountCard({
  controller,
  loadLocalPackage,
}: {
  controller?: MarketplaceAccountController;
  /** The local half of publish/install, composed by the settings page. Absent in tests. */
  loadLocalPackage?: () => Promise<LocalPackageOps>;
}) {
  const { t } = useTranslation();
  const { state, controller: account } = useMarketplaceAccount(controller);

  let body: React.ReactNode;
  switch (state.phase) {
    case "unavailable":
      body = (
        <div className="py-5">
          <p className="text-size-sm font-label text-foreground">{unavailableText(state.reason, t)}</p>
          <p className="mt-1 text-size-compact text-muted-foreground">
            {t("Everything on this device works without it.")}
          </p>
        </div>
      );
      break;
    case "checking":
      body = (
        <p role="status" className="py-5 text-size-compact text-muted-foreground">
          {t("Checking your marketplace sign-in…")}
        </p>
      );
      break;
    case "signed-out":
    case "requesting":
      body = (
        <div className="space-y-4 py-5">
          {state.phase === "signed-out" && state.notice && (
            <InlineAlert tone={state.notice === "session-ended" ? "warning" : "danger"}>
              {noticeText(state.notice, t)}
            </InlineAlert>
          )}
          <p className="text-size-compact text-muted-foreground">
            {t("You are not signed in to the marketplace.")}
          </p>
          <Button
            variant="primary"
            loading={state.phase === "requesting"}
            onClick={() => void account.startSignIn()}
          >
            {t("Sign in to the marketplace")}
          </Button>
        </div>
      );
      break;
    case "waiting":
      body = <PendingCode state={state} controller={account} />;
      break;
    case "offline":
      body = (
        <div className="space-y-4 py-5">
          <InlineAlert tone="warning">
            {t("The marketplace could not be reached, so your sign-in could not be confirmed. Your sign-in on this device is kept.")}
          </InlineAlert>
          <div className="flex flex-wrap gap-3">
            <Button variant="primary" onClick={() => void account.restore(true)}>
              {t("Try again")}
            </Button>
            <Button variant="secondary" onClick={() => void account.signOut()}>
              {t("Sign out of the marketplace")}
            </Button>
          </div>
        </div>
      );
      break;
    case "signed-in":
      body = <SignedIn state={state} controller={account} loadLocalPackage={loadLocalPackage} />;
      break;
  }

  return (
    <SettingSection
      title={t("Marketplace account")}
      description={t("Sign in to publish courses to the marketplace and install the ones you have access to. This is separate from your account on this device.")}
    >
      <div data-testid="marketplace-account" data-phase={state.phase}>
        {body}
      </div>
    </SettingSection>
  );
}
