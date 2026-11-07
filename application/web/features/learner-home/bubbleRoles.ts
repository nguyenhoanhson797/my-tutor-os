import type { ComponentProps } from "react";

import type { Bubble } from "@/shared/ui/x";

/**
 * Learner turns sit on the end side in the brand fill; the agent's sit on the start
 * side in the neutral fill. Line breaks in the text are kept. The onboarding flow uses
 * the same roles, so it reads as the same conversation.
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
};
