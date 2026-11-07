"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Badge, Button, Drawer } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import type { NotificationView } from "@/features/learner-home/types";
import { NotificationList } from "./NotificationList";

export function NotificationBell({
  count,
  items,
  onOpenChange,
  onMarkAllRead,
  busy = false,
  loading = false,
  error = null,
}: {
  count: number;
  items: NotificationView[];
  onOpenChange?: (open: boolean) => void;
  onMarkAllRead?: () => void;
  busy?: boolean;
  loading?: boolean;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  function change(open: boolean) {
    setOpen(open);
    onOpenChange?.(open);
  }

  return (
    <>
      <Badge count={count} size="small" offset={[-4, 4]}>
        <Button
          type="text"
          icon={<Bell size={18} />}
          aria-label={t("Notifications, {{count}} unread", { count })}
          onClick={() => change(true)}
        />
      </Badge>
      <Drawer
        title={t("Notifications")}
        open={open}
        onClose={() => change(false)}
        size="min(380px, 100vw)"
        destroyOnHidden
      >
        {error ? (
          <p role="alert" className="mb-3 text-sm text-[var(--destructive)]">
            {error}
          </p>
        ) : null}
        {loading ? (
          <p role="status" className="mb-3 text-sm text-[var(--muted-foreground)]">
            {t("Loading…")}
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">{t("No notifications yet.")}</p>
        ) : (
          <NotificationList items={items} />
        )}
        {onMarkAllRead && items.some(item => !item.read) ? (
          <Button className="mt-3" block disabled={busy} onClick={onMarkAllRead}>
            {t("Mark all as read")}
          </Button>
        ) : null}
        <Link
          href="/notifications"
          onClick={() => change(false)}
          className="mt-3 block text-sm font-medium text-[var(--primary)] hover:underline"
        >
          {t("View all notifications")}
        </Link>
      </Drawer>
    </>
  );
}
