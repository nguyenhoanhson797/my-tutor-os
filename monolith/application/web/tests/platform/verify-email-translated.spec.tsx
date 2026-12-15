import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { VerifyEmailPage } from "@/features/platform/identity/VerifyEmailPage";

// Every key comes back wrapped, so a sentence that skips t() shows up as unwrapped English.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => `«${key}»`,
    i18n: { language: "en" },
  }),
}));

const fixture = vi.hoisted(() => ({ params: new URLSearchParams("") }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => fixture.params,
}));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: null }),
  useOptionalPlatformSession: () => ({ session: null }),
}));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn() };
});

beforeEach(() => {
  fixture.params = new URLSearchParams("");
  vi.mocked(platformFetch).mockReset();
});
afterEach(() => cleanup());

// The failure these pin: the page a verification email opens, in English for every language.
describe("verify email page", () => {
  it("translates the heading and the incomplete-link message", () => {
    render(<VerifyEmailPage />);
    expect(screen.getByRole("heading", { name: "«Verify your email»" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "«This verification link is incomplete. Open the link from your email again.»",
    );
  });

  it("translates the checking message, then the success sentence and its link", async () => {
    fixture.params = new URLSearchParams("token=t1");
    vi.mocked(platformFetch).mockResolvedValue({} as never);
    render(<VerifyEmailPage />);
    expect(screen.getByText("«Checking your link…»")).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "«Your email is verified. You can now create courses, accept invites, and upload files.»",
    );
    expect(screen.getByRole("link", { name: "«Continue learning»" })).toHaveAttribute("href", "/learn/today");
  });

  it("translates the fallback when the failure carries no message", async () => {
    fixture.params = new URLSearchParams("token=t1");
    vi.mocked(platformFetch).mockRejectedValue("offline");
    render(<VerifyEmailPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "«The verification could not be completed. Please retry.»",
    );
  });
});
