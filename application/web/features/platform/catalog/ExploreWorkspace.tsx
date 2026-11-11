'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { loadSession, platformFetch } from '../api'
import { LessonBlocks } from '../blocks/LessonBlocks'
import type { AssetView, CourseRelease, PageResult } from '../contracts'
import type { Listing, Review } from './types'
import { Button, Field, InlineAlert, buttonClass } from '@/shared/ui'
import { Input, Select } from '@/shared/ui/antd'
import styles from './catalog.module.css'

const RATING_OPTIONS = [5, 4, 3, 2, 1].map(value => ({ value, label: `${value}/5` }))
const REPORT_REASONS = ['copyright', 'unsafe', 'misleading', 'abuse', 'other'].map(value => ({ value, label: value }))

export function ExploreWorkspace({ creatorId }: { creatorId?: string }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<Listing[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [language, setLanguage] = useState('')
  const [creator, setCreator] = useState('')
  const [preview, setPreview] = useState<{ listing: Listing; release: CourseRelease; asset_refs?: AssetView[] } | null>(null)
  const [reviews, setReviews] = useState<Review[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [rating, setRating] = useState(5)
  const [reviewText, setReviewText] = useState('')
  const [reportReason, setReportReason] = useState('other')
  const [reportText, setReportText] = useState('')

  async function run(action: () => Promise<void>) {
    setBusy(true); setStatus('')
    try { await action() } catch (error) { setStatus(error instanceof Error ? error.message : 'Request failed.') }
    finally { setBusy(false) }
  }
  async function search(after?: string) {
    await loadSession()
    const params = new URLSearchParams({ q: query, ...(category ? { category } : {}), ...(language ? { language } : {}), ...(after ? { cursor: after } : {}) })
    const path = creatorId ? `/catalog/creators/${encodeURIComponent(creatorId)}?${params}` : `/catalog/listings?${params}`
    const result = await platformFetch<PageResult<Listing> & { creator?: { display_name: string } }>(path)
    setItems(previous => after ? [...previous, ...result.items] : result.items)
    setCursor(result.next_cursor)
    if (result.creator) setCreator(result.creator.display_name)
  }
  useEffect(() => {
    let active = true
    void loadSession().then(() => platformFetch<PageResult<Listing> & { creator?: { display_name: string } }>(creatorId ? `/catalog/creators/${encodeURIComponent(creatorId)}` : '/catalog/listings')).then(result => {
      if (active) { setItems(result.items); setCursor(result.next_cursor); setCreator(result.creator?.display_name || '') }
    }).catch(error => { if (active) setStatus(error instanceof Error ? error.message : 'Catalog unavailable.') })
    return () => { active = false }
  }, [creatorId])
  async function open(item: Listing) {
    const result = await platformFetch<{ listing: Listing; release: CourseRelease; asset_refs?: AssetView[] }>(`/catalog/listings/${item.id}`)
    const ratings = await platformFetch<PageResult<Review>>(`/catalog/listings/${item.id}/reviews`)
    setPreview(result); setReviews(ratings.items)
  }
  return <main className={styles.workspace}>
    <header className={styles.header}><p className={styles.eyebrow}>Curated learning · immutable releases</p><h1>{creator || 'Explore courses'}</h1><p>Find reviewed courses, preview the lesson, and learn at your own pace.</p><p className={styles.meta}>Commerce is unavailable. No checkout, purchases, or payouts.</p></header>
    {!creatorId && <form className={styles.toolbar} onSubmit={event => { event.preventDefault(); void run(() => search()) }}>
      <Field label="Search courses" className="min-w-56 flex-1">
        <Input value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder={t('Title or description')} />
      </Field>
      <Field label="Category" className="min-w-40">
        <Input value={category} onChange={event => setCategory(event.target.value)} placeholder={t('e.g. technical')} />
      </Field>
      <Field label="Language" className="min-w-40">
        <Input value={language} onChange={event => setLanguage(event.target.value)} placeholder={t('e.g. en')} />
      </Field>
      <Button htmlType="submit" disabled={busy}>Search</Button>
    </form>}
    {status && <InlineAlert tone="info">{status}</InlineAlert>}
    <section className={styles.grid} aria-label={t('Approved courses')}>{items.map(item => <article className={styles.card} key={item.id}>
      <p className={styles.meta}>{item.category} · {item.language} · Approved release</p><h2>{item.title}</h2><p>{item.description}</p>
      <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={() => void run(() => open(item))}>Preview course</Button><Link className={buttonClass({ variant: 'secondary', size: 'md' })} href={`/explore/creators/${item.creator_id}`}>Creator page</Link></div>
    </article>)}</section>
    {!items.length && !status && <p>No approved courses match yet. Private drafts are never listed.</p>}
    {cursor && <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={() => void run(() => search(cursor))}>Load more courses</Button></div>}
    {preview && <section className={styles.section} aria-label={t('Course preview')}><div className={styles.actions}><h2>{preview.release.title}</h2><Button variant="secondary" onClick={() => setPreview(null)}>Close preview</Button></div>
      <p className={styles.meta}>Release {preview.release.release_number}. Preview interactions are not saved.</p>
      <div className={styles.actions}>
        <Button disabled={busy} onClick={() => void run(async () => {
          await platformFetch('/enrollments', { method: 'POST', body: { release_id: preview.release.id }, idempotencyKey: crypto.randomUUID() })
          setStatus('Enrollment saved. Open your learning library to begin.')
        })}>Enroll in this release</Button>
        <Link className={buttonClass({ variant: 'secondary', size: 'md' })} href="/learn/today">Open learning library</Link>
      </div>
      {preview.release.modules.map(module => <section key={module.id}><h3>{module.title}</h3>{module.lessons.map(lesson => <details key={lesson.id}><summary>{lesson.title}</summary><LessonBlocks blocks={lesson.blocks} mode="preview" assetRefs={Object.fromEntries((preview.asset_refs || []).map(asset => [asset.id, asset]))} /></details>)}</section>)}
      <h3>Verified-use reviews</h3>{reviews.map(review => <article className={styles.card} key={review.id}><p>{review.rating}/5 · Verified enrollment</p><p>{review.text}</p></article>)}
      <form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => {
        await platformFetch(`/catalog/listings/${preview.listing.id}/reviews`, { method: 'POST', body: { rating, text: reviewText } })
        setReviewText(''); await open(preview.listing); setStatus('Review saved.')
      }) }}><h3>Write a review</h3><p className={styles.meta}>Requires an authorized enrollment in this exact release. Creators cannot review their own course.</p>
        <Field label="Rating">
          <Select value={rating} onChange={(value: number) => setRating(value)} options={RATING_OPTIONS} className="w-full" />
        </Field>
        <Field label="Review">
          <Input.TextArea required maxLength={2000} value={reviewText} onChange={event => setReviewText(event.target.value)} />
        </Field>
        <Button htmlType="submit" disabled={busy}>Submit review</Button>
      </form>
      <form className={`${styles.form} ${styles.section}`} onSubmit={event => { event.preventDefault(); void run(async () => {
        await platformFetch('/moderation/reports', { method: 'POST', body: { listing_id: preview.listing.id, reason: reportReason, description: reportText } }); setReportText(''); setStatus('Report submitted for operator review.')
      }) }}><h3>Report this listing</h3>
        <Field label="Reason">
          <Select value={reportReason} onChange={(value: string) => setReportReason(value)} options={REPORT_REASONS} className="w-full" />
        </Field>
        <Field label="Description">
          <Input.TextArea required maxLength={2000} value={reportText} onChange={event => setReportText(event.target.value)} />
        </Field>
        <Button htmlType="submit" disabled={busy}>Submit report</Button>
      </form>
    </section>}
    {!creatorId && <PublicationPanel onStatus={setStatus} />}
  </main>
}

