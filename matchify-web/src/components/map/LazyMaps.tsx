import { Component, lazy, Suspense } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import type * as Maps from './maps';

// The map library (about 150 KB) only downloads when a map is first shown.
const load = () => import('./maps');
// oxlint-disable-next-line react/only-export-components
const VenueMapImpl = lazy(() => load().then((m) => ({ default: m.VenueMap })));
// oxlint-disable-next-line react/only-export-components
const FacilityMapImpl = lazy(() => load().then((m) => ({ default: m.FacilityMap })));
// oxlint-disable-next-line react/only-export-components
const RouteMapImpl = lazy(() => load().then((m) => ({ default: m.RouteMap })));
// oxlint-disable-next-line react/only-export-components
const PinPickerImpl = lazy(() => load().then((m) => ({ default: m.PinPicker })));
// oxlint-disable-next-line react/only-export-components
const ExploreMapImpl = lazy(() => load().then((m) => ({ default: m.ExploreMap })));

/** If the map can't load (offline, blocked), show a short note instead of breaking the page. */
class MapBoundary extends Component<{ children: ReactNode; height: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div role="note" className={`flex items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-text-muted ${this.props.height}`}>
          The map couldn’t load. Check your connection and refresh the page.
        </div>
      );
    }
    return this.props.children;
  }
}

function Frame({ height, children }: { height: string; children: ReactNode }) {
  return (
    <MapBoundary height={height}>
      <Suspense fallback={<Skeleton className={`w-full rounded-xl ${height}`} aria-label="Loading map" />}>{children}</Suspense>
    </MapBoundary>
  );
}

export function VenueMap(props: ComponentProps<typeof Maps.VenueMap>) {
  return (
    <Frame height="h-[32rem]">
      <VenueMapImpl {...props} />
    </Frame>
  );
}

export function FacilityMap(props: ComponentProps<typeof Maps.FacilityMap>) {
  return (
    <Frame height="h-56">
      <FacilityMapImpl {...props} />
    </Frame>
  );
}

export function ExploreMap(props: ComponentProps<typeof Maps.ExploreMap>) {
  return (
    <Frame height="h-[32rem]">
      <ExploreMapImpl {...props} />
    </Frame>
  );
}

export function PinPicker(props: ComponentProps<typeof Maps.PinPicker>) {
  return (
    <Frame height="h-64">
      <PinPickerImpl {...props} />
    </Frame>
  );
}

export function RouteMap(props: ComponentProps<typeof Maps.RouteMap>) {
  return (
    <Frame height="h-72 sm:h-80">
      <RouteMapImpl {...props} />
    </Frame>
  );
}
