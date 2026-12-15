"use client";

/* eslint-disable i18n/no-literal-ui-text -- internal reference page; labels are component/token names, not product copy */

import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Compass, Layers, Palette, Type } from "lucide-react";

import {
  Badge,
  Button,
  Callout,
  Card,
  CardGrid,
  BrandLogo,
  EmptyState,
  Field,
  IconChip,
  LessonOutline,
  LessonOrdinalChip,
  OverlayPanel,
  ProgressBar,
  StatTile,
  StatusChip,
} from "@/shared/ui";
import { ConfigProvider, Input } from "@/shared/ui/antd";
import { SearchField, SegmentedControl } from "@/shared/ui/controls";
import { Select } from "@/shared/ui/Select";
import { COMPONENT_REGISTRY } from "@/shared/ui/registry";
import { themeLabel } from "@/features/design/theme-label";
import { A2UIOverridesSection } from "@/features/design/A2UIOverridesSection";
import { THEMES, THEME_IDS, type ResolvedMode } from "@/shared/design/generated/tokens";
import {
  getThemeDefinition,
  registerTheme,
  themeFrameVars,
} from "@/shared/design/runtime";
import { themeHasDark } from "@/shared/design/runtime-core";
import { useTheme } from "@/shared/design/ThemeProvider";

const SWATCH_ROLES = [
  "canvas",
  "surface",
  "surfaceMuted",
  "text",
  "textMuted",
  "border",
  "brand",
  "brandSoft",
  "teal",
  "violet",
  "rose",
  "warning",
  "success",
  "danger",
  "info",
] as const;

const BUTTON_VARIANTS = [
  "primary",
  "ink",
  "secondary",
  "soft",
  "success",
  "start",
  "danger",
  "danger-soft",
  "danger-text",
  "outline",
  "ghost",
  "link",
] as const;

const BADGE_TONES = ["neutral", "info", "success", "warning", "danger", "violet", "rose", "teal"] as const;

const ICON_TONES = ["info", "success", "warning", "violet", "rose", "teal"] as const;

/**
 * One theme rendered in one mode. The variables are scoped to this element, so
 * the frame shows its own theme without touching the document root, the saved
 * preference, or the global theme style.
 */
