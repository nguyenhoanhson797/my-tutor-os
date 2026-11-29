const PRODUCT_ORIGIN = 'https://product.invalid'

/**
 * The product's one link policy for learner content: same-origin paths and
 * https only. Browsers strip tabs and newlines before parsing, so "/\t/host"
 * would become the protocol-relative "//host"; control characters are refused
 * anywhere, and a relative path may not contain whitespace.
 *
 * Shared by lesson Markdown (`BlockView`) and the A2UI Button adapter, so the
 * two cannot drift (`docs/design/81-a2ui-threat-review.md`, V6).
 */
export function safeUrl(value: string): string | undefined {
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return undefined
  try {
    if (value.startsWith('/')) {
      if (value.startsWith('//') || /\s/.test(value.slice(1))) return undefined
      return new URL(value, PRODUCT_ORIGIN).origin === PRODUCT_ORIGIN ? value : undefined
    }
    return new URL(value).protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}
