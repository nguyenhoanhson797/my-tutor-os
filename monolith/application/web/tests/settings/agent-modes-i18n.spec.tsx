import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { ModeModelPicker } from "@/features/settings/sections/agent/modes/ModeModelPicker";
import { AgentsList } from "@/features/settings/sections/agent/agents/AgentsList";
import { agentSourceLabel } from "@/features/settings/sections/agent/modes/reasons";
import type { AgentCard, AgentModesApi } from "@/lib/agent-modes";
import type { ProviderProfile } from "@/lib/agent-settings";

/**
 * The agent source sentence, read through a real catalogue.
 *
 * `agent-modes.spec.tsx` mocks `t()` as identity, which is right for its job
 * (pinning which keys a component asks for) but blind to a sentence that
 * interpolates an untranslated noun: the key is present, the mode name inside
 * it is not. This spec is the other half - it looks the keys up in the locale
 * files the app ships, interpolates the way i18next does, and renders the real
 * list, so "Follows the Chat mode model." cannot regress into a sentence that
 * names Chat in every language.
 */

const state = vi.hoisted(() => ({
  lang: "fr",
  catalogs: {} as Record<string, Record<string, string>>,
}));

vi.mock("react-i18next", async () => {
  const [en, fr, zh, de, pl, uk, vi] = await Promise.all([
    import("@/locales/en/settings.json"),
    import("@/locales/fr/settings.json"),
    import("@/locales/zh/settings.json"),
    import("@/locales/de/settings.json"),
    import("@/locales/pl/settings.json"),
    import("@/locales/uk/settings.json"),
    import("@/locales/vi/settings.json"),
  ]);
  state.catalogs = {
    en: en.default,
    fr: fr.default,
    zh: zh.default,
    de: de.default,
    pl: pl.default,
    uk: uk.default,
    vi: vi.default,
  };

  // The two behaviours this spec depends on: a key that exists is translated
  // (with {{placeholders}} filled from the values), and a key that does not
  // exists falls back to the caller's defaultValue, never to the raw key.
  const translate = (key: string, values?: Record<string, unknown>): string => {
    const catalog = state.catalogs[state.lang] ?? state.catalogs.en;
    const template = catalog[key];
    if (template === undefined) {
      const fallback = values?.defaultValue;
      return typeof fallback === "string" ? fallback : key;
    }
    return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) =>
      String(values?.[name] ?? ""),
    );
  };

  return { useTranslation: () => ({ t: translate }) };
});

/** A `t` bound to one locale, for the pure-function arms. */
function tFor(lang: string) {
  return (key: string, values?: Record<string, unknown>): string => {
    const catalog = state.catalogs[lang] ?? state.catalogs.en;
    const template = catalog[key];
    if (template === undefined) {
      const fallback = values?.defaultValue;
      return typeof fallback === "string" ? fallback : key;
    }
    return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) =>
      String(values?.[name] ?? ""),
    );
  };
}

const agentInheritingChat: AgentCard = {
  key: "sub:lesson-critic",
  name: "lesson-critic",
  description: "Reads a lesson and says what to fix.",
  builtin: false,
  fixed: false,
  enabled: true,
  available: true,
  source_sha: "def",
  source_text: "---\nname: lesson-critic\n---\nCritique the lesson.",
  binding: null,
  effective: { model: "gpt-4.1-mini", source: "main:chat" },
  tools: [],
  skills: [],
  modes: [],
};

const noApi = {
  setAgentEnabled: async () => {
    throw new Error("not used");
  },
  setAgentModel: async () => {
    throw new Error("not used");
  },
  clearAgentModel: async () => {
    throw new Error("not used");
  },
} as unknown as AgentModesApi;

function renderAgentRow() {
  render(
    <AgentsList
      api={noApi}
      agents={[agentInheritingChat]}
      profiles={[] as ProviderProfile[]}
      canEdit
      onSaved={() => {}}
    />,
  );
  return screen.getByRole("region", { name: "lesson-critic" });
}

it("names the mode in the reader's language in the agent source sentence", () => {
  state.lang = "fr";
  expect(agentSourceLabel(tFor("fr"), "main:chat")).toBe(
    "Suit le modèle du mode Conversation.",
  );

  state.lang = "zh";
  expect(agentSourceLabel(tFor("zh"), "main:chat")).toBe("跟随聊天模式的模型。");

  // The other four translate the noun too; English is unchanged.
  expect(agentSourceLabel(tFor("de"), "main:teach")).toBe(
    "Folgt dem Modell des Modus Unterrichten.",
  );
  expect(agentSourceLabel(tFor("pl"), "main:chat")).toBe(
    "Używa modelu trybu Czat.",
  );
  expect(agentSourceLabel(tFor("uk"), "main:chat")).toBe(
    "Використовує модель режиму Чат.",
  );
  expect(agentSourceLabel(tFor("vi"), "main:chat")).toBe(
    "Dùng mô hình của chế độ Trò chuyện.",
  );
  expect(agentSourceLabel(tFor("en"), "main:chat")).toBe(
    "Follows the Chat mode model.",
  );
});

it("renders the sentence in French without the English mode name", () => {
  state.lang = "fr";
  const row = renderAgentRow();

  expect(
    row.textContent,
  ).toContain("Exécuté sur gpt-4.1-mini. Suit le modèle du mode Conversation.");
  // The noun is translated, so the English token is nowhere in the row.
  expect(row.textContent).not.toMatch(/chat/i);
});

it("renders the sentence in Chinese without the raw source id", () => {
  state.lang = "zh";
  const row = renderAgentRow();

  expect(row.textContent).toContain("运行于gpt-4.1-mini。跟随聊天模式的模型。");
  expect(row.textContent).not.toContain("main:chat");
  expect(row.textContent).not.toMatch(/聊天模式的模型。.*Chat/);
});

it("shows an unresolved stored provider as unavailable, not as the leading option", () => {
  state.lang = "en";
  const PROFILE_ID = "11111111-1111-4111-8111-111111111111";
  render(
    <ModeModelPicker
      label="Chat mode"
      profiles={[] as ProviderProfile[]}
      providerId={PROFILE_ID}
      model="gpt-4.1-mini"
      leading="Follow the default"
      reason="provider_disabled"
      onChange={() => {}}
    />,
  );

  const select = screen.getByLabelText("Chat mode provider") as HTMLSelectElement;
  // A closed select shows its selected option: the disabled one that names the
  // reason, not "Follow the default".
  expect(select.value).toBe(PROFILE_ID);
  expect(select.selectedOptions[0]?.textContent).toContain(
    "Selected provider is unavailable",
  );
  expect(select.selectedOptions[0]?.textContent).toContain(
    "The provider saved for this setting is turned off.",
  );
});
