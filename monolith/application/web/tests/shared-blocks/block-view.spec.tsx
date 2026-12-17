import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockView } from '@/shared/blocks/BlockView'
import type { LearnerBlock } from '@/shared/contracts/platform'

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async () => ({ svg: '<svg></svg>' })),
}))
vi.mock('mermaid', () => ({ default: mermaid }))

// Without an i18n instance, t() returns the key unchanged. This mock fills in {{name}}
// placeholders the way the app's i18n does, so interpolated strings are checked as rendered.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? `{{${name}}}`)),
  }),
}))

// One fixture per platform block type (the 14 types in features/platform/contracts.ts).
const fixtures: { label: string; block: LearnerBlock }[] = [
  { label: 'Intro heading', block: { id: 'h', type: 'heading', schemaVersion: 1, data: { text: 'Intro heading', level: 2 } } },
  { label: 'Plain text', block: { id: 'r', type: 'rich_text', schemaVersion: 1, data: { markdown: 'Plain text body' } } },
  { label: 'Callout body', block: { id: 'c', type: 'callout', schemaVersion: 1, data: { title: 'Note', markdown: 'Callout body', variant: 'info' } } },
  { label: 'Diagram of cells', block: { id: 'i', type: 'image', schemaVersion: 1, data: { asset_id: null, alt: 'Diagram of cells' } } },
  { label: 'Worksheet: file unavailable.', block: { id: 'f', type: 'file_embed', schemaVersion: 1, data: { asset_id: null, title: 'Worksheet' } } },
  { label: 'Clip', block: { id: 'v', type: 'video', schemaVersion: 1, data: { url: 'https://vimeo.com/123', title: 'Clip' } } },
  { label: 'const x = 1', block: { id: 'k', type: 'code', schemaVersion: 1, data: { code: 'const x = 1', language: 'ts' } } },
  { label: 'Flow chart', block: { id: 'd', type: 'diagram', schemaVersion: 1, data: { source: 'pie title Pets\n"Dogs" : 3', format: 'mermaid', alt: 'Flow chart' } } },
  { label: 'Pick one', block: { id: 'q1', type: 'quiz.single_choice', schemaVersion: 1, data: { prompt: 'Pick one', options: [{ id: 'a', text: 'Alpha' }] } } },
  { label: 'Pick many', block: { id: 'q2', type: 'quiz.multiple_choice', schemaVersion: 1, data: { prompt: 'Pick many', options: [{ id: 'a', text: 'Alpha' }], scoring: 'all_or_nothing' } } },
  { label: 'True or false?', block: { id: 'q3', type: 'quiz.true_false', schemaVersion: 1, data: { prompt: 'True or false?' } } },
  { label: 'Fill it', block: { id: 'q4', type: 'quiz.fill_blank', schemaVersion: 1, data: { prompt: 'Fill it' } } },
  { label: 'Front text', block: { id: 'fc', type: 'flashcards', schemaVersion: 1, data: { cards: [{ id: 'c1', front: 'Front text', back: 'Back text' }] } } },
  { label: 'Reflect on it', block: { id: 'rf', type: 'reflection', schemaVersion: 1, data: { prompt: 'Reflect on it' } } },
]

beforeEach(() => {
  mermaid.initialize.mockClear()
})

/**
 * Blocks that carry Markdown show their text as plain prose while the lazy
 * Markdown chunk loads, then swap in the rendered Markdown. Waiting for that
 * placeholder to leave means the real renderer has mounted.
 */
async function markdownSettled(container: HTMLElement) {
  await waitFor(() => expect(container.querySelector('.whitespace-pre-line')).toBeNull())
}

