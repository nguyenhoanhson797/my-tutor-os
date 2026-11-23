'use client'

import { useMemo } from 'react'
import { projectLearnerBlocks } from '@/shared/contracts/platform'
import type { AssessmentFeedback, AssessmentResponse, AssetView, LearnerBlock } from '@/shared/contracts/platform'
import { BlockView, type BlockViewMode, type FlashcardConfidence } from '@/shared/blocks/BlockView'
import styles from '@/shared/blocks/blocks.module.css'

export { safeUrl } from '@/shared/blocks/BlockView'
export type { FlashcardConfidence } from '@/shared/blocks/BlockView'
export type PracticeState = Record<string, Record<string, FlashcardConfidence>>

export interface LessonBlocksProps {
  blocks: LearnerBlock[]
  mode: 'preview' | 'learn'
  assetRefs?: Record<string, AssetView>
  responses?: Record<string, AssessmentResponse>
  feedback?: Record<string, AssessmentFeedback>
  practiceState?: PracticeState
  practiceDisabled?: boolean
  onPractice?: (block_id: string, card_id: string, confidence: FlashcardConfidence) => void
  onResponse?: (block_id: string, response: AssessmentResponse) => void
  onComplete?: (block_id: string) => void
  onReflection?: (block_id: string, text: string) => void
}

export function LessonBlocks(props: LessonBlocksProps) {
  // The server projects reader content. Projecting again here keeps instructor-only
  // blocks and answer keys out of the DOM even if an upstream caller skips it.
  const blocks = useMemo(() => projectLearnerBlocks(props.blocks), [props.blocks])
  const mode: BlockViewMode = props.mode === 'learn' ? 'learner' : 'preview'
  return (
    <div className={styles.blocks}>
      {blocks
        .map(block => (
          <section
            className={styles.block}
            key={block.id}
            id={`block-${block.id}`}
            aria-label={`${block.type.startsWith('quiz.') ? 'Assessment' : 'Lesson'} block`}
          >
            <BlockView
              block={block}
              mode={mode}
              assetRefs={props.assetRefs}
              response={props.responses?.[block.id]}
              onAnswer={props.onResponse ? next => props.onResponse?.(block.id, next) : undefined}
              practice={props.practiceState?.[block.id]}
              practiceDisabled={props.practiceDisabled}
              onRate={
                props.onPractice
                  ? (card_id, confidence) => props.onPractice?.(block.id, card_id, confidence)
                  : undefined
              }
              onComplete={props.onComplete ? () => props.onComplete?.(block.id) : undefined}
              onReflection={
                props.onReflection ? text => props.onReflection?.(block.id, text) : undefined
              }
            />
            {props.feedback?.[block.id] && (
              <div className={styles.feedback} role="status">
                <p>{props.feedback[block.id].message}</p>
                {props.feedback[block.id].explanation && (
                  <p>{props.feedback[block.id].explanation}</p>
                )}
              </div>
            )}
          </section>
        ))}
    </div>
  )
}
