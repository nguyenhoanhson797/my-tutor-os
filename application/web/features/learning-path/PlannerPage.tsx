"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dayjs, { type Dayjs } from "dayjs";
import { CalendarDays, GripVertical, Plus, Target } from "lucide-react";
import { Button, Calendar, Card, Input, Modal, Select, Skeleton, Tag } from "@/shared/ui/antd";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/features/platform/api";
import type { AccessibleCourse } from "@/features/platform/explore/access";

import {
  courseTitle,
  createGoal,
  fetchAccessibleCourses,
  fetchEnrollmentSummaries,
  fetchGoals,
  fetchPlans,
  invalidateLearnerCache,
  proposeSchedule,
  settle,
} from "@/features/learner-home/api";
import { newId } from "@/features/learner-home/ids";
import { addDays } from "@/features/learner-home/time";
import type {
  EnrollmentSummaryView,
  GoalView,
  LearningPlanView,
  PanelState,
  PlanScheduleItem,
} from "@/features/learner-home/types";

const primary =
  "inline-flex h-8 items-center justify-center rounded-control bg-teal px-3 text-sm font-medium text-[color:var(--color-teal-foreground)] transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const quiet =
  "inline-flex h-8 items-center justify-center rounded-control border border-border px-3 text-sm font-medium text-foreground transition hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function dayKey(date: Dayjs): string {
  return date.format("YYYY-MM-DD");
}

/** Every day from today to the goal date, at the learner's chosen daily capacity. */
function availabilityFor(goal: GoalView, minutes: number) {
  const today = dayKey(dayjs());
  const span = Math.min(Math.max(dayjs(goal.target_date).diff(dayjs(today), "day") + 1, 1), 90);
  return Array.from({ length: span }, (_, index) => ({
    date: addDays(today, index),
    minutes,
  }));
}

function emptyGoalForm() {
  return {
    title: "",
    enrollmentId: "",
    targetDate: dayjs().add(14, "day").format("YYYY-MM-DD"),
    priority: 1,
  };
}

