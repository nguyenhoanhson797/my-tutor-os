import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  Advanced,
  Expert,
  ModelPicker,
  ParamsForm,
  SecretField,
  SettingsPageShell,
  isStagedChanged,
} from "@/features/settings/components/kit";
import {
  defaultCatalog,
  type Catalog,
} from "@/features/settings/store/SettingsStore";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/settings/general",
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      Object.entries(values ?? {}).reduce(
        (text, [name, value]) =>
          text.split("{{" + name + "}}").join(String(value)),
        key,
      ),
    i18n: { language: "en", resolvedLanguage: "en" },
  }),
}));
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => ({
    codeBlockTheme: "github",
    codeBlockShowLineNumbers: true,
    codeBlockWrapLongLines: false,
    setCodeBlockTheme: vi.fn(),
    setCodeBlockShowLineNumbers: vi.fn(),
    setCodeBlockWrapLongLines: vi.fn(),
  }),
}));

beforeEach(() => {
  localStorage.clear();
});

/** Mirrors a useStagedSettings page: staged edits, save commits, reset discards. */
function StagedHarness() {
  const [saved, setSaved] = useState({ label: "Saved" });
  const [staged, setStaged] = useState(saved);
  return (
    <SettingsPageShell
      title="Kit page"
      changed={isStagedChanged(staged, saved)}
      onReset={() => setStaged(saved)}
    >
      <p data-testid="staged-value">{staged.label}</p>
      <button type="button" onClick={() => setStaged({ label: "Edited" })}>
        Edit
      </button>
      <button type="button" onClick={() => setSaved(staged)}>
        Save staged
      </button>
    </SettingsPageShell>
  );
}

it("isStagedChanged follows the hook's JSON comparison", () => {
  expect(isStagedChanged({ a: 1 }, { a: 1 })).toBe(false);
  expect(isStagedChanged({ a: 2 }, { a: 1 })).toBe(true);
  expect(isStagedChanged("x", "x")).toBe(false);
});

it("shows the Changed badge only while staged differs from saved, and Reset discards to saved", () => {
  render(<StagedHarness />);

  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
  expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const badge = screen.getByLabelText("Unsaved changes");
  expect(badge).toHaveTextContent("Changed");
  expect(screen.getByRole("button", { name: "Reset" })).not.toBeDisabled();

  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByTestId("staged-value")).toHaveTextContent("Saved");
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
});

it("Save commits the staged value and clears the Changed badge", () => {
  render(<StagedHarness />);

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save staged" }));
  expect(screen.getByTestId("staged-value")).toHaveTextContent("Edited");
  expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
});

/** Parent owns the save: success clears value + sets last4, refusal clears value. */
function SecretHarness() {
  const [value, setValue] = useState("");
  const [last4, setLast4] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  return (
    <div>
      <SecretField
        value={value}
        onChange={setValue}
        last4={last4}
        error={error}
      />
      <button
        type="button"
        onClick={() => {
          setValue("");
          setError("The provider refused this key.");
        }}
      >
        Simulate refusal
      </button>
      <button
        type="button"
        onClick={() => {
          setLast4(value.trim().slice(-4));
          setValue("");
          setError(undefined);
        }}
      >
        Simulate save
      </button>
    </div>
  );
}

const SECRET = "sk-live-secret-9876";

