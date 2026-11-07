import type { AssetView } from '@/shared/contracts/platform'

// Lesson assets are served by the authorized same-origin proxy, not by arbitrary signed URLs.
// This is the only place the proxy path is built. The guard in tests/no-v1-chat-surface.test.ts
// allows the /api/v1 prefix only under features/platform.
export function assetUrl(asset: AssetView | undefined, prefix?: string) {
  if (!asset || (prefix && !asset.mime_type.startsWith(prefix))) return undefined
  const expected = `/api/v1/assets/${encodeURIComponent(asset.id)}/content`
  return asset.url === expected ? expected : undefined
}
