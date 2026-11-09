'use client'

import { useMemo, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'
import { Search, Sparkles } from 'lucide-react'
import type { BlockType } from '@/features/platform/contracts'

import { Input } from '@/shared/ui/antd'
import { IconChip, Tooltip } from '@/shared/ui'
import {
  BLOCK_LABELS,
  PALETTE_DESCRIPTIONS,
  PALETTE_SECTIONS,
  createBlock,
  type PaletteGroup,
} from '../model'
import { useStudio } from '../StudioContext'
import { draftBlocked } from '../draftStatus'
import { BLOCK_TILE_ICONS, BLOCK_TILE_LABELS, GROUP_FILTER_LABELS } from './blockVisuals'

function LibraryButton({
  type,
  disabled,
  onPick,
}: {
  type: BlockType
  disabled: boolean
  onPick: () => void
}) {
  const { t } = useTranslation()
  const label = t(BLOCK_LABELS[type])
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: `library-${type}`,
    data: { kind: 'palette', blockType: type },
  })
  return (
    <Tooltip label={PALETTE_DESCRIPTIONS[type] ? t(PALETTE_DESCRIPTIONS[type]) : label}>
      <button
        type="button"
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        aria-label={label}
        disabled={disabled}
        onClick={onPick}
        className="flex min-h-block-tile w-full flex-col items-center justify-center gap-1.5 rounded-card border border-border bg-card px-1.5 py-2.5 text-center transition hover:border-brand-soft-border hover:bg-brand-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        <IconChip tone="violet" size="sm">
          {BLOCK_TILE_ICONS[type]}
        </IconChip>
        <span className="line-clamp-2 text-micro font-label leading-tight text-foreground">
          {t(BLOCK_TILE_LABELS[type])}
        </span>
      </button>
    </Tooltip>
  )
}

function AssistantCard() {
  const { t } = useTranslation()
  return (
    <div className="mt-auto border-t border-border p-3">
      <div className="rounded-control border border-warning-surface bg-warning-surface/50 p-3">
        <span className="flex items-center gap-1.5 text-xs font-heading text-foreground">
          <Sparkles size={14} aria-hidden className="text-warning" />
          {t('AI Assistant')}
        </span>
        <span className="mt-1 block text-micro leading-relaxed text-muted-foreground">
          {t('Generate content, improve explanations, create quizzes and more.')}
        </span>
      </div>
    </div>
  )
}

/**
 * The builder's left column (block-first, `.domain-ui-plan/01-scope.md`): the
 * compiled block types grouped by section, searchable, drag-to-canvas and
 * click-to-insert. Course structure lives in the course overview and the
 * breadcrumb, not here. The AI assistant card exists only when the agent does.
 */
export function BlockLibrary({ agentAvailable = false }: { agentAvailable?: boolean }) {
  const { t } = useTranslation()
  const { draft, selectedLesson, selectedBlock } = useStudio()
  const blocked = draftBlocked(draft.status)
  const disabled = blocked || !selectedLesson
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<PaletteGroup | null>(null)
  const insertIndex = selectedBlock
    ? selectedBlock.lesson.blocks.findIndex(item => item.id === selectedBlock.block.id) + 1
    : (selectedLesson?.lesson.blocks.length ?? 0)

  function insert(type: BlockType) {
    if (!selectedLesson || blocked) return
    draft.dispatch([
      {
        op: 'add_block',
        lesson_id: selectedLesson.lesson.id,
        block: createBlock(type),
        index: insertIndex,
      },
    ])
  }

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return PALETTE_SECTIONS.filter(section => filter === null || section.key === filter)
      .map(section => ({
        ...section,
        // Video keeps its dedicated dialog on the toolbar; the library lists the
        // types a click can place immediately.
        types: section.types.filter(type => type !== 'video'),
      }))
      .filter(section => section.types.length > 0)
      .map(section => ({
        ...section,
        types: needle
          ? section.types.filter(
              type =>
                t(BLOCK_TILE_LABELS[type]).toLowerCase().includes(needle) ||
                t(BLOCK_LABELS[type]).toLowerCase().includes(needle)
            )
          : section.types,
      }))
      .filter(section => section.types.length > 0)
  }, [filter, query, t])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-3 pt-3">
        <Input
          size="small"
          allowClear
          aria-label={t('Search blocks')}
          placeholder={t('Search blocks')}
          prefix={<Search className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <div
          role="tablist"
          aria-label={t('Block categories')}
          className="mt-2 flex justify-between gap-0.5 border-b border-border"
        >
          {PALETTE_SECTIONS.map(section => {
            const selected = filter === section.key
            return (
              <button
                key={section.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(selected ? null : section.key)}
                className={`-mb-px border-b-2 px-1.5 pb-2 pt-1 text-micro font-strong transition ${
                  selected
                    ? 'border-brand-text text-brand-text'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(GROUP_FILTER_LABELS[section.key])}
              </button>
            )
          })}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {sections.length === 0 ? (
          <p className="mt-4 text-xs text-muted-foreground">{t('No blocks match that search.')}</p>
        ) : (
          sections.map(section => (
            <section key={section.key} aria-label={t(section.label)} className="mt-4">
              <h3 className="text-micro font-strong uppercase tracking-wide text-muted-foreground">
                {t(section.label)}
              </h3>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {section.types.map(type => (
                  <LibraryButton
                    key={type}
                    type={type}
                    disabled={disabled}
                    onPick={() => insert(type)}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>
      {agentAvailable ? <AssistantCard /> : null}
    </div>
  )
}
