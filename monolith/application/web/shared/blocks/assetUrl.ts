import type { AssetView } from '@/shared/contracts/platform'

/**
 * The authorized proxy path for an asset id: the one place the path is built.
 * Authorization happens in the proxy; this only refuses an empty id.
 */
export function assetContentUrl(id: string | undefined): string | undefined {
  if (!id) return undefined
  return `/api/v1/assets/${encodeURIComponent(id)}/content`
}

// Lesson assets are served by the authorized same-origin proxy, not by arbitrary signed URLs.
// The path comes from assetContentUrl, the one place it is built. The guard in
// tests/no-v1-chat-surface.test.ts allows the /api/v1 prefix only under features/platform.
export function assetUrl(asset: AssetView | undefined, prefix?: string) {
  if (!asset || (prefix && !asset.mime_type.startsWith(prefix))) return undefined
  const expected = assetContentUrl(asset.id)
  return expected && asset.url === expected ? expected : undefined
}