it("SecretField masks while typing, clears on refusal, and never renders the secret as text", () => {
  render(<SecretHarness />);

  const input = screen.getByLabelText("API key");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "new-password");
  fireEvent.change(input, { target: { value: SECRET } });
  expect(input).toHaveValue(SECRET);
  expect(document.body.textContent).not.toContain(SECRET);

  const show = screen.getByRole("button", { name: "Show key" });
  expect(show).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(show);
  expect(screen.getByLabelText("API key")).toHaveAttribute("type", "text");
  expect(screen.getByRole("button", { name: "Hide key" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  fireEvent.click(screen.getByRole("button", { name: "Simulate refusal" }));
  expect(screen.getByLabelText("API key")).toHaveValue("");
  expect(screen.getByText("The provider refused this key.")).toBeInTheDocument();
  expect(document.body.textContent).not.toContain(SECRET);
});

it("SecretField shows only the last four after save and unmounts the input", () => {
  render(<SecretHarness />);

  fireEvent.change(screen.getByLabelText("API key"), {
    target: { value: SECRET },
  });
  fireEvent.click(screen.getByRole("button", { name: "Simulate save" }));

  expect(screen.queryByLabelText("API key")).toBeNull();
  expect(screen.getByText(/•••• •••• •••• 9876/)).toBeInTheDocument();
  expect(screen.getByText("Key saved")).toBeInTheDocument();
  expect(document.body.textContent).not.toContain(SECRET);

  fireEvent.click(screen.getByRole("button", { name: "Replace key" }));
  expect(screen.getByLabelText("API key")).toHaveValue("");
});

function catalogFixture(): Catalog {
  const catalog = defaultCatalog();
  catalog.services.llm = {
    active_profile_id: "llm-first",
    active_model_id: "llm-first-model",
    profiles: ["first", "second"].map((name) => ({
      id: `llm-${name}`,
      name,
      binding: "custom",
      base_url: "https://example.invalid/v1",
      api_key: "",
      api_version: "",
      models: [
        { id: `llm-${name}-model`, name: `${name} model`, model: `${name}-model` },
      ],
    })),
  };
  return catalog;
}

it("ModelPicker lists catalog models as model · provider and reports the row key", () => {
  const onChange = vi.fn();
  render(
    <ModelPicker
      catalog={catalogFixture()}
      services={["llm"]}
      label="Chat model"
      value="llm:llm-first:llm-first-model"
      onChange={onChange}
    />,
  );

  const select = screen.getByLabelText("Chat model");
  expect(select).toHaveValue("llm:llm-first:llm-first-model");
  expect(screen.getByRole("option", { name: /first model/ })).toBeInTheDocument();

  fireEvent.change(select, { target: { value: "llm:llm-second:llm-second-model" } });
  expect(onChange).toHaveBeenCalledWith("llm:llm-second:llm-second-model");
});

it("ModelPicker names an unavailable stored value instead of silently switching", () => {
  render(
    <ModelPicker
      catalog={catalogFixture()}
      services={["llm"]}
      label="Chat model"
      value="llm:gone:gone-model"
      onChange={vi.fn()}
      leading={{ value: "inherit", label: "Follow the chat model" }}
    />,
  );

  expect(
    screen.getByRole("option", {
      name: "Selected model is unavailable — choose another",
    }),
  ).toBeDisabled();
});

it("ParamsForm edits numeric params with labels and ignores empty input", () => {
  const onChange = vi.fn();
  render(
    <ParamsForm
      params={[
        { key: "temperature", label: "Temperature", min: 0, max: 2, step: 0.1 },
        { key: "max_tokens", label: "Max tokens", integer: true, min: 1 },
      ]}
      values={{ temperature: 0.7, max_tokens: 1024 }}
      onChange={onChange}
    />,
  );

  fireEvent.change(screen.getByLabelText("Temperature"), {
    target: { value: "1.2" },
  });
  expect(onChange).toHaveBeenCalledWith("temperature", 1.2);

  fireEvent.change(screen.getByLabelText("Max tokens"), {
    target: { value: "2048.9" },
  });
  expect(onChange).toHaveBeenCalledWith("max_tokens", 2048);

  onChange.mockClear();
  fireEvent.change(screen.getByLabelText("Temperature"), {
    target: { value: "" },
  });
  expect(onChange).not.toHaveBeenCalled();
});

it("SettingsPageShell passes an optional icon through to the page header", () => {
  render(
    <SettingsPageShell
      title="AI & Models"
      description="Choose the model the tutor uses."
      icon={<span data-testid="page-icon">sparkle</span>}
    >
      <p>page body</p>
    </SettingsPageShell>,
  );

  expect(screen.getByTestId("page-icon")).toBeInTheDocument();
});

it("SettingsPageShell keeps rendering without an icon (General's call site)", () => {
  render(
    <SettingsPageShell title="General" description="How the app looks and talks.">
      <p>page body</p>
    </SettingsPageShell>,
  );

  expect(screen.queryByTestId("page-icon")).toBeNull();
  expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
});

it("Advanced can keep mounted children while collapsed (AI & Models usage)", () => {
  render(
    <Advanced pageKey="kit-keep" summary="Usage behind a click" keepMounted>
      <p>usage child</p>
    </Advanced>,
  );

  const toggle = screen.getByRole("button", { name: /^Advanced/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  // Collapsed: the content is mounted but zero-height and visibility-hidden
  // (Tailwind `invisible h-0 overflow-hidden`), so it takes no space and is not
  // painted. jsdom does not apply the stylesheet, so assert the collapsed
  // marker + classes; the real render is checked by the capture harness.
  const collapsed = screen.getByText("usage child").closest("[data-settings-layer-collapsed]");
  expect(collapsed).not.toBeNull();
  expect(collapsed).toHaveClass("invisible", "h-0", "overflow-hidden");

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByText("usage child")?.closest("[data-settings-layer-collapsed]")).toBeNull();
  expect(screen.getByText("usage child")).toBeInTheDocument();
});

it("Advanced and Expert start collapsed, mount children on open, and remember per page", () => {  render(
    <>
      <Advanced pageKey="kit-test" summary="More kit settings">
        <p>advanced child</p>
      </Advanced>
      <Expert pageKey="kit-test" summary="Rare knobs">
        <p>expert child</p>
      </Expert>
    </>,
  );

  expect(screen.queryByText("advanced child")).toBeNull();
  expect(screen.queryByText("expert child")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /^Advanced/ }));
  expect(screen.getByText("advanced child")).toBeInTheDocument();
  expect(localStorage.getItem("mytutoros:settings-advanced-open:kit-test")).toBe("1");

  fireEvent.click(screen.getByRole("button", { name: /^Expert/ }));
  expect(screen.getByText("expert child")).toBeInTheDocument();
  expect(localStorage.getItem("mytutoros:settings-expert-open:kit-test")).toBe("1");
});
