"use client";

import { useEffect, useState } from "react";
import { Button, Skeleton } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/features/platform/api";

import { fetchNotifications, fetchUnreadCount, settle } from "./api";
import { NotificationBell } from "./notifications/NotificationBell";
import { NotificationList } from "./notifications/NotificationList";
import type { NotificationView, PanelState } from "./types";

export function NotificationsPage() {
  const { t } = useTranslation();
  const [state, setState] = useState<PanelState<NotificationView[]>>({ status: "loading" });
  const [unread, setUnread] = useState<number | null>(null);
  const [unreadFailed, setUnreadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let active = true;
    void settle(fetchNotifications()).then(result => {
      if (active) setState(result.ok ? { status: "ready", data: result.value.items } : { status: "error" });
    });
    void settle(fetchUnreadCount()).then(result => {
      if (!active) return;
      if (result.ok) setUnread(result.value.count);
      else setUnreadFailed(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const items = state.status === "ready" ? state.data : [];

  async function markAll() {
    const ids = items.filter(item => !item.read).map(item => item.id);
    if (ids.length === 0) return;
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      await platformFetch<{ updated: number }>("/notifications/read", {
        method: "POST",
        body: { ids },
      });
      setState(previous =>
        previous.status === "ready"
          ? {
              status: "ready",
              data: previous.data.map(item => ({ ...item, read: true })),
            }
          : previous,
      );
      setUnread(0);
      setNotice(t("Notifications marked as read."));
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : t("The notifications could not be updated."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 lg:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("Notifications")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {unreadFailed ? (
              <span>{t("Unread count unavailable.")}</span>
            ) : unread === null ? (
              <span role="status">{t("Checking unread count…")}</span>
            ) : (
              <span>{t("Unread {{count}}", { count: unread })}</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <NotificationBell
            count={unread ?? items.filter(item => !item.read).length}
            items={items}
          />
          <Button
            disabled={busy || !items.some(item => !item.read)}
            onClick={() => void markAll()}
          >
            {t("Mark all as read")}
          </Button>
        </div>
      </header>

      {notice ? (
        <p role="status" className="mt-3 text-sm text-success-foreground">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {actionError}
        </p>
      ) : null}

      <div className="mt-5">
        {state.status === "loading" ? (
          <div role="status" aria-label={t("Loading…")}>
            <Skeleton active paragraph={{ rows: 6 }} />
          </div>
        ) : null}
        {state.status === "error" ? (
          <p role="alert" className="rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
            {t("Your notifications could not be loaded.")}
          </p>
        ) : null}
        {state.status === "ready" && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No notifications yet.")}</p>
        ) : null}
        {state.status === "ready" && items.length > 0 ? <NotificationList items={items} /> : null}
      </div>
    </main>
  );
}
