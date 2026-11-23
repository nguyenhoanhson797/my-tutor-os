/** Where a course or path is edited. Editing is a mode of the item, not a place of its own. */
export function courseEditHref(courseId: string): string {
  return `/create/courses/${encodeURIComponent(courseId)}/builder`;
}

export function pathEditHref(pathId: string): string {
  return `/create/paths/${encodeURIComponent(pathId)}`;
}
