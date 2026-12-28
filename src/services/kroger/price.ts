type KrogerPrice = { regular?: number; promo?: number };

/** Kroger uses zero for a missing regular price or an inactive promotion. */
function reportedPrice(value?: number) {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function normalizeKrogerPrice(price?: KrogerPrice) {
  const regular = reportedPrice(price?.regular);
  const promo = reportedPrice(price?.promo);
  const hasPromo = promo !== undefined && promo !== regular;

  return {
    price: hasPromo ? promo : regular,
    regularPrice: hasPromo ? regular : undefined,
  };
}
