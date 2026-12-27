import { locationToMapsUrl } from "../location-maps.js";
import {
  type ShoppingAppClient,
  type StoreDetailContent,
  openExternalLink,
} from "../../shared/types.js";

import { useCallback } from "react";

import { Badge } from "../../shared/components.js";
import { PreferredStoreButton } from "../location-actions.js";
import { MapPinGlyph, PhoneGlyph, StorefrontGlyph } from "../../shared/glyphs.js";

type LocationDetailViewProps = {
  data: StoreDetailContent;
  app: ShoppingAppClient | null;
  canCallTools: boolean;
};

export function LocationDetailView({ data, app, canCallTools }: LocationDetailViewProps) {
  const { store: location } = data;
  const id = location.locationId ?? "";

  const mapsUrl = locationToMapsUrl(location);

  const handleOpenMaps = useCallback(() => {
    if (mapsUrl) {
      openExternalLink(app, mapsUrl).catch(console.error);
    }
  }, [app, mapsUrl]);

  return (
    <div className="mx-auto max-w-2xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="border-be border-border px-4 pbs-4 pbe-3">
          <div className="flex items-start gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-500">
              <StorefrontGlyph className="size-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-gray-900">
                {location.name?.length ? location.name : "Unknown Store"}
              </h1>
              {location.chain && (
                <div className="mbs-0.5">
                  <Badge variant="secondary" tone="muted">
                    {location.chain}
                  </Badge>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 px-4 py-3">
          {location.address && (
            <div>
              <p className="mbe-1 text-xs font-semibold tracking-wider text-gray-400 uppercase">
                Address
              </p>
              <div className="flex items-start gap-1.5 text-xs text-gray-700">
                <MapPinGlyph className="mbs-0.5 size-3.5 shrink-0 text-gray-400" strokeWidth={2} />
                <span>
                  {location.address.addressLine1}
                  <br />
                  {location.address.city}, {location.address.state} {location.address.zipCode}
                </span>
              </div>
            </div>
          )}

          {location.phone && (
            <div>
              <p className="mbe-1 text-xs font-semibold tracking-wider text-gray-400 uppercase">
                Phone
              </p>
              <div className="flex items-center gap-1.5 text-xs text-gray-700">
                <PhoneGlyph className="size-3.5 shrink-0 text-gray-400" strokeWidth={2} />
                {location.phone}
              </div>
            </div>
          )}

          {location.departments && location.departments.length > 0 && (
            <div>
              <p className="mbe-1.5 text-xs font-semibold tracking-wider text-gray-400 uppercase">
                Departments · {location.departments.length}
              </p>
              <div className="flex flex-wrap gap-1">
                {location.departments
                  .filter((d) => d.name)
                  .map((d) => (
                    <Badge key={d.name} variant="secondary" tone="muted">
                      {d.name}
                    </Badge>
                  ))}
              </div>
            </div>
          )}

          <div>
            <p className="mbe-1 text-xs font-semibold tracking-wider text-gray-400 uppercase">
              Location ID
            </p>
            <p className="font-mono text-xs text-gray-400">{id}</p>
          </div>
        </div>

        <div className="flex gap-1.5 px-4 pbs-1 pbe-4">
          <PreferredStoreButton
            app={app}
            storeId={id}
            canCallTools={canCallTools}
            idleLabel="Set as Preferred Store"
            doneLabel="Set as Preferred!"
          />
          {mapsUrl && (
            <button
              type="button"
              onClick={handleOpenMaps}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-gray-200 bg-transparent px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:border-gray-300 hover:bg-gray-50"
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
                  d="M9 6.75V15m6-6v8.25m.503 3.498 4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 0 0-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0Z"
                />
              </svg>
              Open in Maps
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
