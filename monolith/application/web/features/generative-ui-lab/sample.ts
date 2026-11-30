/**
 * The fixed A2UI sample the lab renders: one assistant reply whose fence holds
 * real A2UI 1.0 operations, written the way the agent writes them
 * (`docs/architecture/chat-ui-bakeoff-ui-only.md`, "one JSON object per line").
 *
 * It is a constant, not data from a model: the lab renders it through the same
 * markdown surface path a chat reply takes, so the renderer, the catalog and
 * the theme are exercised exactly as they would be in a real turn. Nothing
 * here calls a server.
 */
export const SAMPLE_MESSAGE_ID = "lab-sample-week-dashboard";
export const SAMPLE_LESSON_MESSAGE_ID = "lab-sample-week-dashboard-lesson";
export const SAMPLE_POP_MESSAGE_ID = "lab-sample-pop-consistency";

const LINES = [
  `{"version":"1.0","createSurface":{"surfaceId":"week-dashboard","components":[{"id":"root","component":"Column","children":["week-title","week-caption","kpis","progress-chart","next-up-title","next-up-table","sample-note"]}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week-dashboard","components":[{"id":"week-title","component":"Title","text":"Your week in learning","size":"lg"},{"id":"week-caption","component":"Caption","text":"Thursday, 27 November · 3 of 9 lessons done"},{"id":"kpis","component":"Grid","columns":3,"children":["kpi-lessons","kpi-minutes","kpi-streak"]},{"id":"kpi-lessons","component":"Column","children":["kpi-lessons-value","kpi-lessons-label"]},{"id":"kpi-lessons-value","component":"Title","text":"3 / 9","size":"xl"},{"id":"kpi-lessons-label","component":"Text","text":"lessons done","color":"secondary","size":"sm"}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week-dashboard","components":[{"id":"kpi-minutes","component":"Column","children":["kpi-minutes-value","kpi-minutes-label"]},{"id":"kpi-minutes-value","component":"Title","text":"92 min","size":"xl"},{"id":"kpi-minutes-label","component":"Text","text":"practice this week","color":"secondary","size":"sm"},{"id":"kpi-streak","component":"Column","children":["kpi-streak-value","kpi-streak-label"]},{"id":"kpi-streak-value","component":"Title","text":"6 days","size":"xl"},{"id":"kpi-streak-label","component":"Text","text":"current streak","color":"secondary","size":"sm"}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week-dashboard","components":[{"id":"progress-chart","component":"Chart","chartType":"bar","title":"Practice minutes","height":200,"xKey":"day","series":["minutes"],"data":[{"day":"Mon","minutes":18},{"day":"Tue","minutes":24},{"day":"Wed","minutes":12},{"day":"Thu","minutes":21},{"day":"Fri","minutes":17}]}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week-dashboard","components":[{"id":"next-up-title","component":"Title","text":"Next up","size":"md"},{"id":"next-up-table","component":"Table","caption":"The next three lessons in your plan","columns":["Lesson","Course","Status"],"rows":[["Practice: the past tense","Spanish A2","Next"],["Reading: a short story","Spanish A2","Locked"],["Review: this week","Spanish A2","Locked"]]}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week-dashboard","components":[{"id":"sample-note","component":"Caption","text":"Sample data, rendered on this device. No model call and no server route."}]}}`,
];

const FENCE = ["```a2ui", ...LINES, "```"];

const CONTENT = [
  "Here is your week at a glance. Three of nine lessons are done, practice is up 20% on last week, and Thursday is the lighter day in the plan.",
  "",
  ...FENCE,
  "",
  "The dashboard above is one A2UI surface: a title, three figures, a bar chart and the next three lessons. Everything is drawn by the MyTutorOS catalog with this app's tokens.",
].join("\n");

export const SAMPLE_CONTENT = CONTENT;

/**
 * The lesson block renders the same dashboard under its own surface id and
 * without prose: a block is not a reply, so the surface has to stand alone.
 * The two examples are independent surfaces, not two views of one.
 */
export const SAMPLE_LESSON_CONTENT = FENCE.join("\n").replaceAll(
  '"surfaceId":"week-dashboard"',
  '"surfaceId":"week-dashboard-lesson"',
);

/**
 * The pop-consistency sample: one surface with a Popover and a Modal, the two
 * overlay names the catalog draws differently (the library's Popover because
 * its parts share a private context, our kit's Dialog for the Modal). Used by
 * the lab and by the light/dark captures that compare it with the native
 * `OverlayPanel` and `Dialog`.
 */
const POP_LINES = [
  `{"version":"1.0","createSurface":{"surfaceId":"pop-consistency","components":[{"id":"root","component":"Column","children":["pop-section","modal-section"]}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"pop-consistency","components":[{"id":"pop-section","component":"Card","variant":"section","children":["pop-title","pop-copy","pop-row"]},{"id":"pop-title","component":"Title","text":"Popover","size":"md"},{"id":"pop-copy","component":"Text","text":"The library draws this panel; our tokens give it the product radius, border and depth."},{"id":"pop-row","component":"Row","align":"center","gap":3,"children":["popover","pop-result"]},{"id":"popover","component":"Popover","children":["pop-trigger","pop-content"]},{"id":"pop-trigger","component":"PopoverTrigger","children":["pop-trigger-label"]},{"id":"pop-trigger-label","component":"Text","text":"Why this size?","inline":true},{"id":"pop-content","component":"PopoverContent","children":["pop-content-text"]},{"id":"pop-content-text","component":"Text","text":"A floating panel in both themes: ink border, hard offset, and the same pop-in the kit uses."},{"id":"pop-result","component":"Caption","text":"Click the label to open it."}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"pop-consistency","components":[{"id":"modal-section","component":"Card","variant":"section","children":["modal-title","modal-copy","modal"]},{"id":"modal-title","component":"Title","text":"Modal","size":"md"},{"id":"modal-copy","component":"Text","text":"The dialog is our kit's Dialog: the same focus trap, Escape key and scrim as the rest of the product."},{"id":"modal","component":"Modal","title":"The kit's dialog","trigger":"modal-trigger","content":"modal-content"},{"id":"modal-trigger","component":"Button","label":"Open the dialog","variant":"default"},{"id":"modal-content","component":"Column","children":["modal-content-text"]},{"id":"modal-content-text","component":"Text","text":"Two overlays, one design system. Anything the library hard-codes is overridden rather than themed."}]}}`,
];

export const SAMPLE_POP_CONTENT = [
  "Both overlays below come from the catalog: the popover is CopilotKit's component under our catalog id, and the modal is our kit's Dialog.",
  "",
  ...["```a2ui", ...POP_LINES, "```"],
].join("\n");

