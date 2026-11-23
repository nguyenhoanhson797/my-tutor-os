'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronDown, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Tooltip from '@/shared/ui/Tooltip'
import { browserStorage } from '@/shared/storage'
import { useSettingsAccess } from '@/features/settings/navigation/SettingsAccessProvider'
import { settingsAnchorHref, type Lang } from '@/features/settings/navigation/settings-nav'
import {
  SETTINGS_PAGE_GROUPS,
  settingsPageFamily,
  settingsPageIcon,
  settingsPageLabel,
  visibleSettingsPages,
} from '@/features/settings/navigation/settings-pages'

/** The engine group stays collapsed until opened; the choice survives reloads. */
const ENGINE_GROUP_KEY = 'mytutoros:settings-engine-open'

export default function SettingsNav({ onNavigate }: { onNavigate?: () => void }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language?.toLowerCase().startsWith('zh')
  const tr = (label: Lang) => (zh ? label.zh : label.en)
  const pathname = usePathname()
  const access = useSettingsAccess()
  const pages = visibleSettingsPages(access)
  const [query, setQuery] = useState('')
  const [engineOpen, setEngineOpen] = useState(false)
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is the external system this state mirrors
      if (browserStorage.readRaw('local', ENGINE_GROUP_KEY) === '1') setEngineOpen(true)
    } catch {
      /* Storage can be disabled; the group simply starts collapsed. */
    }
  }, [])
  const toggleEngineGroup = () => {
    const next = !engineOpen
    setEngineOpen(next)
    try {
      browserStorage.writeRaw('local', ENGINE_GROUP_KEY, next ? '1' : '0')
    } catch {
      /* The in-memory state still applies for this visit. */
    }
  }
  const needle = query.trim().toLocaleLowerCase()
  const currentKey = pathname.split('/')[2] || 'general'
  const currentFamily = settingsPageFamily(currentKey)
  const matches = pages.filter(page =>
    [
      page.label.en,
      page.label.zh,
      page.blurb.en,
      page.blurb.zh,
      page.key,
      page.key === 'connections' ? 'API Key token base url 密钥 凭据 地址 供应商' : '',
      ...Object.values(settingsPageLabel(page.key, page.label)),
    ]
      .join(' ')
      .toLocaleLowerCase()
      .includes(needle)
  )
  const groups = needle
    ? [{ label: { en: 'Search results', zh: '搜索结果' }, keys: [] as string[], collapsible: false, pages: matches }]
    : SETTINGS_PAGE_GROUPS.map(group => ({
        ...group,
        pages: group.keys.flatMap(key => {
          // If the family representative is restricted, use its first visible member.
          const page = settingsPageFamily(key)
            .map(member => pages.find(item => item.key === member))
            .find(Boolean)
          return page ? [page] : []
        }),
      }))

  return (
    <nav aria-label={t('Settings sections')} className="flex min-h-0 flex-1 flex-col">
      <div className="relative mx-2.5 mb-2">
        <Search
          size={14}
          strokeWidth={1.8}
          className="pointer-events-none absolute left-2.5 top-3 text-muted-foreground"
        />
        <input
          aria-label={t('Search settings')}
          placeholder={t('Search settings')}
          value={query}
          onChange={event => setQuery(event.target.value)}
          className="w-full rounded-full bg-muted py-2.5 pl-8 pr-7 text-size-compact ring-1 ring-inset ring-transparent outline-none placeholder:text-muted-foreground/70 focus:ring-ring"
        />
        {query && (
          <button
            type="button"
            aria-label={t('Clear')}
            onClick={() => setQuery('')}
            className="absolute right-1.5 top-2.5 rounded-control p-0.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X size={14} />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-6">
        {groups
          .filter(group => group.pages.length)
          .map(group => {
            // A collapsed group never hides the page you are on: deep links and
            // search results land inside it, so it opens for the current family.
            const expanded =
              !group.collapsible ||
              engineOpen ||
              group.keys.some(key => currentFamily.includes(key))
            return (
              <div key={group.label.en} className="mb-0.5">
                {group.collapsible ? (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={toggleEngineGroup}
                    className="flex w-full items-center justify-between gap-2 rounded-control px-2.5 pb-1.5 pt-5 text-size-xs font-label text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {tr(group.label)}
                    <ChevronDown
                      size={14}
                      strokeWidth={1.8}
                      className={`shrink-0 transition-transform ${expanded ? '' : '-rotate-90'}`}
                    />
                  </button>
                ) : (
                  <p className="px-2.5 pb-1.5 pt-5 text-size-xs font-label text-muted-foreground">
                    {tr(group.label)}
                  </p>
                )}
                {expanded && (
                  <div className="space-y-0.5">
                    {group.pages.map(page => {
                      const Icon = needle ? page.icon : settingsPageIcon(page.key, page.icon)
                      const active = needle ? page.key === currentKey : currentFamily.includes(page.key)
                      return (
                        <Tooltip key={page.key} label={tr(page.blurb)} as="div" side="right">
                          <Link
                            href={settingsAnchorHref(page.key)}
                            scroll={false}
                            onClick={onNavigate}
                            aria-current={active ? 'page' : undefined}
                            data-tour={`tour-nav-${page.key}`}
                            className={`flex min-h-control items-center gap-2 rounded-control px-2.5 py-2 text-size-compact outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${active ? 'bg-accent font-label text-foreground' : 'text-foreground hover:bg-accent/60'}`}
                          >
                            <Icon size={15} strokeWidth={1.8} className="shrink-0" />
                            <span>
                              {tr(needle ? page.label : settingsPageLabel(page.key, page.label))}
                            </span>
                          </Link>
                        </Tooltip>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        {needle && !matches.length && (
          <p className="px-2.5 py-5 text-size-compact text-muted-foreground">
            {t('No settings match “{{query}}”.', { query: query.trim() })}
          </p>
        )}
      </div>
    </nav>
  )
}
