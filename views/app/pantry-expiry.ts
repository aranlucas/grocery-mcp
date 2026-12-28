import { classifyExpiry, isDateOnly } from "../../src/services/expiry.js";
import type { PantryItemData } from "../shared/types.js";

const MS_PER_DAY = 86_400_000;

function nextChange(items: PantryItemData[], now: number) {
  let next = Infinity;

  for (const { expiresAt } of items) {
    const expiry = classifyExpiry(expiresAt, now);

    if (!expiresAt || !("daysUntil" in expiry) || expiry.status === "expired") {
      continue;
    }

    // Calendar dates change at UTC midnight. A timestamp's floored day count
    // changes one millisecond AFTER each exact multiple of 24 hours remaining.
    const change = isDateOnly(expiresAt)
      ? (Math.floor(now / MS_PER_DAY) + 1) * MS_PER_DAY
      : Date.parse(expiresAt) - expiry.daysUntil * MS_PER_DAY + 1;

    next = Math.min(next, change);
  }

  return next;
}

export function watchPantryExpiry(items: PantryItemData[], onTime: (now: number) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function refresh() {
    clearTimeout(timer);
    const now = Date.now();
    onTime(now);

    const next = nextChange(items, now);

    if (Number.isFinite(next)) {
      timer = setTimeout(refresh, next - now);
    }
  }

  refresh();
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
  window.addEventListener("pageshow", refresh);

  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("pageshow", refresh);
  };
}
