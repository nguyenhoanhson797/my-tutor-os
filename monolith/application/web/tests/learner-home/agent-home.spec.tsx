import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { AgentHomePage } from "@/features/learner-home/AgentHomePage";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

const search = new URLSearchParams();
const { router } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => search,
  useRouter: () => router,
  usePathname: () => "/learn/today",
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({
    session: {
      user: { id: "u1", email: "alex@example.com", display_name: "Alex", email_verified: true },
      tenant: { id: "t1", name: "Workspace", kind: "personal" },
      memberships: [],
      csrf_token: "csrf",
    },
    loading: false,
    error: null,
    errorStatus: null,
    refresh: async () => ({}),
    accept: () => undefined,
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const release = {
  id: "r1",
  course_id: "c1",
  title: "Fullstack Engineering",
  description: "",
  release_number: 2,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Frontend Engineering",
      position: 1,
      lessons: [
        { id: "l1", title: "React Components", position: 1, blocks: [] },
        { id: "l2", title: "State Management", position: 2, blocks: [] },
      ],
    },
  ],
};

const enrollment = {
  id: "e1",
  release_id: "r1",
  course_id: "c1",
  learner_id: "u1",
  status: "active",
  resume_lesson_id: "l1",
  completed_lesson_ids: [],
  progress_percent: 38,
  current_lesson_id: "l1",
  current_lesson_title: "React Components",
  module_title: "Frontend Engineering",
  percent: 38,
  last_activity_at: "2026-04-28T10:00:00Z",
  counts: { modules: 4, lessons: 12, assessments: 3 },
};

const course = {
  id: "c1",
  title: "Fullstack Engineering",
  creator_display_name: "Ada",
  module_count: 4,
  enrolled: true,
  grant_source: "enrolled",
  release_id: "r1",
};

/** Answers for every endpoint the home reads when a test does not override it. */
const defaults: Record<string, unknown> = {
  "/me/streak": {
    current_days: 7,
    longest_days: 12,
    week: [
      { date: "2026-04-24", active: true },
      { date: "2026-04-25", active: true },
      { date: "2026-04-26", active: true },
      { date: "2026-04-27", active: true },
      { date: "2026-04-28", active: true },
      { date: "2026-04-29", active: true },
      { date: "2026-04-30", active: false },
    ],
  },
  "/plans/today": [],
  "/enrollments": { items: [enrollment], next_cursor: null },
  "/releases/r1": release,
  "/mastery/topics": [],
  "/goals": { items: [], next_cursor: null },
  "/recommendations": [],
  "/courses/accessible": { items: [course], next_cursor: null },
  "/learning-profile": { revision: 1, availability: [], preferences: { time_zone: "Asia/Tokyo" } },
  "/agent/status": { available: true, reason: null, model: "test-model" },
  "/catalog/listings": { items: [], next_cursor: null },
  "/agent/home/conversations": { items: [] },
};

/**
 * Serves the home's endpoints. An override is a plain value, or a function that
 * receives the request (and may throw or return a promise). A key is either the
 * path or "METHOD path" for a mutation.
 */
function serve(overrides: Record<string, unknown> = {}) {
  vi.mocked(platformFetch).mockImplementation((async (
    path: string,
    options?: PlatformFetchOptions,
  ) => {
    const base = path.split("?")[0];
    const key = options?.method && options.method !== "GET" ? `${options.method} ${base}` : base;
    const hit =
      key in overrides ? overrides[key] : base in overrides ? overrides[base] : defaults[base];
    if (hit === undefined) throw new Error(`unexpected request ${key}`);
    return typeof hit === "function"
      ? (hit as (requestPath: string, requestOptions?: PlatformFetchOptions) => unknown)(
          path,
          options,
        )
      : hit;
  }) as unknown as typeof platformFetch);
}

function calls() {
  return vi.mocked(platformFetch).mock.calls;
}

function calledPaths() {
  return calls().map(([path]) => path);
}

type TurnBody = { task_type: string; inputs: Record<string, unknown> };

function turnsPosted(): TurnBody[] {
  return calls()
    .filter(([path, options]) => path === "/agent/tasks" && options?.method === "POST")
    .map(([, options]) => options?.body as TurnBody);
}

