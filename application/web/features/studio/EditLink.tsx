"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import { buttonClass } from "@/shared/ui";

const editClass = buttonClass({ variant: "secondary", size: "sm" }, "gap-1.5 text-brand-text");

/** Edit is a mode of the course or path. The accessible name carries the title because rows repeat the link. */
export function EditLink({ href, title }: { href: string; title: string }) {
  const { t } = useTranslation();
  return (
    <Link href={href} className={editClass} aria-label={t("Edit {{title}}", { title })}>
      <Pencil size={14} aria-hidden="true" />
      {t("Edit")}
    </Link>
  );
}
