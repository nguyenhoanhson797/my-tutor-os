import nextConfig from "eslint-config-next";
import designPlugin from "./eslint/design-plugin.mjs";
import i18nPlugin from "./eslint/i18n-plugin.mjs";

const config = [
  ...nextConfig,
  {
    files: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "features/**/*.{ts,tsx}"],
    plugins: {
      i18n: i18nPlugin,
      design: designPlugin,
    },
    rules: {
      // During migration keep as warning; change to "error" once phase2/3 complete.
      "i18n/no-literal-ui-text": "warn",
      // Theme-owned names only; the message lives in eslint/design-plugin.mjs. See DESIGN_SYSTEM.md.
      "design/no-raw-design-classes": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/components/common/Tooltip",
              message: "Import the canonical @/shared/ui/Tooltip primitive.",
            },
            {
              name: "@/components/ui/Tooltip",
              message: "Import the canonical @/shared/ui/Tooltip primitive.",
            },
            {
              // The app tree renders inside a strict `LazyMotion`, which throws
              // on a full `motion` component rather than degrading — one such
              // import crashed the whole learning dashboard (#1549). Stating it
              // here is what stops the next file from finding out at runtime.
              name: "framer-motion",
              importNames: ["motion"],
              message:
                "Import `m as motion`: a full `motion` component throws inside the strict LazyMotion provider.",
            },
            {
              name: "antd",
              message:
                "Import the typed wrappers from @/shared/ui (or the compatibility exports in @/shared/ui/antd) so tokens and styles stay centralised.",
            },
            {
              name: "@ant-design/x",
              message: "Import the wrapped chat primitives from @/shared/ui/x.",
            },
          ],
        },
      ],
      // One severity per rule: the tooltip and icon-button selectors are error too (no current hits).
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='role'][value.value='tooltip']",
          message: "Use @/shared/ui/Tooltip instead of a local tooltip implementation.",
        },
        {
          selector: "FunctionDeclaration[id.name=/Icon(Button|Btn)$/] JSXOpeningElement[name.type='JSXIdentifier'][name.name=/^[a-z]/] > JSXAttribute[name.name='title']",
          message: "Icon button hints must use @/shared/ui/Tooltip so they work on keyboard and touch.",
        },
        {
          selector: "Literal[value=/dark:/]",
          message:
            "Themes are data-theme token sets now; do not add dark: utilities. Use semantic token classes.",
        },
        {
          selector: "TemplateElement[value.raw=/dark:/]",
          message:
            "Themes are data-theme token sets now; do not add dark: utilities in template literals either. Use semantic token classes or a [data-mode=\"dark\"] rule.",
        },
      ],
    },
  },
  {
    // Vendored upstream source — see `web/vendor/thinking-orbs/index.ts` for
    // provenance and the list of local changes.
    //
    // Both hooks it ships seed their state from `matchMedia` with a
    // synchronous `setState` in the effect body, which the React Compiler rule
    // rejects. Rewriting them would deepen every future re-sync in exchange
    // for one render at mount, so the rule is off here rather than the file
    // being skipped: everything else still gets linted.
    files: ["vendor/**/*.{ts,tsx}"],
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    // ``.next-*`` covers every build output, including the throwaway dist dirs
    // a second dev server needs (MYTUTOROS_NEXT_DIST_DIR, see next.config.js):
    // without it, running one turns `npx eslint .` — a CI gate — red with
    // hundreds of errors from generated code.
    ignores: [
      "node_modules/**",
      ".next/**",
      ".next-*/**",
      "dist/**",
      "out/**",
      "tmp/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "contracts/generated/.tmp/**",
      "public/pdfjs/**",
    ],
  },
];

export default config;
