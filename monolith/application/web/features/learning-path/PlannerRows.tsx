"use client";

import { useState } from "react";
import { GripVertical } from "lucide-react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useTranslation } from "react-i18next";

import { Button, Input, Tag } from "@/shared/ui/antd";

import { addDays } from "@/features/learner-home/time";
import type {
  LearningPlanView,
  PlanScheduleItem,
} from "@/features/learner-home/types";

export function DayCell({
  dateKey,
  count,
}: {
  dateKey: string;
  count: number;
}) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({
    id: `day:${dateKey}`,
    data: { dateKey },
  });
  return (
    <div
      ref={setNodeRef}
      className={`h-full min-h-control-sm rounded-control px-1 text-size-micro ${
        isOver ? "bg-secondary ring-1 ring-brand-text" : ""
      }`}
    >
      {count > 0 ? (
        <span className="inline-flex rounded-chip bg-teal px-1 text-[color:var(--color-teal-foreground)]">
          {t("{{count}} items", { count })}
        </span>
      ) : null}
    </div>
  );
}

export function PlanItemRow({
  plan,
  item,
  index,
  onEdit,
  busy,
}: {
  plan: LearningPlanView;
  item: PlanScheduleItem;
  index: number;
  onEdit: (
    plan: LearningPlanView,
    index: number,
    action: "reschedule" | "snooze" | "skip",
    date?: string,
  ) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [date, setDate] = useState(item.date);
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: `plan-item:${plan.id}:${index}`,
    data: { planId: plan.id, index, date: item.date },
  });
  return (
    <li className="rounded-card border border-border p-3">
      <div className="flex items-start gap-2">
        <button
          type="button"
          ref={setNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t("Move {{title}}", { title: item.title })}
          className="mt-0.5 cursor-grab rounded-control p-0.5 text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <GripVertical size={16} aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-label text-foreground">{item.title}</p>
          <p className="text-xs text-muted-foreground">
            {item.date} · {t("{{count}} min", { count: item.minutes })} ·{" "}
            {item.kind === "review" ? t("Review") : t("Lesson")} ·{" "}
            <Tag
              className="m-0"
              color={
                item.status === "skipped"
                  ? "default"
                  : item.status === "snoozed"
                    ? "warning"
                    : "processing"
              }
            >
              {item.status === "skipped"
                ? t("Skipped")
                : item.status === "snoozed"
                  ? t("Snoozed")
                  : t("Scheduled")}
            </Tag>
          </p>
          {item.rationale ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {item.rationale}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Input
              type="date"
              aria-label={t("New date for {{title}}", { title: item.title })}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="w-40"
            />
            <Button
              aria-label={t("Reschedule {{title}}", { title: item.title })}
              disabled={busy || !date}
              onClick={() => onEdit(plan, index, "reschedule", date)}
            >
              {t("Reschedule")}
            </Button>
            <Button
              aria-label={t("Snooze {{title}}", { title: item.title })}
              disabled={busy}
              onClick={() =>
                onEdit(plan, index, "snooze", addDays(item.date, 1))
              }
            >
              {t("Snooze")}
            </Button>
            <Button
              aria-label={t("Skip {{title}}", { title: item.title })}
              disabled={busy}
              onClick={() => onEdit(plan, index, "skip")}
            >
              {t("Skip")}
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}
