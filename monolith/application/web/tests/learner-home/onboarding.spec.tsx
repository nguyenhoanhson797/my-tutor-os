import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentHomePage } from "@/features/learner-home/AgentHomePage";
import { OnboardingFlow } from "@/features/learner-home/onboarding/OnboardingFlow";
import { contentStyleOf } from "@/features/learner-home/onboarding/steps";
import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";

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
vi.mock("next/navigation", () => ({
  useSearchParams: () => search,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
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

const BACKGROUND = "What's your background? For example, “I write TypeScript every day.”";
const GOAL = "What do you want to learn, and why?";
const STYLE = "How do you like to learn?";
const LEAD = "How much should your tutor lead?";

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
      lessons: [{ id: "l1", title: "React Components", position: 1, blocks: [] }],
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

/** A brand-new learner: nothing enrolled, no goals, no threads, onboarding not started. */
const fresh: Record<string, unknown> = {
  "/me/streak": { current_days: 0, longest_days: 0, week: [] },
  "/plans/today": [],
  "/enrollments": { items: [], next_cursor: null },
  "/releases/r1": release,
  "/mastery/topics": [],
  "/goals": { items: [], next_cursor: null },
  "/recommendations": [],
  "/courses/accessible": { items: [], next_cursor: null },
  "/learning-profile": { revision: 1, availability: [], preferences: {} },
  "PUT /learning-profile": (_path: string, options?: PlatformFetchOptions) => ({
    revision: 2,
    availability: [],
    ...(options?.body as object),
  }),
  "/agent/status": { available: true, reason: null, model: "test-model" },
  "/catalog/listings": { items: [], next_cursor: null },
  "/agent/home/conversations": { items: [] },
  "/onboarding": { state: null, tutor_lead: null },
  "/memory/preferences": { personalization: true },
  "PUT /onboarding": (_path: string, options?: PlatformFetchOptions) => ({
    state: (options?.body as { state: string }).state,
    tutor_lead: (options?.body as { tutor_lead?: string }).tutor_lead ?? null,
  }),
  "POST /memory": (_path: string, options?: PlatformFetchOptions) => ({
    id: "f1",
    source: "user",
    confidence: 1,
    user_confirmed: true,
    provenance: {},
    revision: 1,
    updated_at: "2026-11-06T10:00:00+00:00",
    ...(options?.body as object),
  }),
  "PATCH /memory/f1": (_path: string, options?: PlatformFetchOptions) => ({
    id: "f1",
    source: "user",
    revision: 2,
    ...(options?.body as object),
  }),
};

function serve(overrides: Record<string, unknown> = {}) {
  const table = { ...fresh, ...overrides };
  vi.mocked(platformFetch).mockImplementation((async (
    path: string,
    options?: PlatformFetchOptions,
  ) => {
    const base = path.split("?")[0];
    const key = options?.method && options.method !== "GET" ? `${options.method} ${base}` : base;
    const hit = key in table ? table[key] : table[base];
    if (hit === undefined) throw new Error(`unexpected request ${key}`);
    return typeof hit === "function"
      ? (hit as (requestPath: string, requestOptions?: PlatformFetchOptions) => unknown)(
          path,
          options,
        )
      : hit;
  }) as unknown as typeof platformFetch);
}

function posted(prefix: string) {
  return vi
    .mocked(platformFetch)
    .mock.calls.filter(([path, options]) => path === prefix && options?.method === "POST");
}

function saved() {
  return vi
    .mocked(platformFetch)
    .mock.calls.filter(([path, options]) => path === "/onboarding" && options?.method === "PUT")
    .map(([, options]) => options?.body);
}

function paths() {
  return vi.mocked(platformFetch).mock.calls.map(([path]) => path);
}

async function flow() {
  return screen.findByRole("region", { name: "Getting to know you" });
}

/** With personalization on, the answer button is the explicit consent: the click stores the fact. */
const SAVE = "Save and continue";

function answerText(question: string, value: string) {
  fireEvent.change(screen.getByLabelText(question), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: SAVE }));
}

async function answerPace(minutes: string, days: string[], submit = SAVE) {
  fireEvent.click(await screen.findByRole("button", { name: minutes }));
  for (const day of days) fireEvent.click(screen.getByRole("button", { name: day }));
  fireEvent.click(screen.getByRole("button", { name: submit }));
}

async function skipQuestion() {
  fireEvent.click(await screen.findByRole("button", { name: "Skip this question" }));
}

async function cardFor(text: string) {
  return within(await screen.findByRole("group", { name: `Got it: ${text}` }));
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("onboarding on the home", () => {
  it("shows a new learner the flow instead of the composer and the cards", async () => {
    serve();
    render(<AgentHomePage />);

    await flow();
    expect(screen.getByText(/Hi! I'm your learning agent/)).toBeInTheDocument();
    expect(screen.getByLabelText(BACKGROUND)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Ask your learning agent…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Start learning" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tell me about yourself" })).not.toBeInTheDocument();
  });

  it("shows a learner who already studies the starter card, and it opens the flow", async () => {
    serve({
      "/enrollments": { items: [enrollment], next_cursor: null },
      "/courses/accessible": {
        items: [
          {
            id: "c1",
            title: "Fullstack Engineering",
            creator_display_name: "Ada",
            module_count: 4,
            enrolled: true,
            grant_source: "enrolled",
            release_id: "r1",
          },
        ],
        next_cursor: null,
      },
    });
    render(<AgentHomePage />);

    const start = await screen.findByRole("button", { name: "Tell me about yourself" });
    expect(screen.queryByRole("region", { name: "Getting to know you" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeInTheDocument();

    fireEvent.click(start);

    await flow();
    expect(screen.getByLabelText(BACKGROUND)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Ask your learning agent…" })).not.toBeInTheDocument();
  });

  it("offers the starter card to a skipped learner, and nothing to done or unavailable ones", async () => {
    serve({ "/onboarding": { state: "skipped", tutor_lead: null } });
    const skipped = render(<AgentHomePage />);
    expect(await screen.findByRole("button", { name: "Tell me about yourself" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeInTheDocument();
    skipped.unmount();

    serve({ "/onboarding": { state: "done", tutor_lead: "only_when_asked" } });
    const done = render(<AgentHomePage />);
    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    expect(screen.queryByRole("button", { name: "Tell me about yourself" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Getting to know you" })).not.toBeInTheDocument();
    done.unmount();

    serve({
      "/onboarding": () => {
        throw new Error("down");
      },
    });
    render(<AgentHomePage />);
    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    expect(screen.queryByRole("button", { name: "Tell me about yourself" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Getting to know you" })).not.toBeInTheDocument();
  });

  it("skips onboarding and lands on the home with the starter card", async () => {
    serve();
    render(<AgentHomePage />);
    await flow();

    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));

    expect(await screen.findByRole("button", { name: "Tell me about yourself" })).toBeInTheDocument();
    expect(saved()).toEqual([{ state: "skipped" }]);
    expect(screen.queryByRole("region", { name: "Getting to know you" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask your learning agent…" })).toBeInTheDocument();
  });

  it("finishes with the pace and the lead level, then shows neither flow nor starter card", async () => {
    serve();
    render(<AgentHomePage />);
    await flow();

    answerText(BACKGROUND, "I write TypeScript every day");
    await cardFor("I write TypeScript every day");
    await skipQuestion(); // goal
    await answerPace("30 min", ["Monday", "Wednesday", "Friday"]);
    const paceCard = await cardFor("I study 30 minutes a day on Mon, Wed and Fri.");
    await paceCard.findByText("Confirmed");
    await skipQuestion(); // style
    await skipQuestion(); // content style
    fireEvent.click(await screen.findByRole("radio", { name: "Kick off each lesson, then let me drive" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    fireEvent.click(await screen.findByRole("button", { name: "Finish" }));

    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    expect(saved()).toEqual([
      {
        state: "done",
        pace: { minutes: 30, weekdays: [0, 2, 4] },
        tutor_lead: "kick_off_each_lesson",
      },
    ]);
    expect(posted("/memory").map(([, options]) => (options?.body as { text: string }).text)).toEqual([
      "I write TypeScript every day",
      "I study 30 minutes a day on Mon, Wed and Fri.",
    ]);
    expect(screen.queryByRole("button", { name: "Tell me about yourself" })).not.toBeInTheDocument();
  });

  it("leaves the pace out when the pace question was skipped", async () => {
    serve();
    render(<AgentHomePage />);
    await flow();

    await skipQuestion(); // background
    await skipQuestion(); // goal
    await skipQuestion(); // pace
    await skipQuestion(); // style
    await skipQuestion(); // content style
    await skipQuestion(); // lead
    fireEvent.click(await screen.findByRole("button", { name: "Finish" }));

    await screen.findByRole("textbox", { name: "Ask your learning agent…" });
    expect(saved()).toEqual([{ state: "done" }]);
    expect(posted("/memory")).toHaveLength(0);
  });

  it("keeps the flow and says so when finishing fails", async () => {
    serve({
      "PUT /onboarding": () => {
        throw new Error("Could not save your onboarding.");
      },
    });
    render(<AgentHomePage />);
    await flow();
    for (let step = 0; step < 6; step += 1) await skipQuestion();

    fireEvent.click(await screen.findByRole("button", { name: "Finish" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save your onboarding.");
    expect(screen.getByRole("region", { name: "Getting to know you" })).toBeInTheDocument();
    // jsdom never finishes the spinner's exit animation, so the name can keep a "loading" prefix.
    expect(screen.getByRole("button", { name: /Finish/ })).toBeEnabled();
  });

  it("works when the agent status fails", async () => {
    serve({
      "/agent/status": () => {
        throw new Error("offline");
      },
    });
    render(<AgentHomePage />);
    await flow();
    for (let step = 0; step < 6; step += 1) await skipQuestion();
    fireEvent.click(await screen.findByRole("button", { name: "Finish" }));

    await waitFor(() => expect(saved()).toEqual([{ state: "done" }]));
  });
});

describe("the flow's cards", () => {
  function renderFlow(props: Partial<ComponentProps<typeof OnboardingFlow>> = {}) {
    return render(
      <OnboardingFlow
        personalization
        onFinish={vi.fn(async () => undefined)}
        onSkip={vi.fn(async () => undefined)}
        {...props}
      />,
    );
  }

  it("saves one fact when Save and continue is clicked, even twice", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    serve({
      "POST /memory": async (_path: string, options?: PlatformFetchOptions) => {
        await held;
        return { id: "f1", source: "user", revision: 1, ...(options?.body as object) };
      },
    });
    renderFlow();

    fireEvent.change(screen.getByLabelText(BACKGROUND), { target: { value: "I write TypeScript every day" } });
    const save = screen.getByRole("button", { name: SAVE });
    fireEvent.click(save);
    fireEvent.click(save);
    release();

    const card = await cardFor("I write TypeScript every day");
    await card.findByText("Confirmed");
    expect(posted("/memory")).toHaveLength(1);
    expect(posted("/memory")[0][1]).toMatchObject({
      method: "POST",
      body: { category: "profile", text: "I write TypeScript every day", user_confirmed: true },
    });
    expect(card.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
  });

  // The failure this pins: answers silently discarded when the learner moved on without a second click.
  it("stores every answer that becomes a fact, then Finish sends the pace and the lead level", async () => {
    const onFinish = vi.fn(async () => undefined);
    serve();
    renderFlow({ onFinish });

    answerText(BACKGROUND, "I write TypeScript every day");
    await cardFor("I write TypeScript every day");
    answerText(GOAL, "Learn Rust");
    await cardFor("Learn Rust");
    await answerPace("30 min", ["Monday", "Wednesday"]);
    await cardFor("I study 30 minutes a day on Mon and Wed.");
    fireEvent.click(await screen.findByRole("button", { name: "Reading" }));
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    await cardFor("I learn best with reading.");
    await skipQuestion(); // content style
    fireEvent.click(await screen.findByRole("radio", { name: "Only when I ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finish" }));

    await waitFor(() =>
      expect(onFinish).toHaveBeenCalledWith({
        pace: { minutes: 30, weekdays: [0, 2] },
        tutor_lead: "only_when_asked",
      }),
    );
    expect(
      posted("/memory").map(([, options]) => {
        const body = options?.body as { category: string; text: string };
        return [body.category, body.text];
      }),
    ).toEqual([
      ["profile", "I write TypeScript every day"],
      ["scope", "Learn Rust"],
      ["preferences", "I study 30 minutes a day on Mon and Wed."],
      ["preferences", "I learn best with reading."],
    ]);
  });

  it("corrects the stored fact when a saved card is edited, without creating a second one", async () => {
    serve();
    renderFlow();

    answerText(BACKGROUND, "I write TypeScript every day");
    const card = await cardFor("I write TypeScript every day");
    await card.findByText("Confirmed");
    fireEvent.click(card.getByRole("button", { name: "Edit" }));
    fireEvent.change(card.getByLabelText("Edit this fact"), {
      target: { value: "I write Go every day" },
    });
    fireEvent.click(card.getByRole("button", { name: "Save" }));

    await cardFor("I write Go every day");
    const patches = vi
      .mocked(platformFetch)
      .mock.calls.filter(([path, options]) => path === "/memory/f1" && options?.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0][1]).toMatchObject({
      revision: 1,
      body: { category: "profile", text: "I write Go every day", user_confirmed: true },
    });
    expect(posted("/memory")).toHaveLength(1);
  });

  // The failure this pins: leaving setup while an answer is still being stored, so a fact lands after the learner skipped.
  it("holds the Skip setup button while an answer is being saved", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    const onSkip = vi.fn(async () => undefined);
    serve({
      "POST /memory": async (_path: string, options?: PlatformFetchOptions) => {
        await held;
        return { id: "f1", source: "user", revision: 1, ...(options?.body as object) };
      },
    });
    renderFlow({ onSkip });

    answerText(BACKGROUND, "I write TypeScript every day");
    await waitFor(() => expect(screen.getByRole("button", { name: "Skip setup" })).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(onSkip).not.toHaveBeenCalled();

    release();
    await cardFor("I write TypeScript every day");
    expect(screen.getByRole("button", { name: "Skip setup" })).toBeEnabled();
  });

  it("keeps the question and shows an alert when the answer cannot be saved, and the retry works", async () => {
    let failing = true;
    serve({
      "POST /memory": (_path: string, options?: PlatformFetchOptions) => {
        if (failing) throw new Error("Could not save that.");
        return { id: "f1", source: "user", revision: 1, ...(options?.body as object) };
      },
    });
    renderFlow();

    answerText(BACKGROUND, "I write TypeScript every day");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save that.");
    expect(screen.getByLabelText(BACKGROUND)).toHaveValue("I write TypeScript every day");
    expect(screen.queryByRole("group", { name: /^Got it:/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(GOAL)).not.toBeInTheDocument();
    // jsdom never finishes the spinner's exit animation, so the name can keep a "loading" prefix.
    expect(screen.getByRole("button", { name: /Save and continue/ })).toBeEnabled();

    // antd clears the button's spinner one tick after the alert appears; a click before is ignored.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: /Save and continue/ }));
    const card = await cardFor("I write TypeScript every day");
    await card.findByText("Confirmed");
    expect(posted("/memory")).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks only about pace and the lead level when personalization is off, and posts no fact", async () => {
    const onFinish = vi.fn(async () => undefined);
    serve();
    renderFlow({ personalization: false, onFinish });

    expect(screen.getByText(/Personalization is off, so I won't store/)).toBeInTheDocument();
    expect(screen.queryByLabelText(BACKGROUND)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(GOAL)).not.toBeInTheDocument();

    await answerPace("60 min", ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], "Continue");
    // Nothing is stored in this mode, so the card only acknowledges: no "Confirmed" claim and no Edit
    // that would change a sentence nothing reads.
    const card = await cardFor("I study 60 minutes every day.");
    expect(card.queryByText("Confirmed")).not.toBeInTheDocument();
    expect(card.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();

    expect(screen.queryByLabelText(STYLE)).not.toBeInTheDocument();
    expect(await screen.findByRole("radiogroup", { name: LEAD })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Only when I ask" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finish" }));

    await waitFor(() =>
      expect(onFinish).toHaveBeenCalledWith({
        pace: { minutes: 60, weekdays: [0, 1, 2, 3, 4, 5, 6] },
        tutor_lead: "only_when_asked",
      }),
    );
    expect(posted("/memory")).toHaveLength(0);
  });

  it("blocks answers longer than 300 characters in the field", async () => {
    serve();
    renderFlow();

    const field = screen.getByLabelText(BACKGROUND) as HTMLTextAreaElement;
    expect(field).toHaveAttribute("maxlength", "300");
    fireEvent.change(field, { target: { value: "x".repeat(400) } });
    expect(field.value.length).toBeLessThanOrEqual(300);
  });

  it("does not read the agent status or call a model", async () => {
    serve();
    renderFlow();

    answerText(BACKGROUND, "I write TypeScript every day");
    const card = await cardFor("I write TypeScript every day");
    await card.findByText("Confirmed");

    expect(paths().filter(path => path.startsWith("/agent"))).toEqual([]);
  });

  it("turns the style chips and the weekdays into facts in the learner's words", async () => {
    serve();
    renderFlow();

    await skipQuestion(); // background
    await skipQuestion(); // goal
    await skipQuestion(); // pace
    fireEvent.click(await screen.findByRole("button", { name: "Reading" }));
    fireEvent.click(screen.getByRole("button", { name: "Examples" }));
    fireEvent.click(screen.getByRole("button", { name: SAVE }));

    expect(await screen.findByText("Reading and Examples")).toBeInTheDocument();
    await cardFor("I learn best with reading and examples.");
  });

  it("saves the chosen content style and the learner's own words on the learning profile", async () => {
    serve({
      "/learning-profile": {
        revision: 3,
        availability: [{ date: "2026-12-22", minutes: 30 }],
        preferences: { tutor_lead: "only_when_asked" },
      },
    });
    renderFlow();

    for (let step = 0; step < 4; step += 1) await skipQuestion(); // background, goal, pace, style
    fireEvent.click(await screen.findByRole("button", { name: /More visuals/ }));
    fireEvent.change(screen.getByLabelText("Your own words (optional)"), {
      target: { value: "Short clips for history" },
    });
    fireEvent.click(screen.getByRole("button", { name: SAVE }));

    expect(await screen.findByRole("radiogroup", { name: LEAD })).toBeInTheDocument();
    const puts = vi
      .mocked(platformFetch)
      .mock.calls.filter(([path, options]) => path === "/learning-profile" && options?.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0][1]).toMatchObject({
      revision: 3,
      body: {
        availability: [{ date: "2026-12-22", minutes: 30 }],
        preferences: {
          tutor_lead: "only_when_asked",
          content_style: "more_visuals",
          content_style_note: "Short clips for history",
        },
      },
    });
  });

  it("applies the balanced default when the content style question is skipped", async () => {
    serve();
    renderFlow();

    for (let step = 0; step < 5; step += 1) await skipQuestion(); // through content style
    expect(await screen.findByRole("radiogroup", { name: LEAD })).toBeInTheDocument();
    expect(
      vi
        .mocked(platformFetch)
        .mock.calls.filter(
          ([path, options]) => path === "/learning-profile" && options?.method === "PUT",
        ),
    ).toHaveLength(0);
    expect(contentStyleOf({})).toBe("balanced");
    expect(contentStyleOf({ content_style: "video_images" })).toBe("video_images");
    expect(contentStyleOf({ content_style: "not-a-style" })).toBe("balanced");
  });

  it("stores their own words even when no style card was chosen", async () => {
    serve();
    renderFlow();

    for (let step = 0; step < 4; step += 1) await skipQuestion(); // background, goal, pace, style
    fireEvent.change(screen.getByLabelText("Your own words (optional)"), {
      target: { value: "I like podcasts" },
    });
    fireEvent.click(screen.getByRole("button", { name: SAVE }));

    expect(await screen.findByRole("radiogroup", { name: LEAD })).toBeInTheDocument();
    const put = vi
      .mocked(platformFetch)
      .mock.calls.find(([path, options]) => path === "/learning-profile" && options?.method === "PUT");
    expect((put?.[1]?.body as { preferences: Record<string, string> }).preferences).toMatchObject({
      content_style: "balanced",
      content_style_note: "I like podcasts",
    });
  });
});
