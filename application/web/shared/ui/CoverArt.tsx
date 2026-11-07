import { useId } from "react";

import { cn } from "./styles";

/**
 * Dark cover recipe from the marketplace mockup: a deep navy/tinted panel, one
 * bright illustrated subject, a soft accent glow, and a faint grid. Every scene
 * is drawn as vector shapes — no stock photography, screenshots or brand marks.
 */
const PALETTES = [
  { deep: "#172554", accent: "#60a5fa", accent2: "#38bdf8", ink: "#eff6ff" },
  { deep: "#0f3d3a", accent: "#2dd4bf", accent2: "#5eead4", ink: "#ecfeff" },
  { deep: "#2e1065", accent: "#a78bfa", accent2: "#c084fc", ink: "#f5f3ff" },
  { deep: "#052e2b", accent: "#34d399", accent2: "#6ee7b7", ink: "#ecfdf5" },
  { deep: "#3b1d09", accent: "#fbbf24", accent2: "#f59e0b", ink: "#fffbeb" },
  { deep: "#083344", accent: "#22d3ee", accent2: "#67e8f9", ink: "#ecfeff" },
  { deep: "#3f1220", accent: "#fb7185", accent2: "#f472b6", ink: "#fef2f2" },
  { deep: "#1e293b", accent: "#94a3b8", accent2: "#cbd5e1", ink: "#f8fafc" },
] as const;

type Palette = (typeof PALETTES)[number];

export const COVER_MOTIFS = 10;

function hash(value: string): number {
  let result = 0;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) >>> 0;
  }
  return result;
}

/**
 * Pick a scene that reads with the course title. Falling back to the stable
 * hash keeps every anonymous/untitled card deterministic and varied.
 */
function motifFor(title: string | undefined, key: number): number {
  const value = (title ?? "").toLowerCase();
  const has = (pattern: RegExp) => pattern.test(value);
  if (has(/cloud|aws|azure|devops|kubernetes|docker|server|infra/)) return 3;
  if (has(/data|analytic|visuali|tableau|statistic|science/)) return 4;
  if (has(/design|figma|\bux\b|\bui\b|product/)) return 5;
  if (has(/artificial|intelligence|\bai\b|machine learning|neural|deep learning/)) return 6;
  if (has(/linux|terminal|shell|bash|command/)) return 7;
  if (has(/math|algebra|calculus|geometry|trigonometry/)) return 9;
  if (has(/business|growth|marketing|leader|management|entrepreneur/)) return 8;
  if (has(/python|javascript|typescript|react|node|web|fullstack|code|programming|software/)) {
    return key % 2 === 0 ? 0 : 2;
  }
  return key % COVER_MOTIFS;
}

function CodeScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <ellipse cx="160" cy="144" rx="94" ry="9" fill="#000000" opacity="0.35" />
      <rect x="96" y="30" width="128" height="80" rx="7" fill="#0b1220" stroke="#ffffff" strokeOpacity="0.14" />
      <rect x="102" y="36" width="116" height="62" rx="4" fill="#0f1b2e" />
      <circle cx="110" cy="44" r="2.2" fill="#f87171" />
      <circle cx="118" cy="44" r="2.2" fill="#fbbf24" />
      <circle cx="126" cy="44" r="2.2" fill="#34d399" />
      <rect x="108" y="54" width="42" height="3.5" rx="1.75" fill={accent} />
      <rect x="108" y="62" width="64" height="3.5" rx="1.75" fill={accent2} opacity="0.85" />
      <rect x="108" y="70" width="52" height="3.5" rx="1.75" fill={ink} opacity="0.45" />
      <rect x="108" y="78" width="72" height="3.5" rx="1.75" fill={accent} opacity="0.6" />
      <rect x="108" y="86" width="38" height="3.5" rx="1.75" fill={ink} opacity="0.3" />
      <path d="M86 110h148l14 10H72Z" fill="#cbd5e1" />
      <path d="M72 120h176l-8 5H80Z" fill="#94a3b8" opacity="0.8" />
      <rect x="142" y="112" width="36" height="4" rx="2" fill="#64748b" />
    </g>
  );
}

function AtomScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <circle cx="160" cy="90" r="38" fill={accent} opacity="0.12" />
      <g fill="none" stroke={accent} strokeWidth="2.4">
        <ellipse cx="160" cy="90" rx="52" ry="20" opacity="0.95" />
        <ellipse cx="160" cy="90" rx="52" ry="20" opacity="0.95" transform="rotate(60 160 90)" />
        <ellipse cx="160" cy="90" rx="52" ry="20" opacity="0.95" transform="rotate(120 160 90)" />
        <circle cx="160" cy="90" r="70" strokeDasharray="2 7" strokeWidth="1.2" opacity="0.4" />
      </g>
      <circle cx="160" cy="90" r="9" fill={accent} />
      <circle cx="160" cy="90" r="3.6" fill={ink} />
      <circle cx="212" cy="90" r="5" fill={accent2} />
      <circle cx="134" cy="45" r="4.4" fill={accent2} />
      <circle cx="186" cy="135" r="4.4" fill={accent2} />
      <g stroke={accent2} strokeWidth="2" strokeLinecap="round">
        <path d="M76 42v12M70 48h12" />
        <path d="M238 132v10M233 137h10" />
      </g>
    </g>
  );
}

function NetworkScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <path d="M160 34 203 59v50l-43 25-43-25V59Z" fill={accent} fillOpacity="0.07" stroke={accent} strokeWidth="2.2" />
      <path d="M160 52 189 69v38l-29 17-29-17V69Z" fill="none" stroke={accent2} strokeWidth="1.4" opacity="0.5" />
      <g stroke={accent2} strokeWidth="1.6" strokeDasharray="3 5" opacity="0.55">
        <path d="M160 90V34M160 90l43-31M160 90l43 19M160 90v44M160 90l-43 19M160 90 117 59" />
      </g>
      <g fill={ink}>
        <circle cx="160" cy="34" r="5" />
        <circle cx="203" cy="59" r="5" />
        <circle cx="203" cy="109" r="5" />
        <circle cx="160" cy="134" r="5" />
        <circle cx="117" cy="109" r="5" />
        <circle cx="117" cy="59" r="5" />
      </g>
      <circle cx="160" cy="90" r="9" fill={accent} />
      <circle cx="160" cy="90" r="3.4" fill={ink} />
      <rect x="72" y="42" width="12" height="12" rx="3" fill={accent} opacity="0.85" />
      <rect x="238" y="126" width="12" height="12" rx="3" fill={accent2} opacity="0.75" />
    </g>
  );
}

function CloudScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <circle cx="160" cy="70" r="54" fill={accent} opacity="0.12" />
      <path
        d="M100 82c0-11 8-20 19-20 2-14 13-24 28-24 16 0 28 11 30 26 11 1 19 9 19 19 0 11-9 20-21 20H121c-11 0-21-9-21-21Z"
        fill={accent}
        fillOpacity="0.1"
        stroke={accent}
        strokeWidth="2.2"
      />
      <g stroke={accent2} strokeWidth="1.6" strokeDasharray="3 4" opacity="0.7">
        <path d="M160 104v12" />
      </g>
      {[116, 132, 148].map((y, index) => (
        <g key={y}>
          <rect x="128" y={y} width="64" height="13" rx="3" fill="#0b1220" stroke={accent} strokeOpacity="0.5" />
          <circle cx="136" cy={y + 6.5} r="2.2" fill={index === 1 ? "#fbbf24" : "#34d399"} />
          <rect x="146" y={y + 5} width="28" height="3" rx="1.5" fill={ink} opacity="0.35" />
          <rect x="180" y={y + 5} width="6" height="3" rx="1.5" fill={accent2} opacity="0.8" />
        </g>
      ))}
      <g stroke={accent2} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M214 120v-18M207 109l7-7 7 7" />
      </g>
    </g>
  );
}

function DashboardScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <rect x="58" y="32" width="204" height="116" rx="8" fill="#0b1220" stroke="#ffffff" strokeOpacity="0.14" />
      <path d="M58 46h204" stroke="#ffffff" strokeOpacity="0.12" />
      <circle cx="68" cy="39" r="2.2" fill="#f87171" />
      <circle cx="76" cy="39" r="2.2" fill="#fbbf24" />
      <circle cx="84" cy="39" r="2.2" fill="#34d399" />
      <rect x="58" y="46" width="30" height="102" fill="#ffffff" opacity="0.04" />
      {[58, 70, 82, 94, 106, 118].map(y => (
        <rect key={y} x="66" y={y} width="14" height="3" rx="1.5" fill={ink} opacity="0.22" />
      ))}
      <rect x="96" y="56" width="54" height="16" rx="4" fill={accent} opacity="0.14" />
      <rect x="102" y="61" width="30" height="6" rx="3" fill={accent} opacity="0.8" />
      <g>
        <rect x="98" y="110" width="12" height="24" rx="3" fill={accent} opacity="0.55" />
        <rect x="116" y="98" width="12" height="36" rx="3" fill={accent} opacity="0.7" />
        <rect x="134" y="104" width="12" height="30" rx="3" fill={accent} opacity="0.6" />
        <rect x="152" y="86" width="12" height="48" rx="3" fill={accent} opacity="0.9" />
        <rect x="170" y="96" width="12" height="38" rx="3" fill={accent} opacity="0.75" />
        <rect x="188" y="80" width="12" height="54" rx="3" fill={accent} opacity="0.95" />
      </g>
      <path
        d="M98 98 116 84 134 90 152 68 170 78 198 58"
        fill="none"
        stroke={accent2}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {[
        [98, 98],
        [116, 84],
        [134, 90],
        [152, 68],
        [170, 78],
        [198, 58],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3" fill={ink} />
      ))}
      <circle cx="216" cy="104" r="17" fill="none" stroke={accent} strokeWidth="6" strokeDasharray="66 120" transform="rotate(-90 216 104)" opacity="0.85" />
      <circle cx="216" cy="104" r="17" fill="none" stroke={accent2} strokeWidth="6" strokeDasharray="28 120" strokeDashoffset="-72" transform="rotate(-90 216 104)" opacity="0.6" />
      <rect x="204" y="58" width="44" height="5" rx="2.5" fill={ink} opacity="0.2" />
      <rect x="204" y="68" width="30" height="5" rx="2.5" fill={accent2} opacity="0.6" />
    </g>
  );
}

function DesignScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <rect x="64" y="54" width="70" height="62" rx="6" fill={accent} opacity="0.1" stroke={accent} strokeOpacity="0.35" transform="rotate(-8 99 85)" />
      <rect x="188" y="50" width="64" height="58" rx="6" fill={accent2} opacity="0.1" stroke={accent2} strokeOpacity="0.3" transform="rotate(8 220 79)" />
      <rect x="118" y="44" width="96" height="78" rx="7" fill="#0f1b2e" stroke={accent} strokeWidth="1.6" />
      <rect x="126" y="52" width="80" height="30" rx="4" fill={accent} opacity="0.18" />
      <circle cx="136" cy="62" r="4" fill={accent} />
      <rect x="144" y="59" width="40" height="4" rx="2" fill={ink} opacity="0.6" />
      <rect x="126" y="90" width="58" height="4" rx="2" fill={ink} opacity="0.5" />
      <rect x="126" y="99" width="42" height="4" rx="2" fill={ink} opacity="0.3" />
      <rect x="126" y="109" width="34" height="9" rx="4.5" fill={accent} />
      <g fill={ink} opacity="0.5">
        <rect x="72" y="64" width="26" height="4" rx="2" />
        <rect x="72" y="74" width="40" height="4" rx="2" />
        <rect x="72" y="84" width="32" height="4" rx="2" />
      </g>
      <circle cx="78" cy="136" r="4" fill={accent} />
      <circle cx="92" cy="136" r="4" fill={accent2} />
      <circle cx="106" cy="136" r="4" fill="#f472b6" />
      <circle cx="120" cy="136" r="4" fill="#fbbf24" />
      <path d="M202 104l12 12-6 1 3 7-4 2-3-7-4 4Z" fill="#ffffff" stroke="#0b1220" strokeWidth="1" />
    </g>
  );
}

function AiScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <circle cx="160" cy="88" r="52" fill={accent} opacity="0.12" />
      <rect x="124" y="52" width="72" height="72" rx="10" fill="#0b1220" stroke={accent} strokeWidth="2.2" />
      <rect x="138" y="66" width="44" height="44" rx="6" fill={accent} fillOpacity="0.14" stroke={accent} strokeOpacity="0.7" />
      <g stroke={accent2} strokeWidth="1.6" opacity="0.75">
        <path d="M150 80 170 78 160 98Z" fill="none" />
        <path d="M150 80 160 98M170 78 160 98" />
      </g>
      <circle cx="150" cy="80" r="4" fill={accent2} />
      <circle cx="170" cy="78" r="4" fill={accent2} />
      <circle cx="160" cy="98" r="4.4" fill={ink} />
      <g stroke={accent2} strokeWidth="1.4" opacity="0.55" fill="none">
        <path d="M124 70h-16v-10h-10M124 88H102M124 106h-16v10h-10" />
        <path d="M196 70h16v-10h10M196 88h22M196 106h16v10h10" />
        <path d="M140 52V40h-10M160 52V34M180 52V40h10" />
        <path d="M140 124v12h-10M160 124v18M180 124v12h10" />
      </g>
      <g fill={accent2}>
        <rect x="94" y="56" width="4" height="4" />
        <rect x="98" y="112" width="4" height="4" />
        <rect x="222" y="56" width="4" height="4" />
        <rect x="218" y="112" width="4" height="4" />
      </g>
      <g stroke={accent2} strokeWidth="2" strokeLinecap="round">
        <path d="M102 44v12M96 50h12" />
        <path d="M224 124v10M219 129h10" />
      </g>
    </g>
  );
}

function TerminalScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <rect x="64" y="38" width="192" height="104" rx="8" fill="#050a12" stroke="#ffffff" strokeOpacity="0.14" />
      <path d="M64 54h192" stroke="#ffffff" strokeOpacity="0.1" />
      <circle cx="74" cy="46" r="2.2" fill="#f87171" />
      <circle cx="82" cy="46" r="2.2" fill="#fbbf24" />
      <circle cx="90" cy="46" r="2.2" fill="#34d399" />
      <path d="m82 68 8 7-8 7" fill="none" stroke={accent2} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="94" y="68" width="10" height="14" fill={accent} opacity="0.9" />
      <rect x="82" y="90" width="70" height="4" rx="2" fill={ink} opacity="0.5" />
      <rect x="82" y="100" width="96" height="4" rx="2" fill={accent} opacity="0.8" />
      <rect x="82" y="110" width="58" height="4" rx="2" fill={accent2} opacity="0.7" />
      <g stroke={accent2} strokeWidth="1.5" opacity="0.55" fill="none">
        <path d="M196 66h40M196 76h28M196 86h34" />
      </g>
      <path d="M64 128h192" stroke="#ffffff" strokeOpacity="0.08" />
      <g stroke={accent2} strokeWidth="1.6" fill="none" strokeLinecap="round">
        <path d="M82 136h10M87 131v10M92 131l5 5-5 5" />
      </g>
      <rect x="200" y="133" width="40" height="4" rx="2" fill={ink} opacity="0.25" />
    </g>
  );
}

function GrowthScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <circle cx="152" cy="80" r="54" fill={accent} opacity="0.12" />
      <path d="M128 136h64l-7 22h-50Z" fill={accent} fillOpacity="0.18" stroke={accent} strokeWidth="2" />
      <path d="M160 136c0-18-8-32-20-42M160 126c2-16 11-27 24-34" fill="none" stroke={accent2} strokeWidth="2.4" strokeLinecap="round" />
      {[
        [140, 96, -24],
        [128, 82, -46],
        [178, 92, 18],
        [190, 74, 36],
      ].map(([cx, cy, rotate]) => (
        <ellipse key={`${cx}-${cy}`} cx={cx} cy={cy} rx="16" ry="8" fill={accent} opacity="0.8" transform={`rotate(${rotate} ${cx} ${cy})`} />
      ))}
      <g fill={accent2}>
        <circle cx="108" cy="64" r="2.4" />
        <circle cx="122" cy="52" r="2" />
        <circle cx="138" cy="42" r="1.8" />
      </g>
      <path d="M206 118V70" stroke={ink} strokeWidth="1.6" strokeDasharray="3 5" opacity="0.45" />
      <path d="M198 80l8-10 8 10" fill="none" stroke={ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
    </g>
  );
}

