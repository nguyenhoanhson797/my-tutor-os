import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
import type { PlatformFetchOptions } from "@/features/platform/api";
import { AgentMemoryPage } from "@/features/learner-home/memory/AgentMemoryPage";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/features/platform/api", async () => {
  const actual = await vi.importActual<typeof import("@/features/platform/api")>(
    "@/features/platform/api",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const said = {
  id: "f1",
  category: "profile",
  source: "user",
  text: "I am a nurse",
  confidence: 1,
  user_confirmed: true,
  provenance: { source: "user" },
  revision: 1,
  updated_at: "2026-11-02T10:00:00+00:00",
};

const noticed = {
  id: "f2",
  category: "recent",
  source: "noticed",
  text: "Mixes up mean and median",
  confidence: 0.8,
  user_confirmed: false,
  provenance: {
    source: "noticed",
    evidence: [
      { kind: "attempt", id: "a1" },
      { kind: "attempt", id: "a2" },
      { kind: "attempt", id: "a3" },
      { kind: "chat", id: "c1" },
    ],
  },
  revision: 2,
  updated_at: "2026-11-03T10:00:00+00:00",
};

const style = {
  id: "f3",
  category: "preferences",
  source: "user",
  text: "I learn best from examples",
  confidence: 1,
  user_confirmed: true,
  provenance: { source: "user" },
  revision: 1,
  updated_at: "2026-11-01T10:00:00+00:00",
};

const note = {
  id: "n1",
  enrollment_id: "e1",
  text: "Strong on fractions, slower on ratios.",
  sources: [
    { kind: "evidence", id: "v1" },
    { kind: "activity", id: "y1" },
  ],
  edited_by_user: false,
  revision: 3,
  updated_at: "2026-11-04T10:00:00+00:00",
};

const defaults: Record<string, unknown> = {
  "/memory": { items: [said, noticed, style], next_cursor: null },
  "/memory/notes": { items: [note] },
  "/memory/preferences": { personalization: true },
  "/learning-profile": {
    revision: 4,
    availability: [{ date: "2026-11-10", minutes: 30 }],
    preferences: { time_zone: "Asia/Tokyo" },
  },
  "/enrollments": {
    items: [{ id: "e1", release_id: "r1", course_id: "c1" }],
    next_cursor: null,
  },
  "/courses/accessible": { items: [{ id: "c1", title: "Statistics 101" }], next_cursor: null },
};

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

function mutations() {
  return vi
    .mocked(platformFetch)
    .mock.calls.filter(([, options]) => options?.method && options.method !== "GET");
}

/** The edit box shows the draft as text too, so wait for it to close before reading the item. */
async function savedEdit() {
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
}

async function ready() {
  await screen.findByRole("heading", { name: "About you" });
}

beforeEach(() => {
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:export"),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("what your agent knows", () => {
  it("groups what the agent knows and says whose words each item is", async () => {
    serve();
    render(<AgentMemoryPage />);
    await ready();

    const about = screen.getByRole("heading", { name: "About you" }).closest("section")!;
    expect(within(about).getByText("I am a nurse")).toBeInTheDocument();
    expect(within(about).getByText("You said")).toBeInTheDocument();

    const learning = screen.getByRole("heading", { name: "How you like to learn" }).closest("section")!;
    expect(within(learning).getByText("I learn best from examples")).toBeInTheDocument();

    const lately = screen.getByRole("heading", { name: "Lately" }).closest("section")!;
    expect(within(lately).getByText("Mixes up mean and median")).toBeInTheDocument();
    expect(within(lately).getAllByText("Noticed")).toHaveLength(2);
  });

  it("says what a noticed item rests on and titles a course note", async () => {
    serve();
    render(<AgentMemoryPage />);
    await ready();

    expect(screen.getByText("From 3 quiz attempts and 1 chat messages")).toBeInTheDocument();
    expect(screen.getByText("From 1 lesson results and 1 study activities")).toBeInTheDocument();
    expect(screen.getByText("Statistics 101")).toBeInTheDocument();
    expect(screen.getByText("Strong on fractions, slower on ratios.")).toBeInTheDocument();
  });

  it("follows the cursor so every page of facts is listed", async () => {
    const seen: string[] = [];
    serve({
      "/memory": (path: string) => {
        seen.push(path);
        return path.includes("cursor=next-page")
          ? { items: [style], next_cursor: null }
          : { items: [said], next_cursor: "next-page" };
      },
    });
    render(<AgentMemoryPage />);
    await ready();

    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain("cursor=next-page");
    expect(screen.getByText("I am a nurse")).toBeInTheDocument();
    expect(screen.getByText("I learn best from examples")).toBeInTheDocument();
  });

  it("turns a noticed item into something you said when you correct it", async () => {
    serve({
      "PATCH /memory/f2": (_path: string, options?: PlatformFetchOptions) => ({
        ...noticed,
        source: "user",
        text: (options?.body as { text: string }).text,
        revision: 3,
      }),
    });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Edit: Mixes up mean and median" }));
    fireEvent.change(screen.getByLabelText("Edit: Mixes up mean and median"), {
      target: { value: "Confuses mean and mode" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await savedEdit();
    expect(screen.getByText("Confuses mean and mode")).toBeInTheDocument();
    const [path, options] = mutations()[0];
    expect(path).toBe("/memory/f2");
    expect(options).toMatchObject({
      method: "PATCH",
      revision: 2,
      body: { category: "recent", text: "Confuses mean and mode", user_confirmed: true },
    });
    expect(screen.queryByText("From 3 quiz attempts and 1 chat messages")).not.toBeInTheDocument();
  });

  it("keeps an item and shows an alert when the correction fails", async () => {
    serve({
      "PATCH /memory/f1": () => {
        throw new Error("That changed on another device. Reload to continue.");
      },
    });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Edit: I am a nurse" }));
    fireEvent.change(screen.getByLabelText("Edit: I am a nurse"), {
      target: { value: "I am a teacher" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That changed on another device");
    expect(screen.getByLabelText("Edit: I am a nurse")).toHaveValue("I am a teacher");
  });

  it("asks before deleting and removes the item only after the request succeeds", async () => {
    serve({ "DELETE /memory/f1": () => undefined });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Delete: I am a nurse" }));
    expect(mutations()).toHaveLength(0);
    expect(screen.getByText("I am a nurse")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(screen.queryByText("I am a nurse")).not.toBeInTheDocument());
    expect(mutations().map(([path, options]) => `${options?.method} ${path}`)).toEqual([
      "DELETE /memory/f1",
    ]);
  });

  it("does not delete when you keep it, and keeps it when the delete fails", async () => {
    serve({
      "DELETE /memory/f3": () => {
        throw new Error("Could not delete");
      },
    });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Delete: I am a nurse" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(mutations()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Delete: I learn best from examples" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not delete");
    expect(screen.getByText("I learn best from examples")).toBeInTheDocument();
  });

  it("corrects and deletes a course note through the notes endpoints", async () => {
    serve({
      "PATCH /memory/notes/n1": (_path: string, options?: PlatformFetchOptions) => ({
        ...note,
        text: (options?.body as { text: string }).text,
        edited_by_user: true,
        revision: 4,
      }),
      "DELETE /memory/notes/n1": () => undefined,
    });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit: Strong on fractions, slower on ratios." }),
    );
    fireEvent.change(screen.getByLabelText("Edit: Strong on fractions, slower on ratios."), {
      target: { value: "Fine on ratios now." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await savedEdit();
    expect(screen.getByText("Fine on ratios now.")).toBeInTheDocument();
    expect(mutations()[0][1]).toMatchObject({
      method: "PATCH",
      revision: 3,
      body: { text: "Fine on ratios now." },
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete: Fine on ratios now." }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(screen.queryByText("Fine on ratios now.")).not.toBeInTheDocument());
  });

  it("turns personalization off, keeps the list and hides the add form", async () => {
    serve({ "PUT /memory/preferences": () => ({ personalization: false }) });
    render(<AgentMemoryPage />);
    await ready();
    expect(screen.getByRole("button", { name: "Add to what your agent knows" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Remember what helps me learn" }));

    expect(await screen.findByText(/Personalization is off/)).toBeInTheDocument();
    expect(mutations()[0]).toEqual([
      "/memory/preferences",
      { method: "PUT", body: { personalization: false } },
    ]);
    expect(screen.getByText("I am a nurse")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add to what your agent knows" }),
    ).not.toBeInTheDocument();
  });

  it("saves the tutor lead next to the other preferences and keeps the availability", async () => {
    serve({
      "PUT /learning-profile": (_path: string, options?: PlatformFetchOptions) => ({
        revision: 5,
        ...(options?.body as object),
      }),
    });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.mouseDown(screen.getByRole("combobox", { name: "How much should your tutor lead?" }));
    fireEvent.click(await screen.findByTitle("Kick off each lesson, then let me drive"));

    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0]).toEqual([
      "/learning-profile",
      {
        method: "PUT",
        revision: 4,
        body: {
          availability: [{ date: "2026-11-10", minutes: 30 }],
          preferences: { time_zone: "Asia/Tokyo", tutor_lead: "kick_off_each_lesson" },
        },
      },
    ]);
    const leadSelect = screen
      .getByRole("combobox", { name: "How much should your tutor lead?" })
      .closest(".ant-select");
    expect(leadSelect?.querySelector(".ant-select-content")?.textContent).toBe(
      "Kick off each lesson, then let me drive",
    );
  });

  it("shows the saved tutor lead", async () => {
    serve({
      "/learning-profile": {
        revision: 4,
        availability: [],
        preferences: { tutor_lead: "only_when_asked" },
      },
    });
    render(<AgentMemoryPage />);
    await ready();
    expect(await screen.findByTitle("Only when I ask")).toBeInTheDocument();
  });

  it("adds a fact the learner typed as a confirmed fact", async () => {
    const created = { ...said, id: "f9", text: "I study at night", category: "preferences" };
    serve({ "POST /memory": () => created });
    render(<AgentMemoryPage />);
    await ready();

    expect(screen.getByRole("button", { name: "Add to what your agent knows" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("What should your agent know?"), {
      target: { value: "I study at night" },
    });
    fireEvent.change(screen.getByLabelText("Where does it belong?"), {
      target: { value: "preferences" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to what your agent knows" }));

    expect(await screen.findByText("I study at night")).toBeInTheDocument();
    expect(mutations()[0]).toEqual([
      "/memory",
      {
        method: "POST",
        body: { category: "preferences", text: "I study at night", user_confirmed: true },
      },
    ]);
    expect(screen.getByLabelText("What should your agent know?")).toHaveValue("");
  });

  it("deletes everything only after a confirmation and then shows the empty state", async () => {
    serve({ "DELETE /memory": () => ({ facts: 3, notes: 1 }) });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    expect(mutations()).toHaveLength(0);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));

    expect(
      await screen.findByText("Everything your agent knew about you was deleted."),
    ).toBeInTheDocument();
    expect(mutations()).toEqual([["/memory", { method: "DELETE" }]]);
    expect(screen.queryByText("I am a nurse")).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Tell your agent about yourself" }),
    ).toHaveAttribute("href", "/learn/today");
    expect(screen.queryByRole("button", { name: "Delete everything" })).not.toBeInTheDocument();
  });

  it("keeps everything and says so when delete everything fails", async () => {
    serve({
      "DELETE /memory": () => {
        throw new Error("Could not delete your memory.");
      },
    });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Delete everything" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete everything" }));

    expect(await screen.findByText("Could not delete your memory.")).toBeInTheDocument();
    expect(screen.getByText("I am a nurse")).toBeInTheDocument();
  });

  it("shows the honest empty state with a way to start", async () => {
    serve({ "/memory": { items: [], next_cursor: null }, "/memory/notes": { items: [] } });
    render(<AgentMemoryPage />);

    expect(
      await screen.findByText("Your agent doesn't know anything about you yet"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tell your agent about yourself" })).toHaveAttribute(
      "href",
      "/learn/today",
    );
    expect(screen.queryByRole("button", { name: "Delete everything" })).not.toBeInTheDocument();
  });

  it("exports what the agent knows as a file", async () => {
    serve({ "/memory/export": { schema_version: 1, items: [said], notes: [note] } });
    render(<AgentMemoryPage />);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Export what your agent knows" }));

    expect(await screen.findByText("Your export is ready. Store it privately.")).toBeInTheDocument();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("says so and retries when the memory cannot be loaded", async () => {
    let failing = true;
    serve({
      "/memory": () => {
        if (failing) throw new Error("down");
        return { items: [said], next_cursor: null };
      },
    });
    render(<AgentMemoryPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load what your agent knows.");
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("I am a nurse")).toBeInTheDocument();
  });
});
