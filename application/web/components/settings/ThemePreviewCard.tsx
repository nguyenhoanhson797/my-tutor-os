"use client";

import { useId } from "react";
import { Check } from "lucide-react";

import {
  FONT_VARS,
  THEMES,
  type ShadowLayer,
  type ThemeDefinition,
  type ThemeId,
} from "@/shared/design/generated/tokens";
import type { ResolvedMode } from "@/shared/design/theme-types";

type Theme = ThemeId;

/** The preview draws the UI at half size, so every length scales by this factor. */
const SHAPE_SCALE = 0.5;
/** The thinnest stroke a scaled border may draw, so a 1px border stays visible. */
const MIN_STROKE = 0.5;

// The mini UI inside the 160 x 96 viewBox.
const SIDEBAR_WIDTH = 44;
const CARD = { x: 54, y: 14, width: 96, height: 68 };
const BUTTON = { x: 62, y: 64, width: 22, height: 9 };

type Roles = ThemeDefinition["roles"];

/** The role colours a theme paints in a mode. */
function rolesFor(definition: ThemeDefinition, mode: ResolvedMode): Roles {
  return mode === "dark" && definition.dark ? definition.dark.roles : definition.roles;
}

/** A depth layer's colour: its role in this mode, or its literal colour. */
function layerColor(roles: Roles, layer: ShadowLayer): string {
  if (layer.role) return roles[layer.role];
  return layer.color ?? "transparent";
}

function strokeWidth(width: number): number {
  return Math.max(MIN_STROKE, width * SHAPE_SCALE);
}

/** The theme's display font, as the CSS variable next/font defines for it. */
function displayFontFamily(family: string): string {
  const variable = FONT_VARS[family as keyof typeof FONT_VARS];
  return variable ? `var(${variable})` : "var(--font-sans)";
}

/**
 * Draws the depth layers under a control rect. A hard layer is a plain offset
 * rect; a soft layer is blurred with a filter defined in the same SVG.
 */
function controlShadowLayers(
  layers: readonly ShadowLayer[],
  roles: Roles,
  radius: number,
  idBase: string,
) {
  return layers.map((layer, index) => {
    const grow = layer.spread * SHAPE_SCALE;
    return (
      <rect
        key={`shadow-${index}`}
        x={BUTTON.x + layer.x * SHAPE_SCALE - grow}
        y={BUTTON.y + layer.y * SHAPE_SCALE - grow}
        width={BUTTON.width + 2 * grow}
        height={BUTTON.height + 2 * grow}
        rx={Math.max(0, radius + grow)}
        fill={layerColor(roles, layer)}
        fillOpacity={layer.opacity ?? 1}
        filter={layer.blur > 0 ? `url(#${idBase}-blur-${index})` : undefined}
      />
    );
  });
}

