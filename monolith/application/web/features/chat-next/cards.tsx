"use client";

import { cn } from "@/shared/ui";

/**
 * Product-card shapes for the parity lab.
 *
 * They are deliberately plain: the point is to prove the assistant-ui shell can
 * host our cards and put the decision on the wire, not to ship new visuals. The
 * `data-parity-*` hooks are what `scripts/chat-parity.mjs` asserts on, so the
 * script never depends on a class name.
 */

export interface ProposalCardProps {
  title: string;
  summary: string;
  decided?: "approved" | "denied";
  onApprove: () => void;
  onDeny: () => void;
  labels: { title: string; approve: string; deny: string; approved: string; denied: string };
}

export function ParityProposalCard({
  title,
  summary,
  decided,
  onApprove,
  onDeny,
  labels,
}: ProposalCardProps) {
  return (
    <div
      className="my-2 rounded-card border border-border bg-surface-raised p-3"
      data-parity-card="proposal"
    >
      <p className="text-xs font-label uppercase tracking-wide text-muted-foreground">
        {labels.title}
      </p>
      <p className="mt-1 font-heading text-sm text-foreground">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{summary}</p>
      {decided ? (
        <p className="mt-2 text-sm text-foreground" data-parity-decision={decided}>
          {decided === "approved" ? labels.approved : labels.denied}
        </p>
      ) : (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={onApprove}
            className="rounded-control bg-brand px-3 py-1.5 text-sm font-strong text-brand-foreground"
          >
            {labels.approve}
          </button>
          <button
            type="button"
            onClick={onDeny}
            className="rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-strong text-foreground"
          >
            {labels.deny}
          </button>
        </div>
      )}
    </div>
  );
}

export interface NavigateItem {
  kind: string;
  id: string;
  label: string;
}

export function ParityNavigateCard({
  items,
  onSelect,
  selected,
  label,
}: {
  items: NavigateItem[];
  onSelect: (item: NavigateItem) => void;
  selected?: string;
  label: string;
}) {
  return (
    <div
      className="my-2 flex flex-wrap gap-2 rounded-card border border-border bg-surface p-3"
      data-parity-card="navigate"
    >
      <span className="w-full text-xs font-label uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      {items.map(item => (
        <button
          key={`${item.kind}:${item.id}`}
          type="button"
          onClick={() => onSelect(item)}
          className={cn(
            "rounded-control border px-3 py-1.5 text-sm",
            selected === `${item.kind}:${item.id}`
              ? "border-brand bg-brand text-brand-foreground"
              : "border-border bg-surface text-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
      {selected ? (
        <span className="w-full text-xs text-muted-foreground" data-parity-navigated={selected} />
      ) : null}
    </div>
  );
}

export function ParityRememberedCard({ items, label }: { items: string[]; label: string }) {
  return (
    <div
      className="my-2 rounded-card border border-border bg-surface-muted p-3"
      data-parity-card="remembered"
    >
      <p className="text-xs font-label uppercase tracking-wide text-muted-foreground">{label}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground">
        {items.map(item => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export function ParityQuizCard({
  question,
  options,
  answered,
  onAnswer,
  answeredLabel,
}: {
  question: string;
  options: string[];
  answered?: string;
  onAnswer: (answer: string) => void;
  answeredLabel: string;
}) {
  return (
    <div
      className="my-2 rounded-card border border-border bg-surface-raised p-3"
      data-parity-card="quiz"
    >
      <p className="text-sm font-strong text-foreground">{question}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map(option => (
          <button
            key={option}
            type="button"
            onClick={() => onAnswer(option)}
            className={cn(
              "rounded-control border px-3 py-1.5 text-sm",
              answered === option
                ? "border-brand bg-brand text-brand-foreground"
                : "border-border bg-surface text-foreground",
            )}
          >
            {option}
          </button>
        ))}
      </div>
      {answered ? (
        <p className="mt-2 text-xs text-muted-foreground" data-parity-answered={answered}>
          {answeredLabel}: {answered}
        </p>
      ) : null}
    </div>
  );
}
