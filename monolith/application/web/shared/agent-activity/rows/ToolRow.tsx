"use client";

/** `tool` (memo §3): name, argument summary, duration and ok/failed. */

import { useTranslation } from "react-i18next";

import { RowLine, RowMeta, type RowKindProps } from "./RowLine";

export function ToolRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  return (
    <RowLine
      {...props}
      label={t("tool")}
      title={props.row.title}
      meta={<RowMeta status={props.row.status} durationMs={props.row.durationMs} />}
    />
  );
}