// Renders a miniature UI in the theme's role colours for the mode: a sidebar
// with one highlighted nav row, a content card and an accent button. Lengths
// come from the theme's shape. Pure SVG, so it stays crisp at any density and
// leaks no interactive controls.
function MiniPreview({ definition, mode }: { definition: ThemeDefinition; mode: ResolvedMode }) {
  const roles = rolesFor(definition, mode);
  const { shape } = definition;
  const idBase = `preview-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const frameRadius = shape.radius.panel * SHAPE_SCALE;
  const cardRadius = shape.radius.card * SHAPE_SCALE;
  const controlRadius = shape.radius.control * SHAPE_SCALE;

  return (
    <svg viewBox="0 0 160 96" className="block h-full w-full" aria-hidden>
      <defs>
        {shape.shadow.control.map((layer, index) => // design-allow-raw: theme JSON key shape.shadow (data), not a class
          layer.blur > 0 ? (
            <filter
              key={`blur-${index}`}
              id={`${idBase}-blur-${index}`}
              x="-50%"
              y="-50%"
              width="200%"
              height="200%"
            >
              <feGaussianBlur stdDeviation={(layer.blur * SHAPE_SCALE) / 2} />
            </filter>
          ) : null,
        )}
      </defs>

      <rect
        data-preview-canvas
        x="0"
        y="0"
        width="160"
        height="96"
        rx={frameRadius}
        fill={roles.canvas}
      />

      {/* Sidebar with one selected nav row */}
      <rect x="0" y="0" width={SIDEBAR_WIDTH} height="96" fill={roles.surfaceMuted} />
      <rect x="8" y="14" width="28" height="3" rx="1.5" fill={roles.text} opacity="0.45" />
      <rect x="6" y="26" width="32" height="10" rx={controlRadius} fill={roles.surface} />
      <rect x="10" y="30" width="20" height="2.5" rx="1.25" fill={roles.text} opacity="0.9" />
      <circle cx="40" cy="31" r="1.5" fill={roles.brand} />
      <rect x="8" y="44" width="24" height="2.5" rx="1.25" fill={roles.text} opacity="0.45" />
      <rect x="8" y="54" width="26" height="2.5" rx="1.25" fill={roles.text} opacity="0.45" />
      <rect x="8" y="64" width="22" height="2.5" rx="1.25" fill={roles.text} opacity="0.45" />
      <line
        x1={SIDEBAR_WIDTH}
        y1="0"
        x2={SIDEBAR_WIDTH}
        y2="96"
        stroke={roles.border}
        strokeWidth={0.5}
      />

      {/* Content card, bordered by the theme's panel border */}
      <rect
        x={CARD.x}
        y={CARD.y}
        width={CARD.width}
        height={CARD.height}
        rx={cardRadius}
        fill={roles.surface}
        stroke={roles[shape.border.panel.role]}
        strokeWidth={strokeWidth(shape.border.panel.width)}
      />
      <rect x="62" y="22" width="40" height="3.5" rx="1.5" fill={roles.text} opacity="0.85" />
      <rect x="62" y="34" width="78" height="2.5" rx="1.25" fill={roles.text} opacity="0.35" />
      <rect x="62" y="42" width="64" height="2.5" rx="1.25" fill={roles.text} opacity="0.35" />
      <rect x="62" y="50" width="72" height="2.5" rx="1.25" fill={roles.text} opacity="0.35" />

      {/* Accent button: its depth layers sit beneath it, its border is the control border */}
      {controlShadowLayers(shape.shadow.control, roles, controlRadius, idBase)} {/* design-allow-raw: theme JSON key shape.shadow (data), not a class */}
      <rect
        x={BUTTON.x}
        y={BUTTON.y}
        width={BUTTON.width}
        height={BUTTON.height}
        rx={controlRadius}
        fill={roles.brand}
        stroke={roles[shape.border.control.role]}
        strokeWidth={strokeWidth(shape.border.control.width)}
      />
    </svg>
  );
}

export function ThemePreviewCard({
  theme,
  label,
  mode,
  selected,
  onSelect,
}: {
  theme: Theme;
  label: string;
  /** The mode the preview paints in. The caller resolves it for this theme. */
  mode: ResolvedMode;
  selected: boolean;
  onSelect: (theme: Theme) => void;
}) {
  const definition: ThemeDefinition = THEMES[theme];
  const roles = rolesFor(definition, mode);
  return (
    <button
      type="button"
      onClick={() => onSelect(theme)}
      aria-pressed={selected}
      className={`group relative flex flex-col items-stretch gap-2 rounded-card border p-1.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
        selected
          ? "border-[var(--foreground)] bg-[var(--card)] shadow-card"
          : "border-[var(--border)]/60 bg-transparent hover:border-[var(--border)] hover:bg-[var(--muted)]/25"
      }`}
    >
      <div
        className="relative overflow-hidden rounded-control ring-1"
        style={{
          aspectRatio: "5 / 3",
          boxShadow: `inset 0 0 0 1px ${roles.border}`,
        }}
      >
        <MiniPreview definition={definition} mode={mode} />
        {selected && (
          <div className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--foreground)] text-[var(--background)]">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </div>
        )}
      </div>
      <div className="flex items-center justify-between px-1 pb-0.5">
        <span
          className={`text-xs tracking-tight ${
            selected
              ? "font-medium text-[var(--foreground)]"
              : "text-[var(--muted-foreground)] group-hover:text-[var(--foreground)]"
          }`}
          style={{ fontFamily: displayFontFamily(definition.fonts.display) }}
        >
          {label}
        </span>
        <div className="flex -space-x-1">
          {[roles.brand, roles.text, roles.surfaceMuted].map((color, index) => (
            <span
              key={index}
              className="h-2.5 w-2.5 rounded-full ring-1 ring-[var(--background)]"
              style={{ background: color }}
            />
          ))}
        </div>
      </div>
    </button>
  );
}