function PublicationPanel({ onStatus }: { onStatus: (value: string) => void }) {
  const [release, setRelease] = useState('')
  const [category, setCategory] = useState('technical')
  const [language, setLanguage] = useState('en')
  const [mine, setMine] = useState<Listing[]>([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  async function act(action: () => Promise<void>) {
    setBusy(true)
    try { await action() } catch (error) { onStatus(error instanceof Error ? error.message : 'Request failed.') }
    finally { setBusy(false) }
  }
  async function refresh() { const result = await platformFetch<PageResult<Listing>>('/catalog/my-listings'); setMine(result.items) }
  return <details className={styles.section}><summary>Creator publication and appeals</summary><p>Publish in Create first. Submitting for catalog review does not list your private draft.</p>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void act(async () => { await platformFetch('/catalog/listings', { method: 'POST', body: { release_id: release, category, language } }); await refresh(); onStatus('Release submitted. It remains unlisted until operator approval.') }) }}>
      <Field label="Published release ID">
        <Input required value={release} onChange={event => setRelease(event.target.value)} />
      </Field>
      <Field label="Category">
        <Input required maxLength={80} value={category} onChange={event => setCategory(event.target.value)} />
      </Field>
      <Field label="Language">
        <Input required maxLength={20} value={language} onChange={event => setLanguage(event.target.value)} />
      </Field>
      <Button htmlType="submit" disabled={busy}>Submit for review</Button>
    </form>
    <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={() => void act(refresh)}>Refresh my listings</Button></div>
    <Field label="Appeal explanation" className="mt-4">
      <Input.TextArea maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} />
    </Field>
    {mine.map(item => <article key={item.id} className={styles.card}><h3>{item.title}</h3><p>State: {item.state}</p>{['suspended','rejected'].includes(item.state) && <Button disabled={busy || !reason.trim()} onClick={() => void act(async () => { await platformFetch(`/moderation/listings/${item.id}/appeal`, { method: 'POST', body: { reason } }); await refresh(); onStatus('Appeal submitted. Public access stays disabled until approved.') })}>Appeal decision</Button>}</article>)}
  </details>
}
