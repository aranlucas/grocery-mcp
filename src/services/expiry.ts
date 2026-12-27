/**
 * Shared pantry expiry classification.
 *
 * The day calculation intentionally matches the existing UI and tool
 * behavior: whole elapsed days are rounded down from the supplied instant.
 * A date-only value ("2026-12-24") is a calendar day, counted from the start of
 * the current UTC day, so it is "today" for that whole day and expired after it.
 * A date is "soon" through three days, while a negative day count is
 * explicitly expired. Keeping this calculation here prevents the profile,
 * meal-planning context, and pantry view from drifting apart.
 */
const MS_PER_DAY = 1000 * 60 * 60 * 24;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a calendar date without a time, such as "2026-12-24". */
export function isDateOnly(value: string): boolean {
  return DATE_ONLY.test(value);
}

export type ExpiryClassification =
  | { status: "none" }
  | { status: "invalid" }
  | { status: "expired"; daysUntil: number }
  | { status: "today"; daysUntil: number }
  | { status: "soon"; daysUntil: number }
  | { status: "ok"; daysUntil: number };

export function classifyExpiry(
  expiresAt: string | undefined,
  now: number = Date.now(),
): ExpiryClassification {
  if (!expiresAt) {
    return { status: "none" };
  }

  const expiresAtMs = new Date(expiresAt).getTime();

  if (Number.isNaN(expiresAtMs)) {
    return { status: "invalid" };
  }

  // A date-only expiry counts from the start of today (UTC), not from the current instant.
  const from = isDateOnly(expiresAt) ? Math.floor(now / MS_PER_DAY) * MS_PER_DAY : now;
  const daysUntil = Math.floor((expiresAtMs - from) / MS_PER_DAY);

  if (daysUntil < 0) {
    return { status: "expired", daysUntil };
  }

  if (daysUntil === 0) {
    return { status: "today", daysUntil };
  }

  if (daysUntil <= 3) {
    return { status: "soon", daysUntil };
  }

  return { status: "ok", daysUntil };
}
