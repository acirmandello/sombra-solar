export type ObjectKind =
  | 'cuboid'
  | 'cylinder'
  | 'roof'
  | 'tree'
  | 'polygon'
  | 'osm-building'
  | 'custom-model';

export type RoofStyle = 'gable' | 'hip' | 'shed' | 'pyramid';
export type TreeStyle = 'broadleaf' | 'palm' | 'conifer' | 'hedge';

export interface Vec2 {
  x: number;
  z: number;
}

export interface SceneObject {
  id: string;
  name: string;
  kind: ObjectKind;
  /** World X position in meters (East = +X, West = -X) */
  x: number;
  /** Base Y elevation in meters */
  y: number;
  /** World Z position in meters (South = +Z, North = -Z) */
  z: number;
  /** Width along X in meters */
  width: number;
  /** Depth along Z in meters */
  depth: number;
  /** Height along Y in meters */
  height: number;
  /** Rotation around Y axis in degrees */
  rotationDeg: number;
  /** Primary color in hex */
  color: string;
  /** Whether object is currently visible & casts shadows */
  visible: boolean;
  /** Optional lock flag or category tag */
  category: 'property' | 'neighbor' | 'vegetation' | 'custom';
  /** Roof sub-style if kind === 'roof' */
  roofStyle?: RoofStyle;
  /** Tree sub-style if kind === 'tree' */
  treeStyle?: TreeStyle;
  /** Local 2D footprint vertices (relative to x,z) for polygon / osm-building */
  footprint?: Vec2[];
  /** Custom uploaded 3D model metadata (mesh held in runtime registry) */
  customModelId?: string;
  customModelName?: string;
  /** Optional OSM metadata */
  osmId?: string;
  levels?: number;
}

export interface LocationInfo {
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
  /** UTC offset in hours (e.g., -3 for Sao Paulo, +1 for Vienna) */
  tzOffsetHours: number;
}

export type GroundLayerStyle = 'architectural' | 'streets' | 'satellite';

export type GardenMarkerKind =
  | 'tropical-sun'
  | 'tropical-shade'
  | 'veggie-bed'
  | 'patio-seating'
  | 'shade-foliage';

export interface GardenMarker {
  id: string;
  name: string;
  kind: GardenMarkerKind;
  x: number;
  z: number;
  preferredZones: ExposureZoneKey[];
}

export interface SolarProject {
  id: string;
  name: string;
  description: string;
  location: LocationInfo;
  /** YYYY-MM-DD */
  dateIso: string;
  /** Local minutes since midnight [0..1439] */
  minutesOfDay: number;
  /** Size of property/garden analysis zone in meters */
  gardenBounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  };
  objects: SceneObject[];
  markers?: GardenMarker[];
  updatedAt: string;
}

export type ExposureZoneKey = 'full-sun' | 'partial-sun' | 'partial-shade' | 'shaded';

export type SolarAnalysisMode = 'full-day' | 'morning' | 'afternoon' | 'seasonal';

export interface SolarGridSample {
  x: number;
  z: number;
  totalHours: number;
  morningHours: number;
  afternoonHours: number;
  irradianceKwh: number;
  shadowPct: number;
  zone: ExposureZoneKey;
}

export type AppViewMode = 'visualize' | 'analyze';

export type HeatmapMetric = 'irradiance-daily' | 'irradiance-live' | 'shadow-impact' | 'garden-zones';

export interface HeatmapSurfaces {
  terrain: boolean;
  roofs: boolean;
  facades: boolean;
}

export interface MonthRange {
  /** 0 = Jan .. 11 = Dec */
  startMonth: number;
  /** 0 = Jan .. 11 = Dec */
  endMonth: number;
}

export interface SurfaceIrradianceStats {
  terrainAvgKwh: number;
  roofAvgKwh: number;
  roofPeakKwh: number;
  facadeAvgKwh: number;
  facadeShadowPct: number;
  livePeakWm2: number;
}

export interface SolarAnalysisResult {
  mode: SolarAnalysisMode;
  dateIso: string;
  gridSize: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  samples: SolarGridSample[];
  zonePercentages: Record<ExposureZoneKey, number>;
  avgHours: number;
  maxHours: number;
  minHours: number;
  morningAvgHours: number;
  afternoonAvgHours: number;
  buildingShadowImpactPct: number;
  surfaceStats?: SurfaceIrradianceStats;
  /** Optional seasonal comparison summary */
  seasonalComparison?: {
    summerDateIso: string;
    winterDateIso: string;
    summerAvgHours: number;
    winterAvgHours: number;
    summerZones: Record<ExposureZoneKey, number>;
    winterZones: Record<ExposureZoneKey, number>;
    summerPeakAltDeg: number;
    winterPeakAltDeg: number;
  };
}

export type ToolMode = 'select' | 'move' | 'draw-polygon' | 'inspect-point' | 'place-marker';

export type TransformGizmoMode = 'translate' | 'rotate' | 'scale';

export interface ObjectTransformPatch {
  x?: number;
  y?: number;
  z?: number;
  width?: number;
  depth?: number;
  height?: number;
  rotationDeg?: number;
  footprint?: Vec2[];
}

export interface PointInspection {
  x: number;
  y?: number;
  z: number;
  surface: 'terrain' | 'roof' | 'facade' | 'object';
  objectName?: string;
  totalHours: number;
  morningHours: number;
  afternoonHours: number;
  irradianceKwh: number;
  periodKwh: number;
  liveWm2: number;
  shadowPct: number;
  monthlyKwh?: number[];
  zone: ExposureZoneKey;
}

export type SidebarTab = 'studio' | 'objects' | 'solar' | 'projects';
