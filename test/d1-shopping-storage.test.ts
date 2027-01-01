import { beforeAll, describe, expect, it } from "vitest";

import { createD1ShoppingStore } from "@/utils/d1-shopping-storage.js";
import { ensureShoppingSchema, openTestShoppingDatabase } from "@test/d1-schema.js";
import { inventoryChanges } from "@test/inventory-changes.js";
import type { InventoryChanges } from "@/utils/shopping-store.js";
import { toPromises } from "@test/promise-ports.js";

beforeAll(ensureShoppingSchema);

function listItems(from: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    productName: `Item ${from + index}`,
    quantity: 1,
  }));
}

async function shopper() {
  return toPromises(createD1ShoppingStore(await openTestShoppingDatabase(), crypto.randomUUID()));
}

describe("D1 shopping storage", () => {
  it("stores preferred location, pantry, and equipment for one shopper", async () => {
    const user = await shopper();
    const other = await shopper();
    const now = "2026-09-23T00:00:00.000Z";

    const location = {
      locationId: "70500847",
      locationName: "QFC",
      address: "123 Main St",
      chain: "QFC",
      setAt: now,
    };

    await user.preferredLocation.set(location);
    await user.updateInventory(
      inventoryChanges({
        addPantry: [{ productName: "Eggs", quantity: 6, addedAt: now }],
        addEquipment: [{ equipmentName: "Skillet", addedAt: now }],
      }),
    );
    await user.updateInventory(
      inventoryChanges({ addPantry: [{ productName: "eggs", quantity: 2, addedAt: now }] }),
    );

    expect(await user.preferredLocation.get()).toEqual(location);
    expect(await user.pantry.getAll()).toMatchObject([{ quantity: 8 }]);
    expect(await user.equipment.getAll()).toHaveLength(1);
    expect(await other.preferredLocation.get()).toBeNull();
    expect(await other.pantry.getAll()).toEqual([]);
    expect(await other.equipment.getAll()).toEqual([]);

    await user.updateInventory(
      inventoryChanges({ consumePantry: [{ name: "eggs" }], removeEquipment: ["SKILLET"] }),
    );
    expect(await user.pantry.getAll()).toEqual([]);
    expect(await user.equipment.getAll()).toEqual([]);
  });

  it("consumes duplicate and concurrent quantities without losing writes", async () => {
    const user = await shopper();
    const other = await shopper();
    const eggs = { productName: "Eggs", quantity: 12, addedAt: "2026-11-06" };

    const consume = async (...consumePantry: InventoryChanges["consumePantry"]) =>
      (await user.updateInventory(inventoryChanges({ consumePantry }))).pantry;

    await user.updateInventory(inventoryChanges({ addPantry: [eggs] }));
    await other.updateInventory(inventoryChanges({ addPantry: [eggs] }));
    expect(
      await consume({ name: "Eggs", quantity: 2 }, { name: "eggs", quantity: 3 }),
    ).toMatchObject([{ quantity: 7 }]);
    await Promise.all([
      consume({ name: "EGGS", quantity: 2 }),
      consume({ name: "eggs", quantity: 3 }),
      user.updateInventory(inventoryChanges({ addPantry: [{ ...eggs, quantity: 1 }] })),
    ]);
    expect(await user.pantry.getAll()).toMatchObject([{ quantity: 3 }]);
    expect(await consume({ name: "Eggs", quantity: 4 })).toEqual([]);
    expect(await other.pantry.getAll()).toMatchObject([{ quantity: 12 }]);
  });

  it("keeps fractional pantry amounts exact as they are bought and used up", async () => {
    const user = await shopper();
    const flour = { productName: "Flour", addedAt: "2026-11-06" };
    const use = inventoryChanges({ consumePantry: [{ name: "Flour", quantity: 1.2 }] });

    await user.updateInventory(inventoryChanges({ addPantry: [{ ...flour, quantity: 1.1 }] }));

    const bought = await user.updateInventory(
      inventoryChanges({ addPantry: [{ ...flour, quantity: 2.5 }] }),
    );

    expect(bought.pantry).toMatchObject([{ quantity: 3.6 }]);
    expect((await user.updateInventory(use)).pantry).toMatchObject([{ quantity: 2.4 }]);
    expect((await user.updateInventory(use)).pantry).toMatchObject([{ quantity: 1.2 }]);
    expect((await user.updateInventory(use)).pantry).toEqual([]);
  });

  it("merges duplicate pantry names within one batched write", async () => {
    const user = await shopper();
    const now = "2026-09-23T00:00:00.000Z";

    const { pantry: stored } = await user.updateInventory(
      inventoryChanges({
        addPantry: [
          { productName: "Milk", quantity: 1, addedAt: now },
          { productName: "MILK", quantity: 2, addedAt: now },
          { productName: "Bread", quantity: 1, addedAt: now },
        ],
      }),
    );

    expect(stored).toHaveLength(2);
    expect(stored.find((item) => item.productName === "Milk")).toMatchObject({
      quantity: 3,
    });

    const { pantry: left } = await user.updateInventory(
      inventoryChanges({ consumePantry: [{ name: "milk" }, { name: "bread" }] }),
    );

    expect(left).toEqual([]);
  });

  it("rolls back pantry changes when equipment fails in the same inventory update", async () => {
    const user = await shopper();
    const milk = { productName: "Milk", quantity: 2, addedAt: "2026-11-17" };
    await user.updateInventory(inventoryChanges({ addPantry: [milk] }));
    await expect(
      user.updateInventory(
        inventoryChanges({
          addPantry: [milk],
          // @ts-expect-error Force a D1 NOT NULL violation after the pantry write.
          addEquipment: [{ equipmentName: "Pan", addedAt: null }],
        }),
      ),
    ).rejects.toThrow(/NOT NULL/i);
    expect(await user.pantry.getAll()).toEqual([milk]);
    expect(await user.equipment.getAll()).toEqual([]);
  });

  it("writes nothing when any statement in a pantry batch fails", async () => {
    const user = await shopper();
    const now = "2026-09-23T00:00:00.000Z";

    await expect(
      user.updateInventory(
        inventoryChanges({
          addPantry: [
            { productName: "Rice", quantity: 1, addedAt: now },
            // NOT NULL violation fails the whole batch.
            {
              productName: "Beans",
              // @ts-expect-error Deliberately violate the SQL NOT NULL contract to verify whole-batch rollback.
              quantity: null,
              addedAt: now,
            },
          ],
        }),
      ),
    ).rejects.toThrow(/NOT NULL/i);
    expect(await user.pantry.getAll()).toEqual([]);
  });

  it("requires a whole quantity when matching an existing fractional ingredient", async () => {
    const user = await shopper();

    const list = await user.shoppingList.create({
      name: "Dinner",
      items: [{ productName: "Milk", quantity: 0.5 }],
    });

    const item = list.items[0];
    await expect(
      user.shoppingList.edit(list.id, { change: [{ itemId: item.id, upc: "0000000000123" }] }),
    ).rejects.toThrow(/whole package count/);
    expect((await user.shoppingList.get(list.id))?.items).toEqual([item]);

    const retried = await user.shoppingList.edit(list.id, {
      change: [{ itemId: item.id, upc: "0000000000123", quantity: 1 }],
    });

    expect(retried.changed[0]).toMatchObject({ id: item.id, quantity: 1 });
  });

  it("edits lists and keeps list IDs inaccessible to another shopper", async () => {
    const user = await shopper();
    const other = await shopper();

    const created = await user.shoppingList.create({
      name: "Dinner",
      items: [{ productName: "Tomatoes", quantity: 2 }],
    });

    expect(created.items[0]).toMatchObject({ checked: false, quantity: 2 });
    expect(await other.shoppingList.get(created.id)).toBeNull();
    await expect(
      other.shoppingList.edit(created.id, { add: [{ productName: "Onions", quantity: 1 }] }),
    ).rejects.toThrow(`No shopping list ${created.id}`);

    const {
      added: [added],
    } = await user.shoppingList.edit(created.id, { add: [{ productName: "Onions", quantity: 1 }] });

    const edited = await user.shoppingList.edit(created.id, {
      change: [{ itemId: added.id, quantity: 3, checked: true }],
    });

    expect(edited.changed[0]).toMatchObject({ quantity: 3, checked: true });
    expect((await user.shoppingList.get(created.id))?.items).toHaveLength(2);
    expect(await user.shoppingList.list()).toMatchObject([{ id: created.id, itemCount: 2 }]);
    await user.shoppingList.edit(created.id, { remove: [added.id] });
    expect((await user.shoppingList.get(created.id))?.items).toHaveLength(1);
    expect(await other.shoppingList.list()).toEqual([]);
  });

  it("deletes only the owning shopper's list", async () => {
    const user = await shopper();
    const other = await shopper();
    const keep = await user.shoppingList.create({ name: "Brunch", items: listItems(0, 1) });
    const doomed = await user.shoppingList.create({ name: "Dinner", items: listItems(0, 2) });

    expect(await other.shoppingList.delete(doomed.id)).toBeNull();
    expect(await user.shoppingList.get(doomed.id)).not.toBeNull();

    expect(await user.shoppingList.delete(doomed.id)).toEqual({ id: doomed.id, name: "Dinner" });
    expect(await user.shoppingList.get(doomed.id)).toBeNull();
    expect(await user.shoppingList.list()).toMatchObject([{ id: keep.id }]);
    expect(await user.shoppingList.delete(doomed.id)).toBeNull();
  });

  it("caps a stored list at 300 items", async () => {
    const user = await shopper();

    const list = await user.shoppingList.create({
      name: "Big shop",
      items: [{ productName: "Item 0", quantity: 1 }],
    });

    await user.shoppingList.edit(list.id, { add: listItems(1, 299) });
    await expect(user.shoppingList.edit(list.id, { add: listItems(300, 1) })).rejects.toThrow(
      "at most 300 items",
    );
    expect((await user.shoppingList.get(list.id))?.items).toHaveLength(300);
  });

  it("persists order history by shopper", async () => {
    const user = await shopper();
    const other = await shopper();

    const order = {
      orderId: crypto.randomUUID(),
      items: [{ productName: "Milk", quantity: 1, upc: "0001111042578" }],
      totalItems: 1,
      placedAt: "2026-09-23T00:00:00.000Z",
    };

    expect(await user.orderHistory.add(order)).toEqual({ record: order, created: true });
    expect(await user.orderHistory.add({ ...order, totalItems: 9 })).toEqual({
      record: order,
      created: false,
    });
    expect(await user.orderHistory.getRecent()).toEqual([order]);
    expect(await other.orderHistory.getRecent(50)).toEqual([]);
  });
});
