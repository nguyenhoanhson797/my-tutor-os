'use client'

import { lazy, Suspense } from 'react'

/**
 * The Markdown body of a rich-text, callout or quote block, in its own chunk.
 *
 * `BlockView` is in every lesson face, and the lesson route's first JS must not
 * carry react-markdown: a lesson of headings and quizzes never downloads the
 * renderer, and a lesson that does downloads it only when a block that needs it
 * actually mounts. `React.lazy` puts the module behind a separate chunk; the
 * Suspense fallback is the block text as plain prose, so the words are on screen
 * at once and the formatting lands a moment later instead of an empty box.
 */
const LearnerMarkdown = lazy(() => import('./LearnerMarkdown'))

/** The words themselves, while the renderer chunk is on its way. */
export function MarkdownFallback({ text }: { text: string }) {
  return <p className="whitespace-pre-line">{text}</p>
}

export function LazyMarkdown({
  text,
  plainText = text,
}: {
  text: string
  /**
   * The words to paint while the renderer chunk loads, when they differ from
   * the text handed to the renderer (a streaming answer is completed before it
   * is parsed, but its fallback is the answer as written).
   */
  plainText?: string
}) {
  return (
    <Suspense fallback={<MarkdownFallback text={plainText} />}>
      <LearnerMarkdown text={text} />
    </Suspense>
  )
}
