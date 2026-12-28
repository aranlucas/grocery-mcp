import {
  type ShoppingAppClient,
  type AppData,
  type PantryItemData,
  type PantryListContent,
  callForOptionalView,
  sendUserMessage,
} from "../../shared/types.js";

import { useCallback, useEffect, useMemo } from "react";

import { useResettableState, useRowAction } from "../../shared/hooks.js";

import { watchPantryExpiry } from "../pantry-expiry.js";

import { Badge } from "../../shared/ui/badge";
import { ActionButton, PartialListNote, SectionHeader } from "../../shared/components.js";
import { EmptyState } from "../../shared/status.js";
import {
  classifyExpiry,
  isDateOnly,
  type ExpiryClassification,
} from "../../../src/services/expiry.js";
import { PantryGlyph, RemoveIcon } from "../../shared/glyphs.js";

type ExpiryBadgeProps = { expiresAt: string | undefined; expiry: ExpiryClassification };

type PantryItemProps = {
  item: PantryItemData;
  canCallTools: boolean;
  onRemove: (name: string) => Promise<void>;
  onUse: (name: string) => Promise<void>;
  expiry: ExpiryClassification;
};

type PantryViewProps = {
  data: PantryListContent;
  setData: (data: AppData | null) => void;
  app: ShoppingAppClient | null;
  canCallTools: boolean;
};

const REMOVE_ICON = <RemoveIcon />;

const EMPTY_PANTRY_ICON = <PantryGlyph className="size-5" />;

function ExpiryBadge({ expiresAt, expiry }: ExpiryBadgeProps) {
  if (expiry.status === "none" || expiry.status === "invalid") {
    return null;
  }

  if (expiry.status === "expired") {
    return (
      <Badge variant="outline" tone="danger">
        Expired
      </Badge>
    );
  }

  if (expiry.status === "today") {
    return (
      <Badge variant="outline" tone="danger">
        Today
      </Badge>
    );
  }

  if (expiry.status === "soon") {
    return (
      <Badge variant="outline" tone="warning">
        {expiry.daysUntil}d left
      </Badge>
    );
  }

  return (
    <span className="text-xs text-gray-400">
      Exp{" "}
      {new Date(expiresAt ?? "").toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        // A date-only value is a calendar day; local conversion would show the day before.
        ...(isDateOnly(expiresAt ?? "") && { timeZone: "UTC" }),
      })}
    </span>
  );
}

function PantryItemRow({ item, canCallTools, onRemove, onUse, expiry }: PantryItemProps) {
  const useOne = useCallback(() => onUse(item.productName), [item.productName, onUse]);
  const removeItem = useCallback(() => onRemove(item.productName), [item.productName, onRemove]);

  const [consumeState, handleUse] = useRowAction(useOne, "idle");

  const [removeState, handleRemove] = useRowAction(removeItem, "done");

  const isExpiringSoon = expiry.status === "today" || expiry.status === "soon";

  return (
    <div
      className={`flex items-center gap-2.5 py-2.5 transition-opacity duration-150 ${removeState !== "idle" ? "opacity-40" : ""}`}
    >
      <div
        className={`flex size-6 shrink-0 items-center justify-center rounded ${isExpiringSoon ? "bg-amber-50 text-amber-500" : "bg-gray-100 text-gray-400"}`}
      >
        <PantryGlyph className="size-3.5" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-gray-900">{item.productName}</div>
        <div className="mbs-0.5 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs text-gray-400">×{item.quantity}</span>
          <ExpiryBadge expiresAt={item.expiresAt} expiry={expiry} />
        </div>
      </div>

      <ActionButton
        state={consumeState}
        onClick={handleUse}
        disabled={!canCallTools || removeState !== "idle"}
        idleLabel={expiry.status === "expired" ? "Remove one" : "Use one"}
        loadingLabel="Updating…"
        failLabel="Retry"
        labelContext={item.productName}
        variant="secondary"
      />

      <ActionButton
        state={removeState}
        onClick={handleRemove}
        disabled={!canCallTools}
        idleLabel="Remove"
        loadingLabel="Removing"
        doneLabel="Removed"
        failLabel="Remove failed"
        labelContext={item.productName}
        iconOnly
        variant="secondary"
        icon={REMOVE_ICON}
      />
    </div>
  );
}

