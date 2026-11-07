import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LessonBlocks, safeUrl } from '@/features/platform/blocks/LessonBlocks'
import type { LearnerBlock } from '@/features/platform/contracts'

describe('lesson link targets', () => {
  it('allows same-origin paths and https links', () => {
    expect(safeUrl('/learn/course-1')).toBe('/learn/course-1')
    expect(safeUrl('https://example.org/notes?x=1')).toBe('https://example.org/notes?x=1')
  })
  it('refuses protocol-relative and tab-encoded protocol-relative payloads', () => {
    // Browsers strip tabs and newlines before parsing, so "/\t/host" becomes "//host".
    expect(safeUrl('//evil.example/')).toBeUndefined()
    expect(safeUrl('/\t/evil.example/')).toBeUndefined()
    expect(safeUrl('/\n/evil.example/')).toBeUndefined()
    expect(safeUrl('/ /evil.example/')).toBeUndefined()
    expect(safeUrl('/\\evil.example/')).toBeUndefined()
  })
  it('refuses other schemes and control characters anywhere', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeUrl('http://example.org/')).toBeUndefined()
    expect(safeUrl('https://example.org/\u0007')).toBeUndefined()
  })
})

const quiz: LearnerBlock = {
  id: 'question',
  type: 'quiz.single_choice',
  schemaVersion: 1,
  data: {
    prompt: 'Who sends the response?',
    options: [
      { id: 'server', text: 'Server' },
      { id: 'client', text: 'Client' },
    ],
  },
}
describe('safe product lesson blocks', () => {
  it('restores flashcard confidence and keeps preview changes private to preview', () => {
    const blocks: LearnerBlock[] = [{ id: 'cards', type: 'flashcards', schemaVersion: 1, data: { cards: [{ id: 'card', front: 'Request?', back: 'Client' }] } }]
    const save = vi.fn()
    const { rerender } = render(<LessonBlocks blocks={blocks} mode="learn" practiceState={{ cards: { card: 'unsure' } }} onPractice={save} />)
    fireEvent.click(screen.getByRole('button', { name: 'Reveal answer' }))
    expect(screen.getByRole('button', { name: 'Unsure' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Confident' }))
    expect(save).toHaveBeenCalledWith('cards', 'card', 'confident')
    expect(screen.getByRole('button', { name: 'Unsure' })).toHaveAttribute('aria-pressed', 'true')
    save.mockClear()
    rerender(<LessonBlocks blocks={blocks} mode="preview" practiceState={{ cards: { card: 'unsure' } }} onPractice={save} />)
    fireEvent.click(screen.getByRole('button', { name: 'Again' }))
    expect(save).not.toHaveBeenCalled()
  })
  it('uses accessible responses without grading or completing on selection', () => {
    const response = vi.fn()
    const complete = vi.fn()
    render(
      <LessonBlocks blocks={[quiz]} mode="learn" onResponse={response} onComplete={complete} />
    )
    fireEvent.click(screen.getByRole('radio', { name: 'Server' }))
    expect(response).toHaveBeenCalledWith('question', { option_id: 'server' })
    expect(complete).not.toHaveBeenCalled()
    expect(screen.queryByText(/correct answer/i)).not.toBeInTheDocument()
  })
  it('never invokes persistence callbacks in preview', () => {
    const response = vi.fn()
    const reflection = vi.fn()
    const complete = vi.fn()
    render(
      <LessonBlocks
        blocks={[
          quiz,
          {
            id: 'reflection',
            type: 'reflection',
            schemaVersion: 1,
            data: { prompt: 'Your thoughts' },
          },
        ]}
        mode="preview"
        onResponse={response}
        onReflection={reflection}
        onComplete={complete}
      />
    )
    fireEvent.click(screen.getByRole('radio', { name: 'Server' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Your thoughts' }), {
      target: { value: 'Private' },
    })
    expect(response).not.toHaveBeenCalled()
    expect(reflection).not.toHaveBeenCalled()
    expect(complete).not.toHaveBeenCalled()
  })
  it('does not execute raw HTML or unsafe links and refuses unsupported blocks', () => {
    const blocks = [
      {
        id: 'text',
        type: 'rich_text',
        schemaVersion: 1,
        data: { markdown: '<img src=x onerror="alert(1)"> [unsafe](javascript:alert(1))' },
      },
      { id: 'unknown', type: 'alien', schemaVersion: 99, data: {} },
    ] as unknown as LearnerBlock[]
    const { container } = render(<LessonBlocks blocks={blocks} mode="learn" />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[href^="javascript:"]')).toBeNull()
    expect(screen.getByText(/unsupported block/i)).toBeInTheDocument()
  })
  it('accepts only the reauthorizing proxy when an asset has no expiry', () => {
    const block: LearnerBlock = {
      id: 'image',
      type: 'image',
      schemaVersion: 1,
      data: { asset_id: 'asset', alt: 'Request diagram' },
    }
    const asset = {
      id: 'asset',
      url: '/api/v1/assets/asset/content',
      mime_type: 'image/png',
      size_bytes: 100,
      expires_at: null,
    }
    const { rerender } = render(
      <LessonBlocks blocks={[block]} mode="learn" assetRefs={{ asset }} />
    )
    expect(screen.getByRole('img', { name: 'Request diagram' })).toHaveAttribute('src', asset.url)
    rerender(
      <LessonBlocks
        blocks={[block]}
        mode="learn"
        assetRefs={{ asset: { ...asset, url: 'https://untrusted.example/image.png' } }}
      />
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })
  it('renders all fourteen MVP types without protected payloads', () => {
    const blocks: LearnerBlock[] = [
      {
        id: 'heading',
        type: 'heading',
        schemaVersion: 1,
        data: { text: 'HTTP essentials', level: 2 },
      },
      {
        id: 'text',
        type: 'rich_text',
        schemaVersion: 1,
        data: { markdown: 'A **request** starts a conversation.' },
      },
      {
        id: 'callout',
        type: 'callout',
        schemaVersion: 1,
        data: { variant: 'info', title: 'Remember', markdown: 'The client asks.' },
      },
      {
        id: 'image',
        type: 'image',
        schemaVersion: 1,
        data: { asset_id: 'image', alt: 'Client and server' },
      },
      {
        id: 'file',
        type: 'file_embed',
        schemaVersion: 1,
        data: { asset_id: 'file', title: 'Reference' },
      },
      {
        id: 'video',
        type: 'video',
        schemaVersion: 1,
        data: {
          title: 'HTTP video',
          url: 'https://www.youtube.com/watch?v=abcdefghijk',
          transcript: 'Client sends a request.',
        },
      },
      {
        id: 'code',
        type: 'code',
        schemaVersion: 1,
        data: { code: 'GET / HTTP/1.1', language: 'http' },
      },
      {
        id: 'diagram',
        type: 'diagram',
        schemaVersion: 1,
        data: {
          format: 'mermaid',
          source: 'flowchart LR\nA[Client] --> B[Server]',
          alt: 'Request flow',
        },
      },
      quiz,
      {
        id: 'multi',
        type: 'quiz.multiple_choice',
        schemaVersion: 1,
        data: {
          prompt: 'Select HTTP methods',
          options: [{ id: 'get', text: 'GET' }],
          scoring: 'all_or_nothing',
        },
      },
      {
        id: 'binary',
        type: 'quiz.true_false',
        schemaVersion: 1,
        data: { prompt: 'HTTP is a protocol' },
      },
      {
        id: 'blank',
        type: 'quiz.fill_blank',
        schemaVersion: 1,
        data: { prompt: 'Name the protocol' },
      },
      {
        id: 'cards',
        type: 'flashcards',
        schemaVersion: 1,
        data: { cards: [{ id: 'card', front: 'What is HTTP?', back: 'A protocol' }] },
      },
      {
        id: 'reflect',
        type: 'reflection',
        schemaVersion: 1,
        data: { prompt: 'How do you use HTTP?' },
      },
    ]
    render(<LessonBlocks blocks={blocks} mode="learn" />)
    expect(screen.getByRole('heading', { name: 'HTTP essentials' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'GET' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Name the protocol' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reveal answer' }))
    expect(screen.getByText('A protocol')).toBeInTheDocument()
    expect(screen.getByText(/private to you/i)).toBeInTheDocument()
  })
})
