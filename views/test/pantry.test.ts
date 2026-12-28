import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchPantryExpiry } from "../app/pantry-expiry.js";
import { PantryView } from "../app/views/pantry.js";
import type { PantryItemData } from "../shared/types.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("window", new EventTarget());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(items: PantryItemData[]) {
  return renderToStaticMarkup(
    createElement(PantryView, {
      data: { view: "pantry", items, total: 12 },
      app: null,
      canCallTools: true,
      setData: () => {},
    }),
  );
}

it("moves dated items between groups at UTC midnight and preserves partial totals", () => {
  vi.setSystemTime(new Date("2026-12-24T23:59:59.999Z"));

  const items = [
    { productName: "Rice", quantity: 1 },
    { productName: "Milk", quantity: 1, expiresAt: "2026-12-24" },
    { productName: "Eggs", quantity: 1, expiresAt: "2026-12-28" },
  ];

  let html = "";

  const stop = watchPantryExpiry(items, () => {
    html = render(items);
  });

  expect(html).toContain("Use soon · 1");
  expect(html).toContain(">Today<");
  expect(html).toContain("Suggest recipes from pantry");

  vi.advanceTimersByTime(1);
  expect(html).toMatch(
    /Expired · 1.*Milk.*>Expired<.*Use soon · 1.*Eggs.*3d left.*Other items · 1.*Rice/,
  );
  expect(html).toContain("3 of 12 items");
  expect(html).toContain("Ask your assistant to show the rest.");
  expect(html).not.toContain("Use one: Milk");
  expect(html).toContain("Remove one: Milk");
  expect(html).toContain("Remove: Milk");
  expect(html).toContain("Use one: Eggs");
  expect(html).not.toContain("Suggest recipes from pantry");
  stop();
});

it("updates just after whole-day timestamp boundaries and stops once nothing can change", () => {
  const items = [
    { productName: "Milk", quantity: 1, expiresAt: "2026-12-25T09:15:00-08:00" },
    { productName: "Salt", quantity: 1, expiresAt: "unknown" },
  ];

  vi.setSystemTime(new Date("2026-12-24T17:14:59.999Z"));

  const tick = vi.fn();
  const stop = watchPantryExpiry(items, tick);
  vi.advanceTimersByTime(1);
  expect(tick).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(tick).toHaveBeenLastCalledWith(Date.parse("2026-12-24T17:15:00.001Z"));
  vi.advanceTimersByTime(86_400_000);
  expect(tick).toHaveBeenLastCalledWith(Date.parse("2026-12-25T17:15:00.001Z"));
  expect(vi.getTimerCount()).toBe(0);
  stop();
});

it("catches up after a suspended tab, reschedules once, and cleans up on unmount", () => {
  vi.setSystemTime(new Date("2026-12-21T12:00:00Z"));

  const tick = vi.fn();

  const stop = watchPantryExpiry(
    [{ productName: "Eggs", quantity: 1, expiresAt: "2026-12-25" }],
    tick,
  );

  vi.setSystemTime(new Date("2026-12-24T23:59:59Z"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(tick).toHaveBeenLastCalledWith(Date.now());
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1000);
  expect(tick).toHaveBeenLastCalledWith(Date.parse("2026-12-25T00:00:00Z"));

  stop();
  tick.mockClear();
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("pageshow"));
  expect(tick).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
