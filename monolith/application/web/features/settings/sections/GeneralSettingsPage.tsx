"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { APP_LANGUAGES, isAppLanguage, type AppLanguage } from "@/i18n/init";
import AgentSetupHelp from "@/features/settings/components/AgentSetupHelp";
import {
  Advanced,
  SettingsPageShell,
} from "@/features/settings/components/kit";
import { ThemePreviewCard } from "@/features/settings/components/ThemePreviewCard";
import { Toggle } from "@/features/settings/components/Toggle";
import {
  SettingRow,
  SettingSection,
} from "@/features/settings/components/shared";
import type { CodeBlockThemeId } from "@/features/settings/model/code-block-theme-options";
import { CODE_BLOCK_THEME_OPTIONS } from "@/features/settings/model/code-block-theme-options";
import NetworkSettingsSection from "@/features/settings/sections/NetworkSettingsSection";
import StartersSettingsSection from "@/features/settings/sections/StartersSettingsSection";
import { RESPONSE_LANGUAGE_OPTIONS, useUiSettings } from "@/features/settings/store";
import { useSettings } from "@/features/settings/store/SettingsStore";
import { Select } from "@/shared/ui/antd";
import { SegmentedControl } from "@/shared/ui/controls";
import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import { THEMES } from "@/shared/design/generated/tokens";
import { themeHasDark } from "@/shared/design/runtime-core";
import {
  appearanceThemeIds,
  resolveMode,
  subscribeToSystemScheme,
  systemPrefersDark,
  type ColorMode,
  type Theme,
} from "@/shared/design/theme";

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
  () => import("@/features/settings/components/RichCodeBlock"),
  { ssr: false },
);

// A sub-panel, not first paint: its code and strings stay out of the /settings chunk.
const MarketplaceAccountCard = dynamic(
  () => import("@/features/settings/sections/marketplace/MarketplaceAccountCard"),
  { ssr: false },
);

// The local half of the marketplace round trip (export/import through this product's own API),
// loaded with the card's publish panel rather than with first paint. The marketplace seam stays
// pure: the card receives these operations, it never imports them.
const loadLocalPackage = async (): Promise<import("@/features/settings/sections/marketplace/publish-install").LocalPackageOps> =>
  (await import("@/features/settings/sections/marketplace-local/localPackage")).localPackageOps;

function LanguageSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: AppLanguage) => void;
}) {
  const { t } = useTranslation();
  return (
    <Select
      aria-label={label}
      className="min-w-select"
      value={value}
      onChange={(next) => {
        const code = String(next);
        if (isAppLanguage(code)) onChange(code);
      }}
      options={APP_LANGUAGES.map(({ code, labelKey }) => ({
        value: code,
        label: t(labelKey),
      }))}
    />
  );
}

/**
 * General — "How does the app look and talk?"
 *
 * Built on the shared settings kit (page shell + Advanced layer). Essentials:
 * interface language, response language, theme, and mode. Advanced:
 * code blocks, plus the legacy-service sections General absorbed (conversation
 * starters and network/proxy). The plan gives General no Expert content, so the
 * Expert layer arrives with AI & Models rather than being invented here.
 * These preferences apply immediately (useUiPreferences), so the shell shows
 * no Changed/Reset affordance here — those belong to staged pages.
 */
