'use client'

import { useEffect, useId, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  BookOpenCheck,
  CircleCheck,
  Layers,
  Lightbulb,
} from 'lucide-react'
import { projectLearnerBlocks } from '@/shared/contracts/platform'
import type { AssessmentResponse, AssetView, LearnerBlock } from '@/shared/contracts/platform'
import { assetUrl } from '@/shared/blocks/assetUrl'
import styles from './blocks.module.css'

export type FlashcardConfidence = 'again' | 'unsure' | 'confident'

// learner: answers and ratings are reported through callbacks.
// preview and canvas: the same rendering, with answers kept locally and no callbacks.
export type BlockViewMode = 'learner' | 'preview' | 'canvas'

/**
 * Where a block is being rendered. The content and its state never change; the
 * surface only sets density and reading measure, so a quiz looks like the same
 * quiz in the lesson page, the tutor thread, the dock and a mobile sheet.
 */
export type BlockSurface = 'pane' | 'inline' | 'dock' | 'sheet'

export interface BlockViewProps {
  block: LearnerBlock
  mode: BlockViewMode
  surface?: BlockSurface
  assetRefs?: Record<string, AssetView>
  response?: AssessmentResponse
  onAnswer?: (response: AssessmentResponse) => void
  /** Saved flashcard ratings for this block, keyed by card id. */
  practice?: Record<string, FlashcardConfidence>
  practiceDisabled?: boolean
  onRate?: (card_id: string, confidence: FlashcardConfidence) => void
  onComplete?: () => void
  onReflection?: (text: string) => void
}

const SURFACE_CLASS: Record<BlockSurface, string> = {
  pane: '',
  inline: 'surface-inline',
  dock: 'surface-dock',
  sheet: 'surface-sheet',
}

const PRODUCT_ORIGIN = 'https://product.invalid'

// Lesson Markdown links: same-origin paths and https only. Browsers strip tabs and
// newlines before parsing, so "/\t/host" would become the protocol-relative "//host".
// Control characters are refused anywhere, and a relative path may not contain whitespace.
export function safeUrl(value: string): string | undefined {
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return undefined
  try {
    if (value.startsWith('/')) {
      if (value.startsWith('//') || /\s/.test(value.slice(1))) return undefined
      return new URL(value, PRODUCT_ORIGIN).origin === PRODUCT_ORIGIN ? value : undefined
    }
    return new URL(value).protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}

function Markdown({ text }: { text: string }) {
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

function Video({
  block,
  assets,
}: {
  block: Extract<LearnerBlock, { type: 'video' }>
  assets: Record<string, AssetView>
}) {
  const { t } = useTranslation()
  const data = block.data
  const hosted = data.asset_id ? assetUrl(assets[data.asset_id], 'video/') : undefined
  let embed: string | undefined
  if (data.url) {
    try {
      const url = new URL(data.url)
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port) {
        const id =
          url.hostname === 'youtu.be'
            ? url.pathname.slice(1)
            : ['www.youtube.com', 'youtube.com'].includes(url.hostname)
              ? url.searchParams.get('v')
              : null
        if (id && /^[\w-]{11}$/.test(id)) embed = `https://www.youtube-nocookie.com/embed/${id}`
        if (['vimeo.com', 'www.vimeo.com'].includes(url.hostname) && /^\/\d+$/.test(url.pathname))
          embed = `https://player.vimeo.com/video${url.pathname}`
      }
    } catch {
      /* Untrusted video URLs fail closed. */
    }
  }
  const captions = data.captions_asset_id
    ? assetUrl(assets[data.captions_asset_id], 'text/vtt')
    : undefined
  return (
    <figure>
      <figcaption>{data.title}</figcaption>
      {hosted ? (
        <video controls preload="none" aria-label={data.title} src={hosted}>
          {captions && (
            <track kind="captions" src={captions} srcLang="en" label={t('Captions')} default />
          )}
        </video>
      ) : embed ? (
        <iframe
          title={data.title}
          src={embed}
          loading="lazy"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          referrerPolicy="no-referrer"
          allow="fullscreen"
        />
      ) : (
        <MissingAsset message={t('Video unavailable. Access may need to be refreshed.')} />
      )}
      {data.transcript && (
        <details>
          <summary>{t('Read transcript')}</summary>
          <p className={styles.prewrap}>{data.transcript}</p>
        </details>
      )}
    </figure>
  )
}

function Diagram({ source, alt }: { source: string; alt: string }) {
  const { t } = useTranslation()
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [document, setDocument] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    if (source.length > 20000 || /[<>]|\bclick\b|%%\{|javascript:|https?:|data:/i.test(source))
      return
    void import('mermaid')
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          maxTextSize: 20000,
          flowchart: { htmlLabels: false },
          theme: 'neutral',
        })
        const { svg } = await mermaid.render(`productdiagram${id}`, source)
        if (active)
          setDocument(
            `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"></head><body>${svg}</body></html>`
          )
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [id, source])
  return (
    <figure>
      <figcaption>{alt}</figcaption>
      {document ? (
        <iframe title={alt} sandbox="" srcDoc={document} />
      ) : (
        <p>{t('Diagram source is available below.')}</p>
      )}
      <details>
        <summary>{t('Diagram text alternative')}</summary>
        <pre>{source}</pre>
      </details>
    </figure>
  )
}

