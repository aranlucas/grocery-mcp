import { normalizeKrogerPrice } from "./kroger/price.js";
import { mapCatalogRequests } from "./kroger/catalog-workload.js";
import { Effect, Result, Schema } from "effect";

import type {
  Circular,
  NormalizedWeeklyDeal,
  ProductSearchProduct,
  QfcDealsApiResponse,
  WeeklyDealWarning,
} from "./weekly-deals/schema.js";

import { isAppError } from "../errors.js";
import { fetchWebText } from "../utils/fetch.js";
import { safeJsonParse } from "../utils/json.js";
import { REQUEST_TIMEOUT_MS } from "../utils/request-timeout.js";
import {
  circularsResponseSchema,
  dacsListingResponseSchema,
  dacsMapConfigSchema,
  dacsOfferDetailsSchema,
  dacsPageResponseSchema,
  normalizedWeeklyDealsResultSchema,
  productSearchProductsSchema,
  weeklyDealWarning,
} from "./weekly-deals/schema.js";

type SearchDealsParams = {
  locationId: string;
  searchProducts: ProductSearchFn;
};

type SearchDealsResult = {
  deals: NormalizedWeeklyDeal[];
  failedTermCount: number;
  failures: unknown[];
};

type PrintAdOutlineParams = {
  printCircular: Circular;
  locationId: string;
  signal?: AbortSignal;
};

/** Offer lookups that failed out of those attempted. */
type OfferReadTally = { failed: number; total: number };

type PrintAdOutline = {
  deals: NormalizedWeeklyDeal[];
  pageCount: number;
  failedPageCount: number;
  /** Pages past MAX_AD_PAGES, which are never read. */
  omittedPageCount: number;
};

type OfferPricesParams = {
  data: Pick<QfcDealsApiResponse, "deals" | "locationId" | "printCircular">;
  offers: NormalizedWeeklyDeal[];
  signal?: AbortSignal;
};

type OfferPrices = { deals: NormalizedWeeklyDeal[]; tally: OfferReadTally };

type OfferRead = { deal: NormalizedWeeklyDeal; failed: boolean };

export type { NormalizedWeeklyDeal, QfcDealsApiResponse } from "./weekly-deals/schema.js";

const QFC_WEEKLY_AD_BASE = "https://www.qfc.com";

const KROGER_DIGITAL_ADS_BASE = "https://api.kroger.com";

const DACS_BASE = "https://oms-kroger-webapp-da-classic-api-prod.przone.net";

const DACS_PUBLIC_API_KEY = "bqwwosbzrzcvffztxzyczieljzsahmkp";

const DEFAULT_QFC_LOCATION_ID = "70500847";

const DACS_HEADERS = {
  accept: "*/*",
  "user-agent": "Mozilla/5.0",
  referer: `${QFC_WEEKLY_AD_BASE}/weeklyad`,
  origin: QFC_WEEKLY_AD_BASE,
  xapikey: DACS_PUBLIC_API_KEY,
  "content-type": "application/json",
};

/**
 * A Workers Free invocation may make 50 external requests, including those made in
 * `waitUntil`. This leaves room for the signing keys.
 */
export const MAX_AD_REQUESTS = 45;

/** Pages read per ad, so that a very long one still leaves requests for prices. */
const MAX_AD_PAGES = 24;

/** Offer lookups in flight at once. */
const OFFER_CONCURRENCY = 10;

/** An ad read missing more than this share of its offer lookups is degraded, so it is not cached. */
const MAX_OFFER_FAILURE_RATIO = 0.2;

const SEARCH_DEALS_LIMIT = 50;

/** Shown for an offer whose price could not be read. */
const PRICE_IN_AD = "See print ad";

/**
 * Callback for searching Kroger products via the authenticated Product API.
 * Returns an array of products matching the search term at the given location.
 */
export type ProductSearchFn = (
  term: string,
  locationId: string,
  limit: number,
) => Promise<unknown[]>;

