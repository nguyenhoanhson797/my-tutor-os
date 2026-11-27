/**
 * Replaces the A2UI lab component when a build does not opt into the lab.
 *
 * The lab (app/lab/generative-ui) renders CopilotKit's standard catalog, which
 * pulls the lucide icon set the product routes also use. Webpack then splits
 * those icons into a chunk every route that uses them downloads, costing the
 * lesson route about 4KB out of 303KB for a page that 404s in production.
 *
 * next.config.js applies this loader to GenerativeUILab.tsx unless a production
 * build sets MYTUTOROS_UI_LAB, so an ordinary product build never compiles
 * CopilotKit or those icons (dev always compiles it). A loader is used rather
 * than a resolve alias because the `@/*` path mapping resolves the request
 * first: the loader runs on the module webpack already found, so the import
 * graph cannot route around it. The lab page keeps its own 404 guard
 * (features/generative-ui-lab/lab-access.ts).
 */
module.exports = function generativeUiLabOff() {
  return "export function GenerativeUILab() {\n  return null;\n}\n";
};
