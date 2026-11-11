'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslation } from 'react-i18next'
import { SettingsPageHeader } from '@/features/settings/components/shared'
import { fetchUsageStatistics, usageYear, type UsageStatistics } from '@/lib/usage-statistics'
import UsageActivity from '../components/UsageActivity'
import { isApiError } from '@/shared/api/errors'
import { InlineAlert } from '@/shared/ui'

export default function UsageSettingsSection() {
  const { t, i18n } = useTranslation()
  const router = useRouter()
  const search = useSearchParams()
  const currentYear = new Date().getFullYear()
  const year = usageYear(search.get('year'), currentYear)
  const [snapshot, setSnapshot] = useState<{
    key: string
    data: UsageStatistics | null
    error: string | null
  } | null>(null)
  const [revision, setRevision] = useState(0)
  const requestKey = `${year}:${revision}`
  const data = snapshot?.data
  const loading = snapshot?.key !== requestKey
  const error = !loading && Boolean(snapshot?.error)
  useEffect(() => {
    const controller = new AbortController()
    fetchUsageStatistics(year, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setSnapshot({ key: requestKey, data: value, error: null })
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setSnapshot(previous => ({
            key: requestKey,
            data: previous?.data ?? null,
            error: failure instanceof Error
              ? `${failure.message}${isApiError(failure) && failure.status ? ` (HTTP ${failure.status})` : ''}`
              : 'Unable to load usage statistics.',
          }))
      })
    return () => controller.abort()
  }, [year, requestKey])
  const changeYear = (next: number) => {
    const query = new URLSearchParams(search.toString())
    query.set('year', String(next))
    router.push(`/settings/usage?${query}`, { scroll: false })
  }
  const n = (value?: number | null) => (value == null ? '—' : value.toLocaleString(i18n.language))
  const percent = (value?: number | null) => (value == null ? '—' : `${(value * 100).toFixed(1)}%`)
  const visible = data?.year === year ? data : null
  const stats = visible?.totals
  const models = visible?.models.filter(model => model.model) ?? []
  const historical = visible?.models.filter(model => !model.model) ?? []
  return (
    <div>
      <SettingsPageHeader
        title={t('Usage statistics')}
        description={t('Model usage across conversations, personalized learning, and background tasks.')}
      />
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-3 rounded-control border border-border px-1 py-1">
          <button
            type="button"
            aria-label={t('Previous year')}
            disabled={year <= 1970}
            onClick={() => changeYear(year - 1)}
            className="rounded-control p-1.5 hover:bg-muted disabled:opacity-30"
          >
            <ChevronLeft size={15} />
          </button>
          <span className="min-w-12 text-center text-sm font-label tabular-nums">{year}</span>
          <button
            type="button"
            aria-label={t('Next year')}
            disabled={year >= currentYear}
            onClick={() => changeYear(year + 1)}
            className="rounded-control p-1.5 hover:bg-muted disabled:opacity-30"
          >
            <ChevronRight size={15} />
          </button>
        </div>
        <button
          type="button"
          aria-label={t('Refresh usage')}
          disabled={loading}
          onClick={() => setRevision(value => value + 1)}
          className="rounded-control p-2 text-muted-foreground hover:bg-muted disabled:opacity-40"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {error && (
        <InlineAlert
          tone="danger"
          className="mb-5 items-center text-xs"
          action={
            <button
              type="button"
              onClick={() => setRevision(value => value + 1)}
              className="px-2 py-1 font-label"
            >
              {t('Retry')}
            </button>
          }
        >
          <span>
            {t('Unable to load usage statistics.')}
            {snapshot?.error && <span className="mt-1 block break-words">{t(snapshot.error)}</span>}
          </span>
        </InlineAlert>
      )}
      {loading && !visible && (
        <div role="status" className="py-16 text-center text-sm text-muted-foreground">
          {t('Loading usage…')}
        </div>
      )}
      {visible && (
        <div className="space-y-6" aria-busy={loading}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
            {[
              [t('Total tokens'), visible.tracked_turns ? n(stats?.total_tokens) : '—'],
              [t('Input tokens'), visible.tracked_turns ? n(stats?.prompt_tokens) : '—'],
              [t('Output tokens'), visible.tracked_turns ? n(stats?.completion_tokens) : '—'],
              [t('Cache hit rate'), percent(stats?.cache_hit_rate)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="mb-1.5 text-xs text-muted-foreground">{label}</dt>
                <dd className="text-xl font-strong tracking-tight tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <UsageActivity
            key={year}
            days={visible.days}
            year={year}
            activeDays={visible.active_days}
            turns={visible.turns}
          />
          <section aria-label={t('Usage by model')}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-label">{t('Usage by model')}</h2>
              <span className="text-xs text-muted-foreground">
                {t('{{calls}} LLM calls · {{sessions}} sessions', {
                  calls: n(stats?.total_calls),
                  sessions: n(visible.sessions),
                })}
              </span>
            </div>
            {models.length ? (
              <div className="overflow-x-auto rounded-card border border-border">
                <table className="w-full min-w-usage-table text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-size-micro text-muted-foreground">
                      {[
                        t('Model'),
                        t('Total tokens'),
                        t('Input tokens'),
                        t('Output tokens'),
                        t('Cache hit rate'),
                        t('LLM calls'),
                        t('TTFT'),
                        t('TPS'),
                      ].map((label, index) => (
                        <th
                          key={label}
                          scope="col"
                          className={`px-3 py-3 font-label ${index ? 'text-right' : 'text-left'}`}
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {models.map(model => (
                      <tr
                        key={JSON.stringify([model.provider, model.model])}
                        className="border-b border-border/60 last:border-0 hover:bg-muted/30"
                      >
                        <th
                          scope="row"
                          className="max-w-usage-column break-words px-3 py-3 text-left font-label"
                        >
                          <span className="block">{model.model}</span>
                          {model.provider && (
                            <span className="mt-1 block text-size-micro font-normal text-muted-foreground">
                              {model.provider}
                            </span>
                          )}
                        </th>
                        <td className="px-3 py-3 text-right font-label">
                          {n(model.total_tokens)}
                        </td>
                        <td className="px-3 py-3 text-right">{n(model.prompt_tokens)}</td>
                        <td className="px-3 py-3 text-right">{n(model.completion_tokens)}</td>
                        <td className="px-3 py-3 text-right">{percent(model.cache_hit_rate)}</td>
                        <td className="px-3 py-3 text-right">{n(model.total_calls)}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          {model.ttft_seconds == null
                            ? '—'
                            : t('{{value}} s', { value: model.ttft_seconds.toFixed(2) })}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          {model.tokens_per_second == null
                            ? '—'
                            : t('{{value}} tok/s', { value: model.tokens_per_second.toFixed(1) })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-card border border-dashed border-border px-5 py-10 text-center text-sm text-muted-foreground">
                {t('No recorded model usage for this year.')}
              </div>
            )}
            {historical.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{t('Historical usage without recoverable model details')}</span>
                <span className="tabular-nums">{n(historical.reduce((sum, model) => sum + model.total_tokens, 0))} tokens</span>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
