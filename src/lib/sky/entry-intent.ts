/**
 * One-shot in-memory arrival intent between client-side pages.
 * Keeps route URLs spotless (Navigation preserves query params across routes)
 * and naturally resets on full page reloads or direct visits.
 */
let campfireArrivalPending = false;

export function markCampfireArrival(): void {
  campfireArrivalPending = true;
}

export function hasCampfireArrival(): boolean {
  return campfireArrivalPending;
}

export function clearCampfireArrival(): void {
  campfireArrivalPending = false;
}
