/**
 * Compatibility shim. The canonical token source is shared/design/source;
 * generated values live in shared/design/generated/tokens.ts.
 *
 * New code should import from "@/shared/design" instead. This module stays
 * until the legacy `var(--…)` sweep removes the last direct imports.
 */
export {
  MYTUTOR_TOKENS,
  type MytutorTokenName,
} from "@/shared/design/generated/tokens";
