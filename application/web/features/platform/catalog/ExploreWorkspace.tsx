'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { loadSession, platformFetch } from '../api'
import { LessonBlocks } from '../blocks/LessonBlocks'
import type { AssetView, CourseRelease, PageResult } from '../contracts'
import type { Listing, Review } from './types'
import styles from './catalog.module.css'

export function ExploreWorkspace({ creatorId }: { creatorId?: string }) {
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
      <label>Search courses<input value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Title or description" /></label>
      <label>Category<input value={category} onChange={event => setCategory(event.target.value)} placeholder="e.g. technical" /></label>
      <label>Language<input value={language} onChange={event => setLanguage(event.target.value)} placeholder="e.g. en" /></label>
      <button disabled={busy}>Search</button>
    </form>}
    {status && <p role="status" className={styles.notice}>{status}</p>}
    <section className={styles.grid} aria-label="Approved courses">{items.map(item => <article className={styles.card} key={item.id}>
      <p className={styles.meta}>{item.category} · {item.language} · Approved release</p><h2>{item.title}</h2><p>{item.description}</p>
      <div className={styles.actions}><button disabled={busy} onClick={() => void run(() => open(item))}>Preview course</button><Link href={`/explore/creators/${item.creator_id}`}>Creator page</Link></div>
    </article>)}</section>
    {!items.length && !status && <p>No approved courses match yet. Private drafts are never listed.</p>}
    {cursor && <div className={styles.actions}><button disabled={busy} onClick={() => void run(() => search(cursor))}>Load more courses</button></div>}
    {preview && <section className={styles.section} aria-label="Course preview"><div className={styles.actions}><h2>{preview.release.title}</h2><button onClick={() => setPreview(null)}>Close preview</button></div>
      <p className={styles.meta}>Release {preview.release.release_number}. Preview interactions are not saved.</p>
      <button disabled={busy} onClick={() => void run(async () => {
        await platformFetch('/enrollments', { method: 'POST', body: { release_id: preview.release.id }, idempotencyKey: crypto.randomUUID() })
        setStatus('Enrollment saved. Open your learning library to begin.')
      })}>Enroll in this release</button> <Link href="/learn/today">Open learning library</Link>
      {preview.release.modules.map(module => <section key={module.id}><h3>{module.title}</h3>{module.lessons.map(lesson => <details key={lesson.id}><summary>{lesson.title}</summary><LessonBlocks blocks={lesson.blocks} mode="preview" assetRefs={Object.fromEntries((preview.asset_refs || []).map(asset => [asset.id, asset]))} /></details>)}</section>)}
      <h3>Verified-use reviews</h3>{reviews.map(review => <article className={styles.card} key={review.id}><p>{review.rating}/5 · Verified enrollment</p><p>{review.text}</p></article>)}
      <form className={styles.form} onSubmit={event => { event.preventDefault(); void run(async () => {
        await platformFetch(`/catalog/listings/${preview.listing.id}/reviews`, { method: 'POST', body: { rating, text: reviewText } })
        setReviewText(''); await open(preview.listing); setStatus('Review saved.')
      }) }}><h3>Write a review</h3><p className={styles.meta}>Requires an authorized enrollment in this exact release. Creators cannot review their own course.</p>
        <label>Rating<select value={rating} onChange={event => setRating(Number(event.target.value))}>{[5,4,3,2,1].map(value => <option key={value} value={value}>{value}/5</option>)}</select></label>
        <label>Review<textarea required maxLength={2000} value={reviewText} onChange={event => setReviewText(event.target.value)} /></label><button disabled={busy}>Submit review</button>
      </form>
      <form className={`${styles.form} ${styles.section}`} onSubmit={event => { event.preventDefault(); void run(async () => {
        await platformFetch('/moderation/reports', { method: 'POST', body: { listing_id: preview.listing.id, reason: reportReason, description: reportText } }); setReportText(''); setStatus('Report submitted for operator review.')
      }) }}><h3>Report this listing</h3><label>Reason<select value={reportReason} onChange={event => setReportReason(event.target.value)}>{['copyright','unsafe','misleading','abuse','other'].map(value => <option key={value}>{value}</option>)}</select></label><label>Description<textarea required maxLength={2000} value={reportText} onChange={event => setReportText(event.target.value)} /></label><button disabled={busy}>Submit report</button></form>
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
      <label>Published release ID<input required value={release} onChange={event => setRelease(event.target.value)} /></label><label>Category<input required maxLength={80} value={category} onChange={event => setCategory(event.target.value)} /></label><label>Language<input required maxLength={20} value={language} onChange={event => setLanguage(event.target.value)} /></label><button disabled={busy}>Submit for review</button>
    </form><div className={styles.actions}><button disabled={busy} onClick={() => void act(refresh)}>Refresh my listings</button></div>
    <label>Appeal explanation<textarea maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} /></label>
    {mine.map(item => <article key={item.id} className={styles.card}><h3>{item.title}</h3><p>State: {item.state}</p>{['suspended','rejected'].includes(item.state) && <button disabled={busy || !reason.trim()} onClick={() => void act(async () => { await platformFetch(`/moderation/listings/${item.id}/appeal`, { method: 'POST', body: { reason } }); await refresh(); onStatus('Appeal submitted. Public access stays disabled until approved.') })}>Appeal decision</button>}</article>)}
  </details>
}
