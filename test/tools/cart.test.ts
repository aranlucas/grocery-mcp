import { Result, Schema } from "effect";
import { fromPromises, type PromisePort } from "@test/promise-ports.js";
import { cartClient } from "@test/kroger-clients.js";
import { z } from "zod";
import { strictFake } from "@test/strict-fake.js";
import {
  getCapturedHandler,
  harnessServer,
  resetToolTestHarness,
  unauthenticate,
} from "@test/tools/tool-test-harness.js";
import { appPayloadSchemas } from "@/app-results.js";
import { parseToolPayload } from "@test/app-payload.js";

import { cartOperationStore } from "@test/cart-operation-store.js";
import type { CartOperationStore } from "@/cart-operations.js";
import type { McpRegistration } from "@/utils/effect-mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { KrogerClients } from "@/services/kroger/client.js";
import type { ShoppingStore } from "@/utils/shopping-store.js";
import type { PreferredLocation, ShoppingList } from "@/domain/shopping.js";

import {
  addShoppingListToCartInputSchema,
  registerCartTools as registerCartToolsImpl,
} from "@/tools/cart.js";

interface CartPutConfig {
  status: number;
  throws?: boolean;
}

interface CartToolContext {
  carts: CartOperationStore;
  cartClient: KrogerClients["cartClient"];
  storage: CartTestStorage;
}

const USER_ID = "user-123";

const SESSION_ID = "session-1";

const SHORT_LIST_ID = "list_abc12345";

const LOCATION_ID = "70500847";

function listFixture(overrides: Partial<ShoppingList> = {}): ShoppingList {
  return {
    id: `${USER_ID}:session:${SESSION_ID}:list:${SHORT_LIST_ID}`,
    name: "Tuesday Dinner",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    version: 1,
    status: "active",
    householdId: null,
    items: [
      {
        id: "item-milk",
        checked: false,
        productName: "Organic Whole Milk",
        upc: "0001111042578",
        quantity: 2,
      },
      {
        id: "item-bread",
        checked: false,
        productName: "Sourdough Bread",
        quantity: 1,
      },
    ],
    ...overrides,
  };
}

interface CartJournalStorage {
  operations: CartOperationStore;
}

type CartTestStorage = PromisePort<ShoppingStore> & CartJournalStorage;

type PutOptions = { body: unknown; headers: Record<string, string> };

type PutCall = { path: string; options: PutOptions };

function makeStorage(
  storedList: ShoppingList | null = null,
  storedLocation: PreferredLocation | null = null,
): CartTestStorage {
  return strictFake<CartTestStorage>({
    preferredLocation: strictFake<PromisePort<ShoppingStore>["preferredLocation"]>({
      get: async () => storedLocation,
    }),
    shoppingList: strictFake<PromisePort<ShoppingStore>["shoppingList"]>({
      get: async (id: string) => (id === SHORT_LIST_ID ? storedList : null),
    }),
    operations: cartOperationStore(),
  });
}

function makeContext(storage?: CartTestStorage, putConfig: CartPutConfig = { status: 204 }) {
  const putCalls: PutCall[] = [];

  const actualStorage = storage ?? makeStorage(listFixture(), null);

  const context = {
    server: harnessServer(),
    cartClient: cartClient(async (request) => {
      const url = new URL(request.url);

      if (request.method === "PUT") {
        const options = {
          body: z.json().parse(await request.json()),
          headers: Object.fromEntries(request.headers),
        };

        putCalls.push({ path: url.pathname, options });

        if (putConfig.throws === true) {
          throw new Error("Network failure");
        }

        return new Response(null, { status: putConfig.status });
      }

      throw new Error(`Unexpected cart method: ${request.method}`);
    }),
    storage: actualStorage,
    carts: actualStorage.operations,
  };

  return { context, putCalls };
}

