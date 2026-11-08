"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/features/platform/api";

import { fetchNotifications, fetchUnreadCount, invalidateLearnerCache, settle } from "../api";
import type { NotificationView } from "../types";
import { NotificationBell } from "./NotificationBell";

type BellData =
  | { ok: true; items: NotificationView[]; count: number }
  | { ok: false };

async function loadBell(force = false): Promise<BellData> {
  const [list, unread] = await Promise.all([
    settle(fetchNotifications(50, force)),
    settle(fetchUnreadCount(force)),
  ]);
  if (!list.ok || !Array.isArray(list.value?.items)) return { ok: false };
  const items = list.value.items;
  return {
    ok: true,
    items,
    count:
      unread.ok && typeof unread.value?.count === "number"
        ? unread.value.count
        : items.filter(item => !item.read).length,
  };
}

/** Notification state for the surface that shows the unread count and the drawer. */
export function useNotifications() {
  const { t } = useTranslation();
  const [items, setItems] = useState<NotificationView[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void loadBell().then(result => {
      if (!active) return;
      if (result.ok) {
        setItems(result.items);
        setCount(result.count);
        setFailed(false);
      } else {
        setFailed(true);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  async function refresh() {
    setLoading(true);
    const result = await loadBell(true);
    if (result.ok) {
      setItems(result.items);
      setCount(result.count);
      setFailed(false);
    } else {
      setFailed(true);
    }
    setLoading(false);
  }

  async function markAll() {
    const ids = items.filter(item => !item.read).map(item => item.id);
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await platformFetch<{ updated: number }>("/notifications/read", {
        method: "POST",
        body: { ids },
      });
      setItems(previous => previous.map(item => ({ ...item, read: true })));
      setCount(0);
      invalidateLearnerCache("/notifications");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return {
    items,
    count,
    loading,
    busy,
    error: failed ? t("Notifications are unavailable right now.") : null,
    refresh: () => void refresh(),
    markAll: () => void markAll(),
  };
}

/** Bell entry: unread count, drawer list and mark-read. */
export function TopBarNotifications() {
  const notifications = useNotifications();
  return (
    <NotificationBell
      count={notifications.count}
      items={notifications.items}
      loading={notifications.loading}
      busy={notifications.busy}
      error={notifications.error}
      onOpenChange={open => {
        if (open) notifications.refresh();
      }}
      onMarkAllRead={notifications.markAll}
    />
  );
}