export interface QfcWeeklyDealsOptions {
  locationId?: string;

  /** Orders the ad's offers; prices are read from the front until the request budget is spent. */
  prioritize?: (deals: NormalizedWeeklyDeal[]) => NormalizedWeeklyDeal[];

  /** An earlier read of the ad. Its prices are kept until they are read again. */
  known?: QfcDealsApiResponse;

  /** Finds sale items when the ad itself cannot be read. Never used to price ad offers. */
  searchProducts?: ProductSearchFn;
  signal?: AbortSignal;
}

type DacsPageResponse = (typeof dacsPageResponseSchema)["Type"];

type DacsOfferDetails = (typeof dacsOfferDetailsSchema)["Type"];

interface ParsedDacsOffer {
  id: string;
  title: string;
  details?: string;
  imageUrl?: string;
  offerVersionProductGroupId?: string;
}

/** Warnings reach the model and the shared cache, so the raw error is only logged. */
function failureWarning(
  code: "circular_fetch_failed" | "print_ad_failed",
  cause: unknown,
): WeeklyDealWarning {
  console.warn(`Weekly deals source failed (${code}):`, cause);

  return weeklyDealWarning(code);
}

function offersDegraded({ failed, total }: OfferReadTally): boolean {
  return total > 0 && failed / total > MAX_OFFER_FAILURE_RATIO;
}

function normalizedResult(
  value: (typeof normalizedWeeklyDealsResultSchema)["Encoded"],
): QfcDealsApiResponse {
  return Schema.decodeUnknownSync(normalizedWeeklyDealsResultSchema)(value);
}

function formatPrice(value: number | null | undefined, uom?: string | null): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "";
  }

  const price = value >= 1 ? `$${value.toFixed(2)}` : `${Math.round(value * 100)}¢`;

  return uom ? `${price}/${uom}` : price;
}

async function fetchJson<TSchema extends Schema.ConstraintDecoder<unknown>>(
  url: string,
  schema: TSchema,
  init?: RequestInit,
): Promise<TSchema["Type"]> {
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;

  const { status, text } = await Effect.runPromise(
    fetchWebText(new Request(url, { ...init, signal })),
  );

  const parsed = text
    ? Result.match(safeJsonParse(text), {
        onSuccess: (value) => value,
        onFailure: () => {
          throw new Error(`Invalid JSON from ${url} (status ${status}): ${text.slice(0, 200)}`);
        },
      })
    : {};

  if (status < 200 || status > 299) {
    const errorDetails = Schema.decodeUnknownResult(Schema.Struct({ errors: Schema.Unknown }))(
      parsed,
    );

    const errorText =
      Result.isSuccess(errorDetails) && "errors" in errorDetails.success
        ? JSON.stringify(errorDetails.success.errors)
        : JSON.stringify(parsed).slice(0, 400);

    throw new Error(`HTTP ${status} for ${url}: ${errorText}`);
  }

  const validated = Schema.decodeUnknownResult(schema)(parsed);

  if (!Result.isSuccess(validated)) {
    throw new Error(`Invalid response from ${url}: ${validated.failure.message}`);
  }

  return validated.success;
}

async function fetchQfcWeeklyCirculars(
  divisionCode: string,
  signal?: AbortSignal,
): Promise<Circular[]> {
  const url = new URL("/digitalads/v1/circulars", KROGER_DIGITAL_ADS_BASE);
  url.searchParams.append("filter.tags", "SHOPPABLE");
  url.searchParams.append("filter.tags", "CLASSIC_VIEW");
  url.searchParams.append("filter.div", divisionCode);

  const circulars = await fetchJson(url.toString(), circularsResponseSchema, {
    headers: { accept: "application/json", "user-agent": "Mozilla/5.0" },
    signal,
  });

  return circulars.data;
}

