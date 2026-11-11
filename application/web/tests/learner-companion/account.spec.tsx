import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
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

vi.mock("@/features/platform/api", async () => {
  const actual = await vi.importActual<typeof import("@/features/platform/api")>(
    "@/features/platform/api",
  );
  return { ...actual, platformFetch: vi.fn() };
});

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

describe("account", () => {
  it("exports data only with the password and confirmation phrase", async () => {
    vi.mocked(platformFetch).mockResolvedValue({ user: { email: "alex@example.com" } } as never);
    render(<AccountPage />);

    const exportButton = screen.getByRole("button", { name: "Export my data" });
    expect(exportButton).toBeDisabled();

    // Two "Current password" fields now exist: the export row comes first.
    fireEvent.change(screen.getAllByLabelText("Current password")[0], {
      target: { value: "secret" },
    });
    fireEvent.change(screen.getByLabelText("Type EXPORT"), {
      target: { value: "EXPORT" },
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
    fireEvent.change(screen.getByLabelText("Type EXPORT"), {
      target: { value: "EXPORT" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Export my data" }));

    expect(await screen.findByText("Password did not match.")).toBeInTheDocument();
  });
});