function MathScene({ accent, accent2, ink }: Palette) {
  return (
    <g>
      <circle cx="160" cy="88" r="48" fill={accent} fillOpacity="0.06" stroke={accent} strokeWidth="2" />
      <path d="M160 44 117 116h86Z" fill="none" stroke={accent2} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="160" cy="88" r="64" fill="none" stroke={accent2} strokeWidth="1.2" strokeDasharray="2 7" opacity="0.4" />
      <path d="M118 104a48 48 0 0 1 14-30" fill="none" stroke={ink} strokeWidth="2" opacity="0.55" />
      <rect x="194" y="54" width="10" height="10" fill="none" stroke={ink} strokeWidth="1.6" opacity="0.5" />
      <g stroke={ink} strokeWidth="1.8" strokeLinecap="round" opacity="0.6">
        <path d="M92 140h22M200 134h18M200 142h18" />
        <path d="M78 58v10M73 63h10" />
        <path d="M236 112v10M231 117h10" />
      </g>
      <g fill={accent2}>
        <circle cx="160" cy="44" r="3.4" />
        <circle cx="117" cy="116" r="3.4" />
        <circle cx="203" cy="116" r="3.4" />
      </g>
    </g>
  );
}

function Motif({ index, palette }: { index: number; palette: Palette }) {
  switch (index % COVER_MOTIFS) {
    case 0:
      return <CodeScene {...palette} />;
    case 1:
      return <AtomScene {...palette} />;
    case 2:
      return <NetworkScene {...palette} />;
    case 3:
      return <CloudScene {...palette} />;
    case 4:
      return <DashboardScene {...palette} />;
    case 5:
      return <DesignScene {...palette} />;
    case 6:
      return <AiScene {...palette} />;
    case 7:
      return <TerminalScene {...palette} />;
    case 8:
      return <GrowthScene {...palette} />;
    default:
      return <MathScene {...palette} />;
  }
}

export interface CoverArtProps {
  title?: string;
  seed?: string;
  className?: string;
  /** Force a palette/motif pair (e.g. a course id). */
  variant?: number;
}

/**
 * Deterministic course art for listings without a cover. A stable hash of the
 * seed picks the palette; the title picks a topic-relevant scene (code, atom,
 * network, cloud, dashboard, design, AI chip, terminal, growth, geometry), so
 * the same course always renders the same illustration while the grid still
 * feels varied.
 */
export function CoverArt({ title, seed, className, variant }: CoverArtProps) {
  const reactId = useId().replace(/:/g, "");
  const key = hash(seed ?? title ?? "course");
  const palette = PALETTES[(variant ?? key) % PALETTES.length];
  const motif = variant !== undefined ? variant : motifFor(title, key);
  const gradientId = `cover-${reactId}`;
  const glowId = `glow-${reactId}`;
  const patternId = `grid-${reactId}`;
  const scrimId = `scrim-${reactId}`;

  return (
    <svg
      viewBox="0 0 320 180"
      preserveAspectRatio="xMidYMid slice"
      className={cn("block h-full w-full", className)}
      role="img"
      aria-label={title ? `Course cover: ${title}` : "Course cover"}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#050a14" />
          <stop offset="58%" stopColor={palette.deep} />
          <stop offset="100%" stopColor="#050a14" />
        </linearGradient>
        <radialGradient id={glowId} cx="62%" cy="42%" r="58%">
          <stop offset="0%" stopColor={palette.accent} stopOpacity="0.44" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={scrimId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#050a14" stopOpacity="0.34" />
          <stop offset="42%" stopColor="#050a14" stopOpacity="0" />
          <stop offset="100%" stopColor="#050a14" stopOpacity="0.42" />
        </linearGradient>
        <pattern id={patternId} width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="#ffffff" strokeOpacity="0.045" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="320" height="180" fill={`url(#${gradientId})`} />
      <rect width="320" height="180" fill={`url(#${patternId})`} />
      <rect width="320" height="180" fill={`url(#${glowId})`} />
      <circle cx="276" cy="28" r="46" fill={palette.accent} opacity="0.14" />
      <circle cx="30" cy="162" r="36" fill={palette.accent2} opacity="0.12" />
      <rect width="320" height="180" fill={`url(#${scrimId})`} />
      <g transform="translate(160 90) scale(1.18) translate(-160 -90)">
        <Motif index={motif} palette={palette} />
      </g>
    </svg>
  );
}
