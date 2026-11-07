"use client";

/* eslint-disable i18n/no-literal-ui-text -- internal reference page; labels are component/token names, not product copy */

import { useState } from "react";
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
  ProgressBar,
  SearchField,
  SegmentedControl,
  StatTile,
  StatusChip,
} from "@/shared/ui";
import { Input, Select } from "@/shared/ui/antd";
import { COMPONENT_REGISTRY } from "@/shared/ui/registry";
import { THEMES, useTheme, type ThemeId } from "@/shared/design";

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
  "ghost",
] as const;

const BADGE_TONES = ["neutral", "info", "success", "warning", "danger", "violet", "rose", "teal"] as const;

const ICON_TONES = ["info", "success", "warning", "violet", "rose", "teal"] as const;

/**
 * Internal component + token gallery. It is deliberately not linked from the
 * product navigation: it exists so a new screen can be assembled from the kit
 * without guessing variants, and so a future theme/component plugin has a
 * visible contract to target.
 */
export function DesignGalleryPage() {
  const { theme, themeId, themes, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState("overview");

  const contracts = Object.values(COMPONENT_REGISTRY);

  return (
    <main className="mx-auto w-full max-w-6xl space-y-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">
          Internal · design system
        </p>
        <h1 className="mt-2 text-[32px] font-extrabold tracking-tight text-foreground">
          Component gallery
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Every recipe below is generated from the design tokens. Feature code imports from
          <code className="mx-1 rounded bg-secondary px-1.5 py-0.5 text-xs">@/shared/ui</code>
          only; this page is the visible contract for themes and future component plugins.
        </p>
      </header>

      <section aria-labelledby="design-themes" className="space-y-3">
        <h2 id="design-themes" className="text-lg font-bold text-foreground">
          Themes
        </h2>
        <div className="flex flex-wrap gap-2">
          {themes.map(item => (
            <Button
              key={item.id}
              variant={item.id === themeId ? "ink" : "secondary"}
              size="sm"
              onClick={() => setTheme(item.id as ThemeId)}
            >
              {item.label}
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Active: {theme.label} · {theme.colorScheme} · {Object.keys(theme.roles).length} role tokens
        </p>
      </section>

      <section aria-labelledby="design-palette" className="space-y-3">
        <h2 id="design-palette" className="flex items-center gap-2 text-lg font-bold text-foreground">
          <Palette size={18} aria-hidden="true" /> Palette
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {SWATCH_ROLES.map(role => (
            <div key={role} className="overflow-hidden rounded-control border border-border bg-card">
              <div className="h-14 w-full" style={{ background: theme.roles[role] }} />
              <div className="p-2">
                <p className="text-xs font-semibold text-foreground">{role}</p>
                <p className="text-[11px] uppercase text-muted-foreground">{theme.roles[role]}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="design-buttons" className="space-y-3">
        <h2 id="design-buttons" className="flex items-center gap-2 text-lg font-bold text-foreground">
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
        <h2 id="design-status" className="text-lg font-bold text-foreground">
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
        <h2 id="design-controls" className="text-lg font-bold text-foreground">
          Controls
        </h2>
        <Card className="grid gap-4 p-4 sm:grid-cols-2">
          <Field label="Text field" hint="Helper copy sits under the control.">
            <Input placeholder="Type here" />
          </Field>
          <Field label="Select">
            <Select
              defaultValue="beginner"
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

      <section aria-labelledby="design-data" className="space-y-3">
        <h2 id="design-data" className="text-lg font-bold text-foreground">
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
        <h2 id="design-brand" className="text-lg font-bold text-foreground">
          Brand logo
        </h2>
        <div className="flex flex-wrap items-center gap-8">
          <BrandLogo variant="full" height={40} />
          <BrandLogo variant="word" height={24} />
          <BrandLogo variant="symbol" height={40} />
        </div>
      </section>

      <section aria-labelledby="design-registry" className="space-y-3">
        <h2 id="design-registry" className="text-lg font-bold text-foreground">
          Component registry
        </h2>
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Component</th>
                <th className="px-4 py-2.5 font-semibold">Category</th>
                <th className="px-4 py-2.5 font-semibold">Version</th>
                <th className="px-4 py-2.5 font-semibold">Variants</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {contracts.map(contract => (
                <tr key={contract.id}>
                  <td className="px-4 py-2.5 font-semibold text-foreground">{contract.id}</td>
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
    </main>
  );
}
