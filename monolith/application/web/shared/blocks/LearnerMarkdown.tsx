'use client'

import ReactMarkdown from 'react-markdown'

import { safeUrl } from '@/shared/blocks/safeUrl'

/**
 * The one Markdown renderer for learner content, in its own chunk. `BlockView`
 * loads it through `LazyMarkdown` (`React.lazy` in `DeferredMarkdown`), so a
 * lesson whose blocks carry no Markdown text (headings, quizzes, flashcards,
 * images, …) never downloads `react-markdown`.
 *
 * The policy is unchanged: raw HTML is skipped, only the allow-listed elements
 * render, disallowed ones are unwrapped, and every link goes through `safeUrl`.
 */
export default function LearnerMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      skipHtml
      allowedElements={[
        'p',
        'strong',
        'em',
        'del',
        'ul',
        'ol',
        'li',
        'blockquote',
        'code',
        'pre',
        'br',
        'hr',
        'a',
      ]}
      unwrapDisallowed
      urlTransform={url => safeUrl(url) || ''}
      components={{
        // globals.css resets list-style on every ol/ul. Learner content renders
        // outside `.prose`, so the lists must restore their markers here or
        // ordered lists print without numbers.
        ol: ({ node, ...props }) => <ol className="my-2 ml-6 list-decimal space-y-1" {...props} />,
        ul: ({ node, ...props }) => <ul className="my-2 ml-6 list-disc space-y-1" {...props} />,
        a: ({ href, children }) =>
          href ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ) : (
            <span>{children}</span>
          ),
      }}
    >
      {text}
    </ReactMarkdown>
  )
}