function ThemeFrame({ id, mode, label }: { id: string; mode: ResolvedMode; label?: string }) {
  const { t } = useTranslation();
  const definition = getThemeDefinition(id);
  const vars = themeFrameVars(id, mode);
  if (!definition || !vars) return null;
  return (
    <ConfigProvider>
      <div
        data-theme-frame
        data-theme={id}
        data-mode={mode}
        role={label ? "region" : undefined}
        aria-label={label}
        style={{ ...vars, colorScheme: mode } as CSSProperties}
        className="space-y-3 rounded-card border-panel bg-canvas bg-page-pattern bg-pattern p-card font-body text-foreground shadow-card"
      >
        <p className="text-sm font-heading text-foreground">
          {themeLabel(t, definition.label)} · {mode === "dark" ? t("Dark") : t("Light")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm">{t("Primary")}</Button>
          <Button size="sm" variant="ink">
            {t("Ink")}
          </Button>
          <Button size="sm" variant="secondary">
            {t("Secondary")}
          </Button>
        </div>
        <Card className="space-y-2 p-3">
          <p className="text-sm font-strong text-foreground">{t("Card")}</p>
          <p className="text-xs text-muted-foreground">{t("Muted text")}</p>
          <p className="text-xs font-strong text-brand-text">{t("Brand text")}</p>
        </Card>
        <div className="flex flex-wrap gap-2">
          <Badge tone="success">{t("Success")}</Badge>
          <Badge tone="rose">{t("Rose")}</Badge>
          <Badge tone="teal">{t("Teal")}</Badge>
        </div>
      </div>
    </ConfigProvider>
  );
}

/**
 * Internal component + token gallery. It is deliberately not linked from the
 * product navigation: it exists so a new screen can be assembled from the kit
 * without guessing variants, and so a future theme/component plugin has a
 * visible contract to target.
 */
export function DesignGalleryPage() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState("overview");
  const [level, setLevel] = useState("beginner");
  const [draft, setDraft] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<ResolvedMode>("light");
  const [overlay, setOverlay] = useState<"bottom" | "right" | null>(null);
  const [outlineLesson, setOutlineLesson] = useState("l2");

  const contracts = Object.values(COMPONENT_REGISTRY);

  // Validates the pasted JSON and registers it. Nothing is applied to the page:
  // the preview frame below renders the registered theme inside its own wrapper.
  // A rejected paste leaves the last valid preview exactly as it was.
  function runPreview() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft);
    } catch {
      setErrors([t("The text is not valid JSON.")]);
      return;
    }
    const result = registerTheme(parsed);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    setPreviewId(result.id);
    if (!themeHasDark(result.id)) setPreviewMode("light");
  }

  const previewModes: { value: ResolvedMode; label: string }[] = [
    { value: "light", label: t("Light") },
    ...(previewId && themeHasDark(previewId) ? [{ value: "dark" as const, label: t("Dark") }] : []),
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8">
      <header>
        <p className="text-xs font-strong uppercase tracking-wide text-brand-text">
          Internal · design system
        </p>
        <h1 className="mt-2 text-heading-1 text-foreground">
          Component gallery
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Every recipe below is generated from the design tokens. Feature code imports from
          <code className="mx-1 rounded-chip bg-secondary px-1.5 py-0.5 text-xs">@/shared/ui</code>
          only; this page is the visible contract for themes and future component plugins.
        </p>
      </header>

      <section aria-labelledby="design-themes" className="space-y-3">
        <h2 id="design-themes" className="text-lg font-heading text-foreground">
          {t("Themes")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Each built-in theme in light and dark. Frames show a theme without changing your appearance setting.",
          )}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {THEME_IDS.flatMap(id => [
            <ThemeFrame key={`${id}-light`} id={id} mode="light" />,
            ...(THEMES[id].hasDark
              ? [<ThemeFrame key={`${id}-dark`} id={id} mode="dark" />]
              : []),
          ])}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("Active: {{label}} · {{scheme}} · {{tokens}} role tokens", {
            label: themeLabel(t, theme.label),
            scheme: theme.colorScheme === "dark" ? t("Dark") : t("Light"),
            tokens: Object.keys(theme.roles).length,
          })}
        </p>
      </section>

      <section aria-labelledby="design-theme-preview" className="space-y-3">
        <h2 id="design-theme-preview" className="text-lg font-heading text-foreground">
          {t("Preview theme JSON")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Developer only. Paste a theme definition to check it and preview it in the frame below. Nothing is saved, and the page keeps its current theme.",
          )}
        </p>
        <div className="space-y-2">
          <label htmlFor="design-theme-json" className="text-sm font-strong text-foreground">
            {t("Theme JSON")}
          </label>
          <textarea
            id="design-theme-json"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            rows={8}
            spellCheck={false}
            className="w-full rounded-control border-control bg-card p-3 font-mono text-xs text-foreground"
          />
          <Button variant="secondary" onClick={runPreview}>
            {t("Preview")}
          </Button>
        </div>
        {errors.length > 0 ? (
          <div
            data-testid="theme-preview-errors"
            className="space-y-1 rounded-control bg-[color:var(--color-danger-soft)] p-3 text-sm text-[color:var(--color-danger-soft-foreground)]"
          >
            <p className="font-strong">{t("The theme was not previewed. Fix these errors:")}</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {errors.map((error, index) => (
                <li key={`${index}-${error}`}>{error}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {previewId ? (
          <div className="space-y-2">
            <SegmentedControl
              label={t("Mode")}
              value={previewMode}
              onChange={setPreviewMode}
              options={previewModes}
            />
            <ThemeFrame id={previewId} mode={previewMode} label={t("Theme preview")} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("Choose Preview to show the theme here.")}</p>
        )}
      </section>

      <section aria-labelledby="design-palette" className="space-y-3">
        <h2 id="design-palette" className="flex items-center gap-2 text-lg font-heading text-foreground">
          <Palette size={18} aria-hidden="true" /> Palette
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {SWATCH_ROLES.map(role => (
            <div key={role} className="overflow-hidden rounded-control border border-border bg-card">
              <div className="h-14 w-full" style={{ background: theme.roles[role] }} />
              <div className="p-2">
                <p className="text-xs font-strong text-foreground">{role}</p>
                <p className="text-size-micro uppercase text-muted-foreground">{theme.roles[role]}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="design-buttons" className="space-y-3">
        <h2 id="design-buttons" className="flex items-center gap-2 text-lg font-heading text-foreground">
          <Type size={18} aria-hidden="true" /> Buttons
        </h2>
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {BUTTON_VARIANTS.map(variant => (
              <Button key={variant} variant={variant}>
                {variant}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm">Small</Button>
            <Button size="md">Medium</Button>
            <Button size="lg">Large</Button>
            <Button disabled>Disabled</Button>
            <Button loading>Loading</Button>
          </div>
        </Card>
      </section>

      <section aria-labelledby="design-status" className="space-y-3">
        <h2 id="design-status" className="text-lg font-heading text-foreground">
          Status & surfaces
        </h2>
        <div className="flex flex-wrap gap-2">
          {BADGE_TONES.map(tone => (
            <Badge key={tone} tone={tone}>
              {tone}
            </Badge>
          ))}
          <Badge tone="success" dot>
            Active
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {ICON_TONES.map(tone => (
            <IconChip key={tone} tone={tone}>
              <Compass size={16} />
            </IconChip>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Callout tone="info" icon={<Layers size={15} />} title="Callout">
            Tinted teaching and inline explanation surface.
          </Callout>
          <Callout tone="warning" icon={<Layers size={15} />} title="Attention">
            Use warning surfaces for decisions, not decoration.
          </Callout>
        </div>
      </section>

      <section aria-labelledby="design-controls" className="space-y-3">
        <h2 id="design-controls" className="text-lg font-heading text-foreground">
          Controls
        </h2>
        <Card className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label="Text field" hint="Helper copy sits under the control.">
            <Input placeholder="Type here" />
          </Field>
          <Field label="Select">
            <Select
              label="Level"
              value={level}
              onChange={setLevel}
              options={[
                { value: "beginner", label: "Beginner" },
                { value: "intermediate", label: "Intermediate" },
                { value: "advanced", label: "Advanced" },
              ]}
            />
          </Field>
          <div className="sm:col-span-2">
            <SearchField label="Search" value={query} onChange={setQuery} placeholder="Search the kit" />
          </div>
          <SegmentedControl
            label="Gallery view"
            value={segment}
            onChange={setSegment}
            options={[
              { value: "overview", label: "Overview" },
              { value: "activity", label: "Activity" },
              { value: "settings", label: "Settings" },
            ]}
          />
        </Card>
      </section>

      <section aria-labelledby="design-overlays" className="space-y-3">
        <h2 id="design-overlays" className="text-lg font-heading text-foreground">
          Overlay panels
        </h2>
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <Button variant="secondary" onClick={() => setOverlay("bottom")}>
            Bottom sheet
          </Button>
          <Button variant="secondary" onClick={() => setOverlay("right")}>
            Right panel
          </Button>
          <p className="text-sm text-muted-foreground">
            The context sheet (touch) and companion rail (desktop) share one focus-trapped
            surface; the body scrolls inside the panel.
          </p>
        </Card>
        <OverlayPanel
          open={overlay !== null}
          placement={overlay ?? "bottom"}
          title={overlay === "right" ? "Companion rail" : "Context sheet"}
          onClose={() => setOverlay(null)}
        >
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>
              Panel body. Long content scrolls here while the shell behind keeps its own
              scroll position.
            </p>
            {Array.from({ length: 12 }, (_, index) => (
              <Card key={index} className="p-3 text-foreground">
                Row {index + 1}
              </Card>
            ))}
          </div>
        </OverlayPanel>
      </section>

      <section aria-labelledby="design-outline" className="space-y-3">
        <h2 id="design-outline" className="text-lg font-heading text-foreground">
          Lesson outline
        </h2>
        <Card className="max-w-sm space-y-3 p-4">
          <LessonOrdinalChip number={2} total={5} />
          <LessonOutline
            modules={[
              {
                id: "m1",
                title: "Foundations",
                lessons: [
                  { id: "l1", title: "Welcome", state: "completed" },
                  { id: "l2", title: "Components", assessment: true, state: "current" },
                  { id: "l3", title: "State", state: "upcoming" },
                ],
              },
              {
                id: "m2",
                title: "Practice",
                lessons: [{ id: "l4", title: "Build a form", state: "upcoming" }],
              },
            ]}
            selectedLessonId={outlineLesson}
            onSelectLesson={setOutlineLesson}
          />
        </Card>
      </section>

      <section aria-labelledby="design-data" className="space-y-3">
        <h2 id="design-data" className="text-lg font-heading text-foreground">
          Data display
        </h2>
        <CardGrid columns={3}>
          <StatTile icon={<Layers size={16} />} value="12" label="Modules" />
          <StatTile icon={<Compass size={16} />} value="84%" label="Progress" iconTone="success" />
          <StatTile icon={<Palette size={16} />} value="7" label="Themes" iconTone="violet" />
        </CardGrid>
        <Card className="space-y-4 p-4">
          <ProgressBar value={62} label="Course progress" />
          <ProgressBar value={100} tone="success" label="Module complete" />
          <div className="flex flex-wrap gap-2">
            <StatusChip tone="success">Passed</StatusChip>
            <StatusChip tone="warning">Due</StatusChip>
            <StatusChip tone="danger">Overdue</StatusChip>
            <StatusChip tone="info">In review</StatusChip>
          </div>
        </Card>
        <EmptyState
          title="Empty state"
          description="Every surface uses the same honest empty-state recipe."
        />
        <EmptyState
          brand
          compact
          title="Branded empty state"
          description="Use the MyTutorOS symbol when no icon fits."
        />
      </section>

      <section aria-labelledby="design-brand" className="space-y-3">
        <h2 id="design-brand" className="text-lg font-heading text-foreground">
          Brand logo
        </h2>
        <div className="flex flex-wrap items-center gap-8">
          <BrandLogo variant="full" height={40} />
          <BrandLogo variant="word" height={24} />
          <BrandLogo variant="symbol" height={40} />
        </div>
      </section>

      <A2UIOverridesSection />

      <section aria-labelledby="design-registry" className="space-y-3">
        <h2 id="design-registry" className="text-lg font-heading text-foreground">
          Component registry
        </h2>
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-strong">Component</th>
                <th className="px-4 py-2.5 font-strong">Category</th>
                <th className="px-4 py-2.5 font-strong">Version</th>
                <th className="px-4 py-2.5 font-strong">Variants</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {contracts.map(contract => (
                <tr key={contract.id}>
                  <td className="px-4 py-2.5 font-strong text-foreground">{contract.id}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">{contract.category}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">v{contract.version}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {contract.variants?.join(", ") ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="text-xs text-muted-foreground">
          {Object.keys(THEMES).length} themes and {contracts.length} components are registered.
          Runtime third-party loading is out of scope; plugins register manifests at build time.
        </p>
      </section>
    </div>
  );
}
