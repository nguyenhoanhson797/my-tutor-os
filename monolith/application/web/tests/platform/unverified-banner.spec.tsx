import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionView } from "@/shared/contracts/platform";
import { UnverifiedEmailBanner } from "@/features/platform/identity/UnverifiedEmailBanner";

// The banner is a standing nudge for a signed-in account whose email is not verified. It must not
// appear for a signed-out visitor and must disappear the moment the address is verified.

const state = vi.hoisted(() => ({ session: null as SessionView | null }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: state.session }),
}));

function sessionWith(verified: boolean): SessionView {
  return {
    user: {
      id: "user-1",
      email: "ada@example.com",
      display_name: "Ada",
      email_verified: verified,
    },
    tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
    memberships: [],
    csrf_token: "csrf",
    permissions: [],
  };
}

beforeEach(() => {
  state.session = null;
});

afterEach(() => cleanup());

describe("UnverifiedEmailBanner", () => {
  it("stays out of the way for a signed-out visitor", () => {
    const { container } = render(<UnverifiedEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("stays out of the way once the email is verified", () => {
    state.session = sessionWith(true);
    const { container } = render(<UnverifiedEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("nudges an unverified account towards the verification page", () => {
    state.session = sessionWith(false);
    render(<UnverifiedEmailBanner />);
    expect(screen.getByRole("heading", { name: "Verify your email" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Verify now" })).toHaveAttribute(
      "href",
      "/verify-email",
    );
    // A naming region, not a live one: every page load must not announce it again.
    expect(screen.getByRole("region", { name: "Verify your email" })).toBeInTheDocument();
  });
});
