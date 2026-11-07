import {
  DEFAULT_THEME_ID,
  THEME_IDS,
} from "@/shared/design/generated/tokens";

/**
 * Applies the persisted design theme before React hydration so the correct
 * token block paints on the first frame. Must stay a Server Component: a
 * <script> rendered by a Client Component is inert during SSR.
 *
 * Unknown and legacy values (light/dark/glass/snow) resolve to the default, so
 * older sessions cannot tint the app.
 */
export default function ThemeScript() {
  const themeScript = `
    (function() {
      try {
        var ids = ${JSON.stringify(THEME_IDS)};
        var fallback = ${JSON.stringify(DEFAULT_THEME_ID)};
        var stored = localStorage.getItem('mytutoros-theme');
        var theme = ids.indexOf(stored) >= 0 ? stored : fallback;
        var root = document.documentElement;
        root.classList.remove('dark', 'theme-glass', 'theme-snow');
        root.classList.add('theme-mytutor');
        root.setAttribute('data-theme', theme);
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
