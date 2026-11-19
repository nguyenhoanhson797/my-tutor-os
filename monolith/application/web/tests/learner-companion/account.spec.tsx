import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { AccountPage } from "@/features/learner-home/AccountPage";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

const profile = vi.hoisted(() => ({ verified: true }));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({
    session: {
      user: { id: "u1", email: "alex@example.com", display_name: "Alex", email_verified: profile.verified },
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

beforeEach(() => {
  profile.verified = true;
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

describe("account", () => {
  // The failure this pins: asking the learner to type the word EXPORT the server wants, which the page can send itself.
  it("exports data with only the password, sending the confirmation phrase itself", async () => {
    vi.mocked(platformFetch).mockResolvedValue({ user: { email: "alex@example.com" } } as never);
    render(<AccountPage />);

    const exportButton = screen.getByRole("button", { name: "Export my data" });
    expect(exportButton).toBeDisabled();
    expect(screen.queryByLabelText("Type EXPORT")).toBeNull();

    // Two "Current password" fields now exist: the export row comes first.
    fireEvent.change(screen.getAllByLabelText("Current password")[0], {
      target: { value: "secret" },
    });
    await waitFor(() => expect(exportButton).toBeEnabled());
    fireEvent.click(exportButton);

    expect(
      await screen.findByText("Your account export is ready. Store it privately."),
    ).toBeInTheDocument();
    expect(platformFetch).toHaveBeenCalledWith("/account/export", {
      method: "POST",
      body: { password: "secret", confirmation: "EXPORT" },
    });
  });

  it("deletes the account only with the password and DELETE", async () => {
    vi.mocked(platformFetch).mockResolvedValue({} as never);
    render(<AccountPage />);

    const deleteButton = screen.getByRole("button", { name: "Delete my account" });
    expect(deleteButton).toBeDisabled();

    // The danger zone's password field comes after the export row's.
    fireEvent.change(screen.getAllByLabelText("Current password")[1], {
      target: { value: "secret" },
    });
    fireEvent.change(screen.getByLabelText("Type DELETE"), {
      target: { value: "DELETE" },
    });
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);

    expect(
      await screen.findByText(
        "Your account is disabled. Deletion processing and any required content review will continue. Backups expire within 30 days.",
      ),
    ).toBeInTheDocument();
    expect(platformFetch).toHaveBeenCalledWith("/account/delete", {
      method: "POST",
      body: { password: "secret", confirmation: "DELETE" },
    });
  });

  it("shows the profile and surfaces request errors", async () => {
    vi.mocked(platformFetch).mockRejectedValue(new Error("Password did not match."));
    render(<AccountPage />);

    expect(screen.getByText("Alex")).toBeInTheDocument();
    expect(screen.getByText("alex@example.com")).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("Current password")[0], { target: { value: "wrong" } });
    fireEvent.click(await screen.findByRole("button", { name: "Export my data" }));

    expect(await screen.findByText("Password did not match.")).toBeInTheDocument();
  });

  // The failure this pins: an "Unverified" badge with nothing the learner can do about it.
  it("lets an unverified learner request a verification email, once per click", async () => {
    profile.verified = false;
    let finish: () => void = () => undefined;
    vi.mocked(platformFetch).mockImplementation(
      () => new Promise(resolve => { finish = () => resolve({} as never); }),
    );
    render(<AccountPage />);

    const request = screen.getByRole("button", { name: "Request verification email" });
    fireEvent.click(request);
    await waitFor(() => expect(request).toBeDisabled());
    fireEvent.click(request);
    expect(platformFetch).toHaveBeenCalledTimes(1);
    expect(platformFetch).toHaveBeenCalledWith("/auth/verification/request", { method: "POST", body: {} });

    finish();
    expect(await screen.findByRole("status")).toHaveTextContent("Verification request accepted. Check your email.");
    await waitFor(() => expect(request).toBeEnabled());
  });

  it("says so when the verification request fails", async () => {
    profile.verified = false;
    vi.mocked(platformFetch).mockRejectedValue(new Error("Too many requests."));
    render(<AccountPage />);

    fireEvent.click(screen.getByRole("button", { name: "Request verification email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests.");
  });

  it("offers no verification request once the email is verified", () => {
    render(<AccountPage />);
    expect(screen.getByText("Verified")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request verification email" })).toBeNull();
  });
});
