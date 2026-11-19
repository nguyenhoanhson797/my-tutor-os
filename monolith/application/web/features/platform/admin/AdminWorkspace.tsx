'use client'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { loadSession, platformFetch } from '@/shared/api/platform'
import type { CourseRelease, PageResult } from '@/shared/contracts/platform'
import { LessonBlocks } from '../blocks/LessonBlocks'
import type { Audit, Listing, Report } from '../catalog/types'
import { Button, Card, CardGrid, Field, InlineAlert, PageContainer, PageHeader } from '@/shared/ui'
import { Input, Select } from '@/shared/ui/antd'

const LISTING_STATES = ['pending', 'appealed', 'approved', 'suspended', 'rejected'].map(value => ({ value, label: value }))

export function AdminWorkspace() {
  const { t } = useTranslation()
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
  return (
    <PageContainer className="space-y-6">
      <PageHeader
        eyebrow={t('Operator controls')}
        title={t('Platform administration')}
        description={<>
          <span className="block">Review immutable releases, resolve reports, and inspect moderation history.</span>
          <span className="mt-1 block text-sm text-muted-foreground">Requires explicit platform operator bootstrap, not an organization admin role. Commerce is unavailable.</span>
        </>}
      />
      {status && <InlineAlert tone="info">{status}</InlineAlert>}
      {access && <>
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void act(() => refresh()) }}>
          <Field label="Listing state" className="min-w-64">
            <Select value={state} onChange={(value: string) => setState(value)} options={LISTING_STATES} className="w-full" />
          </Field>
          <Button htmlType="submit" disabled={busy}>Load moderation queue</Button>
        </form>
        <Field label="Decision explanation" className="w-full">
          <Input.TextArea maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} placeholder={t('Required for every moderation action')} />
        </Field>
        <section aria-label={t('Listing queue')}>
          <CardGrid columns={3}>
            {listings.map(item => (
              <Card key={item.id} className="space-y-2 p-panel">
                <p className="text-sm text-muted-foreground">{item.state} · {item.category} · {item.language}</p>
                <h2 className="text-lg font-heading text-foreground">{item.title}</h2>
                <p className="break-words text-sm leading-6">{item.description}</p>
                <p className="text-sm text-muted-foreground">Release: {item.release_id}</p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => void act(async () => { const result = await platformFetch<{ release: CourseRelease }>(`/platform-admin/listings/${item.id}/preview`); setPreview(result.release) })}>Review release content</Button>
                  {(['pending','appealed'].includes(item.state) ? ['approve','reject'] : item.state === 'approved' ? ['suspend'] : []).map(decision => (
                    <Button key={decision} variant="secondary" size="sm" disabled={busy || !reason.trim()} onClick={() => void act(async () => { await platformFetch(`/platform-admin/listings/${item.id}/decision`, { method: 'POST', body: { decision, reason } }); await refresh(); setStatus('Decision recorded.') })}>{decision}</Button>
                  ))}
                </div>
              </Card>
            ))}
          </CardGrid>
        </section>
        {preview && <section className="space-y-4 border-t border-border pt-6">
          <h2 className="text-xl font-heading text-foreground">{preview.title}: moderation preview</h2>
          <p>Protected answers and instructor blocks are excluded. Private assets require their separate source permissions.</p>
          <Button variant="secondary" onClick={() => setPreview(null)}>Close content review</Button>
          {preview.modules.map(module => <section key={module.id}><h3>{module.title}</h3>{module.lessons.map(lesson => <details key={lesson.id}><summary>{lesson.title}</summary><LessonBlocks blocks={lesson.blocks} mode="preview" /></details>)}</section>)}
        </section>}
        {cursor && <Button variant="secondary" disabled={busy} onClick={() => void act(() => refresh(cursor))}>Load more listings</Button>}
        <section className="space-y-4 border-t border-border pt-6">
          <h2 className="text-xl font-heading text-foreground">Open reports</h2>
          <p className="text-sm text-muted-foreground">Up to 25 open reports. Takedown disables public listing access immediately, without deleting the release.</p>
          {reports.map(report => (
            <Card key={report.id} className="space-y-2 p-panel">
              <h3 className="font-heading text-foreground">{report.reason}</h3>
              <p className="break-words">{report.description}</p>
              <p className="text-sm text-muted-foreground">Listing: {report.listing_id}</p>
              <div className="flex flex-wrap gap-2 pt-2">
                {['dismiss','takedown'].map(decision => <Button key={decision} variant="secondary" size="sm" disabled={busy || !reason.trim()} onClick={() => void act(async () => { await platformFetch(`/platform-admin/reports/${report.id}/decision`, { method: 'POST', body: { decision, reason } }); await refresh(); setStatus('Report resolved.') })}>{decision}</Button>)}
              </div>
            </Card>
          ))}
        </section>
        <section className="space-y-4 border-t border-border pt-6">
          <h2 className="text-xl font-heading text-foreground">Moderation audit</h2>
          <p className="text-sm text-muted-foreground">Up to 25 durable audit events. No private learning notes or memory.</p>
          {audit.map(event => (
            <Card key={event.id} className="space-y-1 p-panel">
              <p>{event.action}: {event.previous_state} → {event.new_state}</p>
              <p>{event.reason}</p>
              <p className="text-sm text-muted-foreground">{new Date(event.created_at).toLocaleString()} · Listing {event.listing_id}</p>
            </Card>
          ))}
        </section>
      </>}
      <OrganizationReport />
    </PageContainer>
  )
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
  return (
    <section className="space-y-4 border-t border-border pt-6">
      <h2 className="text-xl font-heading text-foreground">Organization overview</h2>
      <p>Active organization owners and admins can view aggregate enrollment totals for their current workspace. Personal learning records, notes, reflections, and memory are excluded.</p>
      <Button variant="secondary" onClick={() => void load()}>Load organization aggregates</Button>
      {status && <InlineAlert tone="info">{status}</InlineAlert>}
      {report && <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Enrollments</dt><dd>{report.enrollments}</dd>
        <dt className="text-muted-foreground">Completed</dt><dd>{report.completed_enrollments}</dd>
        <dt className="text-muted-foreground">Average progress</dt><dd>{report.average_progress_percent}%</dd>
      </dl>}
    </section>
  )
}
