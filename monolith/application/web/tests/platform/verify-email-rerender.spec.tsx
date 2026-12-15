import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { VerifyEmailPage } from "@/features/platform/identity/VerifyEmailPage";

// A router object can change identity between renders. The confirmation must still
// show its result after such a re-render, because the server has already spent the token.
const fixture = vi.hoisted(() => ({ params: new URLSearchParams("token=rerender-token") }));

vi.mock("next/navigation", () => ({
  // A new router object on every render, as a changing router context would produce.
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => fixture.params,
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: null }),
  useOptionalPlatformSession: () => ({ session: null }),
}));

vi.mock("@/shared/api/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn() };
});

afterEach(() => cleanup());

it("keeps the success message when the router identity changes during the request", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  const { rerender } = render(<VerifyEmailPage />);
  rerender(<VerifyEmailPage />);
  expect(await screen.findByRole("status")).toHaveTextContent("Your email is verified");
});
