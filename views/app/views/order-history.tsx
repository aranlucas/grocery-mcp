import { Badge } from "../../shared/ui/badge";
import { Card, CardContent } from "../../shared/ui/card";

import type { OrderHistoryContent } from "../../shared/types.js";

import { keyedShoppingItems } from "../shopping-item-keys.js";
import { SectionHeader } from "../../shared/components.js";
import { CartGlyph, MapPinGlyph } from "../../shared/glyphs.js";

type OrderHistoryViewProps = { data: OrderHistoryContent };

const RECORDED_BADGE = (
  <Badge variant="secondary" tone="success">
    Recorded
  </Badge>
);

export function OrderHistoryView({ data }: OrderHistoryViewProps) {
  const { orderId, items, totalItems, estimatedTotal, placedAt, locationId, notes } = data;

  const placedDate = new Date(placedAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
      <SectionHeader title="Order Placed" badge={RECORDED_BADGE} subtitle={placedDate} />

      <Card size="sm" className="mbe-3">
        <CardContent className="flex flex-col gap-1 pbs-3">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span className="font-mono text-xs">{orderId}</span>
            {locationId && (
              <span className="flex items-center gap-0.5 text-xs text-gray-400">
                <MapPinGlyph className="size-3" strokeWidth={2} />
                {locationId}
              </span>
            )}
          </div>

          <div className="flex items-baseline justify-between pbs-1">
            <span className="text-xs text-gray-500">
              {totalItems} item{totalItems !== 1 ? "s" : ""}
            </span>
            {estimatedTotal != null && estimatedTotal > 0 && (
              <span className="font-mono text-base font-semibold text-emerald-600">
                ${estimatedTotal.toFixed(2)}
              </span>
            )}
          </div>

          {notes && <p className="pbs-1 text-xs text-gray-400 italic">{notes}</p>}
        </CardContent>
      </Card>

      <p className="mbe-2 text-xs font-semibold tracking-wider text-gray-400 uppercase">
        Items · {items.length}
      </p>
      <div className="divide-y divide-border">
        {keyedShoppingItems(items).map(({ item, key }) => (
          <div key={key} className="flex items-center gap-2.5 py-2.5">
            <div className="flex size-6 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-400">
              <CartGlyph className="size-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-gray-900">{item.productName}</div>
              <div className="font-mono text-xs text-gray-400">×{item.quantity}</div>
            </div>
            {item.price != null && (
              <span className="shrink-0 font-mono text-sm font-medium text-emerald-600">
                ${(item.price * item.quantity).toFixed(2)}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
