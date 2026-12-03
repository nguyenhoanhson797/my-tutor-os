"use client";

/** `message` (memo §3): the chat reducer's thinking/status line. */

import { useTranslation } from "react-i18next";

import { RowLine, type RowKindProps } from "./RowLine";

export function MessageRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  return <RowLine {...props} label={t("message")} title={props.row.title} />;
}