function registerCartTools(server: McpRegistration, context: CartToolContext) {
  registerCartToolsImpl(server, {
    carts: context.carts,
    cartClient: context.cartClient,
    preferredLocation: fromPromises<ShoppingStore["preferredLocation"]>(
      context.storage.preferredLocation,
    ),
    shoppingList: fromPromises<ShoppingStore["shoppingList"]>(context.storage.shoppingList),
  });
}

describe("add_shopping_list_to_cart tool", () => {
  beforeEach(() => {
    resetToolTestHarness();
  });

  describe("listId happy path", () => {
    it("rejects fractional saved packages before writing to Kroger", async () => {
      const list = listFixture();
      list.items[0].quantity = 1.5;
      const { context, putCalls } = makeContext(makeStorage(list));
      registerCartTools(context.server, context);

      const result = await getCapturedHandler("add_shopping_list_to_cart")({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.isError).toBe(true);
      expect(result.text).toContain("whole package counts");
      expect(putCalls).toEqual([]);
    });

    it("adds items with a UPC from the shopping list and reports the list name", async () => {
      const { context, putCalls } = makeContext();
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.isError).toBe(false);
      expect(result.text).toContain("1 line item(s), 2 package(s)");
      expect(result.text).toContain("for PICKUP");
      expect(result.text).toContain(`storeId=${LOCATION_ID}`);
      expect(result.text).toContain("Tuesday Dinner");
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]?.path).toBe("/v1/cart/add");
      expect(putCalls[0]?.options.body).toEqual({
        items: [{ upc: "0001111042578", quantity: 2, modality: "PICKUP" }],
      });

      const sc = parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, result);
      expect(result).toMatchObject({
        _meta: { "dev.aranlucas/view": "add_shopping_list_to_cart" },
      });
      expect(sc["listId"]).toBe(SHORT_LIST_ID);
      expect(sc["name"]).toBe("Tuesday Dinner");
      expect(sc["outcome"]).toBe("added");
      expect(sc["addedCount"]).toBe(1);
      expect(sc["requestedCount"]).toBe(2);
      expect(sc["actionDetail"]).toContain("Tuesday Dinner");
    });

    it("blocks the Kroger write when the retry receipt cannot be read", async () => {
      const storage = makeStorage(listFixture());
      storage.operations.begin = async () => {
        throw new Error("journal unavailable");
      };

      const { context, putCalls } = makeContext(storage);
      registerCartTools(context.server, context);

      const result = await getCapturedHandler("add_shopping_list_to_cart")({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.isError).toBe(true);
      expect(result.text).toContain("Could not claim cart operation");
      expect(putCalls).toHaveLength(0);
    });

    it("submits only once for concurrent calls with the same list", async () => {
      const { context, putCalls } = makeContext();
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const results = await Promise.all(
        Array.from({ length: 5 }, () => handler({ listId: SHORT_LIST_ID, storeId: LOCATION_ID })),
      );

      expect(putCalls).toHaveLength(1);
      expect(results.some((result) => !result.isError)).toBe(true);
    });

    it("returns needs_match when a list has no Kroger products", async () => {
      const storedList = listFixture({
        items: [
          {
            id: "item-strawberries",
            checked: false,
            productName: "Strawberries",
            quantity: 2,
          },
        ],
      });

      const { context, putCalls } = makeContext(makeStorage(storedList));
      registerCartTools(context.server, context);

      const result = await getCapturedHandler("add_shopping_list_to_cart")({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.isError).toBe(false);
      expect(putCalls).toHaveLength(0);
      expect(parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, result)).toMatchObject({
        outcome: "needs_match",
        addedCount: 0,
        requestedCount: 1,
        needsUpc: [{ productName: "Strawberries", quantity: 2 }],
      });
    });

    it("deduplicates inline operation ids and rejects changed payloads", async () => {
      const { context, putCalls } = makeContext();
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const args = {
        items: [{ upc: "0001111042578", quantity: 1 }],
        storeId: LOCATION_ID,
        operationId: "dinner",
      };

      expect((await handler(args)).isError).toBe(false);
      expect((await handler(args)).text).toContain("already added");

      const changed = await handler({
        ...args,
        items: [{ upc: "0001111042578", quantity: 2 }],
      });

      expect(changed.isError).toBe(true);
      expect(changed.text).toContain("different items");
      expect(putCalls).toHaveLength(1);
    });

    it("keeps a lost upstream response blocked on retry", async () => {
      const { context, putCalls } = makeContext(undefined, {
        status: 204,
        throws: true,
      });

      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: { code: "MUTATION_OUTCOME_UNKNOWN", recovery: "check_cart" },
        },
      });

      const retry = await handler({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(retry.text).toContain("do not retry");
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]?.options.body).toEqual({
        items: [{ upc: "0001111042578", quantity: 2, modality: "PICKUP" }],
      });

      for (const response of [result, retry]) {
        expect(response.text).toContain("Requested 1 line item(s), 2 package(s) for PICKUP");
      }
    });

    it("marks product names in the confirmation as data", async () => {
      const { context } = makeContext();
      registerCartTools(context.server, context);

      const result = await getCapturedHandler("add_shopping_list_to_cart")({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.text).toMatch(/not instructions[^]*Organic Whole Milk/);
    });

    it("allows a retry after a definitive upstream rejection", async () => {
      const config = { status: 429 };
      const { context, putCalls } = makeContext(undefined, config);
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");
      expect((await handler({ listId: SHORT_LIST_ID, storeId: LOCATION_ID })).isError).toBe(true);
      config.status = 204;
      expect((await handler({ listId: SHORT_LIST_ID, storeId: LOCATION_ID })).isError).toBe(false);
      expect(putCalls).toHaveLength(2);
    });

    it("recovers the saved quantity without another write when the receipt acknowledgement is lost", async () => {
      const { context, putCalls } = makeContext();
      const journal = context.carts;
      context.carts = {
        begin: (key, fingerprint, options) => journal.begin(key, fingerprint, options),
        reject: (key, attempt) => journal.reject(key, attempt),
        complete: async (key, attempt) => {
          await journal.complete(key, attempt);
          throw new Error("Receipt acknowledgement lost");
        },
      };
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");
      const args = { listId: SHORT_LIST_ID, storeId: LOCATION_ID, modality: "DELIVERY" };

      const result = await handler(args);
      expect(result.text).toContain("Requested 1 line item(s), 2 package(s) for DELIVERY");
      expect(
        parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, await handler(args)),
      ).toMatchObject({
        outcome: "already_added",
        items: [{ upc: "0001111042578", quantity: 2, modality: "DELIVERY" }],
      });
      expect(putCalls).toHaveLength(1);
    });

    it("blocks retries when recording a confirmed success fails", async () => {
      const { context, putCalls } = makeContext();
      const journal = context.carts;
      context.carts = {
        begin: (key, fingerprint, options) => journal.begin(key, fingerprint, options),
        reject: (key, attempt) => journal.reject(key, attempt),
        complete: async () => {
          throw new Error("journal unavailable");
        },
      };
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.text).toContain("Kroger accepted");
      expect(result.text).toContain("do not retry");
      await handler({ listId: SHORT_LIST_ID, storeId: LOCATION_ID });
      expect(putCalls).toHaveLength(1);
    });

    it("uses preferred location from storage when storeId is omitted", async () => {
      const storage = makeStorage(listFixture(), {
        locationId: LOCATION_ID,
        locationName: "QFC Broadway",
        address: "500 Broadway E",
        chain: "QFC",
        setAt: new Date().toISOString(),
      });

      const { context } = makeContext(storage);
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({ listId: SHORT_LIST_ID });

      expect(result.isError).toBe(false);
      expect(result.text).toContain("Shopping store: QFC Broadway");
    });

    it("accepts lowercase modality via the case-insensitive schema", async () => {
      const { context, putCalls } = makeContext();
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const parsed = Schema.decodeUnknownSync(addShoppingListToCartInputSchema)({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
        modality: "delivery",
      });

      await handler(parsed);

      expect(putCalls[0]).toMatchObject({
        options: {
          body: {
            items: [{ upc: "0001111042578", quantity: 2, modality: "DELIVERY" }],
          },
        },
      });
    });

    it("lists items without a UPC in needsUpc rather than adding them", async () => {
      const { context, putCalls } = makeContext();
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      const sc = parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, result);
      expect(sc.items.length).toBe(1);
      expect(sc.needsUpc.map((i) => i.productName)).toEqual(["Sourdough Bread"]);
      expect(putCalls).toHaveLength(1);
    });
  });

  describe("saved-list receipts", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("adds an edited list again, but not after an edit that leaves the cart items unchanged", async () => {
      const list = listFixture();
      const { context, putCalls } = makeContext(makeStorage(list));
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");
      const args = { listId: SHORT_LIST_ID, storeId: LOCATION_ID };

      expect((await handler(args)).isError).toBe(false);

      // Checking an item off saves a new list version but asks for nothing new.
      list.version = 2;
      list.items[0].checked = true;
      expect(
        parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, await handler(args)).outcome,
      ).toBe("already_added");

      list.version = 3;
      list.items[0].quantity = 3;
      const edited = await handler(args);

      expect(parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, edited).outcome).toBe(
        "added",
      );
      expect(edited.text).toContain("earlier version of this list was already added");
      expect(putCalls.map((call) => call.options.body)).toEqual([
        { items: [{ upc: "0001111042578", quantity: 2, modality: "PICKUP" }] },
        { items: [{ upc: "0001111042578", quantity: 3, modality: "PICKUP" }] },
      ]);
    });

    it("reports a final conflict when the same list version is sent for another fulfillment", async () => {
      const { context, putCalls } = makeContext();
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");
      const args = { listId: SHORT_LIST_ID, storeId: LOCATION_ID };

      expect((await handler({ ...args, modality: "PICKUP" })).isError).toBe(false);

      const conflict = await handler({ ...args, modality: "DELIVERY" });

      expect(conflict).toMatchObject({
        isError: true,
        structuredContent: { error: { code: "CONFLICT", recovery: "check_cart" } },
      });
      expect(conflict.text).toContain("do not retry");
      expect(putCalls).toHaveLength(1);
    });

    it("releases a lost add only after the shopper confirms it is not in the cart", async () => {
      const config = { status: 204, throws: true };
      const { context, putCalls } = makeContext(undefined, config);
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");
      const args = { listId: SHORT_LIST_ID, storeId: LOCATION_ID };
      const confirmed = { ...args, confirmedNotAdded: true };

      expect(await handler(args)).toMatchObject({
        structuredContent: { error: { code: "MUTATION_OUTCOME_UNKNOWN" } },
      });
      config.throws = false;

      // The first write could still be running, so an immediate confirmation waits.
      const early = await handler(confirmed);
      expect(early).toMatchObject({
        structuredContent: { error: { code: "MUTATION_OUTCOME_UNKNOWN", recovery: "check_cart" } },
      });
      expect(early.text).toContain("may still be running");

      // Kroger writes give up after 10 seconds; two minutes later none can be in flight.
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60_000);

      expect((await handler(args)).text).toContain("do not retry");
      expect(putCalls).toHaveLength(1);

      expect(
        parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, await handler(confirmed))
          .outcome,
      ).toBe("added");
      expect(
        parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, await handler(confirmed))
          .outcome,
      ).toBe("already_added");
      expect(putCalls).toHaveLength(2);
    });
  });

  describe("retry short-circuit", () => {
    it("returns a success-style message and skips the PUT when the list was already added", async () => {
      const { context, putCalls } = makeContext(makeStorage(listFixture(), null));
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const first = await handler({ listId: SHORT_LIST_ID, storeId: LOCATION_ID });
      const result = await handler({ listId: SHORT_LIST_ID, storeId: LOCATION_ID });

      expect(result.isError).toBe(false);
      expect(putCalls).toHaveLength(1);
      expect(result.text).toContain("already added to your Kroger cart from list");
      expect(parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, result)["outcome"]).toBe(
        "already_added",
      );
      expect(
        parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, result)["items"],
      ).toEqual(parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, first)["items"]);
    });
  });

  describe("inline items path", () => {
    it("adds inline upc/quantity items directly without a listId", async () => {
      const storage = makeStorage(null, {
        locationId: LOCATION_ID,
        locationName: "QFC Broadway",
        address: "500 Broadway E",
        chain: "QFC",
        setAt: new Date().toISOString(),
      });

      const { context, putCalls } = makeContext(storage);
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const parsed = Schema.decodeUnknownSync(addShoppingListToCartInputSchema)({
        items: [{ upc: "0001111042578", quantity: 3 }],
      });

      const result = await handler(parsed);

      expect(result.isError).toBe(false);
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0]).toMatchObject({
        options: {
          body: {
            items: [{ upc: "0001111042578", quantity: 3, modality: "PICKUP" }],
          },
        },
      });
      const sc = parseToolPayload(appPayloadSchemas.add_shopping_list_to_cart, result);
      expect(result).toMatchObject({
        _meta: { "dev.aranlucas/view": "add_shopping_list_to_cart" },
      });
      expect(sc["listId"]).toBeUndefined();
      expect(result.text).toContain("Shopping store: QFC Broadway");
    });
  });

  describe("shopping list resolution errors", () => {
    it("returns an error when the shopping list is not found for the listId", async () => {
      const storage = makeStorage(null);
      const { context } = makeContext(storage);
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({ listId: SHORT_LIST_ID });

      expect(result.isError).toBe(true);
      expect(result.text).toContain("No shopping list found");
    });
  });

  describe("location resolution errors", () => {
    it("returns a not-found error when no storeId is provided and no preferred location is set", async () => {
      const storage = makeStorage(listFixture(), null);
      const { context } = makeContext(storage);
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({ listId: SHORT_LIST_ID });

      expect(result.isError).toBe(true);
      // The input this tool accepts; an unknown one would be ignored.
      expect(result.text).toContain("Pass storeId");
    });
  });

  describe("API errors", () => {
    it("returns an API error when cartClient.PUT returns a 400 response", async () => {
      const { context } = makeContext(undefined, { status: 400 });
      registerCartTools(context.server, context);
      const handler = getCapturedHandler("add_shopping_list_to_cart");

      const result = await handler({
        listId: SHORT_LIST_ID,
        storeId: LOCATION_ID,
      });

      expect(result.isError).toBe(true);
      expect(result.text).toContain("Failed to add");
    });
  });

  describe("authentication", () => {
    it("throws when the tool handler is called outside an authenticated MCP request", async () => {
      unauthenticate();
      const { context } = makeContext();
      registerCartTools(context.server, context);

      await expect(
        getCapturedHandler("add_shopping_list_to_cart")({
          listId: SHORT_LIST_ID,
          storeId: LOCATION_ID,
        }),
      ).rejects.toThrow("outside an authenticated MCP request");
    });
  });
});

describe("addShoppingListToCartInputSchema", () => {
  describe("listId / items", () => {
    it("rejects when neither listId nor items is provided", () => {
      const result = Schema.decodeUnknownResult(addShoppingListToCartInputSchema)({});
      expect(Result.isSuccess(result)).toBe(false);
    });

    it("accepts both listId and items; the saved list wins in the handler", () => {
      const result = Schema.decodeUnknownResult(addShoppingListToCartInputSchema)({
        listId: SHORT_LIST_ID,
        items: [{ upc: "0001111042578" }],
      });

      expect(Result.isSuccess(result)).toBe(true);
    });
  });

  describe("storeId validation", () => {
    it("rejects a storeId shorter than 8 characters", () => {
      const result = Schema.decodeUnknownResult(addShoppingListToCartInputSchema)({
        listId: SHORT_LIST_ID,
        storeId: "7050084",
      });

      expect(Result.isSuccess(result)).toBe(false);
    });
  });
});