/** A response the test releases by hand, to hold a request in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function replyWith(text: string) {
  return { events: [{ seq: 1, type: "content", payload: { text } }], next_seq: 1, done: true };
}

function typeAndSend(text: string) {
  const input = screen.getByRole("textbox", { name: "Ask your learning agent…" });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });
}

const todayItem = {
  id: "c-today",
  created_at: "2026-04-30T01:00:00Z",
  last_message_at: "2026-04-30T01:00:00Z",
  title: "Quiz me on React",
  turns: 1,
};

const chatOption = (profile: string, model: string, label: string) => ({
  profile_id: profile,
  profile_name: label,
  model_id: model,
  model_name: model,
  model,
  provider: "custom",
  provider_label: label,
  supported_reasoning_efforts: [],
});

const pinOptions = [
  chatOption("p-saved", "m-saved", "Saved Co"),
  chatOption("p-ready", "m-ready", "Ready Co"),
  chatOption("p-off", "m-off", "Off Co"),
];

const storedToday = {
  id: "c-today",
  course_id: null,
  messages: [
    { role: "user", content: "Quiz me on React" },
    { role: "assistant", content: "Sure, what is a component?" },
  ],
};

// Yesterday in the learner's zone (Asia/Tokyo), though it is still the same day in UTC.
const yesterdayItem = {
  id: "c-old",
  created_at: "2026-04-29T10:00:00Z",
  last_message_at: "2026-04-29T10:00:00Z",
  title: "Explain closures",
  turns: 4,
};

beforeEach(() => {
  search.delete("prompt");
  router.push.mockReset();
  router.replace.mockReset();
  vi.mocked(platformFetch).mockReset();
  serve();
  // The clock is 2026-04-30 05:30 in Asia/Tokyo, so "today" is April 30 there.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-04-29T20:30:00Z"));
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("agent home", () => {
  it("greets the learner with the date in the learning profile time zone", async () => {
    render(<AgentHomePage />);

    expect(await screen.findByRole("heading", { name: "My tutor" })).toBeInTheDocument();
    expect(screen.getByText("Good morning, Alex")).toBeInTheDocument();
    expect(screen.getByText("Thursday, April 30, 2026")).toBeInTheDocument();
    expect(screen.queryByText("Wednesday, April 29, 2026")).not.toBeInTheDocument();
  });

  it("shows the composer, the starter prompts and the home cards on an empty home", async () => {
    render(<AgentHomePage />);

    expect(
      await screen.findByRole("textbox", { name: "Ask your learning agent…" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "What should I study today?" })).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Quiz me on React Components" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Explain React Components another way" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New chat" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "History" })).not.toBeInTheDocument();
  });

  it("resumes today's thread with its turns and docks the cards to the context rail", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Good question."),
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Sure, what is a component?")).toBeInTheDocument();
    expect(screen.getByText("Quiz me on React")).toBeInTheDocument();
    // R1 morph-don't-erase: the plan leaves the thread column but stays on screen in the rail.
    const rail = screen.getByRole("complementary", { name: "Today context" });
    expect(within(rail).getByText("Your learning today")).toBeInTheDocument();
    expect(
      within(screen.getByLabelText("Conversation")).queryByText("Your learning today"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeInTheDocument();

    typeAndSend("Next question");
    expect(await screen.findByText("Good question.")).toBeInTheDocument();
    expect(turnsPosted()).toEqual([
      {
        task_type: "home_chat",
        inputs: { message: "Next question", conversation_id: "c-today" },
      },
    ]);
  });

  it("renders an assistant thread answer as Markdown in the home chat", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": {
        id: "c-today",
        course_id: null,
        messages: [
          { role: "user", content: "Format please" },
          {
            role: "assistant",
            content:
              "**Sure**, use `useState`:\n\n1. Import it\n2. Call it\n\n- Keep it top-level\n\n[React](https://react.dev)",
          },
        ],
      },
    });
    render(<AgentHomePage />);

    const strong = await screen.findByText("Sure");
    expect(strong.tagName).toBe("STRONG");
    const bubble = strong.closest(".ant-bubble-content") as HTMLElement;
    expect(bubble.querySelector("p code")?.textContent).toBe("useState");
    expect([...bubble.querySelectorAll("ol > li")].map(li => li.textContent)).toEqual([
      "Import it",
      "Call it",
    ]);
    expect(bubble.querySelectorAll("ul > li")).toHaveLength(1);
    expect(bubble.querySelector('a[href="https://react.dev"]')?.textContent).toBe("React");
  });

  it("does not resume yesterday's thread, and lists it under History", async () => {
    serve({ "/agent/home/conversations": { items: [yesterdayItem] } });
    render(<AgentHomePage />);

    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    expect(calledPaths()).not.toContain("/agent/conversations/c-old");
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    expect(within(dialog).getByRole("button", { name: /Explain closures/ })).toBeInTheDocument();
    expect(within(dialog).getByText("Turns: 4")).toBeInTheDocument();
  });

  it("opens a history item as the active thread", async () => {
    serve({
      "/agent/home/conversations": { items: [yesterdayItem] },
      "/agent/conversations/c-old": {
        id: "c-old",
        course_id: null,
        messages: [
          { role: "user", content: "How do closures work?" },
          { role: "assistant", content: "A closure keeps its scope." },
        ],
      },
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Explain closures/ }));

    expect(await screen.findByText("A closure keeps its scope.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument();
    expect(
      within(screen.getByLabelText("Conversation")).queryByText("Your learning today"),
    ).not.toBeInTheDocument();
  });

  it("starts a fresh thread when the history item it opens is gone", async () => {
    // The server drops the thread from the list as it reports it gone.
    let listed: unknown[] = [yesterdayItem];
    serve({
      "/agent/home/conversations": () => ({ items: listed }),
      "/agent/conversations/c-old": () => {
        listed = [];
        throw new PlatformApiError(404, {
          code: "not_found",
          message: "Conversation not found",
          details: {},
          request_id: "r4",
        });
      },
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Explain closures/ }));

    // The refreshed list no longer has the thread, so History goes away.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "History" })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("dialog", { name: "History" })).not.toBeInTheDocument();
    expect(screen.getByText("Your learning today")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeInTheDocument();
  });

  it("does not stay locked when a stored thread comes back unreadable", async () => {
    serve({
      "/agent/home/conversations": { items: [yesterdayItem] },
      "/agent/conversations/c-old": { id: "c-old", course_id: null, messages: null },
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Explain closures/ }));

    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "History" })).toBeEnabled();
  });

  it("puts the learner's bubbles on the end side and the agent's on the start side, with distinct fills", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
    });
    render(<AgentHomePage />);

    const learner = await screen.findByText("Quiz me on React");
    const agent = screen.getByText("Sure, what is a component?");
    expect(learner.closest(".ant-bubble")).toHaveClass("ant-bubble-end");
    expect(agent.closest(".ant-bubble")).toHaveClass("ant-bubble-start");
    expect(learner.closest(".ant-bubble-content")).toHaveClass("bg-primary");
    expect(agent.closest(".ant-bubble-content")).toHaveClass("bg-muted");
    expect(learner.closest(".ant-bubble-content")).toHaveClass("whitespace-pre-wrap");
    expect(agent.closest(".ant-bubble-content")).toHaveClass("whitespace-pre-wrap");
  });

  // The failure this pins: a card in an agent turn sitting in the neutral fill, so the card reads as one
  // box inside a tinted one. A turn that is only text keeps the fill (the test above).
  it("keeps a card in an agent turn on the chat surface, with no neutral fill behind it", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": {
        id: "c-today",
        course_id: null,
        messages: [
          { role: "user", content: "Quiz me on React" },
          {
            role: "assistant",
            content: "Here is what I kept.",
            remembered: [{ category: "goal", text: "Wants to finish React this month" }],
          },
        ],
      },
    });
    render(<AgentHomePage />);

    const card = await screen.findByText("Wants to finish React this month");
    const content = card.closest(".ant-bubble-content");
    expect(content).toHaveClass("ant-bubble-content-borderless");
    expect(content).not.toHaveClass("bg-muted");
  });

  it("keeps the briefing's cards on the chat surface, with no neutral fill behind them", async () => {
    render(<AgentHomePage />);

    const plan = await screen.findByText("Your learning today");
    expect(plan.closest(".ant-bubble-content")).toHaveClass("ant-bubble-content-borderless");
    expect(plan.closest(".ant-bubble-content")).not.toHaveClass("bg-muted");
  });

  // The failure this pins: the action row and the Today pill riding above the
  // thread and eating its height. They are slash commands and rail chrome now.
  it("offers the destinations as slash commands in the composer, not as a row above the chat", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
    });
    render(<AgentHomePage />);

    await screen.findByText("Sure, what is a component?");
    expect(screen.queryByRole("navigation", { name: "Quick actions" })).toBeNull();
    expect(screen.getByText(/Type \/ for actions/)).toBeInTheDocument();

    const input = screen.getByRole("textbox", { name: "Ask your learning agent…" });
    fireEvent.change(input, { target: { value: "/" } });
    const list = screen.getByRole("listbox", { name: "Slash commands" });
    expect(within(list).getByRole("option", { name: /Today's plan/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Discover/ })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "/prog" } });
    const filtered = screen.getByRole("listbox", { name: "Slash commands" });
    expect(within(filtered).getByRole("option", { name: /Progress/ })).toBeInTheDocument();
    expect(within(filtered).queryByRole("option", { name: /Learning paths/ })).toBeNull();

    // Enter picks the highlighted command; it must never post "/prog" as a message.
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });
    expect(router.push).toHaveBeenCalledWith("/learn/progress");
    expect(turnsPosted()).toEqual([]);
    expect(screen.queryByRole("listbox", { name: "Slash commands" })).toBeNull();
  });

  it("docks History, New chat and the Briefing escape in the context rail", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
    });
    render(<AgentHomePage />);

    const rail = await screen.findByRole("complementary", { name: "Today context" });
    const newChat = within(rail).getByRole("button", { name: "New chat" });
    expect(within(rail).getByRole("button", { name: "History" })).toBeInTheDocument();
    expect(within(rail).getByRole("button", { name: "Briefing" })).toBeInTheDocument();
    expect(newChat.parentElement).toBe(
      within(rail).getByRole("button", { name: "History" }).parentElement,
    );
    // Nothing in the chat column costs the thread its height.
    expect(
      within(screen.getByLabelText("Conversation")).queryByRole("button", { name: "New chat" }),
    ).toBeNull();
  });

  it("fills the viewport with an open thread, with the context rail flush beside it", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
    });
    render(<AgentHomePage />);

    const thread = await screen.findByLabelText("Conversation");
    expect(thread).toHaveClass("min-h-0", "flex-1", "px-4", "md:px-page");
    // The list fills the section and owns the thread's scroll.
    expect(thread.firstElementChild).toHaveClass("mx-auto", "h-full", "max-w-reading");
    const column = thread.parentElement;
    expect(column).toHaveClass("flex", "min-w-0", "flex-1", "flex-col");
    // The composer is a pinned footer of the same column: the thread is the only scroller.
    const composerBox = screen
      .getByRole("textbox", { name: "Ask your learning agent…" })
      .closest(".shrink-0");
    expect(composerBox?.parentElement).toBe(column);
    const rail = screen.getByRole("complementary", { name: "Today context" });
    expect(rail).toHaveClass("border-l", "bg-card", "lg:w-rail-width");
    expect(rail.parentElement).toHaveClass("flex", "h-full", "min-h-0", "w-full");
  });

  it("lets starter prompt chips grow with a long label instead of a fixed height", async () => {
    render(<AgentHomePage />);

    const prompt = await screen.findByRole("button", { name: "What should I study today?" });
    expect(prompt).toHaveClass("min-h-control-sm");
    expect(prompt).not.toHaveClass("h-control-sm");
  });

  // The failure this pins: a chat bar that never says what the agent is doing.
  // The line names the current step and returns to Ready between turns.
  it("shows the agent's current activity above the composer", async () => {
    let polls = 0;
    serve({
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": () => {
        polls += 1;
        if (polls === 1) {
          return {
            events: [{ seq: 1, type: "tool_call", payload: { name: "outline.read" } }],
            next_seq: 1,
            done: false,
          };
        }
        if (polls === 2) {
          return {
            events: [
              { seq: 2, type: "tool_result", payload: { name: "outline.read", success: true } },
            ],
            next_seq: 2,
            done: false,
          };
        }
        return {
          events: [{ seq: 3, type: "content", payload: { text: "Here is your outline." } }],
          next_seq: 3,
          done: true,
        };
      },
    });
    render(<AgentHomePage />);

    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    expect(screen.getByText("Ready")).toBeInTheDocument();

    typeAndSend("What is next?");
    expect(await screen.findByText("Thinking...")).toBeInTheDocument();
    expect(
      await screen.findByText("Reading your outline...", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Here is your outline.", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Ready", {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it("posts a home chat turn from a starter prompt and docks the day to the rail", async () => {
    serve({
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Let's start with components."),
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "What should I study today?" }));

    expect(await screen.findByText("Let's start with components.")).toBeInTheDocument();
    const [turn] = turnsPosted();
    expect(turn).toEqual({
      task_type: "home_chat",
      inputs: { message: "What should I study today?", conversation_id: expect.any(String) },
    });
    // The briefing docked to the rail; the thread column keeps only the conversation.
    expect(
      within(screen.getByLabelText("Conversation")).queryByText("Your learning today"),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("complementary", { name: "Today context" })).getByText(
        "Your learning today",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Quick actions" })).toBeNull();
    expect(screen.getByText(/Type \/ for actions/)).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Continue lesson" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l1",
    );
  });

  it("starts a new chat with a fresh conversation id and brings the cards back", async () => {
    serve({
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Here is a plan."),
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "What should I study today?" }));
    expect(await screen.findByText("Here is a plan.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    expect(screen.queryByText("Here is a plan.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "What should I study today?" }));
    await waitFor(() => expect(turnsPosted()).toHaveLength(2));
    const [first, second] = turnsPosted();
    expect(second.inputs.conversation_id).toEqual(expect.any(String));
    expect(second.inputs.conversation_id).not.toBe(first.inputs.conversation_id);
  });

  it("keeps the composer and sends with no enrollments, with the start card below it", async () => {
    serve({
      "/enrollments": { items: [], next_cursor: null },
      "/courses/accessible": { items: [], next_cursor: null },
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Let's begin with your goal."),
    });
    render(<AgentHomePage />);

    const input = await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    const startCard = await screen.findByText("Start learning");
    expect(input.compareDocumentPosition(startCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    typeAndSend("Hello");
    expect(await screen.findByText("Let's begin with your goal.")).toBeInTheDocument();
    const [turn] = turnsPosted();
    expect(turn.inputs).toEqual({ message: "Hello", conversation_id: expect.any(String) });
  });

  it("keeps the learner's text and shows the limit message when the tutor is rate limited", async () => {
    serve({
      "POST /agent/tasks": () => {
        throw new PlatformApiError(429, {
          code: "rate_limited",
          message: "Too many requests",
          details: {},
          request_id: "r1",
        });
      },
    });
    render(<AgentHomePage />);

    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    typeAndSend("Hello");

    expect(
      await screen.findByText("You have reached the tutor limit for now. Try again later."),
    ).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();
    // The alert is a thread-column child; it must not shrink, or the composer would move.
    expect(screen.getByRole("alert")).toHaveClass("shrink-0");
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeEnabled();
  });

  it("pre-fills the composer from ?prompt= without sending", async () => {
    search.set("prompt", "Hello");
    render(<AgentHomePage />);

    expect(await screen.findByRole("textbox", { name: "Ask your learning agent…" })).toHaveValue(
      "Hello",
    );
    expect(turnsPosted()).toEqual([]);
  });

  it("keeps the thread and an in-flight turn when a dashboard panel finishes loading", async () => {
    const mastery = deferred<unknown[]>();
    const events = deferred<unknown>();
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
      "/mastery/topics": () => mastery.promise,
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": () => events.promise,
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Sure, what is a component?")).toBeInTheDocument();
    typeAndSend("Plan my week");
    expect(await screen.findByText("Plan my week")).toBeInTheDocument();

    // A dashboard panel finishing re-renders the page while the turn is still running.
    await act(async () => {
      mastery.resolve([]);
    });
    expect(screen.getByText("Plan my week")).toBeInTheDocument();
    expect(screen.getByText("Sure, what is a component?")).toBeInTheDocument();

    await act(async () => {
      events.resolve(replyWith("Here is your plan."));
    });
    expect(await screen.findByText("Here is your plan.")).toBeInTheDocument();
    expect(screen.getByText("Plan my week")).toBeInTheDocument();
    expect(screen.getByText("Sure, what is a component?")).toBeInTheDocument();
  });

  it("opens a fresh thread when today's stored thread is gone, and stops offering it", async () => {
    // The server drops the thread from the list as it reports it gone.
    let listed: unknown[] = [todayItem];
    serve({
      "/agent/home/conversations": () => ({ items: listed }),
      "/agent/conversations/c-today": () => {
        listed = [];
        throw new PlatformApiError(404, {
          code: "not_found",
          message: "Conversation not found",
          details: {},
          request_id: "r2",
        });
      },
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New chat" })).not.toBeInTheDocument();
    // The refreshed list no longer has the thread, so History goes away.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "History" })).not.toBeInTheDocument(),
    );
  });

  it("still renders the home when the conversation list fails", async () => {
    serve({
      "/agent/home/conversations": () => {
        throw new Error("offline");
      },
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "History" })).not.toBeInTheDocument();
  });

  it("lists a new chat under History once its first turn has finished", async () => {
    let listed: unknown[] = [];
    serve({
      "/agent/home/conversations": () => ({ items: listed }),
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": () => {
        listed = [
          {
            id: "c-new",
            created_at: "2026-04-30T01:00:00Z",
            last_message_at: "2026-04-30T01:00:00Z",
            title: "What should I study today?",
            turns: 1,
          },
        ];
        return replyWith("Start with components.");
      },
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "What should I study today?" }));
    expect(await screen.findByText("Start with components.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "History" })).toBeInTheDocument();
  });

  it("shows the offline note and search, with no composer, when the agent status is forbidden", async () => {
    serve({
      "/agent/status": () => {
        throw new PlatformApiError(403, {
          code: "forbidden",
          message: "Forbidden",
          details: {},
          request_id: "r3",
        });
      },
    });
    render(<AgentHomePage />);

    expect(
      await screen.findByText("Your agent is offline. Everything below still works."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Search your courses and lessons")).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Ask your learning agent…" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "What should I study today?" }),
    ).not.toBeInTheDocument();
  });

  // status follows the pin. No pin keeps the bare request; a pin sends
  // profile_id and model_id so the composer face describes the pinned profile.
  function servePinStatus(statusPaths: string[], extra: Record<string, unknown> = {}) {
    serve({
      ...extra,
      "/agent/models": {
        options: pinOptions,
        default: { profile_id: "p-saved", model_id: "m-saved" },
        default_source: "saved",
      },
      "/agent/settings": { tutor_backend: { kind: "provider", profile_id: "p-saved" } },
      "/agent/status": (path: string) => {
        statusPaths.push(path);
        if (path.includes("profile_id=p-off")) {
          return { available: false, reason: "not_configured", model: null };
        }
        return { available: true, reason: null, model: "test-model" };
      },
    });
  }

  it("sends no pin params without a pin, then the pin params once a model is pinned", async () => {
    const statusPaths: string[] = [];
    servePinStatus(statusPaths);
    render(<AgentHomePage />);

    const input = await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    // The picker row is inside the box and hidden until the box has focus.
    // (jsdom loads no Tailwind stylesheet, so assert the footer's hidden class
    // rather than computed visibility; the real-browser render shows one row.)
    expect(
      screen.getByRole("combobox", { name: "Model for this conversation" }).closest(".hidden"),
    ).not.toBeNull();
    fireEvent.focusIn(input);
    expect(
      screen.getByRole("combobox", { name: "Model for this conversation" }).closest(".hidden"),
    ).toBeNull();
    const select = await screen.findByRole("combobox", { name: "Model for this conversation" });
    await waitFor(() => expect(statusPaths).toContain("/agent/status"));
    expect(statusPaths.some(path => path.includes("?"))).toBe(false);

    fireEvent.change(select, { target: { value: "p-ready:m-ready" } });
    await waitFor(() =>
      expect(statusPaths).toContain("/agent/status?profile_id=p-ready&model_id=m-ready"),
    );
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeEnabled();

    // Without focus the box collapses back to its one input row.
    fireEvent.focusOut(input);
    expect(
      screen.getByRole("combobox", { name: "Model for this conversation" }).closest(".hidden"),
    ).not.toBeNull();
  });

  it("shows the offline face when the pinned profile is not configured", async () => {
    const statusPaths: string[] = [];
    servePinStatus(statusPaths);
    render(<AgentHomePage />);

    fireEvent.focusIn(
      await screen.findByRole("textbox", { name: "Ask your learning agent…" }),
    );
    const select = await screen.findByRole("combobox", { name: "Model for this conversation" });
    fireEvent.change(select, { target: { value: "p-off:m-off" } });

    expect(
      await screen.findByText("Your agent is offline. Everything below still works."),
    ).toBeInTheDocument();
    expect(statusPaths).toContain("/agent/status?profile_id=p-off&model_id=m-off");
    expect(
      screen.queryByRole("textbox", { name: "Ask your learning agent…" }),
    ).not.toBeInTheDocument();
  });

  it("asks status for a stored thread's pinned model when the thread opens", async () => {
    const statusPaths: string[] = [];
    servePinStatus(statusPaths, {
      "/agent/home/conversations": { items: [yesterdayItem] },
      "/agent/conversations/c-old": {
        id: "c-old",
        course_id: null,
        conversation_model: { profile_id: "p-ready", model_id: "m-ready" },
        messages: [
          { role: "user", content: "How do closures work?" },
          { role: "assistant", content: "A closure keeps its scope." },
        ],
      },
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Explain closures/ }));

    expect(await screen.findByText("A closure keeps its scope.")).toBeInTheDocument();
    await waitFor(() =>
      expect(statusPaths).toContain("/agent/status?profile_id=p-ready&model_id=m-ready"),
    );
  });

  it("keeps one conversation id across the turns of a thread", async () => {
    // Each turn is its own task, so the two replies get distinct message keys.
    let posted = 0;
    serve({
      "POST /agent/tasks": () => ({ id: `t${++posted}` }),
      "/agent/tasks/t1/events": () => replyWith("Reply 1"),
      "/agent/tasks/t2/events": () => replyWith("Reply 2"),
    });
    render(<AgentHomePage />);

    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    typeAndSend("First");
    expect(await screen.findByText("Reply 1")).toBeInTheDocument();
    typeAndSend("Second");
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();

    const [first, second] = turnsPosted();
    expect(first.inputs.conversation_id).toEqual(expect.any(String));
    expect(second.inputs.conversation_id).toBe(first.inputs.conversation_id);
  });

  it("moves focus to the composer after New chat", async () => {
    serve({
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Here is a plan."),
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "What should I study today?" }));
    expect(await screen.findByText("Here is a plan.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(await screen.findByText("Your learning today")).toBeInTheDocument();
    // The New chat button has unmounted; focus must land on the composer, not on the body.
    const input = screen.getByRole("textbox", { name: "Ask your learning agent…" });
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("moves focus to the greeting after New chat when the agent is offline", async () => {
    serve({
      "/agent/status": () => {
        throw new PlatformApiError(403, {
          code: "forbidden",
          message: "Forbidden",
          details: {},
          request_id: "r5",
        });
      },
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
    });
    render(<AgentHomePage />);

    // Wait for the resumed thread to settle on the conversation stage: the
    // New chat button moves out of the briefing header during that morph, so a
    // reference captured earlier can be detached before it is clicked.
    await screen.findByRole("region", { name: "Conversation" });
    const newChat = screen.getByRole("button", { name: "New chat" });
    await waitFor(() => expect(newChat).toBeEnabled());
    fireEvent.click(newChat);
    const heading = await screen.findByRole("heading", { name: "My tutor" });
    // With no composer on the offline home, focus moves to the greeting block.
    await waitFor(() => expect(document.activeElement).toBe(heading.closest("[tabindex='-1']")));
  });

  it("holds the composer and the starter prompts while a History thread loads", async () => {
    const stored = deferred<unknown>();
    serve({
      "/agent/home/conversations": { items: [yesterdayItem] },
      "/agent/conversations/c-old": () => stored.promise,
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Sent to the wrong thread."),
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Explain closures/ }));

    const chip = screen.getByRole("button", { name: "What should I study today?" });
    expect(chip).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeDisabled();
    // Nothing may post under the id of the thread that is about to be replaced.
    typeAndSend("Too early");
    fireEvent.click(chip);
    expect(turnsPosted()).toEqual([]);

    await act(async () => {
      stored.resolve({
        id: "c-old",
        course_id: null,
        messages: [
          { role: "user", content: "How do closures work?" },
          { role: "assistant", content: "A closure keeps its scope." },
        ],
      });
    });
    expect(await screen.findByText("A closure keeps its scope.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeEnabled();
    expect(turnsPosted()).toEqual([]);
  });

  it("holds New chat and the composer while a History thread loads", async () => {
    const stored = deferred<unknown>();
    serve({
      "/agent/home/conversations": { items: [todayItem, yesterdayItem] },
      "/agent/conversations/c-today": storedToday,
      "/agent/conversations/c-old": () => stored.promise,
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Sure, what is a component?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Explain closures/ }));

    expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeDisabled();

    await act(async () => {
      stored.resolve({
        id: "c-old",
        course_id: null,
        messages: [
          { role: "user", content: "How do closures work?" },
          { role: "assistant", content: "A closure keeps its scope." },
        ],
      });
    });
    expect(await screen.findByText("A closure keeps its scope.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
  });

  it("does not open History while a turn is in flight", async () => {
    const events = deferred<unknown>();
    serve({
      "/agent/home/conversations": { items: [todayItem, yesterdayItem] },
      "/agent/conversations/c-today": storedToday,
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": () => events.promise,
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Sure, what is a component?")).toBeInTheDocument();
    typeAndSend("Plan my week");
    expect(await screen.findByText("Plan my week")).toBeInTheDocument();
    // Opening another thread now would replace the screen and drop this turn's reply.
    expect(screen.getByRole("button", { name: "History" })).toBeDisabled();

    await act(async () => {
      events.resolve(replyWith("Here is your plan."));
    });
    expect(await screen.findByText("Here is your plan.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "History" })).toBeEnabled();
  });

  // R1 morph-don't-erase: the failure this pins is the first turn deleting the
  // briefing, or the return path deleting the thread.
  it("morphs the briefing into the thread and returns from the rail without deleting it", async () => {
    serve({
      "POST /agent/tasks": { id: "t1" },
      "/agent/tasks/t1/events": replyWith("Here is a plan."),
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "What should I study today?" }));
    expect(await screen.findByText("Here is a plan.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "My tutor" })).not.toBeInTheDocument();
    // No pill above the thread: the briefing's return path is the rail's action.
    expect(screen.queryByRole("button", { expanded: false })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Briefing" }));
    expect(await screen.findByRole("heading", { name: "My tutor" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to conversation" }));
    expect(await screen.findByText("Here is a plan.")).toBeInTheDocument();
  });

  it("opens today's context as a sheet with working Plan and Progress tabs", async () => {
    serve({
      "/agent/home/conversations": { items: [todayItem] },
      "/agent/conversations/c-today": storedToday,
    });
    render(<AgentHomePage />);

    fireEvent.click(await screen.findByRole("button", { name: "Today context" }));
    const sheet = await screen.findByRole("dialog", { name: "Today context" });
    expect(within(sheet).getByText("Your learning today")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("radio", { name: "Progress" }));
    expect(within(sheet).getByText("Learning streak")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Today context" })).not.toBeInTheDocument());
  });

  it("coalesces failed panels into one banner whose Retry reloads the dashboard", async () => {
    serve({
      "/me/streak": () => {
        throw new Error("offline");
      },
    });
    render(<AgentHomePage />);

    expect(await screen.findByText("Some of today's data could not be loaded.")).toBeInTheDocument();
    // One banner, not an error line inside each card.
    expect(screen.queryByText("Your streak could not be loaded.")).not.toBeInTheDocument();
    expect(screen.getByText("Your learning today")).toBeInTheDocument();
    const before = calledPaths().filter(path => path.split("?")[0] === "/me/streak").length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(calledPaths().filter(path => path.split("?")[0] === "/me/streak").length).toBeGreaterThan(before),
    );
  });
});
