"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/shared/api/platform";
import type { AssessmentResponse } from "@/shared/contracts/platform";
import type { LessonOutlineModule } from "@/shared/ui";
import { fetchAgentStatus, fetchRelease, settle } from "@/features/learner-home/api";
import { newId } from "@/features/learner-home/ids";
import { beginLessonBootstrap } from "@/features/learner-home/lessonBootstrap";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import type {
  AttemptView,
  CourseReleaseView,
  EnrollmentView,
  LessonReaderView,
  PanelState,
  PrivateNoteView,
  ProgressView,
} from "@/features/learner-home/types";

export type PracticeState = Record<string, Record<string, "again" | "unsure" | "confident">>;

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

/**
 * Everything the lesson knows, in one place.
 *
 * Both experiences — the lesson page with its tutor dock and (later) the tutor
 * transcript — read this single store, so an answer given on one surface is
 * answered on the other and switching views never refetches or resets.
 */
export function useLessonSession(enrollmentId: string, lessonId: string) {
  const { t } = useTranslation();
  const [enrollment, setEnrollment] = useState<PanelState<EnrollmentView>>({ status: "loading" });
  const [release, setRelease] = useState<PanelState<CourseReleaseView>>({ status: "loading" });
  const [reader, setReader] = useState<PanelState<LessonReaderView>>({ status: "loading" });
  const [attempts, setAttempts] = useState<Record<string, AttemptView>>({});
  const [responses, setResponses] = useState<Record<string, AssessmentResponse>>({});
  const [progress, setProgress] = useState<ProgressView | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [selectedBlock, setSelectedBlock] = useState("");
  const [notes, setNotes] = useState<Record<string, PrivateNoteView>>({});
  const [noteFailures, setNoteFailures] = useState<Record<string, true>>({});
  const [draft, setDraft] = useState<{ blockId: string; note: PrivateNoteView } | null>(null);
  const [agentAvailable, setAgentAvailable] = useState<boolean | null>(null);
  // The block the learner is actually reading. It anchors the tutor's context and
  // the resume point, and lives here so both experiences share one answer.
  const [visibleBlockId, setVisibleBlockId] = useState("");

  // The tutor thread listens for the end of a turn here, so the transport stays one hook.
  const turnSettled = useRef<((result: { ok: boolean }) => void) | null>(null);
  const onTurnSettled = useCallback((handler: ((result: { ok: boolean }) => void) | null) => {
    turnSettled.current = handler;
  }, []);

  const chat = useLearnerChat({
    enrollmentId,
    lessonId,
    blockId: visibleBlockId || null,
    onSettled: result => turnSettled.current?.(result),
  });

  // The lesson's reads. The aggregate owns the enrollment, release, reader, attempts and
  // notes (item 472 slice 2): first content costs 3 requests (the shell's opening read,
  // this one, and the tutor's availability). A server without the aggregate (404) or a
  // body that is not the contract falls back to the individual reads below, unchanged.
  //
  // The read starts on the first effect that asks for it (the session, or the note effect)
  // and is shared for the life of this lesson, so the page issues one request.
  const pageRead = useRef<{
    key: string;
    promise: ReturnType<typeof beginLessonBootstrap>;
  } | null>(null);
  const readPage = useCallback(() => {
    const key = `${enrollmentId}/${lessonId}`;
    if (!pageRead.current || pageRead.current.key !== key) {
      pageRead.current = { key, promise: beginLessonBootstrap(enrollmentId, lessonId) };
    }
    return pageRead.current.promise;
  }, [enrollmentId, lessonId]);

  useEffect(() => {
    let active = true;
    // Keep the newest attempt per block; the aggregate and the fallback share this.
    const latestByBlock = (items: AttemptView[]) => {
      const latest: Record<string, AttemptView> = {};
      for (const item of items) {
        if (!latest[item.block_id] || latest[item.block_id].attempt_number < item.attempt_number) {
          latest[item.block_id] = item;
        }
      }
      return latest;
    };
    // One lesson-wide attempts read covers every quiz block; with no quiz blocks there is
    // nothing to read. The aggregate answers it normally, and this is the read for a server
    // without the aggregate or one whose attempts domain failed (attempts: null).
    const readAttempts = async (lessonBlocks: { type: string }[]) => {
      const quizCount = lessonBlocks.filter(block => block.type.startsWith("quiz.")).length;
      if (quizCount === 0) return;
      const history = await settle(
        platformFetch<{ items: AttemptView[] }>(
          `/enrollments/${encodeURIComponent(enrollmentId)}/attempts?lesson_id=${encodeURIComponent(lessonId)}&limit=100`,
        ),
      );
      if (!active) return;
      if (history.ok) {
        // Merge: an attempt submitted while this history was in flight must win.
        setAttempts(previous => ({ ...latestByBlock(history.value.items), ...previous }));
      }
    };

    void (async () => {
      const bootstrap = await readPage();
      if (!active) return;
      if (bootstrap.ok) {
        const view = bootstrap.value;
        const lesson = view.lesson;
        setEnrollment(
          view.enrollment ? { status: "ready", data: view.enrollment } : { status: "error" },
        );
        setRelease(view.release ? { status: "ready", data: view.release } : { status: "error" });
        setReader(lesson ? { status: "ready", data: lesson } : { status: "error" });
        if (lesson) {
          // Anchor the tutor to the first block until the reader scrolls.
          setVisibleBlockId(previous => previous || lesson.lesson.blocks[0]?.id || "");
          const carriedAttempts = view.attempts;
          if (carriedAttempts) {
            // Merge: an attempt submitted while this read was in flight must win.
            setAttempts(previous => ({ ...latestByBlock(carriedAttempts.items), ...previous }));
          } else {
            // The attempts domain failed server-side; it is a null key, read on its own.
            await readAttempts(lesson.lesson.blocks);
          }
          // Every block of the lesson is settled by the aggregate: its note record when it
          // has one, an empty note otherwise, exactly as each block's note read answered.
          // A note written while this read was in flight (already in `previous`) wins.
          // A null notes key (that domain failed) seeds nothing; the note effect below
          // reads each target on its own, as on the fallback path.
          const carried = view.notes;
          if (carried) {
            setNotes(previous => {
              const next = { ...previous };
              for (const block of lesson.lesson.blocks) {
                if (block.id in next) continue;
                next[block.id] = carried[block.id] ?? {
                  enrollment_id: enrollmentId,
                  block_id: block.id,
                  text: "",
                  reflection: "",
                  bookmarked: false,
                  updated_at: null,
                };
              }
              return next;
            });
          }
        }
        return;
      }

      const base = await settle(
        platformFetch<EnrollmentView>(`/enrollments/${encodeURIComponent(enrollmentId)}`),
      );
      if (!active) return;
      if (!base.ok) {
        setEnrollment({ status: "error" });
        setRelease({ status: "error" });
        setReader({ status: "error" });
        return;
      }
      setEnrollment({ status: "ready", data: base.value });
      const [content, lesson] = await Promise.all([
        settle(fetchRelease(base.value.release_id)),
        settle(
          platformFetch<LessonReaderView>(
            `/enrollments/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lessonId)}`,
          ),
        ),
      ]);
      if (!active) return;
      setRelease(content.ok ? { status: "ready", data: content.value } : { status: "error" });
      setReader(lesson.ok ? { status: "ready", data: lesson.value } : { status: "error" });
      if (lesson.ok) {
        // Anchor the tutor to the first block until the reader scrolls.
        setVisibleBlockId(previous => previous || lesson.value.lesson.blocks[0]?.id || "");
        await readAttempts(lesson.value.lesson.blocks);
      }
    })();
    void settle(fetchAgentStatus()).then(result => {
      if (active) setAgentAvailable(result.ok ? result.value.available : false);
    });
    return () => {
      active = false;
    };
  }, [enrollmentId, lessonId, readPage]);

  // A note belongs to one block. Two surfaces read it: the inline note card asks
  // for the block it opened, and the Guided rail asks for the block in view, so
  // the rail follows the reader without a picker of its own.
  const noteTargets = useMemo(
    () => [...new Set([selectedBlock, visibleBlockId].filter(Boolean))],
    [selectedBlock, visibleBlockId],
  );

  useEffect(() => {
    let active = true;
    // When the aggregate answered with notes, every block's note (record or empty) is
    // settled by the session's read: no per-block note reads. Otherwise (a server without
    // the aggregate, or one whose notes domain failed and answered null) each target is
    // read once, as before.
    void (async () => {
      const bootstrap = await readPage();
      if (!active) return;
      if (bootstrap.ok && bootstrap.value.notes !== null) return;
      const missing = noteTargets.filter(blockId => !notes[blockId] && !noteFailures[blockId]);
      if (!missing.length) return;
      for (const blockId of missing) {
        void settle(
          platformFetch<PrivateNoteView>(
            `/enrollments/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(blockId)}`,
          ),
        ).then(result => {
          if (!active) return;
          if (result.ok) setNotes(previous => ({ ...previous, [blockId]: result.value }));
          else setNoteFailures(previous => ({ ...previous, [blockId]: true }));
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [noteTargets, enrollmentId, lessonId, notes, noteFailures, readPage]);

  /** One block's note, its draft if the learner is typing, and its load state. */
  const noteFor = useCallback(
    (blockId: string) => {
      const fetched = blockId ? (notes[blockId] ?? null) : null;
      return {
        note: draft && draft.blockId === blockId ? draft.note : fetched,
        noteLoading: !!blockId && !fetched && !noteFailures[blockId],
        noteFailed: !!blockId && !!noteFailures[blockId],
      };
    },
    [notes, draft, noteFailures],
  );

  const data = reader.status === "ready" ? reader.data : null;
  const completedIds = useMemo(
    () => progress?.completed_block_ids ?? data?.progress.completed_block_ids ?? [],
    [progress, data],
  );
  const practiceState: PracticeState = useMemo(
    () =>
      (progress?.practice_state as PracticeState | undefined) ??
      (data?.progress.practice_state as PracticeState | undefined) ??
      {},
    [progress, data],
  );
  const blocks = useMemo(() => data?.lesson.blocks ?? [], [data]);
  const quizBlocks = useMemo(
    () => blocks.filter(block => block.type.startsWith("quiz.")),
    [blocks],
  );
  const total = blocks.length;
  const done = completedIds.length;
  const assetRefs = useMemo(
    () => Object.fromEntries((data?.asset_refs ?? []).map(asset => [asset.id, asset])),
    [data],
  );

  const flatLessons = useMemo(
    () =>
      release.status === "ready"
        ? release.data.modules.flatMap(module =>
            module.lessons.map(lesson => ({ ...lesson, moduleTitle: module.title })),
          )
        : [],
    [release],
  );
  const currentIndex = flatLessons.findIndex(lesson => lesson.id === lessonId);
  const moduleTitle = flatLessons[currentIndex]?.moduleTitle;
  // "Lesson 3 of 7": the position among the course's lessons in reading order,
  // read from the same flattened list previous/next already use.
  const lessonNumber = currentIndex >= 0 ? currentIndex + 1 : 0;
  const lessonTotal = flatLessons.length;
  // Which lessons the learner has finished and where they left off. Both come
  // from the enrollment the session already holds; "upcoming" is derived here,
  // so the payload and the requests stay exactly as they were.
  const completedLessonIds = useMemo(
    () => new Set(enrollment.status === "ready" ? enrollment.data.completed_lesson_ids : []),
    [enrollment],
  );
  const resumeLessonId =
    enrollment.status === "ready" ? enrollment.data.resume_lesson_id : null;
  // The lesson the learner is in is the one on screen; the enrollment's resume
  // pointer is the fallback when this route's lesson is not in the release.
  const openLessonId = currentIndex >= 0 ? lessonId : resumeLessonId;
  const outlineModules = useMemo<LessonOutlineModule[]>(
    () =>
      release.status === "ready"
        ? release.data.modules.map(module => ({
            id: module.id,
            title: module.title,
            lessons: module.lessons.map(lesson => ({
              id: lesson.id,
              title: lesson.title,
              assessment:
                lesson.blocks.length > 0 &&
                lesson.blocks.every(block => block.type.startsWith("quiz.")),
              // A finished lesson keeps saying so even when it is re-opened;
              // the open row is already marked aria-current by the outline, so
              // the state tag adds the fact the row cannot show on its own.
              state: completedLessonIds.has(lesson.id)
                ? "completed"
                : lesson.id === openLessonId
                  ? "current"
                  : "upcoming",
            })),
          }))
        : [],
    [release, completedLessonIds, openLessonId],
  );

  const blockTypeLabel = useCallback(
    (type: string): string => {
      const labels: Record<string, string> = {
        heading: t("Heading"),
        rich_text: t("Text"),
        callout: t("Callout"),
        divider: t("Divider"),
        quote: t("Quote"),
        image: t("Image"),
        file_embed: t("File"),
        video: t("Video"),
        code: t("Code"),
        diagram: t("Diagram"),
        "quiz.single_choice": t("Single choice question"),
        "quiz.multiple_choice": t("Multiple choice question"),
        "quiz.true_false": t("True or false question"),
        "quiz.fill_blank": t("Fill in the blank question"),
        flashcards: t("Flashcards"),
        reflection: t("Reflection"),
      };
      return labels[type] ?? t("Content");
    },
    [t],
  );

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await work();
    } catch (cause) {
      setActionError(errorMessage(cause, t("The request could not be completed.")));
    } finally {
      setBusy(false);
    }
  }

  async function updateProgress(ids: string[], resumeBlock?: string, practice?: PracticeState) {
    const body = {
      lesson_id: lessonId,
      completed_block_ids: [...new Set(ids)],
      ...(resumeBlock ? { resume_block_id: resumeBlock } : {}),
      ...(practice ? { practice_state: practice } : {}),
    };
    const result = await platformFetch<ProgressView>(
      `/enrollments/${encodeURIComponent(enrollmentId)}/progress`,
      { method: "PUT", body, idempotencyKey: newId() },
    );
    if (Array.isArray(result?.completed_block_ids)) setProgress(result);
    setReader(previous =>
      previous.status === "ready" && Array.isArray(result?.completed_block_ids)
        ? {
            status: "ready",
            data: {
              ...previous.data,
              progress: {
                ...previous.data.progress,
                completed_block_ids: result.completed_block_ids,
                resume_block_id: resumeBlock ?? previous.data.progress.resume_block_id,
                practice_state: result.practice_state ?? previous.data.progress.practice_state,
              },
            },
          }
        : previous,
    );
  }

  function answer(blockId: string, response: AssessmentResponse) {
    setResponses(previous => ({ ...previous, [blockId]: response }));
  }

  /** Submits the answer for a question. Resolves the graded attempt, or nothing when it failed. */
  async function submitAttempt(blockId: string): Promise<AttemptView | undefined> {
    const response = responses[blockId];
    if (!response) return undefined;
    let graded: AttemptView | undefined;
    await run(async () => {
      const result = await platformFetch<AttemptView>(
        `/enrollments/${encodeURIComponent(enrollmentId)}/attempts`,
        {
          method: "POST",
          body: { lesson_id: lessonId, block_id: blockId, response },
          idempotencyKey: newId(),
        },
      );
      setAttempts(previous => ({ ...previous, [blockId]: result }));
      setNotice(t("Assessment submitted."));
      graded = result;
      if (result.passed) {
        try {
          await updateProgress([...completedIds, blockId], blockId);
        } catch {
          /* The attempt is saved; progress can be retried from the lesson footer. */
        }
      }
    });
    return graded;
  }

  async function rate(blockId: string, cardId: string, confidence: "again" | "unsure" | "confident") {
    await run(async () => {
      const next = {
        ...practiceState,
        [blockId]: { ...(practiceState[blockId] ?? {}), [cardId]: confidence },
      };
      await updateProgress(
        completedIds.includes(blockId) ? completedIds : [...completedIds, blockId],
        undefined,
        next,
      );
      setNotice(t("Flashcard confidence saved."));
    });
  }

  /** Saves the edited note for one block, whichever surface is showing it. */
  async function saveNoteFor(
    blockId: string,
    text: string,
    reflection: string,
    bookmarked: boolean,
  ) {
    if (!blockId) return;
    const saved = await platformFetch<PrivateNoteView>(
      `/enrollments/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(blockId)}`,
      { method: "PUT", body: { text, reflection, bookmarked } },
    );
    setNotes(previous => ({ ...previous, [blockId]: saved }));
    setDraft(current => (current && current.blockId === blockId ? null : current));
    setNotice(t("Private note saved."));
  }

  /**
   * Writes into the note that belongs to a block. Used by reflections and by the
   * tutor dock's "Save to notes": both merge into whatever the learner already
   * wrote instead of replacing it.
   */
  async function appendToNote(blockId: string, text: string, options: { complete?: boolean } = {}) {
    const current = await settle(
      platformFetch<PrivateNoteView>(
        `/enrollments/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(blockId)}`,
      ),
    );
    // A block the learner never wrote about has no note yet. That is not a failure,
    // it only means there is nothing to merge into.
    const base: PrivateNoteView = current.ok
      ? current.value
      : {
          enrollment_id: enrollmentId,
          block_id: blockId,
          text: "",
          reflection: "",
          bookmarked: false,
          updated_at: null,
        };
    const nextText = base.text.trim() ? `${base.text.trim()}\n\n${text}` : text;
    const saved = await platformFetch<PrivateNoteView>(
      `/enrollments/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(blockId)}`,
      {
        method: "PUT",
        body: { text: nextText, reflection: base.reflection, bookmarked: base.bookmarked },
      },
    );
    setNotes(previous => ({ ...previous, [blockId]: saved }));
    setDraft(current => (current && current.blockId === blockId ? null : current));
    if (options.complete && !completedIds.includes(blockId)) {
      await updateProgress([...completedIds, blockId], blockId);
    }
  }

  async function saveReflection(blockId: string, reflection: string) {
    await run(async () => {
      const current = await platformFetch<PrivateNoteView>(
        `/enrollments/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(blockId)}`,
      );
      const saved = await platformFetch<PrivateNoteView>(
        `/enrollments/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(blockId)}`,
        {
          method: "PUT",
          body: { text: current.text, reflection, bookmarked: current.bookmarked },
        },
      );
      setNotes(previous => ({ ...previous, [blockId]: saved }));
      setDraft(current => (current && current.blockId === blockId ? null : current));
      if (!completedIds.includes(blockId)) {
        await updateProgress([...completedIds, blockId], blockId);
      }
      setNotice(t("Private reflection saved."));
    });
  }

  /** Saves the tutor's answer as a note entry on the block it was asked about. */
  async function saveTutorNote(blockId: string, text: string) {
    await run(async () => {
      await appendToNote(blockId, text);
      setNotice(t("Saved to your notes."));
    });
  }

  /**
   * The tutor thread stepped to a block: every block up to it that needs only viewing counts as
   * read, and the lesson resumes there. Questions still need a passing attempt, as in `markRead`.
   */
  async function advanceTo(blockId: string) {
    const index = blocks.findIndex(block => block.id === blockId);
    if (index < 0) return;
    const viewed = blocks
      .slice(0, index + 1)
      .filter(block => !block.type.startsWith("quiz."))
      .map(block => block.id);
    await run(async () => {
      await updateProgress([...completedIds, ...viewed], blockId);
    });
  }

  async function markRead() {
    await run(async () => {
      // Quiz blocks still need a passing attempt. Every other block's completion
      // policy is satisfied by viewing, rating or reflecting.
      const viewOnly = blocks
        .filter(block => !block.type.startsWith("quiz."))
        .map(block => block.id);
      await updateProgress([...completedIds, ...viewOnly], blocks[blocks.length - 1]?.id);
      setNotice(t("Progress saved."));
    });
  }

  return {
    enrollmentId,
    lessonId,
    enrollment,
    release,
    reader,
    status:
      enrollment.status === "loading" || release.status === "loading" || reader.status === "loading"
        ? ("loading" as const)
        : enrollment.status === "error" || release.status === "error" || reader.status === "error" || !data
          ? ("error" as const)
          : ("ready" as const),
    data,
    blocks,
    quizBlocks,
    total,
    done,
    completedIds,
    practiceState,
    assetRefs,
    attempts,
    responses,
    notes,
    draft,
    selectedBlock,
    noteFor,
    flatLessons,
    outlineModules,
    currentIndex,
    moduleTitle,
    lessonNumber,
    lessonTotal,
    busy,
    notice,
    actionError,
    agentAvailable,
    visibleBlockId,
    chat,
    run,
    answer,
    submitAttempt,
    rate,
    saveNoteFor,
    saveReflection,
    saveTutorNote,
    markRead,
    advanceTo,
    onTurnSettled,
    selectBlock: setSelectedBlock,
    editDraft: setDraft,
    setVisibleBlock: setVisibleBlockId,
    blockTypeLabel,
  };
}

export type LessonSession = ReturnType<typeof useLessonSession>;

const LessonSessionContext = createContext<LessonSession | null>(null);

export function LessonSessionProvider({
  enrollmentId,
  lessonId,
  children,
}: {
  enrollmentId: string;
  lessonId: string;
  children: React.ReactNode;
}) {
  const session = useLessonSession(enrollmentId, lessonId);
  return <LessonSessionContext.Provider value={session}>{children}</LessonSessionContext.Provider>;
}

export function useLesson(): LessonSession {
  const session = useContext(LessonSessionContext);
  if (!session) throw new Error("useLesson must be used inside a LessonSessionProvider");
  return session;
}
