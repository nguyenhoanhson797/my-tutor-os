"use client";

/** `proposal` (memo §3): the proposal card's summary and its decision. */

import { useTranslation } from "react-i18next";

import { RowLine, type RowKindProps } from "./RowLine";

export function ProposalRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  const decision = props.row.proposal?.decision ?? "pending";
  const decided = decision === "approved" || decision === "accepted";
  return (
    <RowLine
      {...props}
      label={t("proposal")}
      title={props.row.title}
      meta={<span>{t(decided ? "Approved" : "Pending")}</span>}
    />
  );
}
