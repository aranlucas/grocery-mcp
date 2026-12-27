import {
  type ShoppingAppClient,
  type AppData,
  type KitchenEquipmentContent,
  type KitchenEquipmentItemData,
  callForOptionalView,
} from "../../shared/types.js";

import { useCallback } from "react";

import { useRowAction } from "../../shared/hooks.js";

import { Badge } from "../../shared/ui/badge";

import { ActionButton, PartialListNote, SectionHeader } from "../../shared/components.js";
import { EmptyState } from "../../shared/status.js";
import { EquipmentGlyph, RemoveIcon } from "../../shared/glyphs.js";

type EquipmentItemProps = {
  item: KitchenEquipmentItemData;
  canCallTools: boolean;
  onRemove: (name: string) => Promise<void>;
};

type KitchenEquipmentViewProps = {
  data: KitchenEquipmentContent;
  setData: (data: AppData | null) => void;
  app: ShoppingAppClient | null;
  canCallTools: boolean;
};

const REMOVE_ICON = <RemoveIcon />;

const EMPTY_EQUIPMENT_ICON = <EquipmentGlyph className="size-5" />;

function KitchenEquipmentRow({ item, canCallTools, onRemove }: EquipmentItemProps) {
  const removeItem = useCallback(
    () => onRemove(item.equipmentName),
    [item.equipmentName, onRemove],
  );

  const [removeState, handleRemove] = useRowAction(removeItem, "done");

  return (
    <div
      className={`flex items-center gap-2.5 py-2.5 transition-opacity duration-150 ${removeState !== "idle" ? "opacity-40" : ""}`}
    >
      <div className="flex size-6 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-400">
        <EquipmentGlyph className="size-3.5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-gray-900">{item.equipmentName}</div>
        {item.category && (
          <div className="mbs-0.5">
            <Badge variant="secondary" tone="muted">
              {item.category}
            </Badge>
          </div>
        )}
      </div>
      <ActionButton
        state={removeState}
        onClick={handleRemove}
        disabled={!canCallTools}
        idleLabel="Remove"
        loadingLabel="Removing"
        doneLabel="Removed"
        failLabel="Remove failed"
        labelContext={item.equipmentName}
        iconOnly
        variant="secondary"
        icon={REMOVE_ICON}
      />
    </div>
  );
}

export function KitchenEquipmentView({
  data,
  setData,
  app,
  canCallTools,
}: KitchenEquipmentViewProps) {
  const { items, actionDetail, total = items.length } = data;

  const handleRemove = useCallback(
    async (name: string) => {
      const updated = await callForOptionalView(
        app,
        { name: "update_inventory", arguments: { equipment: { remove: [name] } } },
        "Failed to remove equipment",
      );

      if (updated) {
        setData(updated);
      }
    },
    [app, setData],
  );

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
        <h1 className="mbe-1 text-sm font-semibold tracking-tight text-gray-900">
          Kitchen Equipment
        </h1>
        <EmptyState
          icon={EMPTY_EQUIPMENT_ICON}
          message="No kitchen equipment saved"
          description="Add tools and appliances to improve meal suggestions."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
      <SectionHeader
        title="Kitchen Equipment"
        countLabel={`${total > items.length ? `${items.length} of ${total}` : items.length} items`}
        subtitle={actionDetail}
      />
      <div className="divide-y divide-border">
        {items.map((item) => (
          <KitchenEquipmentRow
            key={item.equipmentName}
            item={item}
            canCallTools={canCallTools}
            onRemove={handleRemove}
          />
        ))}
      </div>
      {total > items.length && <PartialListNote />}
    </div>
  );
}
