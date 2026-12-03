"use client";

/** `input` (memo §3): a chat turn, a context entry, a memory read/write or an attachment. */

import { useTranslation } from "react-i18next";

import { RowLine, type RowKindProps } from "./RowLine";

const KIND_LABEL = {
  chat: "chat",
  context: "context",
  memory: "memory",
  attachment: "attachment",
} as const;

export function InputRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  const kind = props.row.inputKind ?? "context";
  return (
    <RowLine
      {...props}
      label={t(KIND_LABEL[kind])}
      title={props.row.title}
      meta={props.row.summary ? <span className="truncate">{props.row.summary}</span> : undefined}
    />
  );
}
