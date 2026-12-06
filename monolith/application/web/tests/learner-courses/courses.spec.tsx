import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { MyCoursesPage } from "@/features/my-courses/MyCoursesPage";
import { CourseOverviewPage } from "@/features/my-courses/CourseOverviewPage";
import type { SessionView } from "@/shared/contracts/platform";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

// The SessionProvider mock reads this so a test can put a session in. My
// Courses always renders under the product shell, so a session is present.
const sessionState = vi.hoisted(() => ({ session: null as SessionView | null }));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: sessionState.session }),
}));

const realAccount: SessionView = {
  user: { id: "user-1", email: "ada@example.test", display_name: "Ada", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

const localOwner: SessionView = {
  user: { id: "user-2", email: null as unknown as string, display_name: "Learner", email_verified: true, local_owner: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

const ui = vi.hoisted(() => ({ context: null as unknown }));
vi.mock("@/features/platform/ui-context", () => ({
  useUiContext: () => ({ context: ui.context, loading: false, error: null, refresh: vi.fn() }),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const enrollments = [
  {
    id: "e1",
    release_id: "r1",
    course_id: "c1",
    learner_id: "u1",
    status: "active",
    resume_lesson_id: "l2",
    completed_lesson_ids: ["l1"],
    progress_percent: 38,
    current_lesson_id: "l2",
    current_lesson_title: "State Management",
    module_title: "Frontend Engineering",
    percent: 38,
    last_activity_at: "2026-04-28T10:00:00Z",
    counts: { modules: 4, lessons: 12, assessments: 3 },
  },
  {
    id: "e2",
    release_id: "r2",
    course_id: "c2",
    learner_id: "u1",
    status: "completed",
    resume_lesson_id: null,
    completed_lesson_ids: ["x1", "x2"],
    progress_percent: 100,
    current_lesson_id: null,
    current_lesson_title: null,
    module_title: null,
    percent: 100,
    last_activity_at: "2026-04-20T10:00:00Z",
    counts: { modules: 1, lessons: 1, assessments: 1 },
  },
];

const courses = [
  {
    id: "c1",
    title: "Fullstack Engineering",
    creator_display_name: "Ada",
    module_count: 4,
    enrolled: true,
    grant_source: "enrolled",
    release_id: "r1",
  },
  {
    id: "c2",
    title: "Data Science Basics",
    creator_display_name: "Grace",
    module_count: 2,
    enrolled: true,
    grant_source: "enrolled",
    release_id: "r2",
  },
  {
    id: "c9",
    title: "Database Design",
    creator_display_name: "Linus",
    module_count: 8,
    enrolled: false,
    grant_source: "shared",
    release_id: "r9",
  },
];

const release = {
  id: "r1",
  course_id: "c1",
  title: "Fullstack Engineering",
  description: "Build the web.",
  release_number: 2,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Frontend Engineering",
      position: 1,
      lessons: [
        {
          id: "l1",
          title: "React Components",
          position: 1,
          blocks: [{ id: "b1", type: "rich_text", schemaVersion: 1, data: { markdown: "Hello" } }],
        },
        {
          id: "l2",
          title: "State Management",
          position: 2,
          blocks: [
            {
              id: "b2",
              type: "quiz.single_choice",
              schemaVersion: 1,
              data: { prompt: "Q", options: [] },
            },
          ],
        },
        { id: "l3", title: "Routing", position: 3, blocks: [] },
      ],
    },
  ],
};

function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/enrollments") return { items: enrollments, next_cursor: null };
  if (base === "/courses/accessible") return { items: courses, next_cursor: null };
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "UTC" } };
  }
  if (base === "/enrollments/e1") {
    return {
      id: "e1",
      release_id: "r1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: "l2",
      completed_lesson_ids: ["l1"],
      progress_percent: 38,
    };
  }
  if (base === "/releases/r1") return release;
  return { items: [], next_cursor: null };
}

const authorContext = { modes: [{ key: "learn" }, { key: "create" }] };
const authoredCourses = [
  { id: "c1", title: "Fullstack Engineering", description: "", modules: [] },
  { id: "c7", title: "My Draft Course", description: "Notes for later", modules: [{ id: "m1" }] },
];

function respondAsAuthor(path: string): unknown {
  if (path.split("?")[0] === "/courses") return { items: authoredCourses, next_cursor: null };
  return respond(path);
}

beforeEach(() => {
  ui.context = null;
  sessionState.session = realAccount;
  window.history.replaceState(null, "", "/");
  vi.mocked(platformFetch).mockImplementation(async (path: string) => respond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("my courses", () => {
  it("renders the enrolled tab with progress and resume actions", async () => {
    render(<MyCoursesPage />);

    expect(await screen.findByText("Fullstack Engineering")).toBeInTheDocument();
    expect(screen.getByText("Data Science Basics")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "All" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create course" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Edit / })).toBeNull();
    expect(screen.getByText("Shared with me")).toBeInTheDocument();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.getByText("Bookmarks")).toBeInTheDocument();
    expect(screen.getByText("38% complete")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Resume" }).length).toBeGreaterThan(0);
    expect(screen.queryByText("Database Design")).not.toBeInTheDocument();
  });

  it("filters completed courses and shared courses into their tabs", async () => {
    render(<MyCoursesPage />);
    await screen.findByText("Fullstack Engineering");

    fireEvent.click(screen.getByRole("tab", { name: "Completed" }));
    await waitFor(() => expect(screen.getByText("Data Science Basics")).toBeInTheDocument());
    expect(screen.queryByText("Fullstack Engineering")).not.toBeInTheDocument();
    expect(screen.getByText("1 module")).toBeInTheDocument();
    expect(screen.getByText("1 lesson")).toBeInTheDocument();
    expect(screen.getByText("1 assessment")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Shared with me" }));
    await waitFor(() => expect(screen.getByText("Database Design")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: "Bookmarks" }));
    expect(
      await screen.findByText(
        "Bookmarks are saved per lesson. A list of bookmarks is not available yet; open a lesson to view its bookmarked blocks.",
      ),
    ).toBeInTheDocument();
  });

  it("replaces the shared tab's empty state with the account notice for the desktop's local owner", async () => {
    sessionState.session = localOwner;
    render(<MyCoursesPage />);
    await screen.findByText("Fullstack Engineering");

    fireEvent.click(screen.getByRole("tab", { name: "Shared with me" }));
    expect(
      await screen.findByText(
        "Courses shared with you live in an account. Sign in to see them here.",
      ),
    ).toBeInTheDocument();
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute("href", "/signin?next=%2Flearn%2Fcourses&connect=1");
    // No fake empty state next to the notice: the list is not "empty", it is account-bound.
    expect(screen.queryByText("No shared courses yet.")).not.toBeInTheDocument();
  });

  it("shows loading, empty and error states", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<MyCoursesPage />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/learning-profile") return { revision: 1, availability: [], preferences: {} } as never;
      return { items: [], next_cursor: null } as never;
    });
    const empty = render(<MyCoursesPage />);
    expect(await screen.findByText("No enrolled courses yet.")).toBeInTheDocument();
    empty.unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/enrollments") throw new Error("offline");
      if (path.split("?")[0] === "/learning-profile") {
        return { revision: 1, availability: [], preferences: {} } as never;
      }
      return { items: courses, next_cursor: null } as never;
    });
    render(<MyCoursesPage />);
    expect(await screen.findByText("Your courses could not be loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Shared with me" }));
    expect(await screen.findByText("Database Design")).toBeInTheDocument();
  });
});

