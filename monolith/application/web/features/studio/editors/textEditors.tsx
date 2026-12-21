"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuthorBlock } from "@/shared/contracts/platform";
import blocks from "@/shared/blocks/blocks.module.css";
import { useStudioActions } from "../StudioContext";
import { useRichTextFormat } from "../toolbar/format-context";
import { InlineField, InlineLabeled, InlineSelect, InlineSurface } from "./inline";
import styles from "./inline.module.css";

export function useBlockCommit<T extends AuthorBlock>(block: T) {
  const { dispatch } = useStudioActions();
  return useCallback(
    (data: T["data"]) => {
      dispatch([
        { op: "update_block", id: block.id, block: { ...block, data } as AuthorBlock },
      ]);
    },
    [block, dispatch],
  );
}

const HEADING_SCALE = {
  2: styles.h2,
  3: styles.h3,
  4: styles.h4,
} as const;

export function HeadingEditor({ block }: { block: Extract<AuthorBlock, { type: "heading" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const { register } = useRichTextFormat();
  const surface = useRef<HTMLDivElement>(null);
  // Each focus starts a bar session. The bar is portalled to the body, not a
  // child of this block, so focus moving onto one of its buttons (Tab) must not
  // end the session: a blur-only teardown unmounted the bar mid-interaction and
  // left the heading level mouse-only (QA B1).
  const [session, setSession] = useState(0);
  const level = block.data.level;
  const setLevel = useCallback(
    (next: 2 | 3 | 4) => commit({ ...block.data, level: next }),
    [block.data, commit],
  );

  // The heading level lives in the floating bar (issue 593), so the block
  // itself keeps only the text being edited.
  useEffect(() => {
    if (session === 0) return;
    register({
      anchor: () => surface.current?.getBoundingClientRect() ?? null,
      controls: ([2, 3, 4] as const).map(value => ({
        id: `heading-${value}`,
        label: t(value === 2 ? "Heading 2" : value === 3 ? "Heading 3" : "Heading 4"),
        text: `H${value}`,
        active: level === value,
        run: () => setLevel(value),
      })),
    });
    // Deliberately no cleanup on blur or level change: the bar dismisses
    // itself (see FloatingFormatBar's pointer, focus and Escape rules), and a
    // Tab from the field onto its buttons must find it still mounted.
  }, [session, level, register, setLevel, t]);

  // Leaving the canvas is the one thing that clears the registration for good.
  useEffect(() => () => register(null), [register]);

  return (
    <InlineSurface>
      <div
        ref={surface}
        onFocus={() => setSession(value => value + 1)}
        onKeyDown={event => {
          // Tab enters the toolbar (the WAI-ARIA toolbar pattern). The bar is
          // portalled to the body, so DOM order alone would send Tab to the
          // next card instead of the level buttons.
          if (event.key !== "Tab" || event.shiftKey) return;
          const first = document.querySelector<HTMLElement>("[data-format-bar] button");
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
      >
        <InlineField
          label={t("Heading text")}
          value={block.data.text}
          scale={HEADING_SCALE[level] ?? styles.h4}
          onChange={text => commit({ ...block.data, text })}
        />
      </div>
    </InlineSurface>
  );
}

const VARIANTS = ["info", "warning", "success", "definition"] as const;
const VARIANT_LABELS: Record<(typeof VARIANTS)[number], string> = {
  info: "Info",
  warning: "Warning",
  success: "Success",
  definition: "Definition",
};

export function CalloutEditor({ block }: { block: Extract<AuthorBlock, { type: "callout" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <InlineSurface>
      <aside className={blocks.callout} data-variant={block.data.variant}>
        <div className={blocks.calloutHeader}>
          <InlineField
            label={t("Callout title")}
            value={block.data.title ?? ""}
            allowEmpty
            placeholder={t("Callout title")}
            scale="font-strong"
            onChange={title => commit({ ...block.data, title })}
          />
        </div>
        <InlineField
          label={t("Callout text")}
          value={block.data.markdown}
          multiline
          allowEmpty
          rows={3}
          placeholder={t("Callout text")}
          onChange={markdown => commit({ ...block.data, markdown })}
        />
        <div className={styles.toolbar}>
          <InlineSelect
            label={t("Callout style")}
            value={block.data.variant}
            onChange={variant => commit({ ...block.data, variant })}
            options={VARIANTS.map(value => ({ value, label: t(VARIANT_LABELS[value]) }))}
          />
        </div>
      </aside>
    </InlineSurface>
  );
}

export function QuoteEditor({ block }: { block: Extract<AuthorBlock, { type: "quote" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <InlineSurface>
      <figure className={blocks.quote}>
        <InlineField
          label={t("Quote text")}
          value={block.data.markdown}
          multiline
          rows={2}
          placeholder={t("Quote text")}
          onChange={markdown => commit({ ...block.data, markdown })}
        />
        <InlineField
          label={t("Attribution")}
          value={block.data.attribution ?? ""}
          allowEmpty
          placeholder={t("Who said it (optional)")}
          className={styles.meta}
          onChange={attribution => commit({ ...block.data, attribution })}
        />
      </figure>
    </InlineSurface>
  );
}

export function DividerEditor() {
  const { t } = useTranslation();
  return (
    <InlineSurface>
      <hr className={blocks.divider} />
      <p className={styles.meta}>
        {t("A divider adds a visual break between sections. It has no content to edit.")}
      </p>
    </InlineSurface>
  );
}

const LANGUAGE_PATTERN = /^[a-zA-Z0-9_+#.-]+$/;

export function CodeEditor({ block }: { block: Extract<AuthorBlock, { type: "code" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <InlineSurface>
      <div className={styles.toolbar}>
        <InlineLabeled label={t("Language")}>
          <div className="w-32">
            <InlineField
              label={t("Language")}
              value={block.data.language}
              maxLength={64}
              onChange={language => {
                if (LANGUAGE_PATTERN.test(language) && language.length <= 64) {
                  commit({ ...block.data, language });
                }
              }}
            />
          </div>
        </InlineLabeled>
        <div className="min-w-0 flex-1">
          <InlineLabeled label={t("Caption")}>
            <InlineField
              label={t("Caption")}
              value={block.data.caption ?? ""}
              allowEmpty
              placeholder={t("Caption")}
              className={styles.meta}
              onChange={caption => commit({ ...block.data, caption })}
            />
          </InlineLabeled>
        </div>
      </div>
      <div className={styles.codeBox}>
        <InlineField
          label={t("Code")}
          value={block.data.code}
          multiline
          rows={8}
          allowEmpty
          spellCheck={false}
          placeholder={t("Code")}
          onChange={code => commit({ ...block.data, code })}
        />
      </div>
    </InlineSurface>
  );
}

const UNSAFE_DIAGRAM =
  /\b(?:click|href|callback|call|classDef|style|linkStyle)\b|%%\s*\{|<|>|javascript:|https?:\/\//i;

export function DiagramEditor({ block }: { block: Extract<AuthorBlock, { type: "diagram" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const unsafe = UNSAFE_DIAGRAM.test(block.data.source);
  return (
    <InlineSurface>
      <div className={styles.codeBox}>
        <InlineField
          label={t("Diagram source")}
          value={block.data.source}
          multiline
          rows={6}
          allowEmpty
          spellCheck={false}
          onChange={source => {
            if (!UNSAFE_DIAGRAM.test(source)) commit({ ...block.data, source });
          }}
        />
      </div>
      {unsafe ? (
        <p className={`${styles.meta} text-destructive`} role="alert">
          {t("Mermaid directives, links and HTML are not allowed.")}
        </p>
      ) : null}
      <InlineLabeled label={t("Diagram description")}>
        <InlineField
          label={t("Diagram description")}
          value={block.data.alt}
          onChange={alt => commit({ ...block.data, alt })}
        />
      </InlineLabeled>
    </InlineSurface>
  );
}

export function ReflectionEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "reflection" }>;
}) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <InlineSurface>
      <InlineField
        label={t("Reflection prompt")}
        value={block.data.prompt}
        multiline
        rows={2}
        scale={styles.prompt}
        onChange={prompt => commit({ ...block.data, prompt })}
      />
      <InlineLabeled label={t("Answer placeholder")}>
        <InlineField
          label={t("Answer placeholder")}
          value={block.data.placeholder ?? ""}
          allowEmpty
          placeholder={t("Private to you. Not shared with the course creator.")}
          onChange={placeholder => commit({ ...block.data, placeholder })}
        />
      </InlineLabeled>
    </InlineSurface>
  );
}