export default function GeneralSettingsPage() {
  const { t } = useTranslation();
  // Inlined by next.config.js at build time, so a desktop window can always
  // prove which web bundle it is showing.
  const appVersion =
    (process.env.NEXT_PUBLIC_APP_VERSION ?? "").trim() || "unknown";
  const buildCommit = (process.env.NEXT_PUBLIC_BUILD_COMMIT ?? "").trim();
  const buildStamp = `${appVersion} · ${buildCommit || "unknown"}`;
  const {
    language,
    responseLanguage,
    theme,
    colorMode,
    codeBlockTheme,
    codeBlockShowLineNumbers,
    codeBlockWrapLongLines,
    updateLanguage,
    updateResponseLanguage,
    updateTheme,
    updateColorMode,
    updateCodeBlockTheme,
    updateCodeBlockShowLineNumbers,
    updateCodeBlockWrapLongLines,
  } = useUiSettings();
  const { catalogEditable, legacyAvailable } = useSettings();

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

  // Theme labels come from the generated registry, so a new theme needs no
  // edit here.
  const themeLabels = Object.fromEntries(
    appearanceThemeIds().map((id) => [id, t(THEMES[id].label)]),
  ) as Record<Theme, string>;

  return (
    <SettingsPageShell
      tourId="tour-general"
      title={t("General")}
      description={t("How the app looks and talks.")}
    >
      <SettingSection title={t("Language")}>
        <SettingRow
          title={t("Interface language")}
          description={t(
            "Controls navigation, settings, and status text only.",
          )}
          control={
            <LanguageSelect
              label={t("Interface language")}
              value={language}
              onChange={updateLanguage}
            />
          }
        />
        <SettingRow
          title={t("Model output language")}
          description={t(
            "Sets the default language for chat and capability responses.",
          )}
          control={
            <Select
              aria-label={t("Model output language")}
              value={responseLanguage}
              onChange={(next) =>
                void updateResponseLanguage(
                  String(next) as typeof responseLanguage,
                )
              }
              className="min-w-select"
              options={RESPONSE_LANGUAGE_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
            />
          }
        />
      </SettingSection>

      <SettingSection
        title={t("Appearance")}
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

      <Advanced
        pageKey="general"
        summary={t("Code blocks, conversation starters, network, and proxy")}
      >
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
              <Select
                value={codeBlockTheme}
                onChange={(value) =>
                  void updateCodeBlockTheme(String(value) as CodeBlockThemeId)
                }
                className="min-w-select-wide"
                options={CODE_BLOCK_THEME_OPTIONS.map((option) => ({
                  value: option.id,
                  label: option.label,
                }))}
              />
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
                label={t("Show line numbers")}
                onChange={(next) => void updateCodeBlockShowLineNumbers(next)}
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
                label={t("Wrap long lines")}
                onChange={(next) => void updateCodeBlockWrapLongLines(next)}
              />
            }
          />
        </SettingSection>

        {legacyAvailable && (
          <>
            <StartersSettingsSection embedded />
            <NetworkSettingsSection embedded />
          </>
        )}

        {catalogEditable && (
          <>
            <SettingSection
              title={t("Set up chat first")}
              description={t(
                "Connect a provider and choose a language model. Other services are optional.",
              )}
            >
              <AgentSetupHelp />
              {[
                {
                  href: "/settings/connections",
                  title: t("1. Connect a provider"),
                  description: t(
                    "Add your provider and credentials, then test the connection.",
                  ),
                },
                {
                  href: "/settings/llm",
                  title: t("2. Choose a chat model"),
                  description: t(
                    "Add a language model, test it, and select it as the default for conversations.",
                  ),
                },
                {
                  href: "/settings/status",
                  title: t("3. Apply and check"),
                  description: t(
                    "Apply your changes using the bottom bar, then check service status before starting a conversation.",
                  ),
                },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-center justify-between gap-5 border-b border-border/50 py-4 last:border-0 rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <div>
                    <div className="text-size-sm font-label">{item.title}</div>
                    <p className="mt-1 text-size-compact leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                  <ArrowRight size={17} className="shrink-0 text-muted-foreground" />
                </Link>
              ))}
            </SettingSection>
            <SettingSection
              title={t("Add more when you need it")}
              description={t("These services are not required for basic chat.")}
            >
              {[
                {
                  href: "/settings/embedding",
                  title: t("Knowledge search"),
                  description: t(
                    "Configure an embedding model before indexing a knowledge base.",
                  ),
                },
                {
                  href: "/settings/search",
                  title: t("Web search"),
                  description: t(
                    "Connect a search service to find information on the web.",
                  ),
                },
                {
                  href: "/settings/task-models",
                  title: t("Background task models"),
                  description: t(
                    "Choose models for automatic tasks such as titles and suggestions.",
                  ),
                },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-center justify-between gap-5 border-b border-border/50 py-4 last:border-0 rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <div>
                    <div className="text-size-sm font-label">{item.title}</div>
                    <p className="mt-1 text-size-compact text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                  <ArrowRight size={17} className="shrink-0 text-muted-foreground" />
                </Link>
              ))}
            </SettingSection>
          </>
        )}
      </Advanced>

      <MarketplaceAccountCard loadLocalPackage={loadLocalPackage} />

      {/*
        Settings > About is folded into General by the six-page plan
        (`about: "general"` in settings-nav), so the build stamp lives here:
        the Settings > About link still lands on a page that names the exact
        version and commit the running window was built from.
      */}
      <SettingSection
        title={t("About this build")}
        description={t(
          "The version and commit of the web bundle running in this window.",
        )}
      >
        <SettingRow
          title={t("Version and build")}
          description={t("Injected when this bundle was built.")}
          control={
            <span data-testid="web-build-stamp" data-build-commit={buildCommit}>
              <code className="rounded-control bg-muted px-2 py-1 text-size-xs text-foreground">
                {buildStamp}
              </code>
            </span>
          }
        />
      </SettingSection>
    </SettingsPageShell>
  );
}
