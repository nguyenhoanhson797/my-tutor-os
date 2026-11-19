import type { TFunction } from "i18next";

/** "1 module" / "3 modules" through the active locale's plural rules. */
export function countText(
  t: TFunction,
  count: number,
  singular: string,
  plural: string,
): string {
  return t(count === 1 ? singular : plural, { count });
}
