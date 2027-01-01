import { describe, expect, it } from "vitest";

import type { OrderRecord } from "@/domain/shopping.js";

import {
  computeFrequentlyPurchasedItems,
  computeRestockSuggestions,
} from "@/services/order-insights.js";

type OrderItemInput = { productName: string; quantity?: number };

describe("order history insights", () => {
  describe("computeRestockSuggestions", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const now = Date.parse("2026-07-02T00:00:00Z");

    function makeOrder(id: string, daysAgo: number, items: Array<OrderItemInput>): OrderRecord {
      return {
        orderId: id,
        items: items.map((item) => ({
          productName: item.productName,
          quantity: item.quantity ?? 1,
        })),
        totalItems: items.length,
        placedAt: new Date(now - daysAgo * DAY).toISOString(),
      };
    }

    it("excludes items with fewer than 3 purchases", () => {
      const orders = [
        makeOrder("o1", 5, [{ productName: "Milk" }]),
        makeOrder("o2", 20, [{ productName: "Milk" }]),
      ];

      expect(computeRestockSuggestions(orders, now)).toEqual([]);
    });

    it("flags an item overdue relative to its median purchase interval (even interval count)", () => {
      // Purchased every 10 days, but the most recent purchase is 30 days
      // back — well past the median 10-day cadence.
      const orders = [
        makeOrder("o1", 50, [{ productName: "Milk" }]),
        makeOrder("o2", 40, [{ productName: "Milk" }]),
        makeOrder("o3", 30, [{ productName: "Milk" }]),
      ];

      expect(computeRestockSuggestions(orders, now)).toEqual([
        { name: "Milk", daysSinceLast: 30, medianIntervalDays: 10 },
      ]);
    });

    it("computes the median correctly for an odd number of intervals", () => {
      // 4 purchases -> 3 intervals: 20, 15, 20 days -> sorted [15, 20, 20] -> median 20.
      const orders = [
        makeOrder("o1", 80, [{ productName: "Eggs" }]),
        makeOrder("o2", 60, [{ productName: "Eggs" }]),
        makeOrder("o3", 45, [{ productName: "Eggs" }]),
        makeOrder("o4", 25, [{ productName: "Eggs" }]),
      ];

      expect(computeRestockSuggestions(orders, now)).toEqual([
        { name: "Eggs", daysSinceLast: 25, medianIntervalDays: 20 },
      ]);
    });

    it("excludes items that are not yet due", () => {
      // Purchased every ~10 days, and the last purchase was only 9 days ago.
      const orders = [
        makeOrder("o1", 29, [{ productName: "Bread" }]),
        makeOrder("o2", 19, [{ productName: "Bread" }]),
        makeOrder("o3", 9, [{ productName: "Bread" }]),
      ];

      expect(computeRestockSuggestions(orders, now)).toEqual([]);
    });

    it("groups purchases by case-insensitive product name", () => {
      const orders = [
        makeOrder("o1", 50, [{ productName: "milk" }]),
        makeOrder("o2", 40, [{ productName: "Milk" }]),
        makeOrder("o3", 30, [{ productName: "MILK" }]),
      ];

      const suggestions = computeRestockSuggestions(orders, now);
      expect(suggestions).toHaveLength(1);
      expect(suggestions[0]).toMatchObject({
        daysSinceLast: 30,
        medianIntervalDays: 10,
      });
      expect(suggestions[0].name.toLowerCase()).toBe("milk");
    });

    it("caps suggestions at 5, sorted most-overdue first", () => {
      // Each product: bought every 10 days; "last" varies so overdue amount
      // (daysSinceLast - medianIntervalDays) is 5, 10, 15, 20, 25, 30.
      const lastDays = [15, 20, 25, 30, 35, 40];

      const orders = lastDays.flatMap((last, i) => {
        const name = `Product${i + 1}`;

        return [
          makeOrder(`${name}-o1`, last + 20, [{ productName: name }]),
          makeOrder(`${name}-o2`, last + 10, [{ productName: name }]),
          makeOrder(`${name}-o3`, last, [{ productName: name }]),
        ];
      });

      const suggestions = computeRestockSuggestions(orders, now);

      expect(suggestions).toHaveLength(5);
      expect(suggestions.map((s) => s.name)).toEqual([
        "Product6",
        "Product5",
        "Product4",
        "Product3",
        "Product2",
      ]);
    });

    it("ignores orders with an unparseable placedAt date", () => {
      const badOrder: OrderRecord = {
        orderId: "bad",
        items: [{ productName: "Milk", quantity: 1 }],
        totalItems: 1,
        placedAt: "not-a-date",
      };

      const orders = [
        badOrder,
        makeOrder("o1", 50, [{ productName: "Milk" }]),
        makeOrder("o2", 40, [{ productName: "Milk" }]),
        makeOrder("o3", 30, [{ productName: "Milk" }]),
      ];

      expect(computeRestockSuggestions(orders, now)).toEqual([
        { name: "Milk", daysSinceLast: 30, medianIntervalDays: 10 },
      ]);
    });

    it("does not call an item due because past orders were recorded in one sitting", () => {
      const MINUTE = 1 / (24 * 60);

      const backfilled = [4, 3, 2].map((minutes) =>
        makeOrder(`o${minutes}`, minutes * MINUTE, [{ productName: "Milk" }]),
      );

      expect(computeRestockSuggestions(backfilled, now)).toEqual([]);
    });

    it("counts orders recorded in one sitting as one purchase in the usual interval", () => {
      const orders = [30.02, 30.01, 30, 20, 10.01, 10].map((daysAgo) =>
        makeOrder(`o${daysAgo}`, daysAgo, [{ productName: "Milk" }]),
      );

      // Usually every 10 days, so nothing is due 9 days after the last one.
      expect(computeRestockSuggestions(orders, now - DAY)).toEqual([]);
      expect(computeRestockSuggestions(orders, now + DAY)).toEqual([
        { name: "Milk", daysSinceLast: 11, medianIntervalDays: 10 },
      ]);
    });

    it("recognizes a most recent purchase at the Unix epoch", () => {
      const orders: OrderRecord[] = ["1969-12-12", "1969-12-22", "1970-01-01"].map((date) => ({
        orderId: date,
        items: [{ productName: "Milk", quantity: 1 }],
        totalItems: 1,
        placedAt: `${date}T00:00:00Z`,
      }));

      expect(computeRestockSuggestions(orders, Date.parse("1970-01-20T00:00:00Z"))).toEqual([
        { name: "Milk", daysSinceLast: 19, medianIntervalDays: 10 },
      ]);
    });
  });

  describe("repeated lines in one order", () => {
    it("counts an item once per order", () => {
      const DAY = 24 * 60 * 60 * 1000;
      const now = Date.parse("2026-07-02T00:00:00Z");

      const order: OrderRecord = {
        orderId: "o1",
        items: [1, 2, 3].map(() => ({ productName: "Yogurt", quantity: 1 })),
        totalItems: 3,
        placedAt: new Date(now - DAY).toISOString(),
      };

      expect(computeRestockSuggestions([order], now)).toEqual([]);
      expect(computeFrequentlyPurchasedItems([order])).toEqual([{ name: "yogurt", count: 1 }]);
    });
  });
});
