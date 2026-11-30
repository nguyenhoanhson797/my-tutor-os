"use client";

/* eslint-disable i18n/no-literal-ui-text -- internal reference page; labels are catalog and component names, not product copy */

import {
  A2UIButton,
  A2UICaption,
  A2UICard,
  A2UILabel,
  A2UIModal,
  A2UIText,
  A2UITitle,
  A2UITooltip,
} from "@/shared/a2ui/overrides";
import {
  A2UI_KIT_OVERRIDE_NAMES,
  A2UI_LIBRARY_OVERRIDE_NAMES,
  A2UI_OMITTED_NAMES,
  A2UI_REFUSED_FUNCTION_NAMES,
} from "@/shared/a2ui/names";
import { Card } from "@/shared/ui";

/**
 * The `/design` entry for `mytutoros/ui@1` (AGENTS.md: every override is shown
 * in the gallery). It imports `@/shared/a2ui/overrides` and `names` directly,
 * never `@/shared/a2ui/catalog`: the catalog carries CopilotKit's standard
 * components, and this product page must not pull that graph into a route.
 *
 * A2UI v1 is read-only (`docs/design/81-a2ui-threat-review.md`), so the page
 * shows the display adapters only. `Image` is listed but not drawn: it accepts
 * an authorized asset id and this page has no asset to show.
 */
export function A2UIOverridesSection() {
  const names = [
    ...A2UI_KIT_OVERRIDE_NAMES.map(component => ({ component, source: "shared/ui adapter" })),
    ...A2UI_LIBRARY_OVERRIDE_NAMES.map(component => ({
      component,
      source: "library (no kit primitive)",
    })),
    ...A2UI_OMITTED_NAMES.map(component => ({ component, source: "omitted: read-only v1" })),
  ];

  return (
    <section aria-labelledby="design-a2ui" className="space-y-3">
      <h2 id="design-a2ui" className="text-lg font-heading text-foreground">
        A2UI overrides
      </h2>
      <p className="max-w-content text-sm text-muted-foreground">
        <code className="rounded-chip bg-secondary px-1.5 py-0.5 text-xs">mytutoros/ui@1</code> draws
        generated surfaces with the kit. v1 is read-only: a surface may display and link under the
        V6 URL policy, never collect input, submit a form or draw model HTML. Inputs and raw media
        are omitted, and interactive controls arrive only through our own components. See{" "}
        <code className="text-xs">docs/design/81-a2ui-threat-review.md</code>.
      </p>

      <A2UICard component="Card" variant="section" padding={4}>
        <div className="space-y-5">
          <div className="space-y-1">
            <A2UITitle component="Title" text="Weekly check-in" size="lg" />
            <A2UIText
              component="Text"
              text="Generated surfaces use the same type, controls and focus ring as the rest of the app."
            />
            <A2UICaption component="Caption" text="One composition, every display adapter." />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <A2UIButton component="Button" label="Save check-in" variant="primary" />
            <A2UIButton component="Button" label="Remind me later" variant="default" />
            <A2UIButton component="Button" label="Skip" variant="soft" />
            <A2UIButton component="Button" label="Learn more" variant="borderless" />
            <A2UIButton component="Button" label="Unavailable" disabled />
            <A2UIButton component="Button" label="Internal link" href="/design" variant="default" />
            <A2UIButton
              component="Button"
              label="External link is refused"
              href="https://example.org/"
              variant="default"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <A2UIModal
              component="Modal"
              title="Save your changes?"
              trigger={
                <A2UIButton component="Button" label="Open dialog" variant="default" size="md" />
              }
              content={
                <div className="space-y-3">
                  <A2UIText
                    component="Text"
                    text="The dialog keeps the kit's focus trap, Escape key and scrim."
                  />
                  <A2UICaption component="Caption" text="Nothing is saved from this page." />
                </div>
              }
            />
            <A2UITooltip
              component="Tooltip"
              trigger={
                <A2UIButton component="Button" label="Hover for help" variant="soft" size="md" />
              }
              content={
                <A2UIText
                  component="Text"
                  text="Tooltips use the product layer and its keyboard behaviour."
                />
              }
            />
          </div>

          <A2UICard component="Card" padding={3} gap={1}>
            <A2UILabel component="Label" text="Nested card" htmlFor="a2ui-nested-card" />
            <A2UICaption
              component="Caption"
              text="Cards are surfaces, not sections: this one is the default variant inside a section card."
            />
          </A2UICard>
        </div>
      </A2UICard>

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-strong">Catalog name</th>
              <th className="px-4 py-2.5 font-strong">Drawn by</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {names.map(entry => (
              <tr key={entry.component}>
                <td className="px-4 py-2 font-strong text-foreground">{entry.component}</td>
                <td className="px-4 py-2 text-muted-foreground">{entry.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <p className="text-xs text-muted-foreground">
        {A2UI_REFUSED_FUNCTION_NAMES.join(", ")} stays in the exported function list because the
        library ships its built-ins with every catalog; the server validator refuses an action that
        calls it (V11).
      </p>
    </section>
  );
}
