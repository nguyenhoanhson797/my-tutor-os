"use client";

import { useSyncedState } from "../useSyncedState";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/antd";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { AuthorBlock } from "@/features/platform/contracts";
import { TextField } from "./fields";
import { useBlockCommit } from "./textEditors";

export function FlashcardsEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "flashcards" }>;
}) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const [cards, setCards] = useSyncedState(block.data.cards);

  function update(next: typeof cards) {
    setCards(next);
    if (next.length > 0 && next.every(card => card.front.trim() && card.back.trim())) {
      commit({ cards: next });
    }
  }

  function move(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= cards.length) return;
    const next = [...cards];
    [next[index], next[target]] = [next[target], next[index]];
    update(next);
  }

  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {cards.map((card, index) => (
          <li key={card.id} className="rounded-lg border border-[var(--border)] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--muted-foreground)]">
                {t("Card {{index}}", { index: index + 1 })}
              </span>
              <div className="flex gap-1">
                <Button
                  size="small"
                  type="text"
                  aria-label={t("Move card {{index}} up", { index: index + 1 })}
                  disabled={index === 0}
                  icon={<ArrowUp className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => move(index, -1)}
                />
                <Button
                  size="small"
                  type="text"
                  aria-label={t("Move card {{index}} down", { index: index + 1 })}
                  disabled={index === cards.length - 1}
                  icon={<ArrowDown className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => move(index, 1)}
                />
                <Button
                  size="small"
                  type="text"
                  danger
                  aria-label={t("Delete card {{index}}", { index: index + 1 })}
                  disabled={cards.length <= 1}
                  icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => update(cards.filter(item => item.id !== card.id))}
                />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <TextField
                label={t("Front")}
                value={card.front}
                onChange={front =>
                  update(cards.map(item => (item.id === card.id ? { ...item, front } : item)))
                }
              />
              <TextField
                label={t("Back")}
                value={card.back}
                onChange={back =>
                  update(cards.map(item => (item.id === card.id ? { ...item, back } : item)))
                }
              />
            </div>
          </li>
        ))}
      </ol>
      <Button
        size="small"
        icon={<Plus className="h-4 w-4" aria-hidden="true" />}
        onClick={() =>
          update([...cards, { id: crypto.randomUUID(), front: t("Question"), back: t("Answer") }])
        }
      >
        {t("Add card")}
      </Button>
    </div>
  );
}
