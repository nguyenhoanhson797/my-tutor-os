"use client";

import { useTranslation } from "react-i18next";
import { Select } from "@/shared/ui/antd";
import type { AuthorBlock } from "@/features/platform/contracts";
import { useStudio } from "../StudioContext";
import { TextField } from "./fields";

export function useBlockCommit<T extends AuthorBlock>(block: T) {
  const { draft } = useStudio();
  return (data: T["data"]) => {
    draft.dispatch([
      { op: "update_block", id: block.id, block: { ...block, data } as AuthorBlock },
    ]);
  };
}

export function HeadingEditor({ block }: { block: Extract<AuthorBlock, { type: "heading" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Heading text")}
        value={block.data.text}
        onChange={text => commit({ ...block.data, text })}
      />
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t("Heading level")}</span>
        <Select
          value={block.data.level}
          onChange={level => commit({ ...block.data, level })}
          className="w-40"
          options={[
            { value: 2, label: t("Heading 2") },
            { value: 3, label: t("Heading 3") },
            { value: 4, label: t("Heading 4") },
          ]}
        />
      </label>
    </div>
  );
}

export function CalloutEditor({ block }: { block: Extract<AuthorBlock, { type: "callout" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Callout title")}
        value={block.data.title ?? ""}
        allowEmpty
        onChange={title => commit({ ...block.data, title })}
      />
      <TextField
        label={t("Callout text")}
        value={block.data.markdown}
        multiline
        allowEmpty
        onChange={markdown => commit({ ...block.data, markdown })}
      />
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t("Callout style")}</span>
        <Select
          aria-label={t("Callout style")}
          value={block.data.variant}
          onChange={variant => commit({ ...block.data, variant })}
          className="w-48"
          options={[
            { value: "info", label: t("Info") },
            { value: "warning", label: t("Warning") },
            { value: "success", label: t("Success") },
            { value: "definition", label: t("Definition") },
          ]}
        />
      </label>
    </div>
  );
}

export function QuoteEditor({ block }: { block: Extract<AuthorBlock, { type: "quote" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Quote text")}
        value={block.data.markdown}
        multiline
        onChange={markdown => commit({ ...block.data, markdown })}
      />
      <TextField
        label={t("Attribution")}
        value={block.data.attribution ?? ""}
        allowEmpty
        placeholder={t("Who said it (optional)")}
        onChange={attribution => commit({ ...block.data, attribution })}
      />
    </div>
  );
}

export function DividerEditor() {
  const { t } = useTranslation();
  return (
    <p className="text-sm text-[var(--muted-foreground)]">
      {t("A divider adds a visual break between sections. It has no content to edit.")}
    </p>
  );
}

const LANGUAGE_PATTERN = /^[a-zA-Z0-9_+#.-]+$/;
export function CodeEditor({ block }: { block: Extract<AuthorBlock, { type: "code" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Language")}
        value={block.data.language}
        onChange={language => {
          if (LANGUAGE_PATTERN.test(language) && language.length <= 64) {
            commit({ ...block.data, language });
          }
        }}
      />
      <TextField
        label={t("Code")}
        value={block.data.code}
        multiline
        rows={6}
        allowEmpty
        onChange={code => commit({ ...block.data, code })}
      />
      <TextField
        label={t("Caption")}
        value={block.data.caption ?? ""}
        allowEmpty
        onChange={caption => commit({ ...block.data, caption })}
      />
    </div>
  );
}

const UNSAFE_DIAGRAM = /\b(?:click|href|callback|call|classDef|style|linkStyle)\b|%%\s*\{|<|>|javascript:|https?:\/\//i;

export function DiagramEditor({ block }: { block: Extract<AuthorBlock, { type: "diagram" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const unsafe = UNSAFE_DIAGRAM.test(block.data.source);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Diagram source")}
        value={block.data.source}
        multiline
        rows={6}
        allowEmpty
        onChange={source => {
          if (!UNSAFE_DIAGRAM.test(source)) commit({ ...block.data, source });
        }}
      />
      {unsafe ? (
        <p className="text-xs text-[var(--destructive)]">
          {t("Mermaid directives, links and HTML are not allowed.")}
        </p>
      ) : null}
      <TextField
        label={t("Diagram description")}
        value={block.data.alt}
        onChange={alt => commit({ ...block.data, alt })}
      />
    </div>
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
    <div className="space-y-3">
      <TextField
        label={t("Reflection prompt")}
        value={block.data.prompt}
        multiline
        allowEmpty={false}
        onChange={prompt => commit({ ...block.data, prompt })}
      />
      <TextField
        label={t("Answer placeholder")}
        value={block.data.placeholder ?? ""}
        allowEmpty
        onChange={placeholder => commit({ ...block.data, placeholder })}
      />
    </div>
  );
}