function selectCurrentCirculars(circulars: Circular[]) {
  const now = Date.now();

  const active = circulars.filter((c) => {
    const start = Date.parse(c.eventStartDate);
    const end = Date.parse(c.eventEndDate);

    return Number.isFinite(start) && Number.isFinite(end) && start <= now && now <= end;
  });

  // Only ads running now: a future or ended ad's prices are not available in store.
  const shoppable =
    active.find((c) => c.circularType === "weeklyAd" && c.tags.includes("SHOPPABLE")) ??
    active.find((c) => c.circularType === "weeklyAd" && !c.previewCircular);

  const print =
    active.find((c) => c.circularType === "print" && c.tags.includes("CLASSIC_VIEW")) ??
    active.find((c) => c.circularType === "print" && !c.previewCircular);

  return { shoppable, print };
}

const DEAL_SEARCH_TERMS = [
  "chicken",
  "beef",
  "milk",
  "bread",
  "frozen",
  "juice",
  "snack",
  "vegetable",
  "seafood",
  "cereal",
] as const;

const PRODUCTS_PER_TERM = 50;

function productDealPrice(product: ProductSearchProduct) {
  const { price, regularPrice } = normalizeKrogerPrice(product.items?.[0]?.price);

  return {
    price: price === undefined ? undefined : formatPrice(price),
    savings:
      price !== undefined && regularPrice !== undefined && regularPrice > price
        ? `Save ${formatPrice(regularPrice - price)} (was ${formatPrice(regularPrice)})`
        : undefined,
  };
}

function normalizeProductAsDeal(product: ProductSearchProduct): NormalizedWeeklyDeal {
  const item = product.items?.[0];
  const { price, savings } = productDealPrice(product);

  const title = product.description?.length ? product.description : "Unknown Product";
  const normalizedDescription = product.description?.trim().toLowerCase().replaceAll(/\s+/g, "-");

  const defaultImage = product.images?.find((img) => img.default) ?? product.images?.[0];

  const mediumImageUrl = defaultImage?.sizes?.find((s) => s.size === "medium")?.url;
  const imageUrl = mediumImageUrl?.length ? mediumImageUrl : defaultImage?.sizes?.[0]?.url;

  return {
    id: product.productId?.length
      ? product.productId
      : product.upc?.length
        ? product.upc
        : normalizedDescription?.length
          ? normalizedDescription
          : "unknown-product",
    title,
    details: item?.size?.length ? item.size : undefined,
    price,
    savings,
    imageUrl,
    source: "search_api",
  };
}

async function fetchDealsBySearchApi(params: SearchDealsParams): Promise<SearchDealsResult> {
  const searchPromises = DEAL_SEARCH_TERMS.map((term) =>
    Promise.resolve()
      .then(() => params.searchProducts(term, params.locationId, PRODUCTS_PER_TERM))
      .then(
        (products) => {
          const parsed = Schema.decodeUnknownResult(productSearchProductsSchema)(products);

          if (!Result.isSuccess(parsed)) {
            throw new Error(`Invalid product search response: ${parsed.failure.message}`);
          }

          return { ok: true as const, products: parsed.success };
        },
        (cause: unknown) => ({
          ok: false as const,
          products: [],
          error: cause,
        }),
      ),
  );

  const results = await Promise.all(searchPromises);

  const failures = results.flatMap((result) => (result.ok ? [] : [result.error]));

  if (failures.length === results.length) {
    const firstFailure = failures[0];

    if (isAppError(firstFailure)) {
      throw firstFailure;
    }

    throw new Error("All weekly deal searches failed.", { cause: firstFailure });
  }

  const allProducts = results.flatMap((result) => result.products);

  const onSale = allProducts.filter((product) => {
    const { price, regularPrice } = normalizeKrogerPrice(product.items?.[0]?.price);

    return price !== undefined && regularPrice !== undefined && price < regularPrice;
  });

  const seen = new Set<string>();

  const unique = onSale.filter((product) => {
    const id = product.productId?.length ? product.productId : product.upc;

    if (!id || seen.has(id)) {
      return false;
    }

    seen.add(id);

    return true;
  });

  const deals = unique.slice(0, SEARCH_DEALS_LIMIT).map(normalizeProductAsDeal);

  return {
    deals,
    failedTermCount: failures.length,
    failures,
  };
}

