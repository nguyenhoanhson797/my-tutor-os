"use client";

import { useState } from "react";
import { Check, PenLine } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { Button, InlineAlert } from "@/shared/ui";

import type { ChatProposal, ProposalKind } from "./proposal";

type Decision = "idle" | "accepting" | "rejecting" | "accepted" | "rejected" | "stale" | "failed";

// The decision outlives the card: a list can unmount a row, and a reopened row
// must not offer a second accept for a change the person already decided.
const decided = new Map<string, Decision>();

/** Test seam: the decisions belong to the module, not to one mount. */
export function resetProposalDecisions() {
  decided.clear();
}

/**
 * The card a staged change is drawn as: what will change, and the two choices.
 * Nothing is applied until Accept; Reject discards the proposal. Both call the
 * proposal endpoints by id, and the buttons wait until the turn has finished,
 * because the proposal is stored with the task's result.
 */
export function ProposalCard({
  proposal,
  ready = true,
  onDecided,
}: {
  proposal: ChatProposal;
  /** False while the turn is still running: the proposal is not stored yet. */
  ready?: boolean;
  onDecided?: (decision: "accepted" | "rejected") => void;
}) {
  const { t } = useTranslation();
  const [decision, setDecision] = useState<Decision>(decided.get(proposal.id) ?? "idle");
  const busy = decision === "accepting" || decision === "rejecting";
  const final = decision === "accepted" || decision === "rejected";

  function settle(next: Decision) {
    decided.set(proposal.id, next);
    setDecision(next);
  }

  async function accept() {
    setDecision("accepting");
    try {
      await platformFetch(`/proposals/${encodeURIComponent(proposal.id)}/accept`, {
        method: "POST",
        // A new course or path has no revision to guard; the server refuses a zero.
        revision: proposal.baseRevision > 0 ? proposal.baseRevision : undefined,
      });
      settle("accepted");
      onDecided?.("accepted");
    } catch (caught) {
      const outOfDate =
        caught instanceof PlatformApiError &&
        (caught.code === "proposal_stale" || caught.code === "revision_conflict");
      settle(outOfDate ? "stale" : "failed");
    }
  }

  async function reject() {
    setDecision("rejecting");
    try {
      await platformFetch(`/proposals/${encodeURIComponent(proposal.id)}/discard`, {
        method: "POST",
      });
      settle("rejected");
      onDecided?.("rejected");
    } catch {
      settle("failed");
    }
  }

  const lines = proposal.changes.length ? proposal.changes : proposal.summary ? [proposal.summary] : [];

  return (
    <section
      aria-label={t("Proposed change")}
      className="min-w-0 space-y-2 rounded-card border border-border bg-card p-3 text-sm text-foreground"
    >
      <header className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <PenLine size={13} aria-hidden />
        <span>{kindLabel(t, proposal.kind)}</span>
      </header>
      {lines.length ? (
        <ul className="list-disc space-y-0.5 pl-4">
          {lines.map(line => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {final ? (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {decision === "accepted" ? <Check size={13} aria-hidden /> : null}
          {decision === "accepted" ? t("Accepted") : t("Rejected")}
        </p>
      ) : (
        <>
          {decision === "stale" ? (
            <InlineAlert appearance="plain" tone="danger">
              {t("This proposal is out of date. Ask the agent to propose it again.")}
            </InlineAlert>
          ) : null}
          {decision === "failed" ? (
            <InlineAlert appearance="plain" tone="danger">
              {t("The proposal could not be saved. Please retry.")}
            </InlineAlert>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              disabled={!ready || busy || decision === "stale"}
              loading={decision === "accepting"}
              onClick={() => void accept()}
            >
              {t("Accept")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!ready || busy}
              loading={decision === "rejecting"}
              onClick={() => void reject()}
            >
              {t("Reject")}
            </Button>
            {!ready ? (
              <span className="text-xs text-muted-foreground">{t("Waiting for the agent to finish…")}</span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

function kindLabel(t: (key: string) => string, kind: ProposalKind): string {
  if (kind === "create_course") return t("Proposed new course");
  if (kind === "path") return t("Proposed learning path change");
  return t("Proposed course change");
}
