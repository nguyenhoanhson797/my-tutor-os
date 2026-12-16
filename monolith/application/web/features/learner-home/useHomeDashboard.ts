"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { AccessibleCourse } from "@/shared/contracts/access";

import {
  buildLessonIndex,
  fetchAccessibleCourses,
  fetchAgentStatus,
  fetchCatalogRatings,
  fetchEnrollmentSummaries,
  fetchGoals,
  fetchLearningProfile,
  fetchMasteryTopics,
  fetchRecommendations,
  fetchRelease,
  fetchStreak,
  fetchTodayPlan,
  settle,
} from "./api";
import type { ConversationModelChoice } from "./chatTypes";
import { buildSuggestedRows, type TodayRowModel } from "./dashboard-model";
import { fetchTodayAggregate, type TodayAggregateView } from "./todayAggregate";
import { timeZoneOf } from "./time";
import type {
  EnrollmentSummaryView,
  GoalView,
  LearningProfileView,
  LessonIndex,
  MasteryTopicView,
  PanelState,
  PlanTodayItem,
  RecommendationView,
  StreakView,
} from "./types";

export interface HomeDashboard {
  streak: PanelState<StreakView>;
  plan: PanelState<PlanTodayItem[]>;
  enrollments: PanelState<EnrollmentSummaryView[]>;
  mastery: PanelState<MasteryTopicView[]>;
  goals: PanelState<GoalView[]>;
  recommendations: PanelState<RecommendationView[]>;
  courses: AccessibleCourse[] | null;
  lessonIndex: LessonIndex;
  suggestedRows: TodayRowModel[];
  ratings: Record<string, { avg: number | null; count: number }>;
  agentAvailable: boolean | null;
  zone?: string;
  firstRun: boolean;
  refresh: () => void;
}

function ready<T>(value: T): PanelState<T> {
  return { status: "ready", data: value };
}