describe("my courses as an author", () => {
  beforeEach(() => {
    ui.context = authorContext;
    vi.mocked(platformFetch).mockImplementation(async (path: string) => respondAsAuthor(path) as never);
  });

  it("keeps enrolled courses in All and authored-only courses in Created, with one Edit per editable course", async () => {
    render(<MyCoursesPage />);

    expect(await screen.findByText("Fullstack Engineering")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create course" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Fullstack Engineering" })).toHaveAttribute(
      "href",
      "/create/courses/c1/builder",
    );
    // Authored-only courses dock in their own tab, out of the learning list.
    expect(screen.queryByText("My Draft Course")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit Data Science Basics" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Created" }));
    expect(await screen.findByText("My Draft Course")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit My Draft Course" })).toHaveAttribute(
      "href",
      "/create/courses/c7/builder",
    );
  });

  it("marks a created course Draft or Published and shows its listing state", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/courses") {
        return {
          items: [
            { id: "c7", title: "My Draft Course", description: "", modules: [] },
            { id: "c8", title: "My Live Course", description: "", modules: [] },
          ],
          next_cursor: null,
        } as never;
      }
      if (base === "/courses/c8/releases") {
        return {
          items: [
            { id: "r8", course_id: "c8", release_number: 1, content_hash: "h", published_at: "2026-11-01T00:00:00Z" },
          ],
          next_cursor: null,
        } as never;
      }
      if (base === "/catalog/my-listings") {
        return {
          items: [
            { id: "l8", title: "My Live Course", release_id: "r8", state: "approved", category: "technology", language: "en", price: "free" },
          ],
          next_cursor: null,
        } as never;
      }
      return respond(path) as never;
    });
    render(<MyCoursesPage />);

    fireEvent.click(await screen.findByRole("tab", { name: "Created" }));
    expect(await screen.findByText("My Live Course")).toBeInTheDocument();
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("Listing: Live in the marketplace")).toBeInTheDocument();
  });
  it("opens the create dialog once for ?new=1 and drops the flag", async () => {
    window.history.replaceState(null, "", "/learn/courses?new=1");
    render(<MyCoursesPage />);

    expect(await screen.findByText("Create a course")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("ignores ?new=1 for a user who cannot author", async () => {
    ui.context = null;
    window.history.replaceState(null, "", "/learn/courses?new=1");
    render(<MyCoursesPage />);

    await screen.findByText("Fullstack Engineering");
    expect(screen.queryByText("Create a course")).toBeNull();
  });
});

describe("course overview", () => {
  it("shows the syllabus with per-lesson progress and resume", async () => {
    render(<CourseOverviewPage enrollmentId="e1" />);

    expect(await screen.findByText("Frontend Engineering")).toBeInTheDocument();
    expect(screen.getByText("React Components")).toBeInTheDocument();
    expect(screen.getByText("State Management")).toBeInTheDocument();
    expect(screen.getByText("Routing")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Current lesson")).toBeInTheDocument();
    expect(screen.getByText("1 assessment")).toBeInTheDocument();
    const resume = screen.getByRole("link", { name: "Resume" });
    expect(resume).toHaveAttribute("href", "/learn/courses/e1/lessons/l2");
    expect(screen.getByText("38% complete")).toBeInTheDocument();
    expect(screen.getByText("Your enrollment is pinned to release 2.")).toBeInTheDocument();
  });

  it("gives every lesson its ordinal in the course and marks the not-started one Upcoming", async () => {
    render(<CourseOverviewPage enrollmentId="e1" />);
    await screen.findByText("Frontend Engineering");

    // l1 is done, l2 is where the learner left off, l3 has not been opened.
    expect(screen.getAllByText("Lesson 1 of 3")).toHaveLength(1);
    // The header names the lesson Resume opens, and its own row carries the same
    // ordinal, so l2's number appears twice: once in the header, once in the outline.
    expect(screen.getAllByText("Lesson 2 of 3")).toHaveLength(2);
    expect(screen.getAllByText("Lesson 3 of 3")).toHaveLength(1);

    const header = screen.getByText("Course overview").closest("header") as HTMLElement;
    expect(within(header).getByText("Lesson 2 of 3")).toBeInTheDocument();

    // Upcoming is exactly the not-started lesson, and it is still a working link.
    const upcoming = screen.getByText("Upcoming");
    expect(upcoming.closest("li")).toHaveTextContent("Routing");
    const routing = screen.getByRole("link", { name: "Routing" });
    expect(routing).toHaveAttribute("href", "/learn/courses/e1/lessons/l3");
    expect(routing).not.toHaveAttribute("aria-disabled");

    // Completed and Current rows are not also called Upcoming.
    expect(screen.getByText("Completed").closest("li")).toHaveTextContent("React Components");
    expect(screen.getByText("Current lesson").closest("li")).toHaveTextContent("State Management");
  });

  it("marks every lesson Upcoming before the learner has started", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/enrollments/e1") {
        return {
          id: "e1",
          release_id: "r1",
          course_id: "c1",
          learner_id: "u1",
          status: "active",
          resume_lesson_id: null,
          completed_lesson_ids: [],
          progress_percent: 0,
        } as never;
      }
      return respond(path) as never;
    });
    render(<CourseOverviewPage enrollmentId="e1" />);
    await screen.findByText("Frontend Engineering");

    expect(screen.getAllByText("Upcoming")).toHaveLength(3);
    expect(screen.queryByText("Completed")).toBeNull();
    expect(screen.queryByText("Current lesson")).toBeNull();
  });

  it("offers Edit course, Learn's edit mode, only for a course the viewer authored", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/courses") {
        return { items: [{ id: "c1", title: "Fullstack Engineering" }], next_cursor: null } as never;
      }
      return respond(path) as never;
    });
    render(<CourseOverviewPage enrollmentId="e1" />);
    expect(await screen.findByRole("link", { name: "Edit course" })).toHaveAttribute(
      "href",
      "/create/courses/c1/builder",
    );
    expect(screen.getByRole("link", { name: "Resume" })).toBeInTheDocument();
  });

  it("offers no Edit course for a course someone else authored", async () => {
    render(<CourseOverviewPage enrollmentId="e1" />);
    await screen.findByText("Frontend Engineering");
    expect(screen.queryByRole("link", { name: "Edit course" })).toBeNull();
  });

  it("shows loading and error states for the overview", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<CourseOverviewPage enrollmentId="e1" />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async () => {
      throw new Error("offline");
    });
    render(<CourseOverviewPage enrollmentId="e1" />);
    expect(await screen.findByText("Course could not be loaded.")).toBeInTheDocument();
  });
});
