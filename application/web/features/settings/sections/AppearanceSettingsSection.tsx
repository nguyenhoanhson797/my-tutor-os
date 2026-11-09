"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import type { CodeBlockThemeId } from "@/components/common/code-block-themes";
import { CODE_BLOCK_THEME_OPTIONS } from "@/components/common/code-block-themes";
import { Toggle } from "@/components/settings/Toggle";
import { useUiSettings } from "@/features/settings/store";
import { ThemePreviewCard } from "@/components/settings/ThemePreviewCard";
import { SegmentedControl } from "@/shared/ui";
import { THEMES, themeHasDark } from "@/shared/design";
import {
  appearanceThemeIds,
  resolveMode,
  subscribeToSystemScheme,
  systemPrefersDark,
  type ColorMode,
  type Theme,
} from "@/lib/theme";
import {
  SettingRow,
  SettingSection,
  SettingsPageHeader,
  selectClass,
  selectOptionClass,
} from "@/components/settings/shared";

const CODE_BLOCK_PREVIEW_SNIPPET = `def fibonacci(n):
    """Generate the first n Fibonacci numbers."""
    a, b = 0, 1
    result = []
    for _ in range(n):
        result.append(a)
        a, b = b, a + b
    return result


# Build a deliberately long summary so the wrapping preference is easy to see
summary = f"First twenty Fibonacci values rendered with the selected syntax theme, line-number setting, and wrapping preference: {', '.join(str(value) for value in fibonacci(20))}"
print(summary)
`;

const RichCodeBlockPreview = dynamic(
  () => import("@/components/common/RichCodeBlock"),
  { ssr: false },
);

export default function AppearanceSettingsPage() {
  const { t } = useTranslation();
  const {
    theme,
    colorMode,
    codeBlockTheme,
    codeBlockShowLineNumbers,
    codeBlockWrapLongLines,
    updateTheme,
    updateColorMode,
    updateCodeBlockTheme,
    updateCodeBlockShowLineNumbers,
    updateCodeBlockWrapLongLines,
  } = useUiSettings();

  // The OS preference previews Match system, and follows changes while the page is open.
  const systemDark = useSyncExternalStore(
    subscribeToSystemScheme,
    systemPrefersDark,
    () => false,
  );
  // A theme without a dark set always paints light, so the control shows Light for it.
  // The staged preference is kept, so switching back to a dark theme restores it.
  const supportsDark = themeHasDark(theme);
  const shownMode: ColorMode = supportsDark ? colorMode : "light";

  // All code-block values come straight from the settings context (backed by
  // AppShellContext, the single source of truth), so the toggles reflect the
  // current preference without any local mirror state.
  const handleShowLineNumbersChange = (next: boolean) => {
    void updateCodeBlockShowLineNumbers(next);
  };

  const handleWrapLongLinesChange = (next: boolean) => {
    void updateCodeBlockWrapLongLines(next);
  };

  // Theme labels come from the generated registry, so a new theme needs no
  // edit here.
  const themeLabels = Object.fromEntries(
    appearanceThemeIds().map(id => [id, t(THEMES[id].label)]),
  ) as Record<Theme, string>;

  return (
    <div data-tour="tour-appearance">
      <SettingsPageHeader
        title={t("Appearance")}
        description={t(
          "Customize the visual theme and code blocks. Apply changes using the bar below.",
        )}
      />

      <SettingSection
        title={t("Theme")}
        description={t("Pick a theme and whether it shows light or dark.")}
      >
        <div className="py-3.5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {appearanceThemeIds().map((id) => (
              <ThemePreviewCard
                key={id}
                theme={id}
                label={themeLabels[id]}
                mode={resolveMode(colorMode, id, systemDark)}
                selected={theme === id}
                onSelect={updateTheme}
              />
            ))}
          </div>
        </div>

        <SettingRow
          title={t("Mode")}
          control={
            <SegmentedControl<ColorMode>
              label={t("Mode")}
              value={shownMode}
              onChange={(next) => void updateColorMode(next)}
              options={[
                { value: "light", label: t("Light") },
                { value: "dark", label: t("Dark"), disabled: !supportsDark },
                {
                  value: "system",
                  label: t("Match system"),
                  disabled: !supportsDark,
                },
              ]}
            />
          }
        />
        {!supportsDark && (
          <p className="pb-3 text-xs leading-relaxed text-muted-foreground">
            {t("This theme has no dark version.")}
          </p>
        )}
      </SettingSection>

      <SettingSection
        title={t("Code blocks")}
        description={t(
          "Choose how code snippets look across the app after you apply changes.",
        )}
      >
        <div className="border-t border-border/50 py-3.5 first:border-t-0">
          <div className="text-size-compact font-label text-foreground">
            {t("Preview")}
          </div>
          <p className="mb-3 mt-1 text-size-xs leading-relaxed text-muted-foreground">
            {t("Updates live as you change the settings below.")}
          </p>
          <RichCodeBlockPreview
            raw={CODE_BLOCK_PREVIEW_SNIPPET}
            lang="python"
          />
        </div>

        <SettingRow
          title={t("Syntax theme")}
          description={t(
            "Select the Prism theme used for highlighted code blocks.",
          )}
          control={
            <select
              value={codeBlockTheme}
              onChange={(event) =>
                void updateCodeBlockTheme(
                  event.target.value as CodeBlockThemeId,
                )
              }
              className={`${selectClass} min-w-select-wide pr-8`}
            >
              {CODE_BLOCK_THEME_OPTIONS.map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                  className={selectOptionClass}
                >
                  {option.label}
                </option>
              ))}
            </select>
          }
        />

        <SettingRow
          title={t("Show line numbers")}
          description={t(
            "Display a gutter with line numbers beside each code block.",
          )}
          control={
            <Toggle
              checked={codeBlockShowLineNumbers}
              onChange={handleShowLineNumbersChange}
            />
          }
        />

        <SettingRow
          title={t("Wrap long lines")}
          description={t(
            "Wrap long code lines instead of forcing horizontal scrolling.",
          )}
          control={
            <Toggle
              checked={codeBlockWrapLongLines}
              onChange={handleWrapLongLinesChange}
            />
          }
        />
      </SettingSection>
    </div>
  );
}