const CALLOUT_ICONS = {
  info: Lightbulb,
  warning: AlertTriangle,
  success: CircleCheck,
  definition: BookOpenCheck,
} as const

/** Honest stand-in for a missing asset: same message, presented as an alert. */
function MissingAsset({ message }: { message: string }) {
  return (
    <div className={styles.missing} role="status">
      <AlertTriangle size={17} aria-hidden />
      <p>{message}</p>
    </div>
  )
}

function Flashcards({
  cards,
  onComplete,
  saved,
  onPractice,
  disabled,
}: {
  cards: { id: string; front: string; back: string }[]
  onComplete?: () => void
  saved?: Record<string, FlashcardConfidence>
  onPractice?: (card_id: string, confidence: FlashcardConfidence) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [local, setLocal] = useState<Record<string, FlashcardConfidence>>({})
  const card = cards[index]
  if (!card) return <p>{t('No flashcards available.')}</p>
  const confidence = saved ? saved[card.id] : local[card.id]
  return (
    <div className={styles.flashcard}>
      <p className={styles.flashcardMeta}>
        <span className={styles.flashcardChip}>
          <Layers size={13} aria-hidden />
        </span>
        {t('Recall practice · Card {{index}} of {{total}}', { index: index + 1, total: cards.length })}
      </p>
      <p>{card.front}</p>
      {revealed && <p>{card.back}</p>}
      <button type="button" onClick={() => setRevealed(!revealed)}>
        {revealed ? t('Hide answer') : t('Reveal answer')}
      </button>
      {revealed && (
        <fieldset>
          <legend>{t('How confident do you feel?')}</legend>
          {(['again', 'unsure', 'confident'] as const).map(value => (
            <button
              type="button"
              key={value}
              aria-pressed={confidence === value}
              disabled={disabled}
              onClick={() => {
                if (onPractice) onPractice(card.id, value)
                else setLocal(previous => ({ ...previous, [card.id]: value }))
              }}
            >
              {t(value === 'again' ? 'Again' : value === 'unsure' ? 'Unsure' : 'Confident')}
            </button>
          ))}
        </fieldset>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          disabled={index === 0}
          onClick={() => {
            setIndex(index - 1)
            setRevealed(false)
          }}
        >
          {t('Previous card')}
        </button>
        <button
          type="button"
          disabled={index === cards.length - 1}
          onClick={() => {
            setIndex(index + 1)
            setRevealed(false)
          }}
        >
          {t('Next card')}
        </button>
        {onComplete && (
          <button type="button" onClick={onComplete}>
            {t('Finish practice')}
          </button>
        )}
      </div>
    </div>
  )
}

function Reflection({
  block,
  onSave,
}: {
  block: Extract<LearnerBlock, { type: 'reflection' }>
  onSave?: (text: string) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  return (
    <div>
      <label htmlFor={`reflection-${block.id}`}>{block.data.prompt}</label>
      <p className={styles.meta}>{t('Private to you. Not shared with the course creator.')}</p>
      <textarea
        id={`reflection-${block.id}`}
        placeholder={block.data.placeholder}
        value={text}
        onChange={event => setText(event.target.value)}
        rows={5}
      />
      {onSave && (
        <button type="button" onClick={() => onSave(text)}>
          {t('Save private reflection')}
        </button>
      )}
    </div>
  )
}

// The one renderer for all 14 platform block types. It strips answer and explanation
// fields in every mode, so they cannot reach the DOM through this component.
function BlockBody({
  block,
  mode,
  assetRefs = {},
  response,
  onAnswer,
  practice,
  practiceDisabled,
  onRate,
  onComplete,
  onReflection,
}: BlockViewProps) {
  const { t } = useTranslation()
  const [local, setLocal] = useState<AssessmentResponse | undefined>()
  const [safe] = projectLearnerBlocks([block])
  if (!safe) return null
  const value = response ?? local
  const interactive = mode === 'learner'
  const answer = (next: AssessmentResponse) => {
    setLocal(next)
    if (interactive) onAnswer?.(next)
  }
  const assets = assetRefs
  if (safe.schemaVersion !== 1)
    return <p role="status">{t('Unsupported block version. Contact the course creator.')}</p>
  switch (safe.type) {
    case 'heading': {
      const Heading = `h${safe.data.level}` as 'h2' | 'h3' | 'h4'
      return <Heading>{safe.data.text}</Heading>
    }
    case 'rich_text':
      return <Markdown text={safe.data.markdown} />
    case 'callout': {
      const variant = safe.data.variant as keyof typeof CALLOUT_ICONS
      const CalloutIcon = CALLOUT_ICONS[variant] ?? Lightbulb
      return (
        <aside className={styles.callout} data-variant={safe.data.variant}>
          {safe.data.title ? (
            <p className={styles.calloutHeader}>
              <span className={styles.calloutIcon}>
                <CalloutIcon size={18} aria-hidden />
              </span>
              <span className={styles.calloutTitle}>{safe.data.title}</span>
            </p>
          ) : null}
          <Markdown text={safe.data.markdown} />
        </aside>
      )
    }
    case 'divider':
      return <hr className={styles.divider} />
    case 'quote':
      return (
        <figure className={styles.quote}>
          <Markdown text={safe.data.markdown} />
          {safe.data.attribution && <figcaption>{safe.data.attribution}</figcaption>}
        </figure>
      )
    case 'image': {
      const assetId = safe.data.asset_id
      const url = assetId ? assetUrl(assets[assetId], 'image/') : undefined
      return (
        <figure>
          {url ? (
            <img src={url} alt={safe.data.decorative ? '' : safe.data.alt} loading="lazy" />
          ) : (
            <MissingAsset message={`${t('Image unavailable.')} ${safe.data.alt}`} />
          )}
          {safe.data.caption && <figcaption>{safe.data.caption}</figcaption>}
        </figure>
      )
    }
    case 'file_embed': {
      const asset = safe.data.asset_id ? assets[safe.data.asset_id] : undefined
      const url =
        asset && ['application/pdf', 'text/plain', 'text/csv'].includes(asset.mime_type)
          ? assetUrl(asset)
          : undefined
      return url && asset ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {t('Open {{title}} ({{mime}})', { title: safe.data.title, mime: asset.mime_type })}
        </a>
      ) : (
        <MissingAsset message={t('{{title}}: file unavailable.', { title: safe.data.title })} />
      )
    }
    case 'video':
      return <Video block={safe} assets={assets} />
    case 'code':
      return (
        <figure>
          <figcaption>{safe.data.caption || safe.data.language}</figcaption>
          <pre>
            <code>{safe.data.code}</code>
          </pre>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(safe.data.code).catch(() => undefined)
            }}
          >
            {t('Copy code')}
          </button>
          <p className={styles.meta}>{t('Code sample only. Execution is disabled.')}</p>
        </figure>
      )
    case 'diagram':
      return <Diagram source={safe.data.source} alt={safe.data.alt} />
    case 'quiz.single_choice':
      return (
        <fieldset className={styles.quiz}>
          <legend>{safe.data.prompt}</legend>
          {safe.data.options.map(option => (
            <label className={styles.option} key={option.id}>
              <input
                type="radio"
                name={safe.id}
                checked={!!value && 'option_id' in value && value.option_id === option.id}
                onChange={() => answer({ option_id: option.id })}
              />
              {option.text}
            </label>
          ))}
        </fieldset>
      )
    case 'quiz.multiple_choice':
      return (
        <fieldset className={styles.quiz}>
          <legend>{safe.data.prompt}</legend>
          {safe.data.options.map(option => {
            const selected = value && 'option_ids' in value ? value.option_ids : []
            return (
              <label className={styles.option} key={option.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(option.id)}
                  onChange={event =>
                    answer({
                      option_ids: event.target.checked
                        ? [...selected, option.id]
                        : selected.filter(id => id !== option.id),
                    })
                  }
                />
                {option.text}
              </label>
            )
          })}
          <p className={styles.meta}>{t('Select all that apply. Exact-set scoring.')}</p>
        </fieldset>
      )
    case 'quiz.true_false':
      return (
        <fieldset className={styles.quiz}>
          <legend>{safe.data.prompt}</legend>
          {[true, false].map(choice => (
            <label className={styles.option} key={String(choice)}>
              <input
                type="radio"
                name={safe.id}
                checked={!!value && 'value' in value && value.value === choice}
                onChange={() => answer({ value: choice })}
              />
              {choice ? t('True') : t('False')}
            </label>
          ))}
        </fieldset>
      )
    case 'quiz.fill_blank':
      return (
        <div className={styles.quiz}>
          <label htmlFor={`answer-${safe.id}`}>{safe.data.prompt}</label>
          <input
            id={`answer-${safe.id}`}
            type="text"
            value={value && 'text' in value ? value.text : ''}
            onChange={event => answer({ text: event.target.value })}
            autoComplete="off"
          />
        </div>
      )
    case 'flashcards':
      return (
        <Flashcards
          cards={safe.data.cards}
          saved={interactive ? practice : undefined}
          disabled={interactive && practiceDisabled}
          onPractice={interactive && onRate ? (card, confidence) => onRate(card, confidence) : undefined}
          onComplete={interactive && onComplete ? () => onComplete() : undefined}
        />
      )
    case 'reflection':
      return (
        <Reflection
          block={safe}
          onSave={interactive && onReflection ? text => onReflection(text) : undefined}
        />
      )
    default:
      return <p role="status">{t('Unsupported block. Contact the course creator.')}</p>
  }
}

/**
 * A block plus the surface it sits on. The wrapper carries the block typography
 * scope and the surface density, so the same block instance can move between the
 * lesson page, the tutor thread and the dock without being re-created or
 * re-styled by its host.
 */
export function BlockView({ surface = 'pane', block, ...rest }: BlockViewProps) {
  const [safe] = projectLearnerBlocks([block])
  if (!safe) return null
  const density = SURFACE_CLASS[surface]
  return (
    <div
      className={`${styles.blocks}${density ? ` ${styles.surface} ${styles[density]}` : ""}`}
      data-surface={surface}
    >
      <BlockBody block={block} {...rest} />
    </div>
  )
}
