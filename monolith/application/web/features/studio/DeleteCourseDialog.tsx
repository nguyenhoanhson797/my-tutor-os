"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { PlatformApiError } from "@/shared/api/platform";
import { Button, Dialog, Field, fieldClass } from "@/shared/ui";

import { deleteCourse, getCourseRemoval, type CourseRemovalPlan } from "./api";
import { confirmationPhrase, phraseMatches, type RemovalOutcome } from "./courseRemoval";

type PlanState =
  | { status: "loading" }
  | { status: "ready"; plan: CourseRemovalPlan }
  | { status: "failed" };

function isNotFound(error: unknown): boolean {
  return error instanceof PlatformApiError && error.status === 404;
}

function CountStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-control border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-strong text-foreground">{value}</dd>
    </div>
  );
}

/**
 * Confirms archiving or deleting one course. Mount it once per course: the plan is fetched on
 * mount, so each mount is a fresh confirmation. The server decides the mode; the copy follows
 * the plan it returns.
 */
export function DeleteCourseDialog({
  courseId,
  courseTitle,
  onClose,
  onDone,
}: {
  courseId: string;
  courseTitle: string;
  onClose: () => void;
  /** Called once the course is removed, or found already gone. The parent closes the dialog. */
  onDone: (outcome: RemovalOutcome) => void;
}) {
  const { t } = useTranslation();
  const [plan, setPlan] = useState<PlanState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [typed, setTyped] = useState("");
  const [removing, setRemoving] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);

  useEffect(() => {
    let active = true;
    getCourseRemoval(courseId).then(
      value => {
        if (active) setPlan({ status: "ready", plan: value });
      },
      error => {
        if (!active) return;
        if (isNotFound(error)) onDone({ kind: "gone", courseId });
        else setPlan({ status: "failed" });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, courseId, onDone]);

  const ready = plan.status === "ready" ? plan.plan : null;
  const archived = ready?.mode === "archived";
  // The plan's title is what the server will remove, so the name on screen and the word to type
  // both come from it; the caller's title is only a fallback while the plan loads.
  const displayTitle = ready?.title || courseTitle;
  const phrase = confirmationPhrase(displayTitle, t("DELETE"));
  const confirmed = ready !== null && !removing && phraseMatches(typed, phrase);

  async function remove() {
    if (!confirmed) return;
    setRemoving(true);
    setRemoveFailed(false);
    try {
      const result = await deleteCourse(courseId);
      onDone({ kind: "removed", courseId, result });
    } catch (error) {
      if (isNotFound(error)) {
        onDone({ kind: "gone", courseId });
        return;
      }
      setRemoving(false);
      setRemoveFailed(true);
    }
  }

  function retryPlan() {
    setPlan({ status: "loading" });
    setAttempt(value => value + 1);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={archived ? t("Archive course") : t("Delete course")}
      size="md"
      alert
      busy={removing}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={removing} data-autofocus>
            {t("Cancel")}
          </Button>
          {ready ? (
            <Button
              variant="danger"
              onClick={() => void remove()}
              disabled={!confirmed}
              loading={removing}
            >
              {archived ? t("Archive course") : t("Delete permanently")}
            </Button>
          ) : null}
        </>
      }
    >
      {plan.status === "loading" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Loading…")}
        </p>
      ) : null}

      {plan.status === "failed" ? (
        <div className="grid gap-3">
          <p role="alert" className="text-sm text-destructive-soft-foreground">
            {t("We could not load what this removal affects. Try again.")}
          </p>
          <div>
            <Button variant="secondary" size="sm" onClick={retryPlan}>
              {t("Try again")}
            </Button>
          </div>
        </div>
      ) : null}

      {ready ? (
        <div className="grid gap-4">
          <div className="grid gap-1">
            <p className="text-base font-strong leading-6 text-foreground">{displayTitle}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {archived
                ? t(
                    ready.counts.learners === 1
                      ? "Hidden from your lists, search and the marketplace; {{count}} learner keeps their copy and their progress"
                      : "Hidden from your lists, search and the marketplace; {{count}} learners keep their copy and their progress",
                    { count: ready.counts.learners },
                  )
                : t(
                    "Permanently deleted: the course, its lessons, releases and enrollments are erased, and this cannot be undone",
                  )}
            </p>
          </div>

          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <CountStat label={t("Learners")} value={ready.counts.learners} />
            <CountStat label={t("Enrollments")} value={ready.counts.enrollments} />
            <CountStat label={t("Marketplace listings")} value={ready.counts.listings} />
          </dl>

          <Field label={t("Type {{phrase}} to confirm", { phrase })}>
            <input
              type="text"
              value={typed}
              onChange={event => setTyped(event.target.value)}
              disabled={removing}
              autoComplete="off"
              spellCheck={false}
              className={fieldClass("md", "w-full")}
            />
          </Field>

          {removeFailed ? (
            <p role="alert" className="text-sm text-destructive-soft-foreground">
              {t("Something went wrong and the course may not have been removed. Try again.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