/** Reads one resource of the print ad (DACS); `path` starts with the ad's event ID. */
function fetchPrintAd<TSchema extends Schema.ConstraintDecoder<unknown>>(
  path: string,
  schema: TSchema,
  locationId: string,
  signal?: AbortSignal,
): Promise<TSchema["Type"]> {
  const url = new URL(`/api/dacs/${path}`, DACS_BASE);
  url.searchParams.set("location", locationId);

  return fetchJson(url.toString(), schema, { headers: DACS_HEADERS, signal });
}

function parseDacsOfferFromMapConfig(mapConfig: string): ParsedDacsOffer | null {
  const parsed = Result.flatMap(
    safeJsonParse(mapConfig),
    Schema.decodeUnknownResult(dacsMapConfigSchema),
  );

  if (!Result.isSuccess(parsed)) {
    return null;
  }

  const { content } = parsed.success;
  const title = content.headline.trim();

  if (!title) {
    return null;
  }

  const bodyCopy = content.bodyCopy?.trim() ? content.bodyCopy : undefined;

  const imageURL = content.imageURL?.trim() ? content.imageURL : undefined;

  return {
    id: String(content.id),
    title,
    details: bodyCopy,
    imageUrl: imageURL,
    offerVersionProductGroupId:
      content.offerVersionProductGroupId === undefined
        ? undefined
        : String(content.offerVersionProductGroupId),
  };
}

/** A page may hold no offers, but one whose offers are all unreadable has failed. */
function parsePageOffers(page: DacsPageResponse): ParsedDacsOffer[] {
  const listed = (page.contents ?? []).filter((content) => content.contentType === "Offer");

  const offers = listed.flatMap((content) => {
    const parsed = content.mapConfig ? parseDacsOfferFromMapConfig(content.mapConfig) : null;

    return parsed ? [parsed] : [];
  });

  if (listed.length > 0 && offers.length === 0) {
    throw new Error(`None of the page's ${listed.length} offers could be read.`);
  }

  return offers;
}

function normalizeDacsText(value: string | null | undefined): string | undefined {
  const normalized = value?.replaceAll(/\s+/g, " ").trim();

  return normalized?.length ? normalized : undefined;
}

function applyDacsOfferDetails(
  deal: NormalizedWeeklyDeal,
  offer: DacsOfferDetails,
): NormalizedWeeklyDeal {
  const bodyCopy = normalizeDacsText(offer.bodyCopy);
  const disclaimer = normalizeDacsText(offer.disclaimer);

  const details = [bodyCopy, disclaimer].filter((value): value is string => Boolean(value));

  const pricingText = normalizeDacsText(offer.pricingText);

  return {
    ...deal,
    details: details.length > 0 ? details.join(" • ") : deal.details,
    price: pricingText ?? PRICE_IN_AD,
    readAt: Date.now(),
    validFrom: offer.startDate?.length ? offer.startDate : deal.validFrom,
    validTill: offer.endDate?.length ? offer.endDate : deal.validTill,
    imageUrl: offer.imageURL?.length ? offer.imageURL : deal.imageUrl,
  };
}

function dedupeDealsById(deals: ParsedDacsOffer[]): ParsedDacsOffer[] {
  const seen = new Set<string>();

  return deals.filter(({ id }) => {
    if (seen.has(id)) {
      return false;
    }

    seen.add(id);

    return true;
  });
}

