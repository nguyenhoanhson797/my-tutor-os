"use client";

import { useTranslation } from "react-i18next";

import { cn } from "@/shared/ui/styles";

/**
 * Flat vector hero illustration for the Discover featured panel (mockup 03):
 * a laptop with a stylised code editor, floating technology chips, dotted
 * orbit rings. Pure SVG so it stays crisp at any size; no raster assets,
 * no third-party marks.
 *
 * Every artwork colour is a `--art-*` custom property. The `.dt-hero-art`
 * rules in app/globals.css set their defaults to the theme role each part
 * uses, so the art follows every theme and both modes. The two themes that
 * keep the pre-theme look override the properties there. This file holds no
 * colour values.
 *
 * Solid chips pair the fill with its role foreground for their glyph or label.
 */
export function HeroArt({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <svg
      viewBox="0 0 560 320"
      preserveAspectRatio="xMidYMid meet"
      className={cn("dt-hero-art block h-full w-full", className)}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <filter id="hero-drop" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dy="10" stdDeviation="16" style={{ floodColor: "var(--art-flood)" }} floodOpacity="0.28" />
        </filter>
        <filter id="hero-drop-sm" x="-60%" y="-60%" width="220%" height="220%">
          <feDropShadow dy="5" stdDeviation="8" style={{ floodColor: "var(--art-flood)" }} floodOpacity="0.22" />
        </filter>
        <linearGradient id="hero-screen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--art-screen-top)" }} />
          <stop offset="100%" style={{ stopColor: "var(--art-screen-bottom)" }} />
        </linearGradient>
        <linearGradient id="hero-base" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--art-base-top)" }} />
          <stop offset="100%" style={{ stopColor: "var(--art-base-bottom)" }} />
        </linearGradient>
      </defs>

      {/* dotted orbit rings */}
      <circle cx="330" cy="148" r="118" fill="none" className="stroke-[color:var(--art-orbit-blue)]" strokeWidth="1.6" strokeDasharray="2 9" opacity="0.9" />
      <circle cx="330" cy="148" r="82" fill="none" className="stroke-[color:var(--art-orbit-teal)]" strokeWidth="1.4" strokeDasharray="2 8" opacity="0.8" />

      {/* ambient blobs */}
      <circle cx="470" cy="60" r="46" className="fill-[color:var(--art-blob-blue)]" opacity="0.55" />
      <circle cx="120" cy="240" r="38" className="fill-[color:var(--art-blob-teal)]" opacity="0.5" />
      <circle cx="300" cy="30" r="16" className="fill-[color:var(--art-blob-amber)]" opacity="0.7" />

      {/* laptop */}
      <g filter="url(#hero-drop)">
        <rect x="188" y="58" width="240" height="146" rx="14" className="fill-[color:var(--art-dark-surface)]" />
        <rect x="198" y="68" width="220" height="126" rx="9" fill="url(#hero-screen)" />
        {/* window chrome */}
        <circle cx="213" cy="82" r="3.4" className="fill-[color:var(--art-window-red)]" />
        <circle cx="224" cy="82" r="3.4" className="fill-[color:var(--art-amber)]" />
        <circle cx="235" cy="82" r="3.4" className="fill-[color:var(--art-green)]" />
        {/* code lines */}
        <rect x="208" y="98" width="58" height="6" rx="3" className="fill-[color:var(--art-sky)]" />
        <rect x="208" y="111" width="104" height="6" rx="3" className="fill-[color:var(--art-amber)]" opacity="0.9" />
        <rect x="208" y="124" width="76" height="6" rx="3" className="fill-[color:var(--art-green)]" opacity="0.9" />
        <rect x="208" y="137" width="128" height="6" rx="3" className="fill-[color:var(--art-violet-light)]" opacity="0.9" />
        <rect x="208" y="150" width="50" height="6" rx="3" className="fill-[color:var(--art-blue-light)]" opacity="0.75" />
        <rect x="208" y="163" width="96" height="6" rx="3" className="fill-[color:var(--art-pink)]" opacity="0.85" />
        <rect x="208" y="176" width="68" height="6" rx="3" className="fill-[color:var(--art-sky)]" opacity="0.6" />
        <path d="M268 58h96l14-12h-124Z" className="fill-[color:var(--art-hidden-shape)]" opacity="0" />
        <path d="M170 208h316l30 26h-376Z" fill="url(#hero-base)" />
        <rect x="300" y="212" width="84" height="8" rx="4" className="fill-[color:var(--art-keyboard)]" />
      </g>

      {/* floating chips */}
      <g filter="url(#hero-drop-sm)">
        <rect x="96" y="106" width="52" height="52" rx="13" className="fill-[color:var(--art-star)]" transform="rotate(-10 122 132)" />
        <text x="122" y="140" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="21" className="fill-[color:var(--art-star-glyph)]" transform="rotate(-10 122 132)">{t("JS")}</text>

        <rect x="452" y="44" width="46" height="46" rx="12" className="fill-[color:var(--art-chip-orange)]" transform="rotate(8 475 67)" />
        <text x="475" y="74" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="17" className="fill-[color:var(--art-rose-glyph)]" transform="rotate(8 475 67)">5</text>

        <rect x="466" y="158" width="46" height="46" rx="12" className="fill-[color:var(--art-chip-blue)]" transform="rotate(-7 489 181)" />
        <text x="489" y="187" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="17" className="fill-[color:var(--art-brand-glyph)]" transform="rotate(-7 489 181)">3</text>

        <rect x="128" y="16" width="52" height="44" rx="12" className="fill-[color:var(--art-dark-surface)]" transform="rotate(6 154 38)" />
        <g fill="none" className="stroke-[color:var(--art-glyph-light)]" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" transform="rotate(6 154 38)">
          <path d="M144 29 136 38l8 9" />
          <path d="M164 29l8 9-8 9" />
          <path d="M157 27l-6 22" />
        </g>

        <rect x="316" y="6" width="52" height="44" rx="12" className="fill-[color:var(--art-violet)]" transform="rotate(-5 342 28)" />
        <path d="M333 17c-4 0-5 2-5 5v6c0 2.4-1.6 3.6-3.5 4 1.9.4 3.5 1.6 3.5 4v6c0 3 1 5 5 5M351 17c4 0 5 2 5 5v6c0 2.4 1.6 3.6 3.5 4-1.9.4-3.5 1.6-3.5 4v6c0 3-1 5-5 5" fill="none" className="stroke-[color:var(--art-violet-glyph)]" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" transform="rotate(-5 342 28)" />

        {/* atom chip */}
        <g transform="translate(238 232)">
          <circle r="26" className="fill-[color:var(--art-atom-chip)]" />
          <ellipse rx="18" ry="7" fill="none" className="stroke-[color:var(--art-atom-orbit)]" strokeWidth="1.6" />
          <ellipse rx="18" ry="7" fill="none" className="stroke-[color:var(--art-atom-orbit)]" strokeWidth="1.6" transform="rotate(60)" />
          <ellipse rx="18" ry="7" fill="none" className="stroke-[color:var(--art-atom-orbit)]" strokeWidth="1.6" transform="rotate(120)" />
          <circle r="3.2" className="fill-[color:var(--art-glyph-light)]" />
        </g>

        {/* database chip */}
        <g transform="translate(120 218)">
          <rect x="-24" y="-24" width="48" height="48" rx="12" className="fill-[color:var(--art-teal-deep)]" />
          <ellipse cx="0" cy="-9" rx="11" ry="5" className="fill-[color:var(--art-db-glyph)]" />
          <path d="M-11 -9v18c0 2.8 4.9 5 11 5s11-2.2 11-5v-18" fill="none" className="stroke-[color:var(--art-db-glyph)]" strokeWidth="2" />
          <path d="M-11 0c0 2.8 4.9 5 11 5s11-2.2 11-5" fill="none" className="stroke-[color:var(--art-db-glyph)]" strokeWidth="2" />
        </g>
      </g>

      {/* sparkles */}
      <g className="stroke-[color:var(--art-star)]" strokeWidth="2" strokeLinecap="round">
        <path d="M472 116v14M465 123h14" />
      </g>
      <g className="stroke-[color:var(--art-sky)]" strokeWidth="2" strokeLinecap="round">
        <path d="M86 84v12M80 90h12" />
      </g>
      <circle cx="500" cy="240" r="4.5" className="fill-[color:var(--art-green)]" />
      <circle cx="72" cy="140" r="4" className="fill-[color:var(--art-blue)]" />
      <circle cx="380" cy="270" r="3.6" className="fill-[color:var(--art-pink)]" />
    </svg>
  );
}
