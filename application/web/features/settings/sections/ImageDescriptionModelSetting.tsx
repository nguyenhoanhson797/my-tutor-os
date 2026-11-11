'use client'

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Select } from '@/shared/ui/antd'
import { InlineAlert } from '@/shared/ui'
import { listLLMOptions, type LLMOption } from '@/lib/llm-options'

type Selection = { profile_id: string; model_id: string }

export function ImageDescriptionModelSetting({
  value,
  disabled,
  onChange,
}: {
  value: Selection | null
  disabled: boolean
  onChange: (selection: Selection | null) => void
}) {
  const { t } = useTranslation()
  const [models, setModels] = useState<LLMOption[]>([])
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    listLLMOptions().then(
      result => {
        if (active) setModels(result.options.filter(model => model.supports_vision))
      },
      () => {
        if (active) setFailed(true)
      }
    )
    return () => {
      active = false
    }
  }, [])

  const key = (selection: Selection) => JSON.stringify([selection.profile_id, selection.model_id])
  const selected = value ? key(value) : ''
  const missing = value && !models.some(model => key(model) === selected)

  return (
    <section className="mb-10">
      <label htmlFor="image-description-model" className="mb-2 block text-size-compact font-label">
        {t('Image description model')}
      </label>
      <Select
        id="image-description-model"
        className="w-full"
        disabled={disabled}
        value={selected}
        onChange={value => {
          const model = models.find(item => key(item) === String(value))
          onChange(model ? { profile_id: model.profile_id, model_id: model.model_id } : null)
        }}
        options={[
          { value: '', label: t('Use main LLM (fallback)') },
          ...(missing ? [{ value: selected, label: t('Selected model unavailable'), disabled: true }] : []),
          ...models.map(model => ({
            value: key(model),
            label: `${model.profile_name} / ${model.model_name}`,
          })),
        ]}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        {t(
          'Select a vision model for image descriptions in documents.'
        )}
      </p>
      {failed && (
        <InlineAlert appearance="plain" tone="danger" className="mt-2 text-xs text-destructive">
          {t('Failed to load image description models.')}
        </InlineAlert>
      )}
    </section>
  )
}
