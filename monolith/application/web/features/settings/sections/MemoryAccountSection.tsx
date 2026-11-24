"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Toggle } from "@/features/settings/components/Toggle";
import {
  SettingRow,
  SettingSection,
  SettingsPageHeader,
} from "@/features/settings/components/shared";
import { platformFetch } from "@/shared/api/platform";
import type { PageResult } from "@/shared/contracts/platform";
import { Button, InlineAlert } from "@/shared/ui";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";

const COUNT_LIMIT = 100;

interface Fact {
  id: string;
  text: string;
}

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; items: Fact[]; more: boolean; personalization: boolean };

/**
 * Memory settings on the product backend, which has no consolidator tuning
 * (`/api/memory/settings`). What it does have is the learner's own memory:
 * its memory routes (`/memory`) and preferences. This page shows that, and the full
 * list stays on "What your agent knows".
 */
export default function MemoryAccountSection() {
  const { t } = useTranslation();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [forgetting, setForgetting] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([
      platformFetch<PageResult<Fact>>(`/memory?limit=${COUNT_LIMIT}`),
      platformFetch<{ personalization: boolean }>("/memory/preferences"),
    ])
      .then(([facts, preferences]) => {
        if (!active) return;
        setLoad({
          status: "ready",
          items: facts.items,
          more: Boolean(facts.next_cursor),
          personalization: preferences.personalization,
        });
      })
      .catch(() => {
        if (active) setLoad({ status: "error" });
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const failure = t("This request could not be completed.");

  const togglePersonalization = useCallback(
    async (next: boolean) => {
      setSwitching(true);
      setError("");
      setNotice("");
      try {
        const saved = await platformFetch<{ personalization: boolean }>(
          "/memory/preferences",
          { method: "PUT", body: { personalization: next } },
        );
        setLoad((current) =>
          current.status === "ready"
            ? { ...current, personalization: saved.personalization }
            : current,
        );
      } catch {
        setError(failure);
      } finally {
        setSwitching(false);
      }
    },
    [failure],
  );

  const forget = useCallback(
    async (id: string) => {
      setForgetting(id);
      setError("");
      setNotice("");
      try {
        await platformFetch(`/memory/${encodeURIComponent(id)}`, { method: "DELETE" });
        setLoad((current) =>
          current.status === "ready"
            ? { ...current, items: current.items.filter((item) => item.id !== id) }
            : current,
        );
      } catch {
        setError(failure);
      } finally {
        setForgetting("");
      }
    },
    [failure],
  );

  const deleteEverything = useCallback(async () => {
    setDeleting(true);
    setError("");
    try {
      await platformFetch("/memory", { method: "DELETE" });
      setLoad((current) =>
        current.status === "ready"
          ? { ...current, items: [], more: false }
          : current,
      );
      setConfirmOpen(false);
      setNotice(t("Everything your agent knew about you was deleted."));
    } catch {
      setError(failure);
      setConfirmOpen(false);
    } finally {
      setDeleting(false);
    }
  }, [failure, t]);

  const header = (
    <SettingsPageHeader
      title={t("Memory")}
      description={t(
        "This is what your agent uses to tailor your learning. Correct anything that is wrong, or delete it.",
      )}
    />
  );

  if (load.status === "loading") {
    return (
      <div data-tour="tour-memory">
        {header}
        <div
          role="status"
          aria-label={t("Loading.")}
          className="h-24 animate-pulse rounded-card bg-muted"
        />
      </div>
    );
  }

  if (load.status === "error") {
    return (
      <div data-tour="tour-memory">
        {header}
        <InlineAlert
          tone="danger"
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setLoad({ status: "loading" });
                setAttempt((value) => value + 1);
              }}
            >
              {t("Try again")}
            </Button>
          }
        >
          {t("We couldn't load what your agent knows.")}
        </InlineAlert>
      </div>
    );
  }

  return (
    <div data-tour="tour-memory">
      {header}
      {error ? (
        <InlineAlert tone="danger" className="mb-5">
          {error}
        </InlineAlert>
      ) : null}
      {notice ? (
        <InlineAlert tone="success" className="mb-5">
          {notice}
        </InlineAlert>
      ) : null}
      <SettingSection title={t("Personalization")}>
        <SettingRow
          title={t("Remember what helps me learn")}
          description={t(
            "When this is on, your agent saves what you tell it and what it notices, and uses it to tailor your lessons.",
          )}
          control={
            <Toggle
              checked={load.personalization}
              disabled={switching}
              label={t("Remember what helps me learn")}
              onChange={(next) => void togglePersonalization(next)}
            />
          }
        />
      </SettingSection>
      <SettingSection
        title={t("What your agent knows")}
        description={t("Review, correct or delete each item.")}
      >
        {load.items.length === 0 ? (
          <p className="py-4 text-size-compact text-muted-foreground">
            {t("Nothing here yet.")}
          </p>
        ) : (
          <ul>
            {load.items.map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-4 border-t border-border/50 py-3 first:border-t-0"
              >
                <span className="min-w-0 break-words text-size-compact text-foreground">
                  {item.text}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={forgetting === item.id}
                  disabled={Boolean(forgetting)}
                  aria-label={`${t("Forget")}: ${item.text}`}
                  onClick={() => void forget(item.id)}
                >
                  {t("Forget")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="pt-3 text-size-compact">
          {load.more ? (
            <span className="mr-3 text-muted-foreground">
              {t("Showing the first {{count}}.", { count: load.items.length })}
            </span>
          ) : null}
          <Link href="/account/memory" className="underline underline-offset-4">
            {t("Open")}
          </Link>
        </p>
      </SettingSection>
      <SettingSection
        title={t("Your data")}
        description={t(
          "Deleted items leave live storage right away. Backups expire within 30 days.",
        )}
      >
        <SettingRow
          title={t("Delete everything")}
          description={t(
            "This removes every fact and note. Your personalization setting stays as it is. It cannot be undone.",
          )}
          control={
            <Button
              variant="danger"
              disabled={load.items.length === 0}
              onClick={() => setConfirmOpen(true)}
            >
              {t("Delete everything")}
            </Button>
          }
        />
      </SettingSection>
      <ConfirmDialog
        open={confirmOpen}
        tone="danger"
        title={t("Delete everything your agent knows?")}
        confirmLabel={t("Yes, delete everything")}
        busy={deleting}
        onConfirm={() => void deleteEverything()}
        onCancel={() => setConfirmOpen(false)}
      >
        {t(
          "This removes every fact and note. Your personalization setting stays as it is. It cannot be undone.",
        )}
      </ConfirmDialog>
    </div>
  );
}
