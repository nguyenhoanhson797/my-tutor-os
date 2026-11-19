/**
 * The name a theme shows in the gallery. Built-in themes have translation keys
 * (`Pop`, `High contrast`, ...). A runtime theme registers a literal label with
 * no key, so the label is its own default and renders as written.
 * `nsSeparator: false` stops a label that starts with a loaded namespace
 * ("app:Bold") being looked up as that namespace's key ("Bold").
 */
export function themeLabel(
  translate: (key: string, options: Record<string, unknown>) => string,
  label: string,
): string {
  return translate(label, { defaultValue: label, nsSeparator: false });
}