describe('BlockView', () => {
  it.each(fixtures)('renders the $block.type block from its fixture', async ({ label, block }) => {
    const { container } = render(<BlockView block={block} mode="learner" />)
    expect(await screen.findByText(label)).toBeInTheDocument()
    await markdownSettled(container)
    expect(container.textContent).toContain(label)
  })

  it('never renders answer or explanation values in learner mode', () => {
    const leaky = {
      id: 'q',
      type: 'quiz.single_choice',
      schemaVersion: 1,
      data: {
        prompt: 'Pick one',
        options: [{ id: 'secret-option', text: 'Alpha' }],
        answer: { option_id: 'secret-option' },
        explanation: 'SECRET-EXPLANATION',
      },
    } as unknown as LearnerBlock
    const { container } = render(<BlockView block={leaky} mode="learner" />)
    expect(screen.queryByText('SECRET-EXPLANATION')).toBeNull()
    expect(container.innerHTML).not.toContain('SECRET-EXPLANATION')
    expect(container.innerHTML).not.toContain('"answer"')
  })

  it('renders diagrams with Mermaid in strict security mode', async () => {
    render(<BlockView block={fixtures[7].block} mode="learner" />)
    await waitFor(() => expect(mermaid.initialize).toHaveBeenCalled())
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict' }))
  })

  it('numbers ordered lists in learner markdown (globals reset list-style)', async () => {
    const block: LearnerBlock = {
      id: 'r',
      type: 'rich_text',
      schemaVersion: 1,
      data: { markdown: '1. First step\n2. Second step' },
    }
    const { container } = render(<BlockView block={block} mode="learner" />)
    const list = await waitFor(() => {
      const found = container.querySelector('ol')
      expect(found).not.toBeNull()
      return found as HTMLElement
    })
    expect(list).toHaveClass('list-decimal')
    // The global CSS reset also strips indentation; without it numbers clip.
    expect(list).toHaveClass('ml-6')
  })

  it('marks unordered lists in learner markdown as bulleted', async () => {
    const block: LearnerBlock = {
      id: 'r',
      type: 'rich_text',
      schemaVersion: 1,
      data: { markdown: '- First point\n- Second point' },
    }
    const { container } = render(<BlockView block={block} mode="learner" />)
    await waitFor(() => expect(container.querySelector('ul')).not.toBeNull())
    expect(container.querySelector('ul')).toHaveClass('list-disc')
  })

  it('rejects raw HTML in markdown', async () => {
    const block: LearnerBlock = {
      id: 'r',
      type: 'rich_text',
      schemaVersion: 1,
      data: { markdown: 'Safe text <img src="x" onerror="alert(1)"> more' },
    }
    const { container } = render(<BlockView block={block} mode="learner" />)
    await screen.findByText(/Safe text/)
    await markdownSettled(container)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('Safe text')
  })

  it('drops a tab-encoded protocol-relative link in markdown', async () => {
    const block: LearnerBlock = {
      id: 'r',
      type: 'rich_text',
      schemaVersion: 1,
      data: { markdown: '[bad link](/\t/evil.example/)' },
    }
    const { container } = render(<BlockView block={block} mode="learner" />)
    expect(await screen.findByText('bad link')).toBeInTheDocument()
    await markdownSettled(container)
    expect(container.querySelector('a[href*="evil"]')).toBeNull()
    expect(container.querySelector('a[href^="//"]')).toBeNull()
  })

  it('shows the block text as written until the Markdown chunk arrives', async () => {
    // The Suspense fallback keeps the words on screen: a lesson never shows an
    // empty box where its text will be, and the formatting lands with the chunk.
    const block: LearnerBlock = {
      id: 'r',
      type: 'rich_text',
      schemaVersion: 1,
      data: { markdown: '1. First step\n2. Second step' },
    }
    const { container } = render(<BlockView block={block} mode="learner" />)
    expect(container.querySelector('.whitespace-pre-line')?.textContent).toContain('1. First step')
    expect(await screen.findByText('First step')).toBeInTheDocument()
    await markdownSettled(container)
    expect(container.querySelector('ol')).toHaveClass('list-decimal')
  })
})

describe('block surfaces', () => {
  const quiz: LearnerBlock = {
    id: 'q1',
    type: 'quiz.single_choice',
    schemaVersion: 1,
    data: { prompt: 'Pick one', options: [{ id: 'a', text: 'Alpha' }] },
  }

  it('defaults to the lesson pane and tags the surface for styling', () => {
    const { container } = render(<BlockView block={quiz} mode="learner" />)
    expect(container.querySelector('[data-surface="pane"]')).not.toBeNull()
  })

  it('marks the dock and transcript surfaces without changing the block', () => {
    const dock = render(<BlockView block={quiz} mode="learner" surface="dock" />)
    expect(dock.container.querySelector('[data-surface="dock"]')).not.toBeNull()
    expect(dock.getByText('Pick one')).toBeInTheDocument()
    dock.unmount()

    const inline = render(<BlockView block={quiz} mode="learner" surface="inline" />)
    expect(inline.container.querySelector('[data-surface="inline"]')).not.toBeNull()
    expect(inline.getByText('Pick one')).toBeInTheDocument()
  })

  it('keeps answering working in the dock surface', () => {
    const onAnswer = vi.fn()
    render(<BlockView block={quiz} mode="learner" surface="dock" onAnswer={onAnswer} />)
    const radio = screen.getByRole('radio', { name: 'Alpha' })
    fireEvent.click(radio)
    expect(onAnswer).toHaveBeenCalledWith({ option_id: 'a' })
  })
})
