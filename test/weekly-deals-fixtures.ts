import type { QfcDealsApiResponse } from "@/services/qfc-weekly-deals.js";
import type { WeeklyDealWarning, WeeklyDealsCacheEntry } from "@/services/weekly-deals/schema.js";

export function failedAdWarning(message: string): WeeklyDealWarning {
  return { code: "print_ad_failed", details: { error: message } };
}

/** An empty print-ad result for the default QFC store; override what a test needs. */
export function makeDealsResponse(
  overrides: Partial<QfcDealsApiResponse> = {},
): QfcDealsApiResponse {
  return {
    sourceMode: "print_fallback",
    locationId: "70500847",
    divisionCode: "705",
    warnings: [],
    deals: [],
    ...overrides,
  };
}

/** A version 3 cache entry that is fresh for a minute and servable for two. */
export function makeCacheEntry(
  overrides: Partial<WeeklyDealsCacheEntry> = {},
): WeeklyDealsCacheEntry {
  const now = Date.now();

  return {
    version: 3,
    createdAt: now,
    freshUntil: now + 60_000,
    staleUntil: now + 120_000,
    data: makeDealsResponse(),
    ...overrides,
  };
}
