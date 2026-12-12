import type { ChatActivityItem } from "@/shared/chat/activity";
import type { ChatNavigation, ChatRemembered } from "@/shared/chat/navigation";
import type { ChatProposal } from "@/shared/chat/proposal";
import type { ChatQuiz } from "@/shared/chat/quiz";

/** One agent question, rendered as a card. The learner's answer starts a new turn. */
export interface AskUserQuestion {
  text: string;
  /** Short answers offered as buttons; empty is a free-text question. */
  options: string[];
}

/** A conversation's own model choice. Absent means the conversation follows the saved default. */
export interface ConversationModelChoice {
  profile_id: string;
  model_id: string;
  reasoning_effort?: string | null;
}

/**
 * The saved tutor backend kind, from `GET /agent/settings`. `cli` means a saved own-account
 * CLI tool answers every turn before any conversation pin is read; `provider` is the provider
 * path (a saved provider profile, or the API provider), where a pin applies.
 */
export type SavedTutorBackendKind = "cli" | "provider";

/** One model the caller may use in the chat, from `GET /agent/models`. */
export interface ChatModelOption {
  profile_id: string;
  profile_name: string;
  model_id: string;
  model_name: string;
  model: string;
  provider: string;
  provider_label: string;
  /** Pinned to the top of the picker within its profile by the server's ordering. */
  favourite?: boolean;
  /** Only present on the saved default the server kept listed so the picker can label it. */
  hidden?: boolean;
  supported_reasoning_efforts: string[];
}

/** The caller's chat models and the default a new conversation follows, from `GET /agent/models`. */
export interface ChatModelsView {
  options: ChatModelOption[];
  default: { profile_id: string; model_id: string } | null;
  default_source: "saved" | "platform";
}

/**
 * One turn in the learner's thread. This is a leaf module: the hook, the
 * question parser and the quiz turns all need this shape, and keeping it here
 * stops those three importing each other in a cycle (the back-edges were
 * type-only, so they erased at compile time but dependency-cruiser could still
 * see them).
 */
export interface ChatMessage {
  key: string;
  role: "user" | "ai";
  content: string;
  /**
   * What the agent did for this turn - tools, reasoning, status lines - in the
   * order the task log published it. Rebuilt from the same events on a replay.
   */
  timeline?: ChatActivityItem[];
  /** Set for an `ask_user` event. The turn ends with the question. */
  question?: AskUserQuestion;
  /** The learner has answered, or a later message closed the card. */
  answered?: boolean;
  /** A change the agent staged this turn. Drawn under the answer; nothing is applied until it is accepted. */
  proposal?: ChatProposal;
  /** False while the turn runs: the proposal is stored with the task's result, so it cannot be decided yet. */
  proposalReady?: boolean;
  /** Courses or paths the agent offered a button to this turn (`app.open`). */
  navigations?: ChatNavigation[];
  /** Facts the learner's memory kept from this turn. */
  remembered?: ChatRemembered[];
  /** A quiz the agent presented this turn; the learner answers it on the card. */
  quiz?: ChatQuiz;
}