export function useHomeDashboard(
  conversationModel?: ConversationModelChoice | null,
): HomeDashboard {
  const [streak, setStreak] = useState<PanelState<StreakView>>({ status: "loading" });
  const [plan, setPlan] = useState<PanelState<PlanTodayItem[]>>({ status: "loading" });
  const [enrollments, setEnrollments] = useState<PanelState<EnrollmentSummaryView[]>>({
    status: "loading",
  });
  const [mastery, setMastery] = useState<PanelState<MasteryTopicView[]>>({ status: "loading" });
  const [goals, setGoals] = useState<PanelState<GoalView[]>>({ status: "loading" });
  const [recommendations, setRecommendations] = useState<PanelState<RecommendationView[]>>({
    status: "loading",
  });
  const [courses, setCourses] = useState<AccessibleCourse[] | null>(null);
  const [profile, setProfile] = useState<LearningProfileView | null>(null);
  const [lessonIndex, setLessonIndex] = useState<LessonIndex>({});
  const [suggestedRows, setSuggestedRows] = useState<TodayRowModel[]>([]);
  const [ratings, setRatings] = useState<Record<string, { avg: number | null; count: number }>>({});
  const [agentAvailable, setAgentAvailable] = useState<boolean | null>(null);
  const [planVersion, setPlanVersion] = useState(0);

  // The nine panel reads plus one release read per enrolled course used to
  // be 9+n requests on every mount. The Today aggregate (see todayAggregate)
  // answers them all in one read, releases resolved server-side; a null
  // panel keeps the exact error/empty semantics its individual read had.
  // Until the backend route exists — or on any aggregate failure — the
  // individual reads below remain the fallback, unchanged.
  const applyAggregate = useCallback((aggregate: TodayAggregateView) => {
    setStreak(aggregate.streak ? ready(aggregate.streak) : { status: "error" });
    setPlan(aggregate.plan ? ready(aggregate.plan) : { status: "error" });
    setMastery(aggregate.mastery ? ready(aggregate.mastery) : { status: "error" });
    setGoals(aggregate.goals ? ready(aggregate.goals.items) : { status: "error" });
    setRecommendations(
      aggregate.recommendations ? ready(aggregate.recommendations) : { status: "error" },
    );
    setCourses(aggregate.courses ? aggregate.courses.items : null);
    setProfile(aggregate.profile ?? null);
    if (aggregate.ratings) {
      const next: Record<string, { avg: number | null; count: number }> = {};
      for (const item of aggregate.ratings.items) {
        if (item.release_id) {
          next[item.release_id] = { avg: item.rating_avg, count: item.rating_count };
        }
      }
      setRatings(next);
    }
    if (!aggregate.enrollments) {
      setEnrollments({ status: "error" });
      return;
    }
    const items = aggregate.enrollments.items;
    setEnrollments(ready(items));
    const releases = Object.entries(aggregate.releases ?? {}).map(([releaseId, release]) => ({
      releaseId,
      release,
    }));
    setLessonIndex(buildLessonIndex(items, releases));
    setSuggestedRows(buildSuggestedRows(items, releases));
  }, []);

  const loadIndividually = useCallback(
    (isActive: () => boolean) => {
    void settle(fetchStreak()).then(result =>
      isActive() ? setStreak(result.ok ? ready(result.value) : { status: "error" }) : undefined,
    );
    void settle(fetchTodayPlan(planVersion > 0)).then(result =>
      isActive() ? setPlan(result.ok ? ready(result.value) : { status: "error" }) : undefined,
    );
    void settle(fetchMasteryTopics()).then(result =>
      isActive() ? setMastery(result.ok ? ready(result.value) : { status: "error" }) : undefined,
    );
    void settle(fetchGoals()).then(result =>
      isActive()
        ? setGoals(result.ok ? ready(result.value.items) : { status: "error" })
        : undefined,
    );
    void settle(fetchRecommendations()).then(result =>
      isActive()
        ? setRecommendations(result.ok ? ready(result.value) : { status: "error" })
        : undefined,
    );
    void settle(fetchAccessibleCourses()).then(result => {
      if (isActive()) setCourses(result.ok ? result.value.items : null);
    });
    void settle(fetchLearningProfile()).then(result => {
      if (isActive()) setProfile(result.ok ? result.value : null);
    });
    void settle(fetchCatalogRatings()).then(result => {
      if (!isActive() || !result.ok) return;
      const next: Record<string, { avg: number | null; count: number }> = {};
      for (const item of result.value.items) {
        if (item.release_id) {
          next[item.release_id] = { avg: item.rating_avg, count: item.rating_count };
        }
      }
      setRatings(next);
    });
    void settle(fetchEnrollmentSummaries()).then(async result => {
      if (!isActive()) return;
      if (!result.ok) {
        setEnrollments({ status: "error" });
        return;
      }
      const items = result.value.items;
      setEnrollments(ready(items));
      const releases = await Promise.all(
        [...new Set(items.map(item => item.release_id))].map(async releaseId => {
          const release = await settle(fetchRelease(releaseId));
          return { releaseId, release: release.ok ? release.value : null };
        }),
      );
      if (isActive()) {
        setLessonIndex(buildLessonIndex(items, releases));
        setSuggestedRows(buildSuggestedRows(items, releases));
      }
    });
    },
    [planVersion],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      const aggregate = await settle(fetchTodayAggregate());
      if (!active) return;
      if (aggregate.ok) {
        applyAggregate(aggregate.value);
        return;
      }
      loadIndividually(() => active);
    })();
    return () => {
      active = false;
    };
  }, [planVersion, applyAggregate, loadIndividually]);

  // The composer face is decided by this one read, so it follows the conversation's pin:
  // a pinned model asks status for that profile, and no pin asks as before. A cold provider
  // probe answers "pending" for a moment; re-check instead of latching the offline face,
  // and a real refusal still lands on `available: false`. The previous answer stays on
  // screen while a re-check runs, so picking a model never flashes the skeleton.
  const pinProfileId = conversationModel?.profile_id;
  const pinModelId = conversationModel?.model_id;
  useEffect(() => {
    let active = true;
    let agentTimer: ReturnType<typeof setTimeout> | null = null;
    const pin =
      pinProfileId && pinModelId ? { profile_id: pinProfileId, model_id: pinModelId } : null;
    const loadAgent = (attempt = 0) => {
      void settle(fetchAgentStatus(attempt > 0, pin)).then(result => {
        if (!active) return;
        const pending =
          result.ok && !result.value.available && result.value.reason === "probe_pending";
        if (pending && attempt < 5) {
          agentTimer = setTimeout(() => loadAgent(attempt + 1), 1500);
          return;
        }
        setAgentAvailable(result.ok ? result.value.available : false);
      });
    };
    loadAgent();
    return () => {
      active = false;
      if (agentTimer) clearTimeout(agentTimer);
    };
  }, [planVersion, pinProfileId, pinModelId]);

  const zone = useMemo(() => timeZoneOf(profile), [profile]);
  const refresh = useCallback(() => setPlanVersion(value => value + 1), []);
  // A brand-new learner got five empty panels at once. One honest start card
  // replaces the whole grid until there is something to show.
  const firstRun =
    enrollments.status === "ready" &&
    enrollments.data.length === 0 &&
    plan.status === "ready" &&
    plan.data.length === 0 &&
    goals.status === "ready" &&
    goals.data.length === 0 &&
    streak.status === "ready" &&
    mastery.status === "ready" &&
    recommendations.status === "ready";

  return {
    streak,
    plan,
    enrollments,
    mastery,
    goals,
    recommendations,
    courses,
    lessonIndex,
    suggestedRows,
    ratings,
    agentAvailable,
    zone,
    firstRun,
    refresh,
  };
}
