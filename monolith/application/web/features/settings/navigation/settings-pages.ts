import { Activity, Archive, BarChart3, Bot, Settings2 } from 'lucide-react'
import {
  SETTINGS_CATEGORIES,
  isSettingsCategoryVisible,
  isSettingsLeafVisible,
  resolveSettingsKey,
  type Lang,
  type SettingsLeaf,
} from './settings-nav'
import type { LucideIcon } from 'lucide-react'
import type { SettingsAccess } from './settings-access'

/**
 * The rail, in the six-page plan's order. A page joins its group as it is built;
 * until then its keys keep resolving to the page that carries them today (see
 * SETTINGS_ALIASES), so the rail never lists a page that no longer exists.
 *
 * General is the first rebuilt page: Appearance was absorbed into it, so the
 * rail dropped from four pages to these three. Memory becomes Me & Privacy,
 * Agent becomes AI & Models, and Agents, Skills & Tools and Usage & Status
 * arrive with their own pages.
 */
export const SETTINGS_PAGE_GROUPS: { label: Lang; keys: string[]; collapsible?: boolean }[] = [
  {
    label: { en: 'Preferences', zh: '偏好' },
    keys: ['general'],
  },
  {
    label: { en: 'AI Runtime & Models', zh: 'AI 运行与模型' },
    keys: ['agent'],
  },
  {
    label: { en: 'Me & Privacy', zh: '我与隐私' },
    keys: ['memory'],
  },
]

/**
 * Pages laid out as master–detail (a list rail beside an editor). They need the
 * width for both columns: at the shared 960px cap the editor column came out
 * around 590px, so its fields sat in one cramped stack with hundreds of unused
 * pixels beside them. Text-only preference pages stay narrow on purpose.
 */
const WIDE_SETTINGS_PAGES = new Set([
  'connections',
  'llm',
  'embedding',
  'search',
  'voice',
  'multimodal',
])

export function isWideSettingsPage(key: string): boolean {
  return WIDE_SETTINGS_PAGES.has(resolveSettingsKey(key))
}

/** Related service pages share a compact navigation row, with explicit tabs. */
export const SETTINGS_PAGE_FAMILIES: string[][] = [
  SETTINGS_CATEGORIES.find(category => category.key === 'agents')!.children!.map(leaf => leaf.key),
]

export function settingsPageFamily(key: string): string[] {
  return SETTINGS_PAGE_FAMILIES.find(family => family.includes(key)) ?? [key]
}

const extraPages: SettingsLeaf[] = [
  {
    key: 'data-migration',
    label: { en: 'Data migration', zh: '数据迁移' },
    blurb: { en: 'Discover, migrate and export learning data', zh: '查找、迁移和导出学习数据' },
    icon: Archive,
    href: '/settings/data-migration',
    legacyOnly: true,
  },
  {
    key: 'usage',
    label: { en: 'Usage statistics', zh: '用量统计' },
    blurb: { en: 'Model usage and conversation activity', zh: '模型用量与对话活跃情况' },
    icon: BarChart3,
    href: '/settings/usage',
    legacyOnly: true,
  },
  {
    key: 'general',
    label: { en: 'General', zh: '常规' },
    blurb: {
      en: 'Interface language, response language, and setup help',
      zh: '界面语言、回复语言与配置帮助',
    },
    icon: Settings2,
    href: '/settings/general',
  },
  {
    key: 'status',
    label: { en: 'Runtime status', zh: '运行状态' },
    blurb: {
      en: 'Service readiness, diagnostics, and memory usage',
      zh: '服务就绪情况、诊断与内存占用',
    },
    icon: Activity,
    href: '/settings/status',
    legacyOnly: true,
  },
]

export function visibleSettingsPages(access: SettingsAccess): SettingsLeaf[] {
  return [
    ...extraPages.filter(
      page => isSettingsLeafVisible(page, access) && resolveSettingsKey(page.key) === page.key
    ),
    ...SETTINGS_CATEGORIES.filter(category => isSettingsCategoryVisible(category, access))
      .flatMap(category => category.children ?? [{ ...category }])
      .filter(
        leaf => isSettingsLeafVisible(leaf, access) && resolveSettingsKey(leaf.key) === leaf.key
      ),
  ]
}

export function settingsPageLabel(key: string, fallback: Lang): Lang {
  if (key === 'llm') return { en: 'Language models', zh: '语言模型' }
  if (key === 'agent-claude-code') return { en: 'Partners & agents', zh: '伙伴与智能体' }
  if (key === 'starters') return { en: 'Conversation', zh: '对话' }
  if (key === 'connections') return { en: 'Providers', zh: '提供方' }
  if (key === 'knowledge') return { en: 'Knowledge & documents', zh: '知识与文档' }
  return fallback
}

/**
 * Icon for a page as the navigation shows it.
 *
 * The counterpart to ``settingsPageLabel``: where a row stands for a whole
 * family it is titled for the family, so it cannot also wear one member's
 * brand mark. "Partners & agents" carried Claude Code's orange glyph — the one
 * saturated mark in a column of neutral line icons, and wrong about the page,
 * which configures every partner. Search results address the leaf itself and
 * keep the vendor glyph, matching the label they show.
 */
export function settingsPageIcon(key: string, fallback: LucideIcon): LucideIcon {
  if (key === 'agent-claude-code') return Bot
  return fallback
}

/** Where the retired Progress settings page sends people. */
export const SETTINGS_PROGRESS_HREF = '/learn/progress'

/** Old links sometimes placed ?profile after the fragment. Preserve it too. */
export function legacySettingsDestination(hash: string, search: string): string {
  const [rawKey, hashQuery = ''] = hash.replace(/^#/, '').split('?')
  let key = 'general'
  try {
    key = decodeURIComponent(rawKey || 'general')
  } catch {
    /* malformed old URL */
  }
  // Progress was never a settings page: it rendered nothing, so old links go to
  // the real learner progress screen instead of a blank settings pane.
  if (key === 'progress') return SETTINGS_PROGRESS_HREF
  key = resolveSettingsKey(key)
  const known = new Set([
    ...extraPages.map(page => page.key),
    ...SETTINGS_CATEGORIES.flatMap(
      category => category.children?.map(leaf => leaf.key) ?? [category.key]
    ),
  ])
  if (!known.has(key)) key = 'general'
  const query = new URLSearchParams(search)
  new URLSearchParams(hashQuery).forEach((value, name) => query.set(name, value))
  return `/settings/${key}${query.size ? `?${query}` : ''}`
}
