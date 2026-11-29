"use client";

/**
 * The `mytutoros/ui@1` overrides, grouped by the part of a surface they draw:
 *
 * - `text`: Title, Text, Caption, Label
 * - `button`: Button
 * - `image`: Image (authorized asset ids only)
 * - `containers`: Card, Modal, Tooltip
 *
 * Every adapter is a thin wrapper over `@/shared/ui`, so a generated surface
 * uses the product recipe (shape, type, focus ring, motion) rather than
 * CopilotKit's own CSS-in-JS look. A2UI v1 is read-only
 * (`docs/design/81-a2ui-threat-review.md`): there are no input adapters,
 * because the names that would use them are omitted from the catalog.
 *
 * Every adapter accepts the props the catalog declares for its name. A prop is
 * either mapped onto the kit, or — where the kit has no equivalent — left to
 * the product recipe and named in the comment above the component, because the
 * product's design system wins. Model-authored values (a size, a colour, a
 * gap) become inline styles from `./props`, never literals in these files.
 *
 * The grouping is only the 700-line file-size budget; the public names are the
 * ones in `./names`.
 */
export { A2UIButton } from "./button";
export { A2UICard, A2UIModal, A2UITooltip } from "./containers";
export { A2UIImage } from "./image";
export { A2UICaption, A2UILabel, A2UIText, A2UITitle, plainText } from "./text";