function DayCell({ dateKey, count }: { dateKey: string; count: number }) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({ id: `day:${dateKey}`, data: { dateKey } });
  return (
    <div
      ref={setNodeRef}
      className={`h-full min-h-8 rounded-control px-1 text-[11px] ${
        isOver ? "bg-secondary ring-1 ring-primary" : ""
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

function PlanItemRow({
  plan,
  item,
  index,
  onEdit,
  busy,
}: {
  plan: LearningPlanView;
  item: PlanScheduleItem;
  index: number;
  onEdit: (plan: LearningPlanView, index: number, action: "reschedule" | "snooze" | "skip", date?: string) => void;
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
          <p className="text-sm font-medium text-foreground">{item.title}</p>
          <p className="text-xs text-muted-foreground">
            {item.date} · {t("{{count}} min", { count: item.minutes })} ·{" "}
            {item.kind === "review" ? t("Review") : t("Lesson")} ·{" "}
            <Tag
              className="m-0"
              color={item.status === "skipped" ? "default" : item.status === "snoozed" ? "warning" : "processing"}
            >
              {item.status === "skipped"
                ? t("Skipped")
                : item.status === "snoozed"
                  ? t("Snoozed")
                  : t("Scheduled")}
            </Tag>
          </p>
          {item.rationale ? (
            <p className="mt-1 text-xs text-muted-foreground">{item.rationale}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Input
              type="date"
              aria-label={t("New date for {{title}}", { title: item.title })}
              value={date}
              onChange={event => setDate(event.target.value)}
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
              onClick={() => onEdit(plan, index, "snooze", addDays(item.date, 1))}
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

export function PlannerPage() {
  const { t } = useTranslation();
  const [plans, setPlans] = useState<PanelState<LearningPlanView[]>>({ status: "loading" });
  const [goals, setGoals] = useState<PanelState<GoalView[]>>({ status: "loading" });
  const [enrollments, setEnrollments] = useState<PanelState<EnrollmentSummaryView[]>>({
    status: "loading",
  });
  const [courses, setCourses] = useState<AccessibleCourse[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalError, setGoalError] = useState("");
  const [goalForm, setGoalForm] = useState(() => emptyGoalForm());
  // The proposal needs real capacity. Asking for daily minutes keeps the
  // manual loop complete without inventing a learner's availability.
  const [dailyMinutes, setDailyMinutes] = useState(30);
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor));

  useEffect(() => {
    let active = true;
    void settle(fetchPlans()).then(result => {
      if (!active) return;
      if (!result.ok) {
        setPlans({ status: "error" });
        return;
      }
      // A re-proposal supersedes the earlier draft for the same goal; showing
      // every historical proposal would leave stale "unscheduled" cards behind.
      const latestProposal = new Map<string, LearningPlanView>();
      for (const plan of result.value.items ?? []) {
        if (plan.state !== "proposed") continue;
        const current = latestProposal.get(plan.goal_id);
        if (!current || (plan.created_at ?? "") >= (current.created_at ?? "")) {
          latestProposal.set(plan.goal_id, plan);
        }
      }
      setPlans({
        status: "ready",
        data: [
          ...(result.value.items ?? []).filter(plan => plan.state === "accepted"),
          ...latestProposal.values(),
        ],
      });
    });
    void settle(fetchGoals(100, true)).then(result => {
      if (active) {
        setGoals(
          result.ok
            ? { status: "ready", data: result.value.items ?? [] }
            : { status: "error" },
        );
      }
    });
    void settle(fetchEnrollmentSummaries(100)).then(result => {
      if (active) {
        setEnrollments(
          result.ok
            ? { status: "ready", data: result.value.items ?? [] }
            : { status: "error" },
        );
      }
    });
    void settle(fetchAccessibleCourses(100)).then(result => {
      if (active) setCourses(result.ok ? result.value.items ?? [] : null);
    });
    return () => {
      active = false;
    };
  }, []);

  const enrollmentOptions = useMemo(() => {
    if (enrollments.status !== "ready") return [];
    return enrollments.data.map(item => ({
      value: item.id,
      label: courseTitle(courses, item.course_id) ?? t("Your course"),
    }));
  }, [courses, enrollments, t]);

  const data = useMemo(
    () => (plans.status === "ready" ? plans.data : []),
    [plans],
  );
  const anchor = useMemo(() => {
    const first = data.flatMap(plan => plan.schedule.items).find(item => item.date);
    return first ? dayjs(first.date) : dayjs();
  }, [data]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const plan of data) {
      if (plan.state !== "accepted") continue;
      for (const item of plan.schedule.items) {
        if (item.status === "skipped") continue;
        result[item.date] = (result[item.date] ?? 0) + 1;
      }
    }
    return result;
  }, [data]);

  function replace(plan: LearningPlanView) {
    setPlans(previous =>
      previous.status === "ready"
        ? { status: "ready", data: previous.data.map(item => (item.id === plan.id ? plan : item)) }
        : previous,
    );
  }

  async function edit(
    plan: LearningPlanView,
    index: number,
    action: "reschedule" | "snooze" | "skip",
    date?: string,
  ) {
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      const body =
        action === "skip"
          ? { item_index: index, action }
          : { item_index: index, action, date, minutes: plan.schedule.items[index].minutes };
      const result = await platformFetch<LearningPlanView>(`/plans/${encodeURIComponent(plan.id)}`, {
        method: "PATCH",
        revision: plan.revision,
        body,
      });
      replace(result);
      setNotice(t("Schedule updated."));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("The schedule could not be updated."));
    } finally {
      setBusy(false);
    }
  }

  async function accept(plan: LearningPlanView) {
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      const result = await platformFetch<LearningPlanView>(
        `/plans/${encodeURIComponent(plan.id)}/accept`,
        { method: "POST", revision: plan.revision, idempotencyKey: newId() },
      );
      replace(result);
      setNotice(t("Proposal accepted."));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("The proposal could not be accepted."));
    } finally {
      setBusy(false);
    }
  }

  async function propose(goal: GoalView) {
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      const plan = await proposeSchedule(goal.id, availabilityFor(goal, dailyMinutes));
      setPlans(previous =>
        previous.status === "ready"
          ? {
              status: "ready",
              data: [
                plan,
                ...previous.data.filter(
                  item => item.id !== plan.id && !(item.goal_id === plan.goal_id && item.state === "proposed"),
                ),
              ],
            }
          : { status: "ready", data: [plan] },
      );
      invalidateLearnerCache("/plans");
      setNotice(t("Proposal ready. Review it in the agenda."));
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : t("The schedule could not be proposed."),
      );
    } finally {
      setBusy(false);
    }
  }

  function openGoal() {
    const firstEnrollment = enrollments.status === "ready" ? enrollments.data[0] : undefined;
    setGoalForm({ ...emptyGoalForm(), enrollmentId: firstEnrollment?.id ?? "" });
    setGoalError("");
    setGoalOpen(true);
  }

  async function submitGoal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = goalForm.title.trim();
    if (!title) {
      setGoalError(t("Give your goal a title."));
      return;
    }
    if (!goalForm.enrollmentId) {
      setGoalError(t("Choose a course first."));
      return;
    }
    setGoalBusy(true);
    setGoalError("");
    try {
      const created = await createGoal({
        title,
        enrollment_id: goalForm.enrollmentId,
        target_date: goalForm.targetDate,
        priority: goalForm.priority,
      });
      setGoals(previous => ({
        status: "ready",
        data: [created, ...(previous.status === "ready" ? previous.data : [])],
      }));
      invalidateLearnerCache("/goals");
      setGoalOpen(false);
      setGoalForm(emptyGoalForm());
      setNotice(t("Goal created. Propose a schedule when you're ready."));
    } catch (cause) {
      setGoalError(
        cause instanceof Error ? cause.message : t("The goal could not be created."),
      );
    } finally {
      setGoalBusy(false);
    }
  }

  function onDragEnd(event: DragEndEvent) {
    const active = event.active.data.current as { planId?: string; index?: number } | undefined;
    const over = event.over?.data.current as { dateKey?: string } | undefined;
    if (!active?.planId || typeof active.index !== "number" || !over?.dateKey) return;
    const plan = data.find(item => item.id === active.planId);
    if (!plan) return;
    const current = plan.schedule.items[active.index];
    if (!current || current.date === over.dateKey) return;
    void edit(plan, active.index, "reschedule", over.dateKey);
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("Planner")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Calendar and agenda for your accepted plans.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/learn/paths" className={quiet}>
            {t("Learning path")}
          </Link>
          <Button type="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={openGoal}>
            {t("New goal")}
          </Button>
        </div>
      </header>

      {notice ? (
        <p role="status" className="mt-3 text-sm text-success-foreground">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {actionError}
        </p>
      ) : null}

      {plans.status === "loading" ? (
        <div role="status" aria-label={t("Loading…")} className="mt-5">
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      ) : null}
      {plans.status === "error" ? (
        <p role="alert" className="mt-5 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
          {t("Your plans could not be loaded.")}
        </p>
      ) : null}
      {goals.status === "ready" && goals.data.length > 0 ? (
        <section className="mt-5 rounded-card border border-border bg-card p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Target size={18} aria-hidden="true" className="text-brand-text" />
              {t("Your goals")}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                {t("Minutes per day")}
                <Select
                  size="small"
                  value={dailyMinutes}
                  aria-label={t("Minutes per day")}
                  className="w-24"
                  options={[15, 30, 45, 60].map(value => ({
                    value,
                    label: t("{{count}} min", { count: value }),
                  }))}
                  onChange={value => setDailyMinutes(value)}
                />
              </label>
              <Button size="small" icon={<Plus size={14} aria-hidden="true" />} onClick={openGoal}>
                {t("New goal")}
              </Button>
            </div>
          </div>
          <ul className="mt-3 space-y-2">
            {goals.data.map(goal => (
              <li
                key={goal.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {goal.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("Target {{date}}", { date: goal.target_date })}
                    <span aria-hidden="true">{" · "}</span>
                    {t("{{done}} of {{total}} lessons", {
                      done: goal.progress.done,
                      total: goal.progress.total,
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Tag
                    className="m-0"
                    color={
                      goal.status === "completed"
                        ? "success"
                        : goal.status === "overdue"
                          ? "warning"
                          : "processing"
                    }
                  >
                    {goal.status === "completed"
                      ? t("Completed")
                      : goal.status === "overdue"
                        ? t("Overdue")
                        : t("Active")}
                  </Tag>
                  <Button size="small" disabled={busy} onClick={() => void propose(goal)}>
                    {t("Propose schedule")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plans.status === "ready" && data.length === 0 ? (
        <section className="mt-5 rounded-card border border-border bg-card p-6 shadow-card">
          <h2 className="text-base font-semibold text-foreground">{t("Study plan")}</h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            {goals.status === "ready" && goals.data.length > 0
              ? t("No schedule yet. Propose a schedule for your goal.")
              : t("No plans yet. Create a goal and propose a schedule.")}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {goals.status === "ready" && goals.data.length > 0 ? (
              <Button
                type="primary"
                disabled={busy}
                onClick={() => {
                  const goal = goals.data[0];
                  if (goal) void propose(goal);
                }}
              >
                {t("Propose schedule")}
              </Button>
            ) : (
              <Button type="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={openGoal}>
                {t("New goal")}
              </Button>
            )}
            {goals.status === "ready" && goals.data.length > 0 ? (
              <Button icon={<Plus size={16} aria-hidden="true" />} onClick={openGoal}>
                {t("New goal")}
              </Button>
            ) : (
              <Link href="/discover" className={quiet}>
                {t("Find a course")}
              </Link>
            )}
          </div>
        </section>
      ) : null}

      {plans.status === "ready" && data.length > 0 ? (
        <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={onDragEnd}>
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-4">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <CalendarDays size={18} aria-hidden="true" className="text-brand-text" />
                {t("Agenda")}
              </h2>
              {data.map(plan => (
                <Card
                  key={plan.id}
                  variant="outlined"
                  className="border-border bg-card"
                  styles={{ body: { padding: 18 } }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      {plan.state === "proposed" ? t("Proposed schedule") : t("Accepted schedule")}
                    </h3>
                    <Tag className="m-0">{t("Revision {{revision}}", { revision: plan.revision })}</Tag>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{plan.schedule.rationale}</p>
                  {plan.schedule.assumptions.length > 0 ? (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-brand-text">
                        {t("Assumptions")}
                      </summary>
                      <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                        {plan.schedule.assumptions.map(assumption => (
                          <li key={assumption}>{assumption}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {plan.schedule.unscheduled.map(item => (
                    <p key={item.lesson_id} className="mt-1 text-xs text-warning-foreground">
                      {t("Unscheduled lesson: {{reason}}", { reason: item.reason })}
                    </p>
                  ))}
                  <ul className="mt-3 space-y-2">
                    {plan.schedule.items.map((item, index) => (
                      <PlanItemRow
                        key={`${plan.id}-${index}-${item.date}-${item.status}`}
                        plan={plan}
                        item={item}
                        index={index}
                        onEdit={(row, itemIndex, action, date) =>
                          void edit(row, itemIndex, action, date)
                        }
                        busy={busy}
                      />
                    ))}
                  </ul>
                  {plan.state === "proposed" ? (
                    <Button
                      type="primary"
                      className="mt-3"
                      disabled={busy}
                      onClick={() => void accept(plan)}
                    >
                      {t("Accept this proposal")}
                    </Button>
                  ) : null}
                  <p className="mt-3 text-xs text-muted-foreground">
                    {t("Drag a plan item to another day to reschedule it.")}
                  </p>
                </Card>
              ))}
            </div>
            <Card
              variant="outlined"
              className="h-fit border-border bg-card"
              styles={{ body: { padding: 12 } }}
            >
              <Calendar
                fullscreen={false}
                defaultValue={anchor}
                cellRender={(date, info) =>
                  info.type === "date" ? (
                    <DayCell dateKey={dayKey(date)} count={counts[dayKey(date)] ?? 0} />
                  ) : (
                    info.originNode
                  )
                }
              />
            </Card>
          </div>
        </DndContext>
      ) : null}

      <Modal
        open={goalOpen}
        title={t("New goal")}
        footer={null}
        onCancel={() => setGoalOpen(false)}
      >
        {enrollmentOptions.length === 0 ? (
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>{t("You need an enrolled course first.")}</p>
            <Link href="/discover" className={quiet}>
              {t("Find a course")}
            </Link>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={event => void submitGoal(event)}>
            <label className="block text-sm font-medium text-foreground">
              {t("Learning goal")}
              <Input
                className="mt-1"
                value={goalForm.title}
                maxLength={500}
                autoFocus
                placeholder={t("What do you want to achieve?")}
                onChange={event =>
                  setGoalForm(form => ({ ...form, title: event.target.value }))
                }
              />
            </label>
            <label className="block text-sm font-medium text-foreground">
              {t("Course")}
              <Select
                className="mt-1 w-full"
                value={goalForm.enrollmentId || undefined}
                options={enrollmentOptions}
                placeholder={t("Your course")}
                onChange={value => setGoalForm(form => ({ ...form, enrollmentId: value }))}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-foreground">
                {t("Target date")}
                <Input
                  className="mt-1"
                  type="date"
                  value={goalForm.targetDate}
                  onChange={event =>
                    setGoalForm(form => ({ ...form, targetDate: event.target.value }))
                  }
                />
              </label>
              <label className="block text-sm font-medium text-foreground">
                {t("Priority")}
                <Select
                  className="mt-1 w-full"
                  value={goalForm.priority}
                  options={[1, 2, 3, 4, 5].map(value => ({
                    value,
                    label: String(value),
                  }))}
                  onChange={value => setGoalForm(form => ({ ...form, priority: value }))}
                />
              </label>
            </div>
            {goalError ? (
              <p role="alert" className="text-sm text-destructive">
                {goalError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setGoalOpen(false)}>{t("Cancel")}</Button>
              <Button type="primary" htmlType="submit" loading={goalBusy}>
                {t("Create goal")}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </main>
  );
}
