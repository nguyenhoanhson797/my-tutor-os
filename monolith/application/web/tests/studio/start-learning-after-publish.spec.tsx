import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StartLearningAfterPublish } from "@/features/studio/StartLearningAfterPublish";

// Right after a publish the creator starts the new release the way a learner does: enroll in that
// release, then open the course. The enrollment hook is the same one the shared catalog uses.

const push = vi.fn();
const enroll = vi.fn();
const hook = { enroll, enrollingId: null as string | null, error: "" };

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/features/market/useCatalogEnrollments", () => ({
  useCatalogEnrollments: () => hook,
}));

beforeEach(() => {
  push.mockReset();
  enroll.mockReset();
  hook.enrollingId = null;
  hook.error = "";
});
afterEach(() => cleanup());

describe("StartLearningAfterPublish", () => {
  it("enrolls in the just-published release and opens the course", async () => {
    enroll.mockResolvedValue({ id: "enr-9" });
    render(<StartLearningAfterPublish courseId="course-1" releaseId="release-9" />);
    expect(
      screen.getByText("Your release is live. Start learning to see it the way learners do."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start learning" }));
    expect(enroll).toHaveBeenCalledWith({ id: "course-1", release_id: "release-9" });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/learn/courses/enr-9"));
  });

  it("stays on the page when the enrollment fails", async () => {
    enroll.mockResolvedValue(null);
    render(<StartLearningAfterPublish courseId="course-1" releaseId="release-9" />);
    fireEvent.click(screen.getByRole("button", { name: "Start learning" }));
    await waitFor(() => expect(enroll).toHaveBeenCalledTimes(1));
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the enrollment failure and a busy button while it runs", () => {
    hook.error = "Enrollment failed. Please try again.";
    hook.enrollingId = "course-1";
    render(<StartLearningAfterPublish courseId="course-1" releaseId="release-9" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Enrollment failed. Please try again.");
    expect(screen.getByRole("button", { name: "Start learning" })).toBeDisabled();
  });
});
