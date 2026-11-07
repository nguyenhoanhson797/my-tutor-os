"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Download, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  Button,
  Dialog,
  EmptyState,
  Field,
  InlineAlert,
  PageHeader,
  SettingsRow,
  SettingsSection,
  Stack,
  Text,
} from "@/shared/ui";
import { Input, Switch } from "@/shared/ui/antd";

import { courseTitle, fetchAccessibleCourses, fetchEnrollmentSummaries, settle } from "../api";
import {
  correctFact,
  correctNote,
  createFact,
  deleteAllMemory,
  deleteFact,
  deleteNote,
  exportMemory,
  fetchMemory,
  fetchMemoryNotes,
  fetchMemoryPreferences,
  readLearningProfile,
  setPersonalization,
  setTutorLead,
  tutorLeadOf,
} from "./api";
import { describeEvidence, evidenceRefs } from "./evidence";
import { groupMemory } from "./groups";
import { MemoryItem } from "./MemoryItem";
import {
  TUTOR_LEADS,
  type AddableCategory,
  type MemoryFactView,
  type MemoryNoteView,
  type TutorLead,
} from "./types";

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready" };

const CONTROL_CLASS =
  "min-h-10 w-full rounded-control border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export function AgentMemoryPage() {
  const { t, i18n } = useTranslation();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [facts, setFacts] = useState<MemoryFactView[]>([]);
  const [notes, setNotes] = useState<MemoryNoteView[]>([]);
  const [personalization, setPersonalizationState] = useState(true);
  const [lead, setLead] = useState<TutorLead | null>(null);
  const [courseOf, setCourseOf] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"" | "switch" | "lead" | "add" | "export">("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteAllError, setDeleteAllError] = useState("");

  const [addText, setAddText] = useState("");
  const [addCategory, setAddCategory] = useState<AddableCategory>("profile");

  useEffect(() => {
    let active = true;
    void (async () => {
      const [memory, noteList, preferences, profile, enrollments, courses] = await Promise.all([
        settle(fetchMemory()),
        settle(fetchMemoryNotes()),
        settle(fetchMemoryPreferences()),
        settle(readLearningProfile()),
        settle(fetchEnrollmentSummaries()),
        settle(fetchAccessibleCourses()),
      ]);
      if (!active) return;
      if (!memory.ok || !noteList.ok || !preferences.ok) {
        setLoad({ status: "error" });
        return;
      }
      setFacts(memory.value);
      setNotes(noteList.value);
      setPersonalizationState(preferences.value.personalization);
      setLead(profile.ok ? tutorLeadOf(profile.value) : null);
      const titles: Record<string, string> = {};
      if (enrollments.ok && courses.ok) {
        for (const enrollment of enrollments.value.items) {
          const title = courseTitle(courses.value.items, enrollment.course_id);
          if (title) titles[enrollment.id] = title;
        }
      }
      setCourseOf(titles);
      setLoad({ status: "ready" });
    })();
    return () => {
      active = false;
    };
  }, [attempt]);

  const groups = useMemo(() => groupMemory(facts, notes), [facts, notes]);
  const total = facts.length + notes.length;

  const leadLabels: Record<TutorLead, string> = {
    lead_every_section: t("Lead me through every section"),
    kick_off_each_lesson: t("Kick off each lesson, then let me drive"),
    only_when_asked: t("Only when I ask"),
  };

  const evidenceOf = useCallback(
    (refs: unknown, locale: string) => describeEvidence(evidenceRefs(refs), t, locale),
    [t],
  );

  async function toggleSwitch(next: boolean) {
    setBusy("switch");
    setError("");
    setNotice("");
    try {
      const result = await setPersonalization(next);
      setPersonalizationState(result.personalization);
    } catch (cause) {
      setError(errorText(cause, t("This request could not be completed.")));
    } finally {
      setBusy("");
    }
  }

  async function chooseLead(value: string) {
    if (!TUTOR_LEADS.includes(value as TutorLead)) return;
    setBusy("lead");
    setError("");
    setNotice("");
    try {
      await setTutorLead(value as TutorLead);
      setLead(value as TutorLead);
    } catch (cause) {
      setError(errorText(cause, t("This request could not be completed.")));
    } finally {
      setBusy("");
    }
  }

  async function addFact() {
    const text = addText.trim();
    if (!text || busy) return;
    setBusy("add");
    setError("");
    setNotice("");
    try {
      const created = await createFact({ category: addCategory, text });
      setFacts(current => [created, ...current]);
      setAddText("");
    } catch (cause) {
      setError(errorText(cause, t("This request could not be completed.")));
    } finally {
      setBusy("");
    }
  }

  async function download() {
    setBusy("export");
    setError("");
    setNotice("");
    try {
      const data = await exportMemory();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "what-your-agent-knows.json";
      link.click();
      URL.revokeObjectURL(url);
      setNotice(t("Your export is ready. Store it privately."));
    } catch (cause) {
      setError(errorText(cause, t("This request could not be completed.")));
    } finally {
      setBusy("");
    }
  }

  async function removeEverything() {
    setDeletingAll(true);
    setDeleteAllError("");
    try {
      await deleteAllMemory();
      setFacts([]);
      setNotes([]);
      setConfirmAll(false);
      setNotice(t("Everything your agent knew about you was deleted."));
    } catch (cause) {
      setDeleteAllError(errorText(cause, t("This request could not be completed.")));
    } finally {
      setDeletingAll(false);
    }
  }

  function factItem(fact: MemoryFactView) {
    return (
      <MemoryItem
        key={fact.id}
        text={fact.text}
        source={fact.source}
        evidence={
          fact.source === "noticed" ? evidenceOf(fact.provenance?.evidence, i18n.language) : null
        }
        onSave={async text => {
          const updated = await correctFact(fact, text);
          setFacts(current => current.map(item => (item.id === updated.id ? updated : item)));
        }}
        onDelete={async () => {
          await deleteFact(fact.id);
          setFacts(current => current.filter(item => item.id !== fact.id));
        }}
      />
    );
  }

  function noteItem(note: MemoryNoteView) {
    return (
      <MemoryItem
        key={note.id}
        text={note.text}
        source={note.edited_by_user ? "user" : "noticed"}
        title={courseOf[note.enrollment_id]}
        evidence={note.edited_by_user ? null : evidenceOf(note.sources, i18n.language)}
        onSave={async text => {
          const updated = await correctNote(note, text);
          setNotes(current => current.map(item => (item.id === updated.id ? updated : item)));
        }}
        onDelete={async () => {
          await deleteNote(note.id);
          setNotes(current => current.filter(item => item.id !== note.id));
        }}
      />
    );
  }

  function list(items: ReactNode[]): ReactNode {
    return items.length ? (
      <ul className="grid gap-2">{items}</ul>
    ) : (
      <Text size="sm" tone="muted">
        {t("Nothing here yet.")}
      </Text>
    );
  }

  const header = (
    <PageHeader
      title={t("What your agent knows")}
      description={t(
        "This is what your agent uses to tailor your learning. Correct anything that is wrong, or delete it.",
      )}
    />
  );

  if (load.status === "loading") {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-6 lg:px-6">
        {header}
        <div role="status" aria-label={t("Loading…")} className="grid gap-3">
          <div aria-hidden="true" className="h-24 animate-pulse rounded-card bg-muted" />
          <div aria-hidden="true" className="h-24 animate-pulse rounded-card bg-muted" />
        </div>
      </main>
    );
  }

  if (load.status === "error") {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-6 lg:px-6">
        {header}
        <InlineAlert
          tone="danger"
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setLoad({ status: "loading" });
                setAttempt(value => value + 1);
              }}
            >
              {t("Try again")}
            </Button>
          }
        >
          {t("We couldn't load what your agent knows.")}
        </InlineAlert>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 lg:px-6">
      {header}
      <Stack gap={5}>
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
        {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}

        <SettingsSection title={t("Personalization")}>
          <SettingsRow
            title={t("Remember what helps me learn")}
            description={t(
              "When this is on, your agent saves what you tell it and what it notices, and uses it to tailor your lessons.",
            )}
            control={
              <Switch
                aria-label={t("Remember what helps me learn")}
                checked={personalization}
                loading={busy === "switch"}
                onChange={checked => void toggleSwitch(checked)}
              />
            }
          />
          {!personalization ? (
            <InlineAlert tone="info" className="mt-3">
              {t(
                "Personalization is off. Your agent is not saving or using anything about you. What is already stored stays until you delete it.",
              )}
            </InlineAlert>
          ) : null}
        </SettingsSection>

        {total === 0 ? (
          <EmptyState
            brand
            title={t("Your agent doesn't know anything about you yet")}
            description={t(
              "Tell it a little about yourself and it will tailor your lessons. Nothing is saved until you confirm it.",
            )}
            action={
              <Link
                href="/learn/today"
                className="text-sm font-semibold text-brand-text underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("Tell your agent about yourself")}
              </Link>
            }
          />
        ) : null}

        <SettingsSection
          title={t("About you")}
          description={t("Who you are and what you are working toward.")}
        >
          {list(groups.about.map(factItem))}
        </SettingsSection>

        <SettingsSection
          title={t("How you like to learn")}
          description={t("How you study, and how much your tutor leads.")}
        >
          <Stack gap={4}>
            <Field label={t("How much should your tutor lead?")}>
              <select
                className={CONTROL_CLASS}
                value={lead ?? ""}
                disabled={busy === "lead"}
                onChange={event => void chooseLead(event.target.value)}
              >
                {lead === null ? <option value="">{t("Not set yet")}</option> : null}
                {TUTOR_LEADS.map(level => (
                  <option key={level} value={level}>
                    {leadLabels[level]}
                  </option>
                ))}
              </select>
            </Field>
            {list(groups.learning.map(factItem))}
          </Stack>
        </SettingsSection>

        <SettingsSection
          title={t("Lately")}
          description={t("What your agent noticed from your recent studying.")}
        >
          {list([...groups.lately.notes.map(noteItem), ...groups.lately.facts.map(factItem)])}
        </SettingsSection>

        {personalization ? (
          <SettingsSection title={t("Add something")}>
            <form
              onSubmit={event => {
                event.preventDefault();
                void addFact();
              }}
            >
              <Stack gap={3}>
                <Field label={t("What should your agent know?")}>
                  <Input.TextArea
                    value={addText}
                    maxLength={2000}
                    autoSize={{ minRows: 2, maxRows: 6 }}
                    onChange={event => setAddText(event.target.value)}
                  />
                </Field>
                <Field label={t("Where does it belong?")}>
                  <select
                    className={CONTROL_CLASS}
                    value={addCategory}
                    onChange={event => setAddCategory(event.target.value as AddableCategory)}
                  >
                    <option value="profile">{t("About me")}</option>
                    <option value="scope">{t("What I am working toward")}</option>
                    <option value="preferences">{t("How I like to learn")}</option>
                  </select>
                </Field>
                <div>
                  <Button
                    type="submit"
                    loading={busy === "add"}
                    disabled={!addText.trim()}
                  >
                    {t("Add to what your agent knows")}
                  </Button>
                </div>
              </Stack>
            </form>
          </SettingsSection>
        ) : null}

        <SettingsSection
          title={t("Your data")}
          description={t(
            "Deleted items leave live storage right away. Backups expire within 30 days.",
          )}
        >
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={<Download size={16} aria-hidden="true" />}
              loading={busy === "export"}
              onClick={() => void download()}
            >
              {t("Export what your agent knows")}
            </Button>
            {total > 0 ? (
              <Button
                variant="danger"
                icon={<Trash2 size={16} aria-hidden="true" />}
                onClick={() => {
                  setDeleteAllError("");
                  setConfirmAll(true);
                }}
              >
                {t("Delete everything")}
              </Button>
            ) : null}
          </div>
        </SettingsSection>
      </Stack>

      <Dialog
        open={confirmAll}
        title={t("Delete everything your agent knows?")}
        description={t(
          "This removes every fact and note. Your personalization setting stays as it is. It cannot be undone.",
        )}
        size="sm"
        alert
        busy={deletingAll}
        closeLabel={t("Close")}
        onClose={() => setConfirmAll(false)}
        footer={
          <>
            <Button variant="secondary" disabled={deletingAll} onClick={() => setConfirmAll(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="danger" loading={deletingAll} onClick={() => void removeEverything()}>
              {t("Yes, delete everything")}
            </Button>
          </>
        }
      >
        {deleteAllError ? (
          <Text role="alert" size="sm" tone="danger">
            {deleteAllError}
          </Text>
        ) : null}
      </Dialog>
    </main>
  );
}
