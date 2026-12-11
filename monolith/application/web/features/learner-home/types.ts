import type { ConversationModelChoice } from "./chatTypes";
import type {
  AssessmentFeedback,
  AssessmentResponse,
  AssetView,
  LearnerBlock,
  PageResult,
} from "@/shared/contracts/platform";
import type { AccessibleCourse } from "@/shared/contracts/access";

/** GET /me/streak (Task 5.1). Dates are already bucketed in the learner's time zone. */
export interface StreakWeekDay {
  date: string;
  active: boolean;
}
export interface StreakView {
  current_days: number;
  longest_days: number;
  week: StreakWeekDay[];
}

/** GET /plans/today (Task 5.1). */
export interface PlanTodayItem {
  plan_id: string;
  lesson_id: string;
  title: string;
  date: string;
  minutes: number;
  kind: "lesson" | "review";
  status: string;
}

/** GET /enrollments/{id}: the pinned enrollment without dashboard summary fields. */
export interface EnrollmentView {
  id: string;
  release_id: string;
  course_id: string;
  learner_id: string;
  status: "active" | "completed" | string;
  resume_lesson_id: string | null;
  completed_lesson_ids: string[];
  progress_percent: number;
}

/** GET /enrollments?summary=true (Task 5.1 additions). */
export interface EnrollmentSummaryView extends EnrollmentView {
  current_lesson_id: string | null;
  current_lesson_title: string | null;
  module_title: string | null;
  percent: number;
  last_activity_at: string | null;
  counts: { modules: number; lessons: number; assessments: number };
}

/** GET /mastery/topics (Task 5.1). */
export interface MasteryTopicView {
  topic: string;
  level: "strong" | "developing" | "new";
  score: number | null;
}

/** GET /catalog/listings (public): only the fields the home cards use. */
export interface CatalogRatingView {
  release_id?: string;
  rating_avg: number | null;
  rating_count: number;
}

/** GET /goals with status and progress (Task 5.1). */
export interface GoalView {
  id: string;
  title: string;
  enrollment_id: string;
  target_date: string;
  priority: number;
  revision: number;
  status: "active" | "completed" | "overdue";
  progress: { done: number; total: number };
}

/** GET /recommendations (Task 5.1). */
export interface RecommendationView {
  kind: "course" | "lesson" | "review";
  ref: string;
  reason: string;
}

/** GET /notifications and POST /notifications/read (Task 5.1). */
export interface NotificationView {
  id: string;
  kind: string;
  title: string;
  body: string;
  /**
   * Older notifications carry a path string; newer ones carry a structured
   * `{ id, type }` reference. The list only links string paths, so an object
   * must not reach string methods.
   */
  ref: string | { id?: string; type?: string } | null;
  created_at: string;
  read: boolean;
}

export interface LearningProfileView {
  revision: number;
  availability: { date: string; minutes: number }[];
  preferences: Record<string, string>;
}

export interface PlanScheduleItem {
  lesson_id: string;
  title: string;
  date: string;
  minutes: number;
  kind: "lesson" | "review";
  status: "scheduled" | "snoozed" | "skipped";
  rationale: string;
}

export interface PlanSchedule {
  items: PlanScheduleItem[];
  assumptions: string[];
  unscheduled: { lesson_id: string; reason: string }[];
  rationale: string;
  personalization: boolean;
  availability?: { date: string; minutes: number }[];
}

export interface LearningPlanView {
  id: string;
  goal_id: string;
  revision: number;
  state: "proposed" | "accepted";
  schedule: PlanSchedule;
  /** ISO timestamp; the API returns every model column. */
  created_at?: string;
}

export interface LessonOutline {
  id: string;
  title: string;
  position: number;
  blocks: LearnerBlock[];
}

export interface ModuleOutline {
  id: string;
  title: string;
  position: number;
  lessons: LessonOutline[];
}

/** A course release with the learner projection of every lesson. */
export interface CourseReleaseView {
  id: string;
  course_id: string;
  title: string;
  description: string;
  release_number: number;
  content_hash: string;
  published_at: string;
  modules: ModuleOutline[];
}

export interface LessonReaderView {
  enrollment_id: string;
  release_id: string;
  lesson: LessonOutline;
  asset_refs: AssetView[];
  progress: {
    completed_block_ids: string[];
    resume_block_id?: string | null;
    practice_state?: Record<string, Record<string, "again" | "unsure" | "confident">>;
  };
  assessment_policy: { max_attempts: number; feedback: "immediate" | "after_completion" };
}

