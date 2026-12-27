import { registerEffectAppTool } from "../utils/effect-mcp.js";
import type { McpRegistration } from "../utils/effect-mcp.js";
import { Schema, Effect } from "effect";

import type { QfcDealsApiResponse } from "../services/weekly-deals/schema.js";
import type { DealsPage } from "../services/weekly-deals/paging.js";
import type { WeeklyDealsLoader } from "../services/weekly-deals/service.js";

import { appResult } from "../app-results.js";
import {
  formatWeeklyDealAppWarnings,
  formatWeeklyDealWarnings,
} from "../services/weekly-deals/format.js";
import { selectDeals } from "../services/weekly-deals/paging.js";
import { DEAL_CATEGORIES } from "../utils/deal-category.js";
import { formatWeeklyDealsMarkdown, RETAILER_TEXT_NOTICE } from "../utils/format-response.js";
import { offsetSchema, pageNote } from "../utils/paging.js";
import { APP_VIEW_URI } from "../utils/view-resource.js";
import { storeIdSchema } from "../domain/shopping-schemas.js";
import { wholeNumber } from "./schemas.js";

const getWeeklyDealsInputSchema = Schema.Struct({
  storeId: Schema.optional(storeIdSchema).pipe(
    Schema.annotateEncoded({
      description: "8-character storeId from search_stores. Uses your preferred store if omitted.",
    }),
  ),
  category: Schema.optional(Schema.Literals(DEAL_CATEGORIES)).pipe(
    Schema.annotateEncoded({ description: "Only deals in this department" }),
  ),
  limit: wholeNumber(50)
    .pipe(Schema.withDecodingDefaultType(Effect.sync(() => 15)))
    .pipe(Schema.annotateEncoded({ description: "Number of deals per page (1-50)" })),
  offset: offsetSchema("Deals to skip; pass the nextOffset from the previous page"),
});

export type WeeklyDealsToolDependencies = {
  loadWeeklyDeals: WeeklyDealsLoader;
};

export function registerWeeklyDealsTools(
  server: McpRegistration,
  { loadWeeklyDeals }: WeeklyDealsToolDependencies,
): void {
  registerEffectAppTool(
    server,
    "get_weekly_deals",
    {
      title: "Get Weekly Deals",
      description:
        "Fetches this week's QFC/Kroger ad: deal titles, prices, and savings, food first. Use this when the user wants to know what's on sale or wants to plan meals around current discounts. Pass category for one department; pass nextOffset as offset to read on through the whole ad.",
      _meta: { ui: { resourceUri: APP_VIEW_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: getWeeklyDealsInputSchema,
    },
    ({ storeId, category, limit, offset }, requestContext) =>
      Effect.gen(function* () {
        const page = { limit, offset, category };

        const { data, cacheState } = yield* loadWeeklyDeals({
          storeId,
          page,
          signal: requestContext.signal,
        });

        return formatWeeklyDealsToolResponse(data, cacheState, page);
      }),
  );
}

export function formatWeeklyDealsToolResponse(
  result: QfcDealsApiResponse,
  cacheState: "miss" | "fresh" | "stale",
  page: DealsPage = { limit: 50, offset: 0 },
) {
  const validFrom =
    result.printCircular?.eventStartDate ??
    result.shoppableCircular?.eventStartDate ??
    result.deals.find((d) => d.validFrom)?.validFrom;

  const validTill =
    result.printCircular?.eventEndDate ??
    result.shoppableCircular?.eventEndDate ??
    result.deals.find((d) => d.validTill)?.validTill;

  const selected = selectDeals(result, page);

  const deals = selected.deals.map((deal) => ({
    title: deal.title,
    details: deal.details,
    price: deal.price,
    savings: deal.savings,
    validFrom: deal.validFrom,
    validTill: deal.validTill,
    category: deal.category,
  }));

  return {
    content: [
      {
        type: "text" as const,
        text: [
          ...(deals.length > 0 ? [RETAILER_TEXT_NOTICE] : []),
          formatWeeklyDealsMarkdown(
            deals,
            validFrom,
            validTill,
            formatWeeklyDealWarnings(result.warnings),
          ),
          ...pageNote(
            {
              rows: deals,
              offset: page.offset,
              total: selected.total,
              nextOffset: selected.nextOffset,
            },
            "deals",
            "nextOffset",
          ),
        ].join("\n"),
      },
    ],
    ...appResult("get_weekly_deals", {
      deals,
      total: selected.total,
      category: page.category,
      nextOffset: selected.nextOffset,
      validFrom,
      validTill,
      cache: { state: cacheState },
      warnings: formatWeeklyDealAppWarnings(result.warnings),
      storeId: result.locationId,
      adId: result.sourceMode === "print_fallback" ? result.printCircular?.eventId : undefined,
    }),
  };
}
