import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SubagentSettingsEditor } from "@/features/settings/components/SubagentSettingsEditor";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: (...args: unknown[]) => mocks.fetch(...args),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@/features/settings/store/SettingsStore", () => ({
  useSettings: () => ({ applying: false, draftRevision: 0 }),
}));
vi.mock("@/features/settings/store/useStagedSettings", () => ({
  useStagedSettings: (_key: string, live: unknown, setLive: unknown) => [live, setLive],
}));

beforeEach(() => {
  vi.useFakeTimers();
  // The backend probe stalls: the request never resolves.
  mocks.fetch.mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  vi.useRealTimers();
  mocks.fetch.mockReset();
});

it("stops loading after 12 s and offers Retry when the agent probe never answers", async () => {
  render(<SubagentSettingsEditor kind="claude_code" />);
  expect(screen.getByText(/Loading/)).toBeInTheDocument();

  await act(() => vi.advanceTimersByTimeAsync(11_999));
  expect(screen.getByText(/Loading/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.queryByText(/Loading/)).toBeNull();
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});
