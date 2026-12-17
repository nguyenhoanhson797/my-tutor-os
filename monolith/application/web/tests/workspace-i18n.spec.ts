import { expect, it } from 'vitest'
import { ensureLanguage, initI18n } from '@/i18n/init'
import common from '@/locales/zh/common.json'
import { loadLocaleBundle } from './helpers/locale-files'

it('loads all workspace resource translations in the runtime namespace', async () => {
  const i18n = initI18n()
  await ensureLanguage('zh')
  const t = i18n.getFixedT('zh', 'app')
  for (const key of Object.keys(common).filter(key => !key.startsWith('language.') && !key.startsWith('common.'))) {
    expect(i18n.exists(key, { lng: 'zh', ns: 'app' }), key).toBe(true)
  }
  expect(t('Assigned resources')).toBe('分配资源')
  expect(t('MCP services')).toBe('MCP 服务')
  expect(t('Workspace instructions')).toBe('工作区提示词')
  expect(t('Clear instructions')).toBe('清空提示词')
  expect(t('contextBudget.segment.workspace_instructions')).toBe('工作区提示词')
  expect(t('{{count}} resources selected', { count: 2 })).toBe('已选择 2 项资源')
})

it('resolves settings strings from their own catalog in the same app namespace', async () => {
  const i18n = initI18n()
  // The runtime namespace: core app + core settings + every surface catalog.
  const enSettings = loadLocaleBundle(process.cwd(), 'en')
  const zhSettings = loadLocaleBundle(process.cwd(), 'zh')
  const en = i18n.getFixedT('en', 'app')
  expect(en('System memory')).toBe(enSettings['System memory'])

  await ensureLanguage('zh')
  const zh = i18n.getFixedT('zh', 'app')
  expect(zh('System memory')).toBe(zhSettings['System memory'])
})