export function PantryView({ data, setData, app, canCallTools }: PantryViewProps) {
  const { items, actionDetail, total = items.length } = data;
  const [now, setNow] = useResettableState(items, Date.now);

  useEffect(() => watchPantryExpiry(items, setNow), [items, setNow]);

  const {
    expired = [],
    expiring = [],
    regular = [],
  } = useMemo(() => {
    const rows = items.map((item) => ({ item, expiry: classifyExpiry(item.expiresAt, now) }));

    return Object.groupBy(rows, ({ expiry: { status } }) => {
      if (status === "expired") {
        return "expired";
      }

      return status === "today" || status === "soon" ? "expiring" : "regular";
    });
  }, [items, now]);

  const handleRemove = useCallback(
    async (name: string) => {
      const updated = await callForOptionalView(
        app,
        { name: "update_inventory", arguments: { pantry: { remove: [{ name }] } } },
        "Failed to remove item",
      );

      if (updated) {
        setData(updated);
      }
    },
    [app, setData],
  );

  const handleUse = useCallback(
    async (name: string) => {
      const updated = await callForOptionalView(
        app,
        { name: "update_inventory", arguments: { pantry: { remove: [{ name, quantity: 1 }] } } },
        "Failed to update item",
      );

      if (updated) {
        setData(updated);
      }
    },
    [app, setData],
  );

  const handleSuggestRecipes = useCallback(() => {
    const focus = expiring.length > 0 ? " Prioritize what's expiring soon." : "";

    sendUserMessage(
      app,
      `Suggest a few recipes I can make from what's currently in my pantry. Exclude expired items.${focus}`,
    ).catch(console.error);
  }, [app, expiring.length]);

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
        <h1 className="mbe-1 text-sm font-semibold tracking-tight text-gray-900">Pantry</h1>
        <EmptyState
          icon={EMPTY_PANTRY_ICON}
          message="Your pantry is empty"
          description="Add items to track what you have at home."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
      <SectionHeader
        title="Pantry"
        countLabel={`${total > items.length ? `${items.length} of ${total}` : items.length} items`}
        subtitle={actionDetail}
      />

      {expiring.length + regular.length >= 3 && (
        <div className="mbe-3 flex justify-end">
          <button
            type="button"
            onClick={handleSuggestRecipes}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary bg-transparent px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/5"
          >
            <svg
              aria-hidden="true"
              className="size-3"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25"
              />
            </svg>
            Suggest recipes from pantry
          </button>
        </div>
      )}

      {/* Keep each row mounted across groups so pending actions retain their state. */}
      <div className="divide-y divide-border">
        {[...expired, ...expiring, ...regular].map((row) => (
          <div key={row.item.productName}>
            {row === expired[0] && (
              <h2 className="mbe-1 text-xs font-semibold tracking-wider text-destructive uppercase">
                Expired · {expired.length}
              </h2>
            )}
            {row === expiring[0] && (
              <div className="mbe-1 flex items-center gap-2 pbs-2">
                <svg
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-amber-500"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"
                  />
                </svg>
                <h2 className="text-xs font-semibold tracking-wider text-amber-700 uppercase">
                  Use soon · {expiring.length}
                </h2>
              </div>
            )}
            {row === regular[0] && (expired.length > 0 || expiring.length > 0) && (
              <h2 className="mbe-1 pbs-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">
                Other items · {regular.length}
              </h2>
            )}
            <PantryItemRow
              item={row.item}
              expiry={row.expiry}
              canCallTools={canCallTools}
              onRemove={handleRemove}
              onUse={handleUse}
            />
          </div>
        ))}
      </div>
      {total > items.length && <PartialListNote />}
    </div>
  );
}