export interface AttemptView {
  id: string;
  block_id: string;
  attempt_number: number;
  score: number;
  max_score: number;
  passed: boolean;
  feedback: AssessmentFeedback;
}

export interface PrivateNoteView {
  enrollment_id: string;
  block_id: string;
  text: string;
  reflection: string;
  bookmarked: boolean;
  updated_at: string | null;
}

export interface ProgressView {
  completed_block_ids: string[];
  completed_lesson_ids: string[];
  progress_percent: number;
  resume_lesson_id: string | null;
  practice_state?: Record<string, Record<string, "again" | "unsure" | "confident">>;
}

export type PanelState<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: T };

export type LessonLink = {
  enrollmentId: string;
  lessonTitle: string;
  courseId: string;
  /** Release title, when the release carrying this lesson is known. */
  courseTitle?: string;
  moduleTitle?: string;
};
export type LessonIndex = Record<string, LessonLink>;

export type AssessmentResponses = Record<string, AssessmentResponse>;
export type Page<T> = PageResult<T>;
export type CourseCard = AccessibleCourse;

/** GET /agent/home/conversations: the learner's home threads, most recent activity first. */
export interface HomeConversationView {
  id: string;
  created_at: string;
  last_message_at: string | null;
  /** The first user message, cut to 80 characters; empty when there is none yet. */
  title: string;
  turns: number;
}

/** The question an `ask_user` turn asked, as a stored thread returns it. */
export interface TurnAskUserView {
  question: string;
  options: string[];
  /** True when a later turn followed the question, so its card cannot send a second answer. */
  closed?: boolean;
}

/** GET /agent/conversations/{id}: the latest turns of one thread, oldest first. */
export interface ConversationView {
  id: string;
  course_id: string | null;
  /** The model choice the newest turn ran with; null follows the saved default. */
  conversation_model?: ConversationModelChoice | null;
  messages: {
    role: string;
    content: string;
    /** A pending or accepted change the answer staged, in the `proposal` event's shape. */
    proposal?: Record<string, unknown>;
    /** Facts the memory kept from this answer. */
    remembered?: { category: string; text: string }[];
    /** Courses or paths the answer offered a button to. */
    navigations?: { kind: string; id: string; title: string }[];
    /** The question the turn asked, so a reload draws its card instead of an empty answer. */
    ask_user?: TurnAskUserView;
    /** The card the turn presented, in its stored wire shape; absent when it presented none. */
    quiz?: unknown;
    /** The grades the turn produced, in their stored wire shape; absent when it graded none. */
    quiz_results?: unknown[];
  }[];
}

/** GET /search: the learner's course and lesson matches (the catalog is not used here). */
export interface LearnerSearchView {
  courses: { id: string; title: string }[];
  lessons: {
    lesson_id: string;
    title: string;
    module_title: string;
    course_id: string;
    course_title: string;
  }[];
}

/** Which face a lesson opens in. */
export type LessonViewMode = "lesson" | "tutor";

/** GET and PUT /lesson-settings. */
export interface LessonSettingsView {
  view: LessonViewMode;
  lead: "lead_every_section" | "kick_off_each_lesson" | "only_when_asked";
}

/** One stored tutor turn of a lesson thread, as GET /agent/lesson-threads returns it. */
export interface LessonThreadTurnView {
  task_id: string;
  anchor_block_id: string | null;
  message: string;
  reply: string;
  remembered: { category: string; text: string }[];
  turn: "chat" | "adapt" | "start";
  created_at: string;
  /** The question the turn asked, so a reload of the lesson thread draws its card. */
  ask_user?: TurnAskUserView;
  /** The card the turn presented, in its stored wire shape; absent when it presented none. */
  quiz?: unknown;
  /** The grades the turn produced, in their stored wire shape; absent when it graded none. */
  quiz_results?: unknown[];
  /** The turn's timeline rows, reduced on the server from its event log; absent when it has none. */
  activity?: LessonActivityRowView[];
}

/** One timeline row of a stored turn, in the wire shape the server reduces it to. */
export type LessonActivityRowView =
  | {
      type: "tool";
      key: string;
      call_id: string;
      name: string;
      label: string;
      kind: string;
      args: string;
      status: "running" | "ok" | "failed";
      summary: string;
      duration_ms: number | null;
    }
  | { type: "thinking"; key: string; text: string }
  | { type: "status"; key: string; code: string; text: string };

export interface LessonThreadView {
  conversation_id: string;
  turns: LessonThreadTurnView[];
}
