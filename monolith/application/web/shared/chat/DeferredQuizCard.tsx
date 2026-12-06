"use client";

import dynamic from "next/dynamic";

/**
 * The quiz card, loaded only when a turn presents one. A lesson with no quiz turn never
 * downloads the card's code, so it stays out of the lesson route's first paint. The placeholder
 * holds the space the card takes while its chunk arrives.
 */
export const DeferredQuizCard = dynamic(
  () => import("./QuizCard").then(module => module.QuizCard),
  {
    ssr: false,
    loading: () => <div aria-busy="true" className="min-h-48 rounded-card bg-muted/30" />,
  },
);
