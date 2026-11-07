'use client'
import { useEffect, useState } from 'react'
import { loadSession, platformFetch } from '../api'
import type { CourseRelease, PageResult } from '../contracts'
import { LessonBlocks } from '../blocks/LessonBlocks'
import type { Audit, Listing, Report } from '../catalog/types'
import styles from '../catalog/catalog.module.css'

export function AdminWorkspace() {
  const [access, setAccess] = useState(false)
  const [listings, setListings] = useState<Listing[]>([])
  const [reports, setReports] = useState<Report[]>([])
  const [audit, setAudit] = useState<Audit[]>([])
  const [reason, setReason] = useState('')
  const [state, setState] = useState('pending')
  const [cursor, setCursor] = useState<string | null>(null)
  const [status, setStatus] = useState('Checking operator access…')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<CourseRelease | null>(null)
  async function refresh(after?: string) {
    const result = await platformFetch<PageResult<Listing>>(`/platform-admin/listings?state=${encodeURIComponent(state)}${after ? `&cursor=${encodeURIComponent(after)}` : ''}`)
    setListings(previous => after ? [...previous, ...result.items] : result.items); setCursor(result.next_cursor)
    const reportResult = await platformFetch<PageResult<Report>>('/platform-admin/reports?state=open')
    const auditResult = await platformFetch<PageResult<Audit>>('/platform-admin/audit')
    setReports(reportResult.items); setAudit(auditResult.items)
  }
  async function act(action: () => Promise<void>) {
    setBusy(true); setStatus('')
    try { await action() } catch (error) { setStatus(error instanceof Error ? error.message : 'Operation failed.') }
    finally { setBusy(false) }
  }
  useEffect(() => {
    let active = true
    void loadSession().then(() => platformFetch<{ operator: boolean }>('/platform-admin/access')).then(result => { if (active) { setAccess(result.operator); setStatus('') } }).catch(error => { if (active) setStatus(error instanceof Error ? error.message : 'Operator access unavailable.') })
    return () => { active = false }
  }, [])
  return <main className={styles.workspace}><header className={styles.header}><p className={styles.eyebrow}>Operator controls</p><h1>Platform administration</h1><p>Review immutable releases, resolve reports, and inspect moderation history.</p><p className={styles.meta}>Requires explicit platform operator bootstrap, not an organization admin role. Commerce is unavailable.</p></header>
    {status && <p className={styles.notice} role="status">{status}</p>}
    {access && <><form className={styles.toolbar} onSubmit={event => { event.preventDefault(); void act(() => refresh()) }}><label>Listing state<select value={state} onChange={event => setState(event.target.value)}>{['pending','appealed','approved','suspended','rejected'].map(value => <option key={value}>{value}</option>)}</select></label><button disabled={busy}>Load moderation queue</button></form>
      <label>Decision explanation<textarea maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} placeholder="Required for every moderation action" /></label>
      <section className={styles.grid} aria-label="Listing queue">{listings.map(item => <article key={item.id} className={styles.card}><p className={styles.meta}>{item.state} · {item.category} · {item.language}</p><h2>{item.title}</h2><p>{item.description}</p><p className={styles.meta}>Release: {item.release_id}</p><div className={styles.actions}><button disabled={busy} onClick={() => void act(async () => { const result = await platformFetch<{ release: CourseRelease }>(`/platform-admin/listings/${item.id}/preview`); setPreview(result.release) })}>Review release content</button>{(['pending','appealed'].includes(item.state) ? ['approve','reject'] : item.state === 'approved' ? ['suspend'] : []).map(decision => <button key={decision} disabled={busy || !reason.trim()} onClick={() => void act(async () => { await platformFetch(`/platform-admin/listings/${item.id}/decision`, { method: 'POST', body: { decision, reason } }); await refresh(); setStatus('Decision recorded.') })}>{decision}</button>)}</div></article>)}</section>
      {preview && <section className={styles.section}><h2>{preview.title}: moderation preview</h2><p>Protected answers and instructor blocks are excluded. Private assets require their separate source permissions.</p><button onClick={() => setPreview(null)}>Close content review</button>{preview.modules.map(module => <section key={module.id}><h3>{module.title}</h3>{module.lessons.map(lesson => <details key={lesson.id}><summary>{lesson.title}</summary><LessonBlocks blocks={lesson.blocks} mode="preview" /></details>)}</section>)}</section>}
      {cursor && <button disabled={busy} onClick={() => void act(() => refresh(cursor))}>Load more listings</button>}
      <section className={styles.section}><h2>Open reports</h2><p className={styles.meta}>Up to 25 open reports. Takedown disables public listing access immediately, without deleting the release.</p>{reports.map(report => <article key={report.id} className={styles.card}><h3>{report.reason}</h3><p>{report.description}</p><p className={styles.meta}>Listing: {report.listing_id}</p><div className={styles.actions}>{['dismiss','takedown'].map(decision => <button disabled={busy || !reason.trim()} key={decision} onClick={() => void act(async () => { await platformFetch(`/platform-admin/reports/${report.id}/decision`, { method: 'POST', body: { decision, reason } }); await refresh(); setStatus('Report resolved.') })}>{decision}</button>)}</div></article>)}</section>
      <section className={styles.section}><h2>Moderation audit</h2><p className={styles.meta}>Up to 25 durable audit events. No private learning notes or memory.</p>{audit.map(event => <article key={event.id} className={styles.card}><p>{event.action}: {event.previous_state} → {event.new_state}</p><p>{event.reason}</p><p className={styles.meta}>{new Date(event.created_at).toLocaleString()} · Listing {event.listing_id}</p></article>)}</section>
    </>}
    <OrganizationReport />
  </main>
}

function OrganizationReport() {
  const [report, setReport] = useState<{ enrollments: number; completed_enrollments: number; average_progress_percent: number } | null>(null)
  const [status, setStatus] = useState('')
  async function load() {
    try {
      const session = await loadSession()
      if (session.tenant?.kind !== 'organization') { setStatus('Switch to an organization workspace first.'); return }
      setReport(await platformFetch(`/organizations/${session.tenant.id}/reporting`)); setStatus('')
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Report unavailable.') }
  }
  return <section className={styles.section}><h2>Organization overview</h2><p>Active organization owners and admins can view aggregate enrollment totals for their current workspace. Personal learning records, notes, reflections, and memory are excluded.</p><button onClick={() => void load()}>Load organization aggregates</button>{status && <p role="status">{status}</p>}{report && <dl><dt>Enrollments</dt><dd>{report.enrollments}</dd><dt>Completed</dt><dd>{report.completed_enrollments}</dd><dt>Average progress</dt><dd>{report.average_progress_percent}%</dd></dl>}</section>
}
