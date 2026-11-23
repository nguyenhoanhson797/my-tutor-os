"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listCourses, listMyListings } from "@/features/studio/api";
import { Field } from "@/shared/ui";
import { Select } from "@/shared/ui/antd";

export interface IdOption { value: string; label: string }
export interface IdPickerState { status: "loading" | "ready" | "error"; options: IdOption[] }

/** Release ids from the creator's own listings: the same list the Studio course page uses. */
async function loadReleaseOptions(): Promise<IdOption[]> {
  const result = await listMyListings();
  const seen = new Set<string>();
  const options: IdOption[] = [];
  for (const listing of result.items) {
    const releaseId = listing.release_id;
    if (!releaseId || seen.has(releaseId)) continue;
    seen.add(releaseId);
    options.push({ value: releaseId, label: listing.title });
  }
  return options;
}

/** Course ids from the Studio course list, the same list the /create page loads. */
async function loadCourseOptions(): Promise<IdOption[]> {
  const result = await listCourses();
  return result.items.map(course => ({ value: course.id, label: course.title }));
}

function usePickerOptions(load: () => Promise<IdOption[]>, enabled: boolean): IdPickerState {
  const [state, setState] = useState<IdPickerState>({ status: "loading", options: [] });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    load()
      .then(options => { if (active) setState({ status: "ready", options }); })
      .catch(() => { if (active) setState({ status: "error", options: [] }); });
    return () => { active = false; };
  }, [load, enabled]);
  return state;
}

/** Listed releases of the signed-in creator. Pass `enabled` false to skip the fetch. */
export function useReleaseOptions(enabled = true): IdPickerState {
  return usePickerOptions(loadReleaseOptions, enabled);
}

/** Studio courses of the signed-in user. */
export function useCourseOptions(enabled = true): IdPickerState {
  return usePickerOptions(loadCourseOptions, enabled);
}

export interface IdSelectProps {
  kind: "release" | "course";
  label: string;
  value: string;
  onChange: (value: string) => void;
  picker: IdPickerState;
  className?: string;
}

/**
 * A picker that stores the id and shows the title. Loading and failure are inline:
 * the Select is disabled and the parent must also disable its submit control unless
 * `picker.status === "ready"` and a value is chosen.
 */
export function IdSelect({ kind, label, value, onChange, picker, className }: IdSelectProps) {
  const { t } = useTranslation();
  const copy = kind === "release"
    ? {
        placeholder: t("Choose a release"),
        loading: t("Loading your releases…"),
        error: t("Your releases could not be loaded."),
        empty: t("You have no listed releases yet."),
      }
    : {
        placeholder: t("Choose a course"),
        loading: t("Loading your courses…"),
        error: t("Your courses could not be loaded."),
        empty: t("You have no courses yet."),
      };
  const empty = picker.status === "ready" && picker.options.length === 0;
  return (
    <Field
      label={label}
      className={className}
      hint={picker.status === "loading" ? copy.loading : empty ? copy.empty : undefined}
      error={picker.status === "error" ? copy.error : undefined}
    >
      <Select
        value={value || undefined}
        onChange={(next: string) => onChange(next)}
        options={picker.options}
        placeholder={copy.placeholder}
        loading={picker.status === "loading"}
        disabled={picker.status !== "ready" || empty}
        className="w-full"
      />
    </Field>
  );
}
