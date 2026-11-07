"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Tag } from "@/shared/ui/antd";

import type { NotificationView } from "@/features/learner-home/types";
import { formatDateTime } from "@/features/learner-home/time";

function safeRef(ref: NotificationView["ref"]): string | undefined {
  if (typeof ref !== "string" || !ref) return undefined;
  if (!ref.startsWith("/") || ref.startsWith("//") || ref.includes("\\")) return undefined;
  return ref;
}

export function NotificationList({ items }: { items: NotificationView[] }) {
  const { t, i18n } = useTranslation();
  return (
    <ul className="space-y-2">
      {items.map(item => {
        const href = safeRef(item.ref);
        const body = (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-[var(--foreground)]">{item.title}</p>
              <Tag color={item.read ? "default" : "processing"} className="m-0">
                {item.read ? t("Read") : t("Unread")}
              </Tag>
            </div>
            {item.body ? (
              <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">{item.body}</p>
            ) : null}
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {formatDateTime(item.created_at, undefined, i18n.language)}
            </p>
          </>
        );
        return (
          <li
            key={item.id}
            className={`rounded-xl border p-3 ${
              item.read
                ? "border-[var(--border)] bg-[var(--card)]"
                : "border-[var(--info)]/30 bg-[var(--info-surface)]"
            }`}
          >
            {href ? (
              <Link href={href} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]">
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}
