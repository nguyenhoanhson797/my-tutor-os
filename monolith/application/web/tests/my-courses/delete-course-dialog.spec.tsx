import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreatedCourseCard } from "@/features/my-courses/CreatedCourseCard";
import { DeleteCourseDialog } from "@/features/studio/DeleteCourseDialog";
import { deleteCourse, getCourseRemoval, type CourseRemovalPlan } from "@/features/studio/api";
import type { RemovalOutcome } from "@/features/studio/courseRemoval";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";
import { PlatformApiError } from "@/shared/api/platform";

// The archive-or-delete confirmation: plan first, copy by mode, typed confirmation before the
// destructive button enables, and each way the removal can end.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? "")),
    i18n: { language: "en" },
  }),
}));

vi.mock("@/features/studio/api", async importOriginal => ({
  ...(await importOriginal<typeof import("@/features/studio/api")>()),
  getCourseRemoval: vi.fn(),
  deleteCourse: vi.fn(),
}));

const counts = { releases: 1, learners: 0, enrollments: 1, listings: 0, grants: 0, invites: 0, search_documents: 3 };

const plan = (overrides: Partial<CourseRemovalPlan> = {}): CourseRemovalPlan => ({
  course_id: "course-1",
  title: "Foundations",
  mode: "deleted",
  counts,
  ...overrides,
});

const httpError = (status: number) =>
  new PlatformApiError(status, { code: "x", message: "x", details: {}, request_id: "" });

function renderDialog(title = "Foundations") {
  const onDone = vi.fn<(outcome: RemovalOutcome) => void>();
  const onClose = vi.fn();
  render(
    <DeleteCourseDialog
      courseId="course-1"
      courseTitle={title}
      onClose={onClose}
      onDone={onDone}
    />,
  );
  return { onDone, onClose };
}

beforeEach(() => {
  vi.mocked(getCourseRemoval).mockResolvedValue(plan());
});

afterEach(() => cleanup());

describe("DeleteCourseDialog", () => {
  it("shows a loading state and no destructive action until the plan arrives", () => {
    vi.mocked(getCourseRemoval).mockReturnValue(new Promise(() => undefined));
    renderDialog();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.queryByRole("button", { name: "Delete permanently" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive course" })).not.toBeInTheDocument();
  });

  it("uses archive copy and the archive action when learners would keep progress", async () => {
    vi.mocked(getCourseRemoval).mockResolvedValue(
      plan({ mode: "archived", counts: { ...counts, learners: 2, enrollments: 3 } }),
    );
    renderDialog();
    expect(
      await screen.findByText(
        "Hidden from your lists, search and the marketplace; 2 learners keep their copy and their progress",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive course" })).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Permanently deleted: the course, its lessons, releases and enrollments are erased, and this cannot be undone",
      ),
    ).not.toBeInTheDocument();
  });

  it("uses the singular archive copy for one learner", async () => {
    vi.mocked(getCourseRemoval).mockResolvedValue(
      plan({ mode: "archived", counts: { ...counts, learners: 1 } }),
    );
    renderDialog();
    expect(
      await screen.findByText(
        "Hidden from your lists, search and the marketplace; 1 learner keeps their copy and their progress",
      ),
    ).toBeInTheDocument();
  });

  it("uses the permanent-delete copy and counts for a deleted plan", async () => {
    renderDialog();
    expect(
      await screen.findByText(
        "Permanently deleted: the course, its lessons, releases and enrollments are erased, and this cannot be undone",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Foundations")).toBeInTheDocument();
    expect(screen.getByText("Learners")).toBeInTheDocument();
    expect(screen.getByText("Enrollments")).toBeInTheDocument();
    expect(screen.getByText("Marketplace listings")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete permanently" })).toBeInTheDocument();
  });

  it("names the course the server will remove, not the caller's title", async () => {
    renderDialog("A stale title");
    expect(await screen.findByText("Foundations")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Type Foundations to confirm" })).toBeInTheDocument();
  });

  it("keeps the destructive button disabled until the typed title matches", async () => {
    renderDialog("Foundations");
    const confirm = await screen.findByRole("button", { name: "Delete permanently" });
    const input = screen.getByRole("textbox", { name: "Type Foundations to confirm" });
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: "Foundation" } });
    expect(confirm).toBeDisabled();

    fireEvent.change(input, { target: { value: "  foundations " } });
    expect(confirm).toBeEnabled();
  });

  it("asks for the word DELETE instead of a long title", async () => {
    const longTitle = "A very long course title that goes well past the forty character limit";
    vi.mocked(getCourseRemoval).mockResolvedValue(plan({ title: longTitle }));
    renderDialog(longTitle);
    const confirm = await screen.findByRole("button", { name: "Delete permanently" });
    const input = screen.getByRole("textbox", { name: "Type DELETE to confirm" });
    fireEvent.change(input, { target: { value: "A very long course title" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: "DELETE" } });
    expect(confirm).toBeEnabled();
  });

  it("focuses Cancel by default and closes on Escape", async () => {
    const { onClose } = renderDialog();
    await screen.findByText("Permanently deleted: the course, its lessons, releases and enrollments are erased, and this cannot be undone");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus(),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reports a successful removal so the page can refresh", async () => {
    const result = { course_id: "course-1", mode: "deleted" as const, archived: false, counts };
    vi.mocked(deleteCourse).mockResolvedValue(result);
    const { onDone } = renderDialog();
    fireEvent.change(await screen.findByRole("textbox", { name: "Type Foundations to confirm" }), {
      target: { value: "Foundations" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith({ kind: "removed", courseId: "course-1", result }),
    );
    expect(deleteCourse).toHaveBeenCalledWith("course-1");
  });

  it("treats a 404 on delete as already gone", async () => {
    vi.mocked(deleteCourse).mockRejectedValue(httpError(404));
    const { onDone } = renderDialog();
    fireEvent.change(await screen.findByRole("textbox", { name: "Type Foundations to confirm" }), {
      target: { value: "Foundations" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ kind: "gone", courseId: "course-1" }));
  });

  it("treats a 404 on the plan as already gone", async () => {
    vi.mocked(getCourseRemoval).mockRejectedValue(httpError(404));
    const { onDone } = renderDialog();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ kind: "gone", courseId: "course-1" }));
  });

  it("keeps the dialog open with a message when the removal fails", async () => {
    vi.mocked(deleteCourse).mockRejectedValue(httpError(500));
    const { onDone } = renderDialog();
    const input = await screen.findByRole("textbox", { name: "Type Foundations to confirm" });
    fireEvent.change(input, { target: { value: "Foundations" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    expect(
      await screen.findByText("Something went wrong and the course may not have been removed. Try again."),
    ).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete permanently" })).toBeEnabled();
  });

  it("offers a retry when the plan cannot be loaded", async () => {
    vi.mocked(getCourseRemoval).mockRejectedValueOnce(httpError(500));
    renderDialog();
    expect(
      await screen.findByText("We could not load what this removal affects. Try again."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Permanently deleted: the course, its lessons, releases and enrollments are erased, and this cannot be undone")).toBeInTheDocument();
  });
});

describe("CreatedCourseCard delete action", () => {
  const authored: AuthoredCourse = {
    course: { id: "course-1", title: "Foundations", description: "", modules: [] } as unknown as AuthoredCourse["course"],
    latestRelease: null,
    listing: null,
  };

  it("offers Delete course on a created course when a handler is given", () => {
    const onDelete = vi.fn();
    render(
      <CreatedCourseCard
        item={authored}
        editHref="/create/courses/course-1/builder"
        enrollment={null}
        busy={false}
        error=""
        onStart={() => undefined}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete course" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
