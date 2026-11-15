import type { Report } from '../roadDamageTypes';

export type MapRegion = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

export type RoadDamageMapHandle = {
  animateToRegion: (region: MapRegion, duration?: number) => void;
};

export type RoadDamageMarkerTone = {
  borderColor?: string;
  accentColor?: string;
  selectedBorderColor?: string;
  selectedAccentColor?: string;
};

export type RoadRestrictionOverlay = {
  id: string;
  road_name: string;
  restriction_type: string;
  severity?: string;
  reason?: string;
  coordinates: Array<[number, number]>;
};

export type ProvinceBoundaryGeoJson = {
  type: 'FeatureCollection';
  bbox?: [number, number, number, number] | number[] | null;
  features: Array<{
    type: 'Feature';
    properties?: Record<string, any>;
    geometry: {
      type: 'Polygon' | 'MultiPolygon';
      coordinates: any;
    };
  }>;
};

export type RoadDamageMapViewProps = {
  reports: Report[];
  restrictions?: RoadRestrictionOverlay[];
  provinceBoundary?: ProvinceBoundaryGeoJson | null;
  lockToProvinceBoundary?: boolean;
  region: MapRegion;
  selectedReportId?: string | null;
  showsUserLocation: boolean;
  userLocation?: {
    latitude: number;
    longitude: number;
  } | null;
  onRegionChangeComplete: (region: MapRegion) => void;
  onSelectReport: (report: Report) => void;
  onMapPanDrag?: () => void;
  getMarkerTone?: (report: Report) => RoadDamageMarkerTone | null | undefined;
  getPopupStatusLabel?: (report: Report) => string | null | undefined;
  popupActionLabel?: string;
  customMapStyle?: any[];
  userInterfaceStyle?: 'light' | 'dark';
};
