"use client";

import { useState } from "react";
import { Check, PenLine } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { courseEditHref, pathEditHref } from "@/shared/studio/links";
import { Button, InlineAlert } from "@/shared/ui";

import { ProposalBuild } from "@/shared/course-build/ProposalBuild";

import { ProposalPreview } from "./ProposalPreview";
import { readBuildTaskId, readTarget } from "./proposal";
import type { ChatProposal, ProposalKind, ProposalTarget } from "./proposal";

type Decision = "idle" | "accepting" | "rejecting" | "accepted" | "rejected" | "stale" | "failed";

interface Outcome {
  decision: Decision;
  /** What an accept made or changed: the course or path the result card opens. */
  target: ProposalTarget | null;
  /** The background build an accept started for a new course, when the server reports one. */
  buildTaskId: string | null;
}

// The decision outlives the card: a list can unmount a row, and a reopened row
// must not offer a second accept for a change the person already decided.
const decided = new Map<string, Outcome>();

/** Test seam: the decisions belong to the module, not to one mount. */
export function resetProposalDecisions() {
  decided.clear();
}

function initialOutcome(proposal: ChatProposal): Outcome {
  // A stored proposal that was accepted reloads as its result, with the target it recorded.
  const accepted = proposal.status === "accepted";
  return {
    decision: accepted ? "accepted" : "idle",
    target: accepted ? proposal.target : null,
    buildTaskId: accepted ? proposal.buildTaskId : null,
  };
}

/**
 * The card a staged change is drawn as: what will change, and the two choices. Accept turns it into
 * the result: the course or path it made or changed, and a button that opens it. Nothing is applied
 * until Accept; Reject discards the proposal. Both call the proposal endpoints by id, and the buttons
 * wait until the turn has finished, because the proposal is stored with the task's result.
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
  const [outcome, setOutcome] = useState<Outcome>(() => decided.get(proposal.id) ?? initialOutcome(proposal));
  const { decision, target, buildTaskId } = outcome;
  const busy = decision === "accepting" || decision === "rejecting";

  // "Course Basic Python created": the title is interpolated by the key, so each reads as a sentence.
  function headline(result: ProposalTarget): string {
    const title = result.title;
    if (result.kind === "path") {
      return result.action === "created"
        ? t("Path {{title}} created", { title })
        : t("Path {{title}} updated", { title });
    }
    return result.action === "created"
      ? t("Course {{title}} created", { title })
      : t("Course {{title}} updated", { title });
  }

  function settle(next: Outcome) {
    decided.set(proposal.id, next);
    setOutcome(next);
  }

  async function accept() {
    setOutcome({ ...outcome, decision: "accepting" });
    try {
      const response = await platformFetch<{ target?: unknown }>(
        `/proposals/${encodeURIComponent(proposal.id)}/accept`,
        {
          method: "POST",
          // A new course or path has no revision to guard; the server refuses a zero.
          revision: proposal.baseRevision > 0 ? proposal.baseRevision : undefined,
        },
      );
      settle({
        decision: "accepted",
        target: readTarget(response?.target),
        buildTaskId: readBuildTaskId(response),
      });
      onDecided?.("accepted");
    } catch (caught) {
      const outOfDate =
        caught instanceof PlatformApiError &&
        (caught.code === "proposal_stale" || caught.code === "revision_conflict");
      settle({ ...outcome, decision: outOfDate ? "stale" : "failed" });
    }
  }

  async function reject() {
    setOutcome({ ...outcome, decision: "rejecting" });
    try {
      await platformFetch(`/proposals/${encodeURIComponent(proposal.id)}/discard`, {
        method: "POST",
      });
      settle({ ...outcome, decision: "rejected" });
      onDecided?.("rejected");
    } catch {
      settle({ ...outcome, decision: "failed" });
    }
  }

  if (decision === "accepted") {
    return (
      <section
        aria-label={t("Proposed change")}
        className="min-w-0 space-y-2 rounded-card border border-border bg-card p-3 text-sm text-foreground"
      >
        {target ? (
          <>
            <p role="status" className="flex flex-wrap items-center gap-1.5 font-strong text-foreground">
              <Check size={14} aria-hidden />
              {headline(target)}
            </p>
            <p className="text-xs text-muted-foreground">
              {target.action === "created"
                ? t("Open it, or tell me what to build next.")
                : t("Open it to see the change.")}
            </p>
            {buildTaskId && target.kind === "course" ? (
              <ProposalBuild
                courseId={target.id}
                taskId={buildTaskId}
                onTaskChange={next => settle({ ...outcome, buildTaskId: next })}
              />
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                href={target.kind === "path" ? pathEditHref(target.id) : courseEditHref(target.id)}
              >
                {t(target.kind === "path" ? "Open path" : "Open course")}
              </Button>
              {target.lessonId ? (
                <Button
                  size="sm"
                  variant="secondary"
                  href={`${courseEditHref(target.id)}?lesson=${encodeURIComponent(target.lessonId)}`}
                >
                  {t("Open lesson")}
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check size={13} aria-hidden />
            {t("Accepted")}
          </p>
        )}
      </section>
    );
  }

  if (decision === "rejected") {
    return (
      <section
        aria-label={t("Proposed change")}
        className="min-w-0 rounded-card border border-border bg-card p-3 text-sm text-foreground"
      >
        <p role="status" className="text-xs text-muted-foreground">
          {t("Rejected")}
        </p>
      </section>
    );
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
      {proposal.preview ? <ProposalPreview preview={proposal.preview} /> : null}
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
    </section>
  );
}

function kindLabel(t: (key: string) => string, kind: ProposalKind): string {
  if (kind === "create_course") return t("Proposed new course");
  if (kind === "path") return t("Proposed learning path change");
  return t("Proposed course change");
}
