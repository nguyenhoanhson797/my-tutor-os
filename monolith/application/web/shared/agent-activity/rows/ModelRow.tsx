"use client";

/** `model` (backend PR 1): one traced model call — model, tokens, cost, latency. */

import { useTranslation } from "react-i18next";

import { RowLine, RowMeta, type RowKindProps } from "./RowLine";

export function ModelRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  return (
    <RowLine
      {...props}
      label={t("model")}
      title={props.row.title}
      meta={<RowMeta status={props.row.status} durationMs={props.row.durationMs} />}
    />
  );
}
