/**
 * Fuzzy matching between a plain-language shopping item name (e.g. "chicken
 * breast") and scraped QFC/Kroger deal titles (e.g. "Kroger Boneless
 * Skinless Chicken Breasts, Value Pack, Family Pack"). Deal titles are messy
 * free text, so this uses normalized token overlap rather than substring or
 * exact matching.
 */
import type { NormalizedWeeklyDeal } from "../services/qfc-weekly-deals.js";

type RankedDeal = { deal: Deal; ratio: number; titleTokens: number };

export type Deal = NormalizedWeeklyDeal;

const OVERLAP_THRESHOLD = 0.6;

const ES_PLURAL_FOODS = /(?:tomato|potato|mango|avocado)es$/;

/** Folds plurals to one form: berries and berry, tomatoes and tomato, breasts and breast. */
function singular(word: string): string {
  if (ES_PLURAL_FOODS.test(word)) {
    return word.slice(0, -2);
  }

  const stem = word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;

  // "berries" and "berry" meet at "berry"; "cookies" and "cookie" at "cooky".
  if (stem.length > 3 && stem.endsWith("ie")) {
    return `${stem.slice(0, -2)}y`;
  }

  return stem;
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map(singular);
}

export function findDealForItem(itemName: string, deals: Deal[]): Deal | undefined {
  const itemTokens = normalizeTokens(itemName);

  if (itemTokens.length === 0) {
    return undefined;
  }

  let best: RankedDeal | undefined;

  for (const deal of deals) {
    const dealTokens = new Set(normalizeTokens(deal.title));

    if (dealTokens.size === 0) {
      continue;
    }

    const matchedCount = itemTokens.filter((token) => dealTokens.has(token)).length;

    const ratio = matchedCount / itemTokens.length;

    if (ratio < OVERLAP_THRESHOLD) {
      continue;
    }

    // On a tie the shorter title is the closer match: "butter" is
    // "QFC Butter" before "Schwartz Brothers Butter Croissants".
    if (
      !best ||
      ratio > best.ratio ||
      (ratio === best.ratio && dealTokens.size < best.titleTokens)
    ) {
      best = { deal, ratio, titleTokens: dealTokens.size };
    }
  }

  return best?.deal;
}
