import { safeUrl } from "@/shared/blocks/safeUrl";

/**
 * The link policy for a model-authored surface (`docs/design/81-a2ui-threat-review.md`,
 * V6): a same-origin path only.
 *
 * The review's other accepted branch is an `https:` URL whose host is in the
 * turn's server-built `source_hosts` set. The renderer has no such set until the
 * validator (step 3) ships, and guessing one would be the whole bug, so an
 * external link is refused here rather than trusted.
 *
 * `safeUrl` already refuses control characters, backslashes, `//` and whitespace
 * in a path; this adds the review's no-`..` rule.
 */
export function surfacePath(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const url = safeUrl(value);
  if (!url || !url.startsWith("/")) return undefined;
  if (url.split("/").some(segment => segment === "." || segment === "..")) return undefined;
  return url;
}
