/** Canonical market URLs. Kept in one place so links and tests agree. */
export function coursePath(listingId: string): string {
  return `/courses/${encodeURIComponent(listingId)}`;
}

/** The public page for one learning path listing lives at `app/(market)/paths/[listingId]`. */
export function pathPath(listingId: string): string {
  return `/paths/${encodeURIComponent(listingId)}`;
}

export function creatorPath(creatorId: string): string {
  return `/creators/${encodeURIComponent(creatorId)}`;
}

/** The public page for one operator-published collection lives at `app/(market)/collections/[slug]`. */
export function collectionPath(slug: string): string {
  return `/collections/${encodeURIComponent(slug)}`;
}

export function searchPath(query: string): string {
  const trimmed = query.trim();
  return trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : "/search";
}

/** Anonymous enrollment starts with an account; sign-up returns to the course page. */
export function signUpForCourseHref(listingId: string): string {
  return `/signup?next=${encodeURIComponent(coursePath(listingId))}`;
}

/** Anonymous following starts with an account; sign-up returns to the path page. */
export function signUpForPathHref(listingId: string): string {
  return `/signup?next=${encodeURIComponent(pathPath(listingId))}`;
}

/** The learner player lives at `app/(product)/learn/courses/[enrollmentId]`. */
export function startLearningHref(enrollmentId: string): string {
  return `/learn/courses/${encodeURIComponent(enrollmentId)}`;
}
