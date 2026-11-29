import type { ComponentType } from "react";
import { createGenerativeUI, standardUI } from "@copilotkit/react-core/v2/generative-ui";

import {
  A2UIButton,
  A2UICaption,
  A2UICard,
  A2UIImage,
  A2UILabel,
  A2UIModal,
  A2UIText,
  A2UITitle,
  A2UITooltip,
} from "./overrides";

import {
  A2UI_OMITTED_NAMES,
  MYTUTOROS_A2UI_CATALOG_ID,
  type A2UIOverrideName,
} from "./names";

/**
 * `mytutoros/ui@1`: CopilotKit's standard catalog, minus the names
 * `docs/design/81-a2ui-threat-review.md` refuses, with the names the product's
 * design system owns replaced by `./overrides`.
 *
 * A2UI v1 is read-only. The omit list removes the whole form stack, raw HTML
 * and SVG, model-chosen media and cards, and `Pressable`; `Image` stays only
 * under the asset rule and `Button` only as a same-origin link.
 *
 * `A2UI_LIBRARY_OVERRIDE_NAMES` lists the names that stay on the library
 * component rather than a `@/shared/ui` adapter: the kit has no table, chart,
 * maths or flip primitive, and Popover's sub-components read a private context
 * that only the library's Popover provides. Writing those here would be a
 * second design system, which `docs/design/80-a2ui-catalog-and-overrides.md`
 * rules out; the catalog pins the library component under our id so a future
 * kit primitive is a one-line swap.
 */

/**
 * A name that stays on the library component. The cast is the one place the
 * catalog stops checking props, because the component is the definition the
 * base already carries, and the library's own override type is the base's
 * component type — not `Record<string, unknown>`.
 */
// The base definition is the contract; see above.
function standard(name: A2UIOverrideName): ComponentType<any> {
  const component = standardUI.components.get(name)?.component;
  if (!component) throw new Error(`The standard catalog has no component named ${name}.`);
  return component;
}

export const MYTUTOROS_A2UI = createGenerativeUI({
  id: MYTUTOROS_A2UI_CATALOG_ID,
  extends: [standardUI.omit([...A2UI_OMITTED_NAMES])],
  components: {},
  overrides: {
    Title: { component: A2UITitle },
    Text: { component: A2UIText },
    Caption: { component: A2UICaption },
    Label: { component: A2UILabel },
    Button: { component: A2UIButton },
    Card: { component: A2UICard },
    Image: { component: A2UIImage },
    Table: { component: standard("Table") },
    Chart: { component: standard("Chart") },
    Math: { component: standard("Math") },
    FlashcardFlip: { component: standard("FlashcardFlip") },
    Popover: { component: standard("Popover") },
    Modal: { component: A2UIModal },
    Tooltip: { component: A2UITooltip },
  },
});