/** Every offer in the ad. The pages name the offers; their prices are separate requests. */
async function readPrintAdOutline(params: PrintAdOutlineParams): Promise<PrintAdOutline> {
  const listing = await fetchPrintAd(
    params.printCircular.eventId,
    dacsListingResponseSchema,
    params.locationId,
    params.signal,
  );

  const pages = listing.pages ?? [];
  const selectedPages = pages.slice(0, MAX_AD_PAGES);

  const pageResponses = await Promise.all(
    selectedPages.map(async (page) => {
      try {
        if (!page.eventPageId) {
          throw new Error("The ad lists a page without an ID.");
        }

        const response = await fetchPrintAd(
          `${params.printCircular.eventId}/pages/${page.eventPageId}`,
          dacsPageResponseSchema,
          params.locationId,
          params.signal,
        );

        return { offers: parsePageOffers(response), error: undefined };
      } catch (error) {
        return { offers: [], error };
      }
    }),
  );

  const failedPageCount = pageResponses.filter((page) => page.error !== undefined).length;

  if (selectedPages.length > 0 && failedPageCount === selectedPages.length) {
    const firstFailure = pageResponses.find((page) => page.error !== undefined)?.error;

    throw new Error("All print-ad pages failed.", { cause: firstFailure });
  }

  const parsedOffers = pageResponses.flatMap((page) => page.offers);

  // A running ad always has offers. Reading none must not replace a cached ad.
  if (parsedOffers.length === 0) {
    throw new Error(
      `The print ad returned no readable offers (${failedPageCount}/${selectedPages.length} pages failed).`,
    );
  }

  const deals = dedupeDealsById(parsedOffers).map((parsed): NormalizedWeeklyDeal => ({
    id: parsed.id,
    title: parsed.title,
    details: parsed.details,
    price: parsed.offerVersionProductGroupId ? undefined : PRICE_IN_AD,
    offerGroupId: parsed.offerVersionProductGroupId,
    validFrom: params.printCircular.eventStartDate,
    validTill: params.printCircular.eventEndDate,
    imageUrl: parsed.imageUrl,
    source: "print",
  }));

  return {
    deals,
    pageCount: selectedPages.length,
    failedPageCount,
    omittedPageCount: pages.length - selectedPages.length,
  };
}

/** Reads the prices of `offers` and returns all of the ad's deals with them filled in. */
export async function readOfferPrices({
  data,
  offers,
  signal,
}: OfferPricesParams): Promise<OfferPrices> {
  const eventId = data.printCircular?.eventId;
  const readable = eventId ? offers.slice(0, MAX_AD_REQUESTS) : [];

  const readOffer = async (deal: NormalizedWeeklyDeal): Promise<OfferRead> => {
    try {
      const offer = await fetchPrintAd(
        `${eventId ?? ""}/offers/${deal.offerGroupId ?? ""}`,
        dacsOfferDetailsSchema,
        data.locationId,
        signal,
      );

      return { deal: applyDacsOfferDetails(deal, offer), failed: false };
    } catch {
      // Without `readAt` the offer is tried again; a price read earlier in this ad still stands.
      return { deal: { ...deal, price: deal.price ?? PRICE_IN_AD }, failed: true };
    }
  };

  const reads = await Effect.runPromise(
    mapCatalogRequests(
      readable,
      (deal) => Effect.promise(() => readOffer(deal)),
      OFFER_CONCURRENCY,
    ),
  );

  const readById = new Map(reads.map(({ deal }) => [deal.id, deal]));

  return {
    deals: data.deals.map((deal) => readById.get(deal.id) ?? deal),
    tally: { failed: reads.filter((read) => read.failed).length, total: reads.length },
  };
}

/** Keeps the prices already read from this ad for offers that have not changed. */
function withKnownPrices(
  deals: NormalizedWeeklyDeal[],
  printCircular: Circular,
  known: QfcDealsApiResponse | undefined,
): NormalizedWeeklyDeal[] {
  if (known?.printCircular?.eventId !== printCircular.eventId) {
    return deals;
  }

  const knownById = new Map(known.deals.map((deal) => [deal.id, deal]));

  return deals.map((deal) => {
    const earlier = knownById.get(deal.id);

    const unchanged =
      earlier?.readAt !== undefined &&
      earlier.offerGroupId === deal.offerGroupId &&
      earlier.title === deal.title;

    return unchanged ? earlier : deal;
  });
}

