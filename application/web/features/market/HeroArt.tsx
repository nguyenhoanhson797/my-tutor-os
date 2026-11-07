"use client";

import { useTranslation } from "react-i18next";

import { cn } from "@/shared/ui/styles";

/**
 * Flat vector hero illustration for the Discover featured panel (mockup 03):
 * a laptop with a stylised code editor, floating technology chips, dotted
 * orbit rings. Pure SVG so it stays crisp at any size; no raster assets,
 * no third-party marks.
 */
export function HeroArt({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <svg
      viewBox="0 0 560 320"
      preserveAspectRatio="xMidYMid meet"
      className={cn("block h-full w-full", className)}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <filter id="hero-drop" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dy="10" stdDeviation="16" floodColor="#0f172a" floodOpacity="0.28" />
        </filter>
        <filter id="hero-drop-sm" x="-60%" y="-60%" width="220%" height="220%">
          <feDropShadow dy="5" stdDeviation="8" floodColor="#0f172a" floodOpacity="0.22" />
        </filter>
        <linearGradient id="hero-screen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#0b1220" />
        </linearGradient>
        <linearGradient id="hero-base" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e2e8f0" />
          <stop offset="100%" stopColor="#94a3b8" />
        </linearGradient>
      </defs>

      {/* dotted orbit rings */}
      <circle cx="330" cy="148" r="118" fill="none" stroke="#7dd3fc" strokeWidth="1.6" strokeDasharray="2 9" opacity="0.9" />
      <circle cx="330" cy="148" r="82" fill="none" stroke="#a7f3d0" strokeWidth="1.4" strokeDasharray="2 8" opacity="0.8" />

      {/* ambient blobs */}
      <circle cx="470" cy="60" r="46" fill="#bae6fd" opacity="0.55" />
      <circle cx="120" cy="240" r="38" fill="#a7f3d0" opacity="0.5" />
      <circle cx="300" cy="30" r="16" fill="#fde68a" opacity="0.7" />

      {/* laptop */}
      <g filter="url(#hero-drop)">
        <rect x="188" y="58" width="240" height="146" rx="14" fill="#0f172a" />
        <rect x="198" y="68" width="220" height="126" rx="9" fill="url(#hero-screen)" />
        {/* window chrome */}
        <circle cx="213" cy="82" r="3.4" fill="#f87171" />
        <circle cx="224" cy="82" r="3.4" fill="#fbbf24" />
        <circle cx="235" cy="82" r="3.4" fill="#34d399" />
        {/* code lines */}
        <rect x="208" y="98" width="58" height="6" rx="3" fill="#38bdf8" />
        <rect x="208" y="111" width="104" height="6" rx="3" fill="#fbbf24" opacity="0.9" />
        <rect x="208" y="124" width="76" height="6" rx="3" fill="#34d399" opacity="0.9" />
        <rect x="208" y="137" width="128" height="6" rx="3" fill="#c084fc" opacity="0.9" />
        <rect x="208" y="150" width="50" height="6" rx="3" fill="#7dd3fc" opacity="0.75" />
        <rect x="208" y="163" width="96" height="6" rx="3" fill="#f472b6" opacity="0.85" />
        <rect x="208" y="176" width="68" height="6" rx="3" fill="#38bdf8" opacity="0.6" />
        <path d="M268 58h96l14-12h-124Z" fill="#1e293b" opacity="0" />
        <path d="M170 208h316l30 26h-376Z" fill="url(#hero-base)" />
        <rect x="300" y="212" width="84" height="8" rx="4" fill="#64748b" />
      </g>

      {/* floating chips */}
      <g filter="url(#hero-drop-sm)">
        <rect x="96" y="106" width="52" height="52" rx="13" fill="#fbbf24" transform="rotate(-10 122 132)" />
        <text x="122" y="140" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="21" fill="#1c1917" transform="rotate(-10 122 132)">{t("JS")}</text>

        <rect x="452" y="44" width="46" height="46" rx="12" fill="#f97316" transform="rotate(8 475 67)" />
        <text x="475" y="74" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="17" fill="#ffffff" transform="rotate(8 475 67)">5</text>

        <rect x="466" y="158" width="46" height="46" rx="12" fill="#2563eb" transform="rotate(-7 489 181)" />
        <text x="489" y="187" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="17" fill="#ffffff" transform="rotate(-7 489 181)">3</text>

        <rect x="128" y="16" width="52" height="44" rx="12" fill="#0f172a" transform="rotate(6 154 38)" />
        <g fill="none" stroke="#7dd3fc" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" transform="rotate(6 154 38)">
          <path d="M144 29 136 38l8 9" />
          <path d="M164 29l8 9-8 9" />
          <path d="M157 27l-6 22" />
        </g>

        <rect x="316" y="6" width="52" height="44" rx="12" fill="#7c3aed" transform="rotate(-5 342 28)" />
        <path d="M333 17c-4 0-5 2-5 5v6c0 2.4-1.6 3.6-3.5 4 1.9.4 3.5 1.6 3.5 4v6c0 3 1 5 5 5M351 17c4 0 5 2 5 5v6c0 2.4 1.6 3.6 3.5 4-1.9.4-3.5 1.6-3.5 4v6c0 3-1 5-5 5" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" transform="rotate(-5 342 28)" />

        {/* atom chip */}
        <g transform="translate(238 232)">
          <circle r="26" fill="#0b1220" />
          <ellipse rx="18" ry="7" fill="none" stroke="#38bdf8" strokeWidth="1.6" />
          <ellipse rx="18" ry="7" fill="none" stroke="#38bdf8" strokeWidth="1.6" transform="rotate(60)" />
          <ellipse rx="18" ry="7" fill="none" stroke="#38bdf8" strokeWidth="1.6" transform="rotate(120)" />
          <circle r="3.2" fill="#7dd3fc" />
        </g>

        {/* database chip */}
        <g transform="translate(120 218)">
          <rect x="-24" y="-24" width="48" height="48" rx="12" fill="#115e59" />
          <ellipse cx="0" cy="-9" rx="11" ry="5" fill="#2dd4bf" />
          <path d="M-11 -9v18c0 2.8 4.9 5 11 5s11-2.2 11-5v-18" fill="none" stroke="#2dd4bf" strokeWidth="2" />
          <path d="M-11 0c0 2.8 4.9 5 11 5s11-2.2 11-5" fill="none" stroke="#2dd4bf" strokeWidth="2" />
        </g>
      </g>

      {/* sparkles */}
      <g stroke="#fbbf24" strokeWidth="2" strokeLinecap="round">
        <path d="M472 116v14M465 123h14" />
      </g>
      <g stroke="#38bdf8" strokeWidth="2" strokeLinecap="round">
        <path d="M86 84v12M80 90h12" />
      </g>
      <circle cx="500" cy="240" r="4.5" fill="#34d399" />
      <circle cx="72" cy="140" r="4" fill="#60a5fa" />
      <circle cx="380" cy="270" r="3.6" fill="#f472b6" />
    </svg>
  );
}
