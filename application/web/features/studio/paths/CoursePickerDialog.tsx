"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Modal } from "@/shared/ui/antd";

import type { ReleaseSummary } from "@/features/platform/contracts";

import { latestRelease } from "../releases/latest";
import {
  listAuthorCourses,
  listCourseReleases,
  type EditorItem,
  type StudioCourse,
} from "./api";

interface PickerEntry {
  course: StudioCourse;
  release: ReleaseSummary;
}

export interface CoursePickerDialogProps {
  open: boolean;
  /** The path's current items; a release already here cannot be picked twice. */
  items: EditorItem[];
  onClose: () => void;
  onAdd: (release: ReleaseSummary, course: StudioCourse) => void;
}

/**
 * Offers only the author's own published releases: a course with no release is
 * a draft and never appears. A release already in the path stays visible but
 * disabled, because the backend rejects the same release twice.
 */
export function CoursePickerDialog({ open, items, onClose, onAdd }: CoursePickerDialogProps) {
  const { t } = useTranslation();

  return (
    <Modal
      open={open}
      title={t("Add a course")}
      onCancel={onClose}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onClose}>
          {t("Cancel")}
        </Button>,
      ]}
    >
      {open ? (
        <PickerBody items={items} onClose={onClose} onAdd={onAdd} />
      ) : null}
    </Modal>
  );
}

function PickerBody({
  items,
  onClose,
  onAdd,
}: Omit<CoursePickerDialogProps, "open">) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<PickerEntry[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [added, setAdded] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const page = await listAuthorCourses();
        const results = await Promise.allSettled(
          page.items.map(course => listCourseReleases(course.id)),
        );
        const next: PickerEntry[] = [];
        results.forEach((result, index) => {
          if (result.status !== "fulfilled") return;
          const release = latestRelease(result.value.items);
          if (release) next.push({ course: page.items[index]!, release });
        });
        if (cancelled) return;
        setEntries(next);
        setState("ready");
      } catch {
        if (!cancelled) setState("error");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const inPath = new Set(items.map(item => item.release_id));

  return (
    <div>
      <p className="pb-2 text-sm text-[var(--muted-foreground)]">
        {t("Only your published releases can be added. A draft appears here once you publish it.")}
      </p>
      {state === "loading" ? (
        <p className="text-sm text-[var(--muted-foreground)]">{t("Loading courses…")}</p>
      ) : null}
      {state === "error" ? (
        <Alert
          type="error"
          showIcon
          message={t("Your courses could not be loaded.")}
          action={
            <Button size="small" onClick={() => setAttempt(value => value + 1)}>
              {t("Retry")}
            </Button>
          }
        />
      ) : null}
      {state === "ready" ? (
        entries.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">
            {t("None of your courses have a published release yet.")}
          </p>
        ) : (
          <ul className="space-y-2">
            {entries.map(({ course, release }) => {
              // Picked this session: the course now lives in the path behind
              // this dialog, so it is no longer on offer here.
              if (added.has(release.id)) return null;
              const already = inPath.has(release.id);
              return (
                <li
                  key={release.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--foreground)]">
                      {course.title}
                    </p>
                    <p className="text-xs text-[var(--muted-foreground)]">
                      {t("Release {{number}}", { number: release.release_number })}
                      {already ? ` · ${t("Already in this path")}` : ""}
                    </p>
                  </div>
                  <Button
                    size="small"
                    disabled={already}
                    aria-label={t("Add {{title}}", { title: course.title })}
                    onClick={() => {
                      onAdd(release, course);
                      setAdded(current => new Set(current).add(release.id));
                    }}
                  >
                    {t("Add")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )
      ) : null}
    </div>
  );
}