export async function getQfcWeeklyDeals(
  options: QfcWeeklyDealsOptions = {},
): Promise<QfcDealsApiResponse> {
  const locationId = options.locationId?.length ? options.locationId : DEFAULT_QFC_LOCATION_ID;
  const divisionCode = locationId.slice(0, 3);
  const warnings: QfcDealsApiResponse["warnings"] = [];

  // Fetch circular metadata for date context (no auth required)
  let shoppableCircular: Circular | undefined;
  let printCircular: Circular | undefined;

  try {
    const circulars = await fetchQfcWeeklyCirculars(divisionCode, options.signal);

    const selected = selectCurrentCirculars(circulars);
    shoppableCircular = selected.shoppable;
    printCircular = selected.print;
  } catch (error) {
    warnings.push(failureWarning("circular_fetch_failed", error));
  }

  // Primary: print-ad parsing via DACS (no auth required)
  if (printCircular) {
    try {
      const outline = await readPrintAdOutline({
        printCircular,
        locationId,
        signal: options.signal,
      });

      const { pageCount, failedPageCount, omittedPageCount } = outline;
      const listed = withKnownPrices(outline.deals, printCircular, options.known);

      // Ordered before filtering: a page's offset also counts offers without a price to read.
      const readable = (options.prioritize?.(listed) ?? listed).filter(
        (deal) => deal.offerGroupId !== undefined,
      );

      // The circular, the listing and the pages have used part of the budget.
      const { deals, tally } = await readOfferPrices({
        data: { deals: listed, locationId, printCircular },
        offers: readable.slice(0, MAX_AD_REQUESTS - 2 - pageCount),
        signal: options.signal,
      });

      if (failedPageCount + omittedPageCount > 0) {
        warnings.push(
          weeklyDealWarning("print_ad_partial", {
            failedPages: failedPageCount + omittedPageCount,
            totalPages: pageCount + omittedPageCount,
          }),
        );
      }

      if (tally.failed > 0) {
        warnings.push(
          weeklyDealWarning("print_ad_offers_partial", {
            failedOffers: tally.failed,
            totalOffers: tally.total,
          }),
        );
      }

      const meta: NonNullable<QfcDealsApiResponse["meta"]> = {};

      if (failedPageCount > 0 || offersDegraded(tally)) {
        meta.degraded = true;
      }

      return normalizedResult({
        sourceMode: "print_fallback",
        locationId,
        divisionCode,
        shoppableCircular,
        printCircular,
        warnings,
        deals,
        meta,
      });
    } catch (error) {
      warnings.push(failureWarning("print_ad_failed", error));
    }
  }

  // Fallback: Kroger Product Search API (requires auth)
  if (options.searchProducts) {
    try {
      const { deals, failedTermCount, failures } = await fetchDealsBySearchApi({
        locationId,
        searchProducts: options.searchProducts,
      });

      if (failedTermCount > 0) {
        warnings.push(
          weeklyDealWarning("search_partial", {
            failedTerms: failedTermCount,
            totalTerms: DEAL_SEARCH_TERMS.length,
          }),
        );
      }

      const meta: NonNullable<QfcDealsApiResponse["meta"]> = {};

      if (failedTermCount > 0) {
        meta.degraded = true;
      }

      if (failures.length > 0) {
        console.warn("Weekly deal searches failed:", failures.slice(0, 3));
      }

      return normalizedResult({
        sourceMode: "search_api",
        locationId,
        divisionCode,
        shoppableCircular,
        printCircular,
        warnings,
        deals,
        meta,
      });
    } catch (error) {
      if (isAppError(error)) {
        throw error;
      }

      throw new Error(`Failed to fetch deals from all sources (division ${divisionCode}).`, {
        cause: error,
      });
    }
  }

  throw new Error(`Failed to fetch deals from all sources (division ${divisionCode}).`);
}
