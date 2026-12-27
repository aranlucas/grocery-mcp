import { Badge } from "../../shared/ui/badge";
import { useMemo } from "react";

import type { AddShoppingListToCartContent } from "../../shared/types.js";

import { SectionHeader } from "../../shared/components.js";
import { EmptyState } from "../../shared/status.js";
import { CartGlyph, CheckGlyph } from "../../shared/glyphs.js";

type AddToCartViewProps = { data: AddShoppingListToCartContent };

const EMPTY_CART_ICON = <CartGlyph className="size-5" />;

export function AddToCartView({ data }: AddToCartViewProps) {
  const { listId, name, items, needsUpc, actionDetail, outcome, addedCount, requestedCount } = data;

  const title = `Cart · ${name}`;

  const headerBadge = useMemo(
    () =>
      listId ? (
        <span className="max-w-32 truncate font-mono text-xs text-gray-400">{listId}</span>
      ) : undefined,
    [listId],
  );

  if (outcome === "needs_match" && items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
        <SectionHeader title={title} badge={headerBadge} />
        <EmptyState
          icon={EMPTY_CART_ICON}
          message="Items need a Kroger match"
          description={
            actionDetail ?? "Search Kroger for matches, then try add_shopping_list_to_cart again."
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
      <SectionHeader title={title} badge={headerBadge} subtitle={actionDetail} />

      {items.length > 0 && (
        <>
          <div className="mbe-3 flex flex-wrap gap-1.5">
            <Badge variant="secondary" tone="success">
              {addedCount} {outcome === "already_added" ? "already added" : "added"}
            </Badge>
            {needsUpc.length > 0 && (
              <Badge variant="outline" tone="warning">
                {needsUpc.length} need UPC
              </Badge>
            )}
          </div>

          {requestedCount > addedCount && (
            <p className="mbe-3 text-sm text-amber-700">
              {requestedCount - addedCount} item(s) still need a Kroger match.
            </p>
          )}

          <div className="divide-y divide-border">
            {items.map((item) => (
              <div key={item.upc} className="flex items-center gap-2.5 py-2.5">
                <div className="flex size-3.5 shrink-0 items-center justify-center rounded-sm border-2 border-emerald-500 bg-emerald-500">
                  <CheckGlyph className="size-2 text-white" strokeWidth={3.5} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm leading-snug font-medium text-gray-900">
                    {item.productName ?? item.upc}
                  </div>
                  <div className="mbs-0.5 flex items-center gap-1.5">
                    <span className="font-mono text-xs text-gray-400">×{item.quantity}</span>
                    <span className="font-mono text-xs text-gray-400">{item.modality}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {needsUpc.length > 0 && (
        <div className="mbs-4">
          <p className="mbe-1.5 text-xs font-semibold tracking-wider text-gray-400 uppercase">
            Need a UPC · {needsUpc.length}
          </p>
          <div className="divide-y divide-border">
            {needsUpc.map((item) => (
              <div key={item.productName} className="flex items-center gap-2.5 py-2.5 opacity-60">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm leading-snug font-medium text-gray-700">
                    {item.productName}
                  </div>
                  <span className="font-mono text-xs text-gray-400">×{item.quantity}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
