import { Predicate } from "effect";
import type { ProductData } from "../../app-results.js";
import type { components } from "./product.js";
import { normalizeKrogerPrice } from "./price.js";

type Product = components["schemas"]["products.productModel"];

function toAisle(product: Product): NonNullable<ProductData["aisle"]> | undefined {
  const location = product.aisleLocations?.[0];

  if (!location) {
    return undefined;
  }

  return {
    description: location.description,
    number: location.number,
    sequenceNumber: location.sequenceNumber,
    bayNumber: location.bayNumber,
    side: location.side,
    shelfNumber: location.shelfNumber,
    shelfPositionInBay: location.shelfPositionInBay,
  };
}

function toImageUrl(product: Product): string | undefined {
  const images = (product.images ?? []).map((image) => {
    const sizes = image.sizes?.filter((size) => size.url) ?? [];

    const url =
      sizes.find((size) => size.size === "small")?.url ??
      sizes.find((size) => size.size === "thumbnail")?.url ??
      sizes[0]?.url;

    return { default: image.default, perspective: image.perspective, url };
  });

  return (
    images.find((image) => image.default && image.url)?.url ??
    images.find((image) => image.perspective === "front" && image.url)?.url ??
    images.find((image) => image.url)?.url
  );
}

const KROGER_ORIGIN = "https://www.kroger.com";

/** Kroger returns a site-relative page path; never follow it off kroger.com. */
export function toProductPageUrl(path: string | undefined): string | undefined {
  if (!path?.startsWith("/")) {
    return undefined;
  }

  try {
    const url = new URL(path, KROGER_ORIGIN);

    if (url.origin !== KROGER_ORIGIN) {
      return undefined;
    }

    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

export function toProductOffer(item?: components["schemas"]["products.productItemModel"]) {
  const stock = item?.inventory?.stockLevel;
  const pickup = item?.fulfillment?.curbside;

  return {
    ...normalizeKrogerPrice(item?.price),
    available:
      stock === "TEMPORARILY_OUT_OF_STOCK"
        ? false
        : stock === "HIGH" || stock === "LOW"
          ? true
          : undefined,
    pickup: Predicate.isBoolean(pickup) ? pickup : undefined,
  };
}

export function toProductData(
  product: Product,
  includeLocation = false,
  fallbackUpc?: string,
): ProductData {
  const item = product.items?.[0];
  const productUpc = product.upc?.trim();
  const upc = productUpc?.length ? productUpc : fallbackUpc?.trim();

  if (!upc) {
    throw new Error("Kroger product response is missing a UPC");
  }

  const data: ProductData = {
    upc,
    name: product.description ?? "Unknown product",
    brand: product.brand,
    ...toProductOffer(item),
    size: item?.size,
    category: product.categories?.[0],
    imageUrl: toImageUrl(product),
    url: toProductPageUrl(product.productPageURI),
  };

  if (includeLocation) {
    data.aisle = toAisle(product);
  }

  return data;
}
