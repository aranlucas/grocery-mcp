import { locationToMapsUrl } from "../location-maps.js";
import {
  type ShoppingAppClient,
  type AppData,
  type LocationData,
  type StoreResultsContent,
  callForOptionalView,
  openExternalLink,
} from "../../shared/types.js";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps/react";

import { useCallback, useMemo } from "react";

import { useRowAction } from "../../shared/hooks.js";

import { ActionButton, Badge, DisplayModeToggle, SectionHeader } from "../../shared/components.js";
import { PreferredStoreButton } from "../location-actions.js";
import { Button } from "../../shared/ui/button";
import { EmptyState } from "../../shared/status.js";
import { MapPinGlyph, PhoneGlyph, StorefrontGlyph } from "../../shared/glyphs.js";

type LocationCardProps = {
  location: LocationData;
  canCallTools: boolean;
  app: ShoppingAppClient | null;
  onViewDetails: (id: string) => Promise<void>;
};

type LocationResultsViewProps = {
  data: StoreResultsContent;
  setData: (data: AppData | null) => void;
  app: ShoppingAppClient | null;
  canCallTools: boolean;
  hostContext?: McpUiHostContext;
};

const EMPTY_LOCATIONS_ICON = <MapPinGlyph className="size-5" />;

function LocationCard({ location, canCallTools, app, onViewDetails }: LocationCardProps) {
  const id = location.locationId ?? "";

  const mapsUrl = locationToMapsUrl(location);

  const viewDetails = useCallback(() => onViewDetails(id), [id, onViewDetails]);

  const [detailState, handleViewDetails] = useRowAction(viewDetails, "idle");

  const handleOpenMaps = useCallback(() => {
    if (mapsUrl) {
      openExternalLink(app, mapsUrl).catch(console.error);
    }
  }, [app, mapsUrl]);

  return (
    <div className="rounded-lg border border-border bg-card p-3 transition duration-150 hover:border-primary/20 hover:shadow-sm">
      <div className="mbe-2 flex items-start gap-2">
        <div className="flex size-7 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-500">
          <StorefrontGlyph className="size-4" />
        </div>
        <div className="min-w-0">
          <div className="text-sm leading-snug font-medium text-gray-900">
            {location.name?.length ? location.name : "Unknown Store"}
          </div>
          {location.chain && (
            <div className="mbs-0.5">
              <Badge variant="secondary" tone="muted">
                {location.chain}
              </Badge>
            </div>
          )}
        </div>
      </div>

      {location.address && (
        <div className="mbe-1 flex items-start gap-1 text-xs text-gray-500">
          <MapPinGlyph className="mbs-0.5 size-3 shrink-0 text-gray-400" strokeWidth={2} />
          <span className="min-w-0 flex-1">
            {location.address.addressLine1}, {location.address.city}, {location.address.state}{" "}
            {location.address.zipCode}
          </span>
          {mapsUrl && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="shrink-0"
              onClick={handleOpenMaps}
              aria-label={`Map for ${location.name?.trim() ? location.name : (location.address.addressLine1 ?? "this store")}`}
            >
              Map
            </Button>
          )}
        </div>
      )}
      {location.phone && (
        <div className="mbe-1.5 flex items-center gap-1 text-xs text-gray-500">
          <PhoneGlyph className="size-3 shrink-0 text-gray-400" strokeWidth={2} />
          {location.phone}
        </div>
      )}
      {id && <div className="mbe-2.5 font-mono text-xs text-gray-500">Store #{id}</div>}

      <div className="flex flex-wrap gap-1.5 border-bs border-border pbs-2.5">
        <PreferredStoreButton
          app={app}
          storeId={id}
          canCallTools={canCallTools}
          idleLabel="Set Preferred"
          doneLabel="Preferred!"
        />
        <ActionButton
          state={detailState}
          onClick={handleViewDetails}
          disabled={!canCallTools}
          idleLabel="Details"
          loadingLabel="Loading..."
          doneLabel="Done"
          failLabel="Failed"
          variant="secondary"
        />
      </div>
    </div>
  );
}

export function LocationResultsView(props: LocationResultsViewProps) {
  if (props.data.stores.length === 0) {
    return (
      <div className="mx-auto max-w-4xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
        <h1 className="mbe-1 text-sm font-semibold tracking-tight text-gray-900">
          Store Locations
        </h1>
        <EmptyState
          icon={EMPTY_LOCATIONS_ICON}
          message="No locations found"
          description="Try a different zip code or chain name."
        />
      </div>
    );
  }

  return <StoreLocations {...props} />;
}

function StoreLocations({
  data,
  setData,
  app,
  canCallTools,
  hostContext,
}: LocationResultsViewProps) {
  const { stores } = data;

  const handleViewDetails = useCallback(
    async (id: string) => {
      const parsed = await callForOptionalView(
        app,
        { name: "search_stores", arguments: { storeId: id } },
        "Failed to load details",
      );

      if (parsed) {
        setData(parsed);
      }
    },
    [app, setData],
  );

  const headerTrailing = useMemo(
    () => <DisplayModeToggle app={app} hostContext={hostContext} />,
    [app, hostContext],
  );

  return (
    <div className="mx-auto max-w-4xl animate-in px-3.5 py-3 fade-in slide-in-from-bottom-1">
      <SectionHeader
        title="Store Locations"
        countLabel={`${stores.length} found`}
        trailing={headerTrailing}
      />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {stores.map((loc) => (
          <LocationCard
            key={loc.locationId}
            location={loc}
            canCallTools={canCallTools}
            app={app}
            onViewDetails={handleViewDetails}
          />
        ))}
      </div>
    </div>
  );
}
