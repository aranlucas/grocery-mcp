type PricedQuantity = { quantity: number; price?: number };

export function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function estimateListTotal(items: ReadonlyArray<PricedQuantity>) {
  let total = 0;
  let pricedCount = 0;

  for (const item of items) {
    if (item.price === undefined) {
      continue;
    }

    total += item.price * item.quantity;
    pricedCount += 1;
  }

  return { total: Math.round(total * 100) / 100, pricedCount };
}
