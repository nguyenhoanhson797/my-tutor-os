"use client";

/** `run` (memo §3): the run started/finished line, with model, actor and duration. */

import { useTranslation } from "react-i18next";

import { RowLine, RowMeta, type RowKindProps } from "./RowLine";

export function RunRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  const payload = props.row.event.payload ?? {};
  const model = typeof payload.model === "string" ? payload.model : "";
  const finished = props.row.event.type === "agent.finished";
  const state = finished ? t("finished") : t("started");
  const title = model ? `${state} · ${model}` : state;
  return (
    <RowLine
      {...props}
      label={t("run")}
      title={props.row.event.actor ? `${title} · ${props.row.event.actor}` : title}
      meta={<RowMeta status={props.row.status} durationMs={props.row.durationMs} />}
    />
  );
}
