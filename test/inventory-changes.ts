import type { InventoryChanges } from "@/utils/shopping-store.js";

/** An `updateInventory` input that makes only the given changes. */
export function inventoryChanges(changes: Partial<InventoryChanges>): InventoryChanges {
  return {
    addPantry: [],
    setPantry: [],
    consumePantry: [],
    addEquipment: [],
    removeEquipment: [],
    ...changes,
  };
}
