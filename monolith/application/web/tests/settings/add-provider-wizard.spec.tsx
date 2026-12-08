import { act } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { AddProviderWizard } from "@/features/settings/sections/agent/AddProviderWizard";
import { PlatformApiError } from "@/shared/api/platform";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(values[name] ?? ""))
        : key,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function openWizard(onCreate = vi.fn(), canEdit = true) {
  render(
    <AddProviderWizard
      open={true}
      canEdit={canEdit}
      onClose={vi.fn()}
      onCreate={onCreate}
    />,
  );
  return screen.getByRole("dialog", { name: "Add provider" });
}

it("starts on the Provider step, with a known provider disabled and the custom endpoint chosen", () => {
  const sheet = openWizard();

  expect(within(sheet).getByText("Step 1 of 3 · Provider")).toBeTruthy();
  expect(within(sheet).getByRole("button", { name: /Known provider/ })).toHaveProperty(
    "disabled",
    true,
  );
  expect(
    within(sheet).getByRole("button", { name: /Custom endpoint/ }).getAttribute("aria-pressed"),
  ).toBe("true");
});

it("filters the provider grid with the search field", () => {
  const sheet = openWizard();

  fireEvent.change(within(sheet).getByRole("searchbox", { name: "Search providers" }), {
    target: { value: "zzz" },
  });
  expect(within(sheet).queryByRole("button", { name: /Custom endpoint/ })).toBeNull();
  expect(within(sheet).getByText("No providers match")).toBeTruthy();
});

it("walks Identity and Config, goes back without losing the name, and adds the instance", async () => {
  const onCreate = vi.fn(async () => ({}) as never);
  const sheet = openWizard(onCreate);

  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  expect(within(sheet).getByText("Step 2 of 3 · Identity")).toBeTruthy();
  fireEvent.change(within(sheet).getByLabelText("Name"), { target: { value: "Work gateway" } });

  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  expect(within(sheet).getByText("Step 3 of 3 · Config")).toBeTruthy();

  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Back" }));
  });
  expect((within(sheet).getByLabelText("Name") as HTMLInputElement).value).toBe("Work gateway");

  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  fireEvent.change(within(sheet).getByLabelText(/Base URL/), {
    target: { value: "https://api.example.test/v1" },
  });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Add instance" }));
  });

  expect(onCreate).toHaveBeenCalledWith({
    name: "Work gateway",
    base_url: "https://api.example.test/v1",
  });
});

it("keeps Next disabled on Identity until a name is typed", async () => {
  const sheet = openWizard();

  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  expect(within(sheet).getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
});

it("sends the person back to Identity when the server names the name as taken", async () => {
  const taken = new PlatformApiError(422, {
    code: "validation_error",
    message: "A profile with this name already exists",
    details: { fields: { name: "name_taken" } },
  } as never);
  const onCreate = vi.fn(async () => {
    throw taken;
  });
  const sheet = openWizard(onCreate);

  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  fireEvent.change(within(sheet).getByLabelText("Name"), { target: { value: "Dup" } });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  fireEvent.change(within(sheet).getByLabelText(/Base URL/), {
    target: { value: "https://api.example.test/v1" },
  });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Add instance" }));
  });

  expect(await within(sheet).findByText("Step 2 of 3 · Identity")).toBeTruthy();
  expect(within(sheet).getByText("A provider with this name already exists.")).toBeTruthy();
});
