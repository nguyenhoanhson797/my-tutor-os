"use client";

import { useEffect, useState } from "react";
import { Button, Skeleton } from "@/shared/ui/antd";
import { PageContainer, PageHeader } from "@/shared/ui";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/shared/api/platform";

import { fetchNotifications, fetchUnreadCount, settle } from "./api";
import { NotificationList } from "./notifications/NotificationList";
import type { NotificationView, PanelState } from "./types";

import { InlineAlert } from "@/shared/ui";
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
    <PageContainer width="form">
      <PageHeader
        className="pb-0"
        title={t("Notifications")}
        description={
          unreadFailed ? (
            <span>{t("Unread count unavailable.")}</span>
          ) : unread === null ? (
            <span role="status">{t("Checking unread count…")}</span>
          ) : (
            <span>{t("Unread {{count}}", { count: unread })}</span>
          )
        }
        actions={
          items.some(item => !item.read) ? (
            <Button disabled={busy} onClick={() => void markAll()}>
              {t("Mark all as read")}
            </Button>
          ) : undefined
        }
      />

      {notice ? (
        <p role="status" className="mt-3 text-sm text-success">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <InlineAlert appearance="plain" tone="danger" className="mt-3 text-sm text-destructive">
          {actionError}
        </InlineAlert>
      ) : null}

      <div className="mt-5">
        {state.status === "loading" ? (
          <div role="status" aria-label={t("Loading…")}>
            <Skeleton active paragraph={{ rows: 6 }} />
          </div>
        ) : null}
        {state.status === "error" ? (
          <InlineAlert appearance="surface" tone="danger" className="rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
            {t("Your notifications could not be loaded.")}
          </InlineAlert>
        ) : null}
        {state.status === "ready" && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No notifications yet.")}</p>
        ) : null}
        {state.status === "ready" && items.length > 0 ? <NotificationList items={items} /> : null}
      </div>
    </PageContainer>
  );
}
