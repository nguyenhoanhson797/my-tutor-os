/** Decorative orbit-and-cards illustration for the lesson hero, drawn in the hero's text color. */
export function LessonHeroArt() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 280 200"
      fill="none"
      className="pointer-events-none absolute inset-y-0 right-2 hidden h-full w-[40%] text-brand-foreground sm:block"
    >
      <g stroke="currentColor" strokeOpacity="0.55" strokeWidth="2">
        <ellipse cx="170" cy="100" rx="86" ry="30" />
        <ellipse cx="170" cy="100" rx="86" ry="30" transform="rotate(60 170 100)" />
        <ellipse cx="170" cy="100" rx="86" ry="30" transform="rotate(-60 170 100)" />
      </g>
      <circle cx="170" cy="100" r="28" fill="currentColor" fillOpacity="0.16" />
      <circle cx="170" cy="100" r="15" fill="currentColor" fillOpacity="0.9" />
      <circle cx="256" cy="100" r="7" fill="currentColor" fillOpacity="0.9" />
      <circle cx="213" cy="174.5" r="7" fill="currentColor" fillOpacity="0.9" />
      <circle cx="213" cy="25.5" r="7" fill="currentColor" fillOpacity="0.9" />
      <rect x="24" y="148" width="76" height="40" rx="10" fill="currentColor" fillOpacity="0.14" />
      <rect x="38" y="134" width="76" height="40" rx="10" fill="currentColor" fillOpacity="0.2" />
      <rect x="52" y="120" width="76" height="40" rx="10" fill="currentColor" fillOpacity="0.28" />
    </svg>
  );
}
