"use client";

import { useSyncedState } from "../useSyncedState";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Layers, Plus, Trash2 } from "lucide-react";
import type { AuthorBlock } from "@/shared/contracts/platform";
import blocks from "@/shared/blocks/blocks.module.css";
import { useBlockCommit } from "./textEditors";
import { InlineField, InlineIconButton, InlineSurface } from "./inline";
import styles from "./inline.module.css";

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
    <InlineSurface>
      <div className={blocks.flashcard}>
        <p className={blocks.flashcardMeta}>
          <span className={blocks.flashcardChip}>
            <Layers size={13} aria-hidden />
          </span>
          {t("Flashcard block")}
        </p>
        <ol>
          {cards.map((card, index) => (
            <li key={card.id} className={styles.card}>
              <div className="flex items-center justify-between gap-2">
                <span className={styles.meta}>
                  {t("Card {{index}}", { index: index + 1 })}
                </span>
                <div className="flex">
                  <InlineIconButton
                    label={t("Move card {{index}} up", { index: index + 1 })}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </InlineIconButton>
                  <InlineIconButton
                    label={t("Move card {{index}} down", { index: index + 1 })}
                    disabled={index === cards.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </InlineIconButton>
                  <InlineIconButton
                    label={t("Delete card {{index}}", { index: index + 1 })}
                    danger
                    disabled={cards.length <= 1}
                    onClick={() => update(cards.filter(item => item.id !== card.id))}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </InlineIconButton>
                </div>
              </div>
              <div className={styles.cardFront}>
                <InlineField
                  label={t("Front")}
                  value={card.front}
                  onChange={front =>
                    update(cards.map(item => (item.id === card.id ? { ...item, front } : item)))
                  }
                />
              </div>
              <div className={styles.cardBack}>
                <InlineField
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
        <button
          type="button"
          className="inline-flex items-center gap-1.5"
          onClick={() =>
            update([
              ...cards,
              { id: crypto.randomUUID(), front: t("Question"), back: t("Answer") },
            ])
          }
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("Add card")}
        </button>
      </div>
    </InlineSurface>
  );
}
