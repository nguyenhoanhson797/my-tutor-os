import type { ComponentProps } from "react";

import type { Bubble } from "@/shared/ui/x";

/**
 * Learner turns sit on the end side in the brand fill; the agent's sit on the start
 * side in the neutral fill. Line breaks in the text are kept. The onboarding flow uses
 * the same roles, so it reads as the same conversation.
 *
 * `cards` is an agent turn that carries a card (a plan, a streak, a fact, a proposal).
 * It is borderless with no fill, so the card keeps its own surface and border on the
 * chat surface. The neutral fill is for text-only bubbles: behind a card it shows as a
 * tinted box around the card.
 */
export const bubbleRoles: NonNullable<ComponentProps<typeof Bubble.List>["role"]> = {
  user: {
    placement: "end",
    variant: "filled",
    classNames: { content: "whitespace-pre-wrap bg-primary text-primary-foreground" },
  },
  ai: {
    placement: "start",
    variant: "filled",
    classNames: { content: "whitespace-pre-wrap bg-muted text-foreground" },
  },
  cards: {
    placement: "start",
    variant: "borderless",
    classNames: { content: "whitespace-pre-wrap text-foreground" },
  },
};
