import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_IDS,
} from "@/shared/design/generated/tokens";

/** Built-in themes that ship a dark colour set, from the generated registry. */
const DARK_THEME_IDS = THEME_IDS.filter((id) => THEMES[id].hasDark);

/**
 * Applies the persisted design theme and colour mode before React hydration so
 * the correct token block paints on the first frame. Must stay a Server
 * Component: a <script> rendered by a Client Component is inert during SSR.
 *
 * Unknown and legacy theme values (light/dark/glass/snow) resolve to the
 * default. The mode key (light | dark | system) resolves `system` from the OS
 * preference. A theme without a dark set always paints light.
 */
export default function ThemeScript() {
  const themeScript = `
    (function() {
      try {
        var ids = ${JSON.stringify(THEME_IDS)};
        var darkIds = ${JSON.stringify(DARK_THEME_IDS)};
        var fallback = ${JSON.stringify(DEFAULT_THEME_ID)};
        var stored = localStorage.getItem('mytutoros-theme');
        var theme = ids.indexOf(stored) >= 0 ? stored : fallback;
        var storedMode = localStorage.getItem('mytutoros-color-mode');
        var prefersDark = false;
        try {
          prefersDark = !!window.matchMedia('(prefers-color-scheme: dark)').matches;
        } catch (e) {
          /* matchMedia may be unavailable */
        }
        var mode = 'light';
        if (darkIds.indexOf(theme) >= 0) {
          if (storedMode === 'dark' || (storedMode === 'system' && prefersDark)) mode = 'dark';
        }
        var root = document.documentElement;
        root.classList.remove('dark', 'theme-glass', 'theme-snow');
        root.classList.add('theme-mytutor');
        root.setAttribute('data-theme', theme);
        root.setAttribute('data-mode', mode);
        root.style.colorScheme = mode;
        root.removeAttribute('data-ui-layout');
        if (stored !== theme) localStorage.setItem('mytutoros-theme', theme);
      } catch (e) {
        /* localStorage may be disabled */
      }
    })();
  `;

  return (
    <script
      dangerouslySetInnerHTML={{ __html: themeScript }}
      suppressHydrationWarning
    />
  );
}
