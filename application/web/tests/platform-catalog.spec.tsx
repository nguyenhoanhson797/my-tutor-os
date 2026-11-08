import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, render, screen, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExploreWorkspace } from '@/features/platform/catalog/ExploreWorkspace'
import { AdminWorkspace } from '@/features/platform/admin/AdminWorkspace'

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }))
vi.mock('@/features/platform/api', () => ({ platformFetch: api.fetch, loadSession: api.session }))
vi.mock('@/features/platform/blocks/LessonBlocks', () => ({ LessonBlocks: ({ mode }: { mode: string }) => <p>Renderer mode: {mode}</p> }))
const listing = { id: 'listing', release_id: 'release', creator_id: 'creator', title: 'HTTP basics', description: 'Reviewed content', category: 'technical', language: 'en', state: 'approved', commerce_available: false }
beforeEach(() => { api.fetch.mockReset(); api.session.mockResolvedValue({ tenant: { id: 'personal', kind: 'personal' } }) })
afterEach(cleanup)

it('previews with the shared nonpersisting renderer and submits a pinned enrollment', async () => {
  api.fetch.mockImplementation(async (path: string) => {
    if (path === '/catalog/listings') return { items: [listing], next_cursor: null }
    if (path === '/catalog/listings/listing') return { listing, release: { id: 'release', title: 'HTTP basics', release_number: 1, modules: [{ id: 'm', title: 'Start', lessons: [{ id: 'lesson', title: 'Request', blocks: [] }] }] } }
    if (path.endsWith('/reviews')) return { items: [], next_cursor: null }
    return {}
  })
  render(<ExploreWorkspace />)
  fireEvent.click(await screen.findByRole('button', { name: 'Preview course' }))
  await screen.findByText('Renderer mode: preview')
  fireEvent.click(screen.getByRole('button', { name: 'Enroll in this release' }))
  await screen.findByText('Enrollment saved. Open your learning library to begin.')
  expect(api.fetch).toHaveBeenCalledWith('/enrollments', expect.objectContaining({ method: 'POST', body: { release_id: 'release' }, idempotencyKey: expect.any(String) }))
  expect(screen.queryByRole('button', { name: /buy|checkout|pay/i })).toBeNull()
})

it('sets the catalog header copy in the hero text roles, since the header sits on the hero gradient', () => {
  const css = readFileSync(path.join(process.cwd(), 'features', 'platform', 'catalog', 'catalog.module.css'), 'utf8')
  expect(css).toMatch(/\.header\s*\{[^}]*background:\s*var\(--gradient-hero\)/)
  expect(css).toMatch(/\.header\s*\{[^}]*color:\s*var\(--color-hero-foreground\)/)
  expect(css).toMatch(/\.header h1\s*\{[^}]*color:\s*var\(--color-hero-foreground\)/)
  expect(css).toMatch(/\.header \.eyebrow\s*\{[^}]*color:\s*var\(--color-hero-accent\)/)
  expect(css).toMatch(/\.header \.meta\s*\{[^}]*color:\s*var\(--color-hero-muted-foreground\)/)
})

it('does not expose moderation controls when the server rejects operator authority', async () => {
  api.fetch.mockRejectedValue(new Error('Operator authority required'))
  render(<AdminWorkspace />)
  await screen.findByText('Operator authority required')
  expect(screen.queryByRole('button', { name: 'Load moderation queue' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Load organization aggregates' })).toBeVisible()
})
