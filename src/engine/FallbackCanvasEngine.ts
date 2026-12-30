import { GARDEN_MARKER_PRESETS } from '../data/presets';
import type { StitchedGroundMap } from '../services/mapTileService';
import type {
  AppViewMode,
  ExposureZoneKey,
  GardenMarker,
  HeatmapMetric,
  HeatmapSurfaces,
  MonthRange,
  ObjectTransformPatch,
  PointInspection,
  SceneObject,
  SolarAnalysisMode,
  SolarAnalysisResult,
  SolarGridSample,
  SurfaceIrradianceStats,
  ToolMode,
  TransformGizmoMode,
  Vec2,
} from '../types';
import {
  buildMonthRangeSunSamples,
  computeClearSkyIrradiance,
  computeSurfaceWm2,
  DAYS_IN_MONTH,
  rgbToCss,
  shadowImpactRgb,
  thermalRgb,
  type ClearSkyComponents,
  type SunStepSample,
} from './solarIrradiance';
import {
  computeDaySolarSummary,
  computeSolarPosition,
  getSeasonalDates,
  type SolarPosition,
} from './solarMath';

export interface FallbackCallbacks {
  onSelectObject: (id: string | null) => void;
  onMoveObject: (id: string, x: number, z: number) => void;
  onTransformObject: (id: string, patch: ObjectTransformPatch) => void;
  onTransformLiveLabel?: (label: string | null) => void;
  onPolygonPointsChange: (points: Vec2[]) => void;
  onPolygonComplete: (points: Vec2[]) => void;
  onInspectPoint: (inspection: PointInspection | null) => void;
  onPlaceMarker: (x: number, z: number) => void;
}

function classifyZone(hours: number, mode: SolarAnalysisMode): ExposureZoneKey {
  if (mode === 'morning' || mode === 'afternoon') {
    if (hours >= 3.2) return 'full-sun';
    if (hours >= 2.0) return 'partial-sun';
    if (hours >= 1.0) return 'partial-shade';
    return 'shaded';
  }
  if (hours >= 6.0) return 'full-sun';
  if (hours >= 4.0) return 'partial-sun';
  if (hours >= 2.0) return 'partial-shade';
  return 'shaded';
}

function zoneCss(zone: ExposureZoneKey, alpha: number): string {
  switch (zone) {
    case 'full-sun':
      return `rgba(255, 228, 52, ${alpha})`;
    case 'partial-sun':
      return `rgba(245, 158, 11, ${alpha})`;
    case 'partial-shade':
      return `rgba(96, 165, 250, ${alpha})`;
    case 'shaded':
      return `rgba(51, 65, 85, ${alpha})`;
  }
}

/** Analytical 3D ray vs rotated/axis-aligned bounding volume test for software solar analysis */
function rayHitsObject(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  obj: SceneObject
): boolean {
  if (!obj.visible || dy <= 0.01) return false;
  const minY = obj.y;
  const maxY = obj.y + obj.height;
  if (oy >= maxY) return false;

  const hw = Math.max(0.25, obj.width / 2);
  const hd = Math.max(0.25, obj.depth / 2);
  const minX = obj.x - hw;
  const maxX = obj.x + hw;
  const minZ = obj.z - hd;
  const maxZ = obj.z + hd;

  // Slab intersection
  const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
  const invY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;
  const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;

  const tx1 = (minX - ox) * invX;
  const tx2 = (maxX - ox) * invX;
  const ty1 = (minY - oy) * invY;
  const ty2 = (maxY - oy) * invY;
  const tz1 = (minZ - oz) * invZ;
  const tz2 = (maxZ - oz) * invZ;

  const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
  const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));

  return tmax >= Math.max(0.05, tmin);
}

/**
 * Interactive Isometric 3D Canvas2D Fallback Renderer.
 * Automatically activates when WebGL is unavailable so the 3D shadow map,
 * solar path, scene editing, and garden solar exposure map work everywhere.
 */
export class FallbackCanvasEngine {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: FallbackCallbacks;

  private objects: SceneObject[] = [];
  private markers: GardenMarker[] = [];
  private groundMap: StitchedGroundMap | null = null;
  private selectedId: string | null = null;
  private gardenBounds = { minX: -22, maxX: 22, minZ: -20, maxZ: 22 };

  // Camera state (isometric orbit)
  private yaw = -Math.PI / 4;
  private pitch = 0.62; // radians above horizon
  private zoom = 10.5; // pixels per meter
  private panX = 0;
  private panZ = 0;

  // Sun state
  private sunPos: SolarPosition = {
    altitudeDeg: 55,
    azimuthDeg: 95,
    direction: { x: 0.57, y: 0.82, z: -0.05 },
    isDaylight: true,
  };
  private showSunPath = true;
  private sunArcPoints: Array<{ x: number; y: number; z: number }> = [];
  private lastSunParams = {
    lat: -23.5505,
    lng: -46.6333,
    year: 2026,
    tzOffsetHours: -3,
  };
  private dailySunSteps: SunStepSample[] = [];
  private rangeTotalDays = 365;
  private viewMode: AppViewMode = 'visualize';
  private monthRange: MonthRange = { startMonth: 0, endMonth: 11 };
  private heatmapTargetObjectId: string | null = null;

  // Heatmap & interaction
  private lastAnalysis: SolarAnalysisResult | null = null;
  private showHeatmap = false;
  private heatmapOpacity = 0.78;
  private heatmapMetric: HeatmapMetric = 'irradiance-daily';
  private heatmapSurfaces: HeatmapSurfaces = {
    terrain: true,
    roofs: true,
    facades: true,
  };
  private toolMode: ToolMode = 'select';
  private transformMode: TransformGizmoMode = 'translate';
  private snapEnabled = true;
  private drawPoints: Vec2[] = [];
  private inspectPt: Vec2 | null = null;

  private isPointerDown = false;
  private draggingOrbit = false;
  private activeGizmoHandle:
    | null
    | 'move-xz'
    | 'move-y'
    | 'rotate-y'
    | 'scale-h'
    | 'scale-w'
    | 'scale-d' = null;
  private gizmoStartObj: SceneObject | null = null;
  private gizmoStartGround: Vec2 = { x: 0, z: 0 };
  private gizmoStartAngle = 0;
  private gizmoDraftPatch: ObjectTransformPatch | null = null;
  private pointerStart = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };

  private resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: FallbackCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.canvas = document.createElement('canvas');
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    container.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = ctx;

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('dblclick', this.onDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    this.handleResize();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Scale zoom sensibly on narrow phone viewports
    this.zoom = w < 500 ? 6.4 : w < 900 ? 8.4 : 10.5;
    this.render();
  }

  /** Project 3D world point (x, y, z) into 2D screen pixels */
  private project(wx: number, wy: number, wz: number): { sx: number; sy: number; depth: number } {
    const w = this.container.clientWidth || 1440;
    const h = this.container.clientHeight || 900;
    const rx = wx - this.panX;
    const rz = wz - this.panZ;

    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const cx = rx * cosY - rz * sinY;
    const cz = rx * sinY + rz * cosY;

    const sinP = Math.sin(this.pitch);
    const cosP = Math.cos(this.pitch);

    const sx = w * 0.5 + cx * this.zoom;
    const sy = h * 0.52 + (cz * sinP - wy * cosP) * this.zoom;
    return { sx, sy, depth: cz };
  }

  /** Unproject 2D screen coordinates onto the y=0 ground plane */
  private screenToGround(sx: number, sy: number): Vec2 {
    const w = this.container.clientWidth || 1440;
    const h = this.container.clientHeight || 900;
    const cx = (sx - w * 0.5) / this.zoom;
    const cz = (sy - h * 0.52) / (this.zoom * Math.max(0.18, Math.sin(this.pitch)));

    const cosY = Math.cos(-this.yaw);
    const sinY = Math.sin(-this.yaw);
    const wx = cx * cosY - cz * sinY + this.panX;
    const wz = cx * sinY + cz * cosY + this.panZ;
    return { x: wx, z: wz };
  }

  public setGardenBounds(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    this.gardenBounds = bounds;
    this.render();
  }

  public setToolMode(mode: ToolMode): void {
    this.toolMode = mode;
    if (mode !== 'draw-polygon') this.clearDrawPolygon();
    if (mode !== 'inspect-point') this.inspectPt = null;
    this.canvas.style.cursor =
      mode === 'draw-polygon' || mode === 'inspect-point' || mode === 'place-marker'
        ? 'crosshair'
        : mode === 'move'
          ? 'grab'
          : 'default';
    this.render();
  }

  public setAnalyzeConfig(
    viewMode: AppViewMode,
    monthRange: MonthRange,
    targetObjectId: string | null
  ): void {
    this.viewMode = viewMode;
    this.monthRange = monthRange;
    this.heatmapTargetObjectId = targetObjectId;
    const rangeInfo = buildMonthRangeSunSamples(
      this.lastSunParams.lat,
      this.lastSunParams.lng,
      this.lastSunParams.year,
      this.lastSunParams.tzOffsetHours,
      monthRange.startMonth,
      monthRange.endMonth
    );
    this.dailySunSteps = rangeInfo.samples;
    this.rangeTotalDays = rangeInfo.totalDays;
    this.canvas.style.cursor = viewMode === 'analyze' ? 'crosshair' : 'default';
    this.render();
  }

  public setTransformMode(mode: TransformGizmoMode): void {
    this.transformMode = mode;
    this.render();
  }

  public setSnapEnabled(enabled: boolean): void {
    this.snapEnabled = enabled;
  }

  public setGroundMap(map: StitchedGroundMap | null): void {
    this.groundMap = map;
    this.render();
  }

  public syncGardenMarkers(markers: GardenMarker[]): void {
    this.markers = markers;
    this.render();
  }

  public clearDrawPolygon(): void {
    this.drawPoints = [];
    this.callbacks.onPolygonPointsChange([]);
    this.render();
  }

  public finishDrawPolygon(): void {
    if (this.drawPoints.length >= 3) {
      const pts = [...this.drawPoints];
      this.clearDrawPolygon();
      this.callbacks.onPolygonComplete(pts);
    }
  }

  public setCameraPreset(preset: 'perspective' | 'top' | 'north' | 'reset'): void {
    if (preset === 'top') {
      this.pitch = 1.48;
      this.yaw = 0;
    } else if (preset === 'north') {
      this.pitch = 0.62;
      this.yaw = 0;
    } else {
      this.pitch = 0.62;
      this.yaw = -Math.PI / 4;
    }
    this.panX = 0;
    this.panZ = 0;
    this.render();
  }

  public updateSun(
    lat: number,
    lng: number,
    dateIso: string,
    minutesOfDay: number,
    tzOffsetHours: number,
    showSunPath: boolean
  ): void {
    this.sunPos = computeSolarPosition(lat, lng, dateIso, minutesOfDay, tzOffsetHours);
    this.showSunPath = showSunPath;
    this.sunArcPoints = [];
    const year = Number(dateIso.slice(0, 4)) || 2026;
    this.lastSunParams = { lat, lng, year, tzOffsetHours };
    const rangeInfo = buildMonthRangeSunSamples(
      lat,
      lng,
      year,
      tzOffsetHours,
      this.monthRange.startMonth,
      this.monthRange.endMonth
    );
    this.dailySunSteps = rangeInfo.samples;
    this.rangeTotalDays = rangeInfo.totalDays;
    if (showSunPath) {
      for (let m = 0; m <= 1440; m += 20) {
        const p = computeSolarPosition(lat, lng, dateIso, m, tzOffsetHours);
        if (p.altitudeDeg > 0) {
          this.sunArcPoints.push({
            x: p.direction.x * 36,
            y: p.direction.y * 36,
            z: p.direction.z * 36,
          });
        }
      }
    }
    this.render();
  }

  public syncObjects(objects: SceneObject[], selectedId: string | null): void {
    this.objects = objects;
    this.selectedId = selectedId;
    this.render();
  }

  public setHeatmapVisibility(
    visible: boolean,
    opacity?: number,
    metric?: HeatmapMetric,
    surfaces?: HeatmapSurfaces
  ): void {
    this.showHeatmap = visible;
    if (opacity !== undefined) this.heatmapOpacity = opacity;
    if (metric !== undefined) this.heatmapMetric = metric;
    if (surfaces !== undefined) this.heatmapSurfaces = surfaces;
    this.render();
  }

  public captureScreenshot(): string {
    this.render();
    return this.canvas.toDataURL('image/png');
  }

  public runSolarAnalysis(params: {
    lat: number;
    lng: number;
    dateIso: string;
    tzOffsetHours: number;
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    mode: SolarAnalysisMode;
    objects: SceneObject[];
    gridSize?: number;
  }): SolarAnalysisResult {
    const gridSize = params.gridSize ?? 28;
    const { minX, maxX, minZ, maxZ } = params.bounds;
    const visibleObjs = params.objects.filter((o) => o.visible);
    const buildingObjs = visibleObjs.filter((o) => o.kind !== 'tree');

    const stepMinutes = 30;
    const stepHours = stepMinutes / 60;

    const evaluate = (dateIso: string, objs: SceneObject[]) => {
      const sunDirs: Array<{
        dx: number;
        dy: number;
        dz: number;
        clearSky: ClearSkyComponents;
        isMorning: boolean;
      }> = [];
      for (let m = 0; m < 1440; m += stepMinutes) {
        const pos = computeSolarPosition(
          params.lat,
          params.lng,
          dateIso,
          m + stepMinutes / 2,
          params.tzOffsetHours
        );
        if (pos.altitudeDeg > 3) {
          sunDirs.push({
            dx: pos.direction.x,
            dy: pos.direction.y,
            dz: pos.direction.z,
            clearSky: computeClearSkyIrradiance(pos.altitudeDeg),
            isMorning: m < 720,
          });
        }
      }

      const samples: SolarGridSample[] = [];
      const counts: Record<ExposureZoneKey, number> = {
        'full-sun': 0,
        'partial-sun': 0,
        'partial-shade': 0,
        shaded: 0,
      };
      let totalSum = 0;
      let morningSum = 0;
      let afternoonSum = 0;
      let irrSum = 0;
      let maxH = 0;
      let minH = Infinity;
      const dx = (maxX - minX) / gridSize;
      const dz = (maxZ - minZ) / gridSize;

      for (let iz = 0; iz < gridSize; iz++) {
        const wz = minZ + (iz + 0.5) * dz;
        for (let ix = 0; ix < gridSize; ix++) {
          const wx = minX + (ix + 0.5) * dx;
          let mH = 0;
          let aH = 0;
          let kwh = 0;
          let blockedCount = 0;
          for (let s = 0; s < sunDirs.length; s++) {
            const sd = sunDirs[s];
            let blocked = false;
            for (let k = 0; k < objs.length; k++) {
              if (rayHitsObject(wx, 0.25, wz, sd.dx, sd.dy, sd.dz, objs[k])) {
                blocked = true;
                break;
              }
            }
            if (blocked) {
              blockedCount += 1;
            } else {
              if (sd.isMorning) mH += stepHours;
              else aH += stepHours;
            }
            const wm2 = computeSurfaceWm2(0, 1, 0, sd.dx, sd.dy, sd.dz, sd.clearSky, blocked);
            kwh += (wm2 * stepHours) / 1000;
          }
          const total = mH + aH;
          const displayH =
            params.mode === 'morning' ? mH : params.mode === 'afternoon' ? aH : total;
          const zone = classifyZone(displayH, params.mode);
          const shadowPct =
            sunDirs.length > 0 ? Math.round((blockedCount / sunDirs.length) * 100) : 100;
          counts[zone] += 1;
          totalSum += total;
          morningSum += mH;
          afternoonSum += aH;
          irrSum += kwh;
          if (displayH > maxH) maxH = displayH;
          if (displayH < minH) minH = displayH;
          samples.push({
            x: wx,
            z: wz,
            totalHours: Number(total.toFixed(1)),
            morningHours: Number(mH.toFixed(1)),
            afternoonHours: Number(aH.toFixed(1)),
            irradianceKwh: Number(kwh.toFixed(2)),
            shadowPct,
            zone,
          });
        }
      }
      const n = Math.max(1, samples.length);
      return {
        samples,
        zonePercentages: {
          'full-sun': Math.round((counts['full-sun'] / n) * 100),
          'partial-sun': Math.round((counts['partial-sun'] / n) * 100),
          'partial-shade': Math.round((counts['partial-shade'] / n) * 100),
          shaded: Math.round((counts.shaded / n) * 100),
        } as Record<ExposureZoneKey, number>,
        avgHours: Number((totalSum / n).toFixed(1)),
        morningAvgHours: Number((morningSum / n).toFixed(1)),
        afternoonAvgHours: Number((afternoonSum / n).toFixed(1)),
        avgIrradianceKwh: Number((irrSum / n).toFixed(2)),
        maxHours: Number(maxH.toFixed(1)),
        minHours: Number((minH === Infinity ? 0 : minH).toFixed(1)),
        sunDirs,
      };
    };

    const primary = evaluate(params.dateIso, visibleObjs);
    const surfaceStats = this.computeSurfaceIrradianceStats(
      visibleObjs,
      primary.sunDirs,
      primary.avgIrradianceKwh,
      stepHours
    );
    const bldgOnly = evaluate(params.dateIso, buildingObjs);
    const openDay = computeDaySolarSummary(
      params.lat,
      params.lng,
      params.dateIso,
      params.tzOffsetHours
    );
    const buildingShadowImpactPct = Math.max(
      0,
      Math.min(100, Math.round((1 - bldgOnly.avgHours / Math.max(1, openDay.daylightHours)) * 100))
    );

    let seasonalComparison: SolarAnalysisResult['seasonalComparison'];
    if (params.mode === 'seasonal') {
      const year = Number(params.dateIso.slice(0, 4)) || 2026;
      const seasons = getSeasonalDates(params.lat, year);
      const summerEval = evaluate(seasons.summerSolstice, visibleObjs);
      const winterEval = evaluate(seasons.winterSolstice, visibleObjs);
      const sSum = computeDaySolarSummary(params.lat, params.lng, seasons.summerSolstice, params.tzOffsetHours);
      const wSum = computeDaySolarSummary(params.lat, params.lng, seasons.winterSolstice, params.tzOffsetHours);
      seasonalComparison = {
        summerDateIso: seasons.summerSolstice,
        winterDateIso: seasons.winterSolstice,
        summerAvgHours: summerEval.avgHours,
        winterAvgHours: winterEval.avgHours,
        summerZones: summerEval.zonePercentages,
        winterZones: winterEval.zonePercentages,
        summerPeakAltDeg: Number(sSum.maxAltitudeDeg.toFixed(1)),
        winterPeakAltDeg: Number(wSum.maxAltitudeDeg.toFixed(1)),
      };
    }

    const result: SolarAnalysisResult = {
      mode: params.mode,
      dateIso: params.dateIso,
      gridSize,
      bounds: params.bounds,
      samples: primary.samples,
      zonePercentages: primary.zonePercentages,
      avgHours: primary.avgHours,
      maxHours: primary.maxHours,
      minHours: primary.minHours,
      morningAvgHours: primary.morningAvgHours,
      afternoonAvgHours: primary.afternoonAvgHours,
      buildingShadowImpactPct,
      surfaceStats,
      seasonalComparison,
    };
    this.lastAnalysis = result;
    this.render();
    return result;
  }

  private computeSurfaceIrradianceStats(
    visibleObjs: SceneObject[],
    sunDirs: Array<{ dx: number; dy: number; dz: number; clearSky: ClearSkyComponents }>,
    terrainAvgKwh: number,
    stepHours: number
  ): SurfaceIrradianceStats {
    let roofSum = 0;
    let roofCount = 0;
    let roofPeak = 0;
    let facadeSum = 0;
    let facadeCount = 0;
    let facadeBlocked = 0;
    let facadeChecks = 0;

    for (const obj of visibleObjs) {
      if (obj.kind === 'tree') continue;
      // Roof sample point at center top
      const rx = obj.x;
      const ry = obj.y + obj.height + 0.15;
      const rz = obj.z;
      let roofKwh = 0;
      for (const sd of sunDirs) {
        let blocked = false;
        for (const other of visibleObjs) {
          if (other.id === obj.id) continue;
          if (rayHitsObject(rx, ry, rz, sd.dx, sd.dy, sd.dz, other)) {
            blocked = true;
            break;
          }
        }
        roofKwh += (computeSurfaceWm2(0, 1, 0, sd.dx, sd.dy, sd.dz, sd.clearSky, blocked) * stepHours) / 1000;
      }
      roofSum += roofKwh;
      roofCount += 1;
      if (roofKwh > roofPeak) roofPeak = roofKwh;

      // 4 cardinal facade midpoints
      if (obj.kind !== 'roof') {
        const normals: Array<[number, number, number, number]> = [
          [obj.width / 2 + 0.15, 0, 1, 0],
          [-(obj.width / 2 + 0.15), 0, -1, 0],
          [0, obj.depth / 2 + 0.15, 0, 1],
          [0, -(obj.depth / 2 + 0.15), 0, -1],
        ];
        const fy = obj.y + obj.height * 0.5;
        for (const [ox, oz, nx, nz] of normals) {
          let fKwh = 0;
          for (const sd of sunDirs) {
            const facingSun = nx * sd.dx + nz * sd.dz > 0.02;
            let blocked = !facingSun;
            if (facingSun) {
              for (const other of visibleObjs) {
                if (other.id === obj.id) continue;
                if (rayHitsObject(obj.x + ox, fy, obj.z + oz, sd.dx, sd.dy, sd.dz, other)) {
                  blocked = true;
                  break;
                }
              }
            }
            facadeChecks += 1;
            if (blocked) facadeBlocked += 1;
            fKwh += (computeSurfaceWm2(nx, 0, nz, sd.dx, sd.dy, sd.dz, sd.clearSky, blocked) * stepHours) / 1000;
          }
          facadeSum += fKwh;
          facadeCount += 1;
        }
      }
    }

    const liveSky = computeClearSkyIrradiance(this.sunPos.altitudeDeg);
    const livePeakWm2 = Math.round(
      computeSurfaceWm2(
        0,
        1,
        0,
        this.sunPos.direction.x,
        this.sunPos.direction.y,
        this.sunPos.direction.z,
        liveSky,
        false
      )
    );

    return {
      terrainAvgKwh: Number(terrainAvgKwh.toFixed(1)),
      roofAvgKwh: Number((roofCount > 0 ? roofSum / roofCount : terrainAvgKwh).toFixed(1)),
      roofPeakKwh: Number((roofPeak > 0 ? roofPeak : terrainAvgKwh).toFixed(1)),
      facadeAvgKwh: Number((facadeCount > 0 ? facadeSum / facadeCount : 0).toFixed(1)),
      facadeShadowPct: facadeChecks > 0 ? Math.round((facadeBlocked / facadeChecks) * 100) : 0,
      livePeakWm2,
    };
  }

  /** Compute heatmap color for any 3D surface point (facade, roof, or terrain) */
  private sampleSurfaceHeatColor(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    ny: number,
    nz: number,
    ignoreId: string | null,
    alpha: number
  ): string {
    const visibleObjs = this.objects.filter((o) => o.visible && o.id !== ignoreId);

    if (this.heatmapMetric === 'irradiance-live') {
      const clearSky = computeClearSkyIrradiance(this.sunPos.altitudeDeg);
      const facing = nx * this.sunPos.direction.x + ny * this.sunPos.direction.y + nz * this.sunPos.direction.z > 0.01;
      let blocked = !facing;
      if (facing && this.sunPos.altitudeDeg > 0.5) {
        for (const o of visibleObjs) {
          if (
            rayHitsObject(
              wx,
              wy,
              wz,
              this.sunPos.direction.x,
              this.sunPos.direction.y,
              this.sunPos.direction.z,
              o
            )
          ) {
            blocked = true;
            break;
          }
        }
      }
      const wm2 = computeSurfaceWm2(
        nx,
        ny,
        nz,
        this.sunPos.direction.x,
        this.sunPos.direction.y,
        this.sunPos.direction.z,
        clearSky,
        blocked
      );
      return rgbToCss(thermalRgb(wm2 / 950), alpha);
    }

    // Daily irradiance or shadow impact across dailySunSteps (weighted by selected month range!)
    const steps = this.dailySunSteps;
    if (steps.length === 0) return rgbToCss(thermalRgb(0), alpha);
    let kwh = 0;
    let blockedCount = 0;
    for (let s = 0; s < steps.length; s++) {
      const sd = steps[s];
      const facing = nx * sd.dx + ny * sd.dy + nz * sd.dz > 0.01;
      let blocked = !facing;
      if (facing) {
        for (const o of visibleObjs) {
          if (rayHitsObject(wx, wy, wz, sd.dx, sd.dy, sd.dz, o)) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) blockedCount += 1;
      kwh +=
        (computeSurfaceWm2(nx, ny, nz, sd.dx, sd.dy, sd.dz, sd.clearSky, blocked) *
          sd.weightHours) /
        1000;
    }

    if (this.heatmapMetric === 'shadow-impact') {
      return rgbToCss(shadowImpactRgb(blockedCount / steps.length), alpha);
    }
    return rgbToCss(thermalRgb(kwh / 7.5), alpha);
  }

  // ---- Isometric 3D Drawing ----

  private getObjectFootprintWorld(obj: SceneObject): Vec2[] {
    const rad = (obj.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const localPts: Vec2[] =
      obj.footprint && obj.footprint.length >= 3
        ? obj.footprint
        : [
            { x: -obj.width / 2, z: -obj.depth / 2 },
            { x: obj.width / 2, z: -obj.depth / 2 },
            { x: obj.width / 2, z: obj.depth / 2 },
            { x: -obj.width / 2, z: obj.depth / 2 },
          ];
    return localPts.map((p) => ({
      x: obj.x + p.x * cos - p.z * sin,
      z: obj.z + p.x * sin + p.z * cos,
    }));
  }

  private render(): void {
    if (this.disposed) return;
    const ctx = this.ctx;
    const w = this.container.clientWidth || 1440;
    const h = this.container.clientHeight || 900;

    // 1. Sky / Ground Backdrop (warm sunlit cream backdrop in full Analyze Magma mode!)
    const isDay = this.sunPos.altitudeDeg > 0.5;
    const isMagmaAnalyze =
      this.showHeatmap &&
      this.heatmapTargetObjectId === null &&
      this.heatmapSurfaces.terrain &&
      this.heatmapMetric === 'irradiance-daily';
    ctx.fillStyle = isMagmaAnalyze ? '#f9b784' : isDay ? '#c2c2c2' : '#232a36';
    ctx.fillRect(0, 0, w, h);

    // Subtle sky band near top
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.34);
    skyGrad.addColorStop(
      0,
      isMagmaAnalyze ? '#ffe9b8' : isDay ? '#cfe2f3' : '#141a26'
    );
    skyGrad.addColorStop(
      1,
      isMagmaAnalyze ? 'rgba(249,183,132,0)' : isDay ? 'rgba(194,194,194,0)' : 'rgba(35,42,54,0)'
    );
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h * 0.36);

    // 2. Architectural Metric Grid
    ctx.strokeStyle = isDay ? 'rgba(130, 130, 130, 0.35)' : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let g = -48; g <= 48; g += 4) {
      const a = this.project(g, 0, -48);
      const b = this.project(g, 0, 48);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();

      const c = this.project(-48, 0, g);
      const d = this.project(48, 0, g);
      ctx.beginPath();
      ctx.moveTo(c.sx, c.sy);
      ctx.lineTo(d.sx, d.sy);
      ctx.stroke();
    }

    // 3. Property / Garden Turf Patch or Stitched Map/Satellite Ground
    if (this.groundMap) {
      const half = this.groundMap.metersSpan / 2;
      const ox = this.groundMap.offsetX;
      const oz = this.groundMap.offsetZ;
      const pTL = this.project(ox - half, 0, oz - half);
      const pTR = this.project(ox + half, 0, oz - half);
      const pBL = this.project(ox - half, 0, oz + half);
      const iw = this.groundMap.canvas.width;
      const ih = this.groundMap.canvas.height;
      // Affine transform from tile canvas (0,0)-(iw,ih) onto projected isometric quad
      ctx.save();
      ctx.transform(
        (pTR.sx - pTL.sx) / iw,
        (pTR.sy - pTL.sy) / iw,
        (pBL.sx - pTL.sx) / ih,
        (pBL.sy - pTL.sy) / ih,
        pTL.sx,
        pTL.sy
      );
      ctx.globalAlpha = isDay ? 0.92 : 0.45;
      ctx.drawImage(this.groundMap.canvas, 0, 0);
      ctx.restore();
    }

    const gb = this.gardenBounds;
    const turfCorners = [
      this.project(gb.minX, 0, gb.minZ),
      this.project(gb.maxX, 0, gb.minZ),
      this.project(gb.maxX, 0, gb.maxZ),
      this.project(gb.minX, 0, gb.maxZ),
    ];
    ctx.beginPath();
    ctx.moveTo(turfCorners[0].sx, turfCorners[0].sy);
    turfCorners.slice(1).forEach((pt) => ctx.lineTo(pt.sx, pt.sy));
    ctx.closePath();
    ctx.fillStyle = this.groundMap
      ? 'rgba(184, 202, 160, 0.16)'
      : isDay
        ? '#b8caa0'
        : '#3a4638';
    ctx.fill();
    ctx.strokeStyle = this.groundMap ? 'rgba(255, 228, 52, 0.7)' : 'rgba(0,0,0,0.12)';
    ctx.lineWidth = this.groundMap ? 1.5 : 1;
    ctx.stroke();

    // 4. Solar Heatmap Overlay on Terrain (hidden if focused exclusively on a single 3D object)
    if (
      this.showHeatmap &&
      this.heatmapSurfaces.terrain &&
      this.heatmapTargetObjectId === null &&
      this.lastAnalysis
    ) {
      const res = this.lastAnalysis;
      const n = res.gridSize;
      const dx = (res.bounds.maxX - res.bounds.minX) / n;
      const dz = (res.bounds.maxZ - res.bounds.minZ) / n;
      const liveSky = computeClearSkyIrradiance(this.sunPos.altitudeDeg);
      const visibleObjs = this.objects.filter((o) => o.visible);

      for (const sample of res.samples) {
        const p0 = this.project(sample.x - dx / 2, 0.04, sample.z - dz / 2);
        const p1 = this.project(sample.x + dx / 2, 0.04, sample.z - dz / 2);
        const p2 = this.project(sample.x + dx / 2, 0.04, sample.z + dz / 2);
        const p3 = this.project(sample.x - dx / 2, 0.04, sample.z + dz / 2);
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.lineTo(p3.sx, p3.sy);
        ctx.closePath();

        if (this.heatmapMetric === 'garden-zones') {
          ctx.fillStyle = zoneCss(sample.zone, this.heatmapOpacity);
        } else if (this.heatmapMetric === 'shadow-impact') {
          ctx.fillStyle = rgbToCss(shadowImpactRgb(sample.shadowPct / 100), this.heatmapOpacity);
        } else if (this.heatmapMetric === 'irradiance-live') {
          let blocked = this.sunPos.altitudeDeg <= 0.5;
          if (!blocked) {
            for (const o of visibleObjs) {
              if (
                rayHitsObject(
                  sample.x,
                  0.25,
                  sample.z,
                  this.sunPos.direction.x,
                  this.sunPos.direction.y,
                  this.sunPos.direction.z,
                  o
                )
              ) {
                blocked = true;
                break;
              }
            }
          }
          const wm2 = computeSurfaceWm2(
            0,
            1,
            0,
            this.sunPos.direction.x,
            this.sunPos.direction.y,
            this.sunPos.direction.z,
            liveSky,
            blocked
          );
          ctx.fillStyle = rgbToCss(thermalRgb(wm2 / 950), this.heatmapOpacity);
        } else {
          ctx.fillStyle = rgbToCss(thermalRgb(sample.irradianceKwh / 7.5), this.heatmapOpacity);
        }
        ctx.fill();
      }
    }

    // 5. Compass Ring (ground circle under objects)
    this.drawCompassRing(ctx);

    // 6. Cast Shadows on Ground Plane (from exact sun direction)
    if (isDay && this.sunPos.direction.y > 0.05) {
      const sdx = -this.sunPos.direction.x / Math.max(0.14, this.sunPos.direction.y);
      const sdz = -this.sunPos.direction.z / Math.max(0.14, this.sunPos.direction.y);
      ctx.fillStyle = 'rgba(18, 25, 36, 0.34)';
      for (const obj of this.objects) {
        if (!obj.visible) continue;
        const base = this.getObjectFootprintWorld(obj);
        const topH = obj.y + obj.height;
        const shadowPts = base.map((p) => ({
          x: p.x + sdx * topH,
          z: p.z + sdz * topH,
        }));
        const all = [...base, ...shadowPts];
        const hull = this.convexHull(all);
        if (hull.length >= 3) {
          ctx.beginPath();
          const f = this.project(hull[0].x, 0.05, hull[0].z);
          ctx.moveTo(f.sx, f.sy);
          for (let i = 1; i < hull.length; i++) {
            const pp = this.project(hull[i].x, 0.05, hull[i].z);
            ctx.lineTo(pp.sx, pp.sy);
          }
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 7. Sort & Draw 3D Objects Back-to-Front
    const sorted = this.objects
      .filter((o) => o.visible)
      .map((o) => {
        const eff =
          this.gizmoDraftPatch && this.gizmoStartObj?.id === o.id
            ? { ...o, ...this.gizmoDraftPatch }
            : o;
        return { obj: eff, depth: this.project(eff.x, eff.y, eff.z).depth };
      })
      .sort((a, b) => a.depth - b.depth);

    for (const { obj } of sorted) {
      this.drawObject3D(ctx, obj, isDay);
    }

    // 8. Solar Path Arc, Garden Markers, Interactive 3D Gizmo & Cardinal Badges
    this.drawGardenMarkers(ctx);
    this.drawCompassLabels(ctx);
    this.drawSelectedGizmo(ctx);
    if (this.showSunPath && this.sunArcPoints.length >= 2) {
      ctx.beginPath();
      this.sunArcPoints.forEach((pt, idx) => {
        const sp = this.project(pt.x, pt.y, pt.z);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.strokeStyle = '#ffe434';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      if (this.sunPos.altitudeDeg > 0) {
        const orb = this.project(
          this.sunPos.direction.x * 36,
          this.sunPos.direction.y * 36,
          this.sunPos.direction.z * 36
        );
        ctx.beginPath();
        ctx.arc(orb.sx, orb.sy, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#ffe434';
        ctx.fill();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // 9. Polygon Draw Preview
    if (this.drawPoints.length > 0) {
      ctx.strokeStyle = '#ffe434';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      this.drawPoints.forEach((p, idx) => {
        const sp = this.project(p.x, 0.2, p.z);
        if (idx === 0) ctx.moveTo(sp.sx, sp.sy);
        else ctx.lineTo(sp.sx, sp.sy);
      });
      ctx.stroke();
      this.drawPoints.forEach((p, idx) => {
        const sp = this.project(p.x, 0.2, p.z);
        ctx.beginPath();
        ctx.arc(sp.sx, sp.sy, 5, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#000000' : '#ffe434';
        ctx.fill();
      });
    }

    // 10. Probe Pin
    if (this.inspectPt) {
      const base = this.project(this.inspectPt.x, 0, this.inspectPt.z);
      const top = this.project(this.inspectPt.x, 2.8, this.inspectPt.z);
      ctx.strokeStyle = '#111111';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(base.sx, base.sy);
      ctx.lineTo(top.sx, top.sy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(top.sx, top.sy, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe434';
      ctx.fill();
      ctx.stroke();
    }
  }

  private getActiveObjectWithDraft(id: string): SceneObject | null {
    const base = this.objects.find((o) => o.id === id);
    if (!base) return null;
    if (this.gizmoDraftPatch && this.gizmoStartObj?.id === id) {
      return { ...base, ...this.gizmoDraftPatch };
    }
    return base;
  }

  private getGizmoHandlePositions(obj: SceneObject): Array<{
    kind: 'move-xz' | 'move-y' | 'rotate-y' | 'scale-h' | 'scale-w' | 'scale-d';
    sx: number;
    sy: number;
    color: string;
    label: string;
  }> {
    const cx = obj.x;
    const cz = obj.z;
    const topY = obj.y + obj.height;
    const rad = (obj.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    if (this.transformMode === 'translate') {
      const center = this.project(cx, obj.y + obj.height * 0.5, cz);
      const lift = this.project(cx, topY + 2.8, cz);
      return [
        { kind: 'move-xz', sx: center.sx, sy: center.sy, color: '#ffe434', label: 'Move' },
        { kind: 'move-y', sx: lift.sx, sy: lift.sy, color: '#22c55e', label: 'Lift Y' },
      ];
    }

    if (this.transformMode === 'rotate') {
      const ringR = Math.max(3.6, Math.max(obj.width, obj.depth) * 0.65 + 1.4);
      const knob = this.project(cx + cos * ringR, obj.y + 0.4, cz + sin * ringR);
      return [
        { kind: 'rotate-y', sx: knob.sx, sy: knob.sy, color: '#ffe434', label: 'Rotate' },
      ];
    }

    // Scale / Resize handles: Top Height, +Width (local X), +Depth (local Z)
    const hPt = this.project(cx, topY + 1.6, cz);
    const wPt = this.project(
      cx + (obj.width / 2 + 1.5) * cos,
      obj.y + obj.height * 0.5,
      cz + (obj.width / 2 + 1.5) * sin
    );
    const dPt = this.project(
      cx - (obj.depth / 2 + 1.5) * sin,
      obj.y + obj.height * 0.5,
      cz + (obj.depth / 2 + 1.5) * cos
    );
    return [
      { kind: 'scale-h', sx: hPt.sx, sy: hPt.sy, color: '#22c55e', label: 'Height' },
      { kind: 'scale-w', sx: wPt.sx, sy: wPt.sy, color: '#ef4444', label: 'Width' },
      { kind: 'scale-d', sx: dPt.sx, sy: dPt.sy, color: '#3b82f6', label: 'Depth' },
    ];
  }

  private drawSelectedGizmo(ctx: CanvasRenderingContext2D): void {
    if (!this.selectedId || this.toolMode === 'draw-polygon' || this.toolMode === 'place-marker') {
      return;
    }
    const obj = this.getActiveObjectWithDraft(this.selectedId);
    if (!obj || !obj.visible) return;

    const center = this.project(obj.x, obj.y + obj.height * 0.5, obj.z);
    const top = this.project(obj.x, obj.y + obj.height, obj.z);

    if (this.transformMode === 'translate') {
      // X (red), Z (blue), Y (green) axis arrows
      const xEnd = this.project(obj.x + Math.max(4, obj.width * 0.6), obj.y + obj.height * 0.5, obj.z);
      const zEnd = this.project(obj.x, obj.y + obj.height * 0.5, obj.z + Math.max(4, obj.depth * 0.6));
      const yEnd = this.project(obj.x, obj.y + obj.height + 2.8, obj.z);
      this.drawGizmoArrow(ctx, center.sx, center.sy, xEnd.sx, xEnd.sy, '#ef4444');
      this.drawGizmoArrow(ctx, center.sx, center.sy, zEnd.sx, zEnd.sy, '#3b82f6');
      this.drawGizmoArrow(ctx, top.sx, top.sy, yEnd.sx, yEnd.sy, '#22c55e');
    } else if (this.transformMode === 'rotate') {
      const ringR = Math.max(3.6, Math.max(obj.width, obj.depth) * 0.65 + 1.4);
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const p = this.project(obj.x + Math.cos(a) * ringR, obj.y + 0.4, obj.z + Math.sin(a) * ringR);
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.strokeStyle = '#ffe434';
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      // Scale arms from object center/top to resize handles
      const handles = this.getGizmoHandlePositions(obj);
      for (const h of handles) {
        const from = h.kind === 'scale-h' ? top : center;
        ctx.beginPath();
        ctx.moveTo(from.sx, from.sy);
        ctx.lineTo(h.sx, h.sy);
        ctx.strokeStyle = h.color;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
    }

    // Draw interactive draggable handle knobs
    const handles = this.getGizmoHandlePositions(obj);
    for (const h of handles) {
      ctx.beginPath();
      ctx.arc(h.sx, h.sy, 8, 0, Math.PI * 2);
      ctx.fillStyle = h.color;
      ctx.fill();
      ctx.strokeStyle = '#111111';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  private drawGizmoArrow(
    ctx: CanvasRenderingContext2D,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string
  ): void {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();

    const ang = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - 9 * Math.cos(ang - 0.45), y2 - 9 * Math.sin(ang - 0.45));
    ctx.lineTo(x2 - 9 * Math.cos(ang + 0.45), y2 - 9 * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  private drawGardenMarkers(ctx: CanvasRenderingContext2D): void {
    const compact = (this.container.clientWidth || 1440) < 520;
    for (const m of this.markers) {
      const preset = GARDEN_MARKER_PRESETS[m.kind];
      const base = this.project(m.x, 0.05, m.z);
      const top = this.project(m.x, 2.2, m.z);
      ctx.strokeStyle = '#14171f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(base.sx, base.sy);
      ctx.lineTo(top.sx, top.sy);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(top.sx, top.sy, compact ? 4.5 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = preset.color;
      ctx.fill();
      ctx.strokeStyle = '#14171f';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Compact label pill
      ctx.font = compact ? '700 9.5px system-ui, sans-serif' : '700 10.5px system-ui, sans-serif';
      const maxChars = compact ? 15 : 22;
      const label = m.name.length > maxChars ? `${m.name.slice(0, maxChars - 1)}…` : m.name;
      const tw = ctx.measureText(label).width;
      const px = top.sx - tw / 2 - 5;
      const py = top.sy - (compact ? 21 : 24);
      const ph = compact ? 15 : 16;
      ctx.fillStyle = 'rgba(20, 23, 31, 0.88)';
      ctx.beginPath();
      ctx.roundRect(px, py, tw + 10, ph, 4);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, top.sx, py + ph / 2 + 0.5);
    }
  }

  private drawCompassRing(ctx: CanvasRenderingContext2D): void {
    const r = 38;
    ctx.beginPath();
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const p = this.project(Math.cos(a) * r, 0.04, Math.sin(a) * r);
      if (i === 0) ctx.moveTo(p.sx, p.sy);
      else ctx.lineTo(p.sx, p.sy);
    }
    ctx.strokeStyle = 'rgba(30, 30, 30, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private drawCompassLabels(ctx: CanvasRenderingContext2D): void {
    const r = 38;
    const labels = [
      { t: 'N', x: 0, z: -(r + 2.6), hi: true },
      { t: 'E', x: r + 2.6, z: 0, hi: false },
      { t: 'S', x: 0, z: r + 2.6, hi: false },
      { t: 'W', x: -(r + 2.6), z: 0, hi: false },
    ];
    for (const l of labels) {
      const p = this.project(l.x, 0.5, l.z);
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 11, 0, Math.PI * 2);
      ctx.fillStyle = l.hi ? '#ffe434' : '#1f2328';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = l.hi ? '#000000' : '#ffffff';
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(l.t, p.sx, p.sy + 0.5);
    }
  }

  private drawObject3D(ctx: CanvasRenderingContext2D, obj: SceneObject, isDay: boolean): void {
    const isSel = obj.id === this.selectedId;
    const baseColor = obj.color || '#e5e3dc';

    const isObjHeatEnabled =
      this.showHeatmap &&
      this.heatmapMetric !== 'garden-zones' &&
      (this.heatmapTargetObjectId === null || this.heatmapTargetObjectId === obj.id);

    if (obj.kind === 'tree' && obj.treeStyle !== 'hedge') {
      const base = this.project(obj.x, obj.y, obj.z);
      const top = this.project(obj.x, obj.y + obj.height * 0.78, obj.z);
      ctx.strokeStyle = isObjHeatEnabled ? '#4c1d68' : '#6b4f3a';
      ctx.lineWidth = Math.max(2.5, this.zoom * 0.32);
      ctx.beginPath();
      ctx.moveTo(base.sx, base.sy);
      ctx.lineTo(top.sx, top.sy);
      ctx.stroke();

      const canopyR = Math.max(8, ((obj.width + obj.depth) / 4) * this.zoom * 0.9);
      if (isObjHeatEnabled) {
        // Silky spherical solar potential gradient on trees (sunlit crown -> violet shade base)
        const grad = ctx.createRadialGradient(
          top.sx - canopyR * 0.25,
          top.sy - canopyR * 0.3,
          canopyR * 0.1,
          top.sx,
          top.sy,
          canopyR
        );
        grad.addColorStop(0, '#fff5c4');
        grad.addColorStop(0.45, '#f2906b');
        grad.addColorStop(0.8, '#8d2d74');
        grad.addColorStop(1, '#311557');
        ctx.beginPath();
        ctx.arc(top.sx, top.sy, canopyR, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(44,20,83,0.4)';
        ctx.lineWidth = isSel ? 2.5 : 1;
        ctx.stroke();
        return;
      }

      if (obj.treeStyle === 'palm') {
        // Radiating tropical palm fronds
        const frondCount = 8;
        for (let i = 0; i < frondCount; i++) {
          const ang = (i / frondCount) * Math.PI * 2;
          const tipX = top.sx + Math.cos(ang) * canopyR * 1.15;
          const tipY = top.sy + Math.sin(ang) * canopyR * 0.68 + 4;
          ctx.beginPath();
          ctx.moveTo(top.sx, top.sy);
          ctx.quadraticCurveTo(
            top.sx + Math.cos(ang) * canopyR * 0.65,
            top.sy + Math.sin(ang) * canopyR * 0.25 - 5,
            tipX,
            tipY
          );
          ctx.strokeStyle = isDay ? baseColor : '#28452a';
          ctx.lineWidth = Math.max(2.2, this.zoom * 0.35);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(top.sx, top.sy, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = isSel ? '#ffe434' : '#2d5c2b';
        ctx.fill();
        return;
      }

      if (obj.treeStyle === 'conifer') {
        const apex = this.project(obj.x, obj.y + obj.height, obj.z);
        const mid = this.project(obj.x, obj.y + obj.height * 0.25, obj.z);
        ctx.beginPath();
        ctx.moveTo(apex.sx, apex.sy);
        ctx.lineTo(mid.sx - canopyR * 0.85, mid.sy);
        ctx.lineTo(mid.sx + canopyR * 0.85, mid.sy);
        ctx.closePath();
        ctx.fillStyle = isDay ? baseColor : '#23422b';
        ctx.fill();
        ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.22)';
        ctx.lineWidth = isSel ? 2.5 : 1;
        ctx.stroke();
        return;
      }

      ctx.beginPath();
      ctx.arc(top.sx, top.sy, canopyR, 0, Math.PI * 2);
      ctx.fillStyle = isDay ? baseColor : '#28452a';
      ctx.fill();
      ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.22)';
      ctx.lineWidth = isSel ? 3 : 1;
      ctx.stroke();
      return;
    }

    const baseWorld = this.getObjectFootprintWorld(obj);
    const bot = baseWorld.map((p) => this.project(p.x, obj.y, p.z));

    if (obj.kind === 'roof' && baseWorld.length === 4) {
      const style = obj.roofStyle ?? 'gable';
      const heatRoof =
        isObjHeatEnabled && (this.heatmapSurfaces.roofs || this.heatmapTargetObjectId === obj.id);
      const apex = this.project(obj.x, obj.y + obj.height, obj.z);
      if (style === 'pyramid') {
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          ctx.beginPath();
          ctx.moveTo(bot[i].sx, bot[i].sy);
          ctx.lineTo(bot[j].sx, bot[j].sy);
          ctx.lineTo(apex.sx, apex.sy);
          ctx.closePath();
          if (heatRoof) {
            const mx = (baseWorld[i].x + baseWorld[j].x + obj.x) / 3;
            const mz = (baseWorld[i].z + baseWorld[j].z + obj.z) / 3;
            const ex = baseWorld[j].x - baseWorld[i].x;
            const ez = baseWorld[j].z - baseWorld[i].z;
            const len = Math.hypot(ex, ez) || 1;
            const nx = (ez / len) * 0.55;
            const nz = (-ex / len) * 0.55;
            const ny = 0.83;
            ctx.fillStyle = this.sampleSurfaceHeatColor(
              mx,
              obj.y + obj.height * 0.55,
              mz,
              nx,
              ny,
              nz,
              obj.id,
              0.94
            );
          } else {
            ctx.fillStyle = this.shadeHex(baseColor, i % 2 === 0 ? (isDay ? 4 : -35) : (isDay ? -18 : -50));
          }
          ctx.fill();
          ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.18)';
          ctx.lineWidth = isSel ? 2.2 : 1;
          ctx.stroke();
        }
        return;
      }

      // Gable / Hip pitched ridge along width (local X axis)
      const rad = (obj.rotationDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const ridgeHalf = style === 'hip' ? Math.max(0.5, obj.width / 2 - obj.depth * 0.35) : obj.width / 2;
      const rLeft = this.project(obj.x - ridgeHalf * cos, obj.y + obj.height, obj.z - ridgeHalf * sin);
      const rRight = this.project(obj.x + ridgeHalf * cos, obj.y + obj.height, obj.z + ridgeHalf * sin);
      // Slope normal tilt
      const slopeTilt = Math.atan2(obj.height, Math.max(0.5, obj.depth / 2));
      const nySlope = Math.cos(slopeTilt);
      const nhSlope = Math.sin(slopeTilt);
      const faceNormals: Array<[number, number, number, number, number]> = [
        // North slope (-local Z)
        [sin * nhSlope, nySlope, -cos * nhSlope, obj.x + sin * (obj.depth * 0.25), obj.z - cos * (obj.depth * 0.25)],
        // South slope (+local Z)
        [-sin * nhSlope, nySlope, cos * nhSlope, obj.x - sin * (obj.depth * 0.25), obj.z + cos * (obj.depth * 0.25)],
        // East gable (+local X)
        [cos, 0.15, sin, obj.x + cos * (obj.width * 0.5), obj.z + sin * (obj.width * 0.5)],
        // West gable (-local X)
        [-cos, 0.15, -sin, obj.x - cos * (obj.width * 0.5), obj.z - sin * (obj.width * 0.5)],
      ];
      const faces = [
        [bot[0], bot[1], rRight, rLeft],
        [bot[2], bot[3], rLeft, rRight],
        [bot[1], bot[2], rRight],
        [bot[3], bot[0], rLeft],
      ];
      faces.forEach((poly, idx) => {
        ctx.beginPath();
        ctx.moveTo(poly[0].sx, poly[0].sy);
        for (let k = 1; k < poly.length; k++) ctx.lineTo(poly[k].sx, poly[k].sy);
        ctx.closePath();
        if (heatRoof) {
          const [fnx, fny, fnz, fx, fz] = faceNormals[idx];
          ctx.fillStyle = this.sampleSurfaceHeatColor(
            fx,
            obj.y + obj.height * 0.6,
            fz,
            fnx,
            fny,
            fnz,
            obj.id,
            0.94
          );
        } else {
          ctx.fillStyle = this.shadeHex(baseColor, idx === 0 ? (isDay ? 8 : -32) : idx === 1 ? (isDay ? -10 : -45) : (isDay ? -22 : -55));
        }
        ctx.fill();
        ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.18)';
        ctx.lineWidth = isSel ? 2.2 : 1;
        ctx.stroke();
      });
      return;
    }

    const top = baseWorld.map((p) => this.project(p.x, obj.y + obj.height, p.z));
    const heatFacade =
      isObjHeatEnabled && (this.heatmapSurfaces.facades || this.heatmapTargetObjectId === obj.id);
    const heatRoof =
      isObjHeatEnabled && (this.heatmapSurfaces.roofs || this.heatmapTargetObjectId === obj.id);

    // Side walls (when Facade Heatmap is ON, subdivide each facade into 3 vertical elevation bands!)
    for (let i = 0; i < bot.length; i++) {
      const j = (i + 1) % bot.length;
      if (heatFacade) {
        const ax = baseWorld[i].x;
        const az = baseWorld[i].z;
        const bx = baseWorld[j].x;
        const bz = baseWorld[j].z;
        const ex = bx - ax;
        const ez = bz - az;
        const elen = Math.hypot(ex, ez) || 1;
        // Outward normal pointing away from object centroid
        let nx = ez / elen;
        let nz = -ex / elen;
        const midX = (ax + bx) / 2;
        const midZ = (az + bz) / 2;
        if (nx * (midX - obj.x) + nz * (midZ - obj.z) < 0) {
          nx = -nx;
          nz = -nz;
        }
        const bands = 3;
        for (let b = 0; b < bands; b++) {
          const y0 = obj.y + (obj.height * b) / bands;
          const y1 = obj.y + (obj.height * (b + 1)) / bands;
          const p00 = this.project(ax, y0, az);
          const p10 = this.project(bx, y0, bz);
          const p11 = this.project(bx, y1, bz);
          const p01 = this.project(ax, y1, az);
          ctx.beginPath();
          ctx.moveTo(p00.sx, p00.sy);
          ctx.lineTo(p10.sx, p10.sy);
          ctx.lineTo(p11.sx, p11.sy);
          ctx.lineTo(p01.sx, p01.sy);
          ctx.closePath();
          ctx.fillStyle = this.sampleSurfaceHeatColor(
            midX + nx * 0.12,
            (y0 + y1) * 0.5,
            midZ + nz * 0.12,
            nx,
            0,
            nz,
            obj.id,
            0.94
          );
          ctx.fill();
        }
        // Subtle facade outline
        ctx.beginPath();
        ctx.moveTo(bot[i].sx, bot[i].sy);
        ctx.lineTo(bot[j].sx, bot[j].sy);
        ctx.lineTo(top[j].sx, top[j].sy);
        ctx.lineTo(top[i].sx, top[i].sy);
        ctx.closePath();
        ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.22)';
        ctx.lineWidth = isSel ? 2.2 : 0.9;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(bot[i].sx, bot[i].sy);
        ctx.lineTo(bot[j].sx, bot[j].sy);
        ctx.lineTo(top[j].sx, top[j].sy);
        ctx.lineTo(top[i].sx, top[i].sy);
        ctx.closePath();
        ctx.fillStyle = this.shadeHex(baseColor, i % 2 === 0 ? (isDay ? -14 : -48) : (isDay ? -26 : -58));
        ctx.fill();
        ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.16)';
        ctx.lineWidth = isSel ? 2.2 : 1;
        ctx.stroke();
      }
    }

    // Roof / Top face
    ctx.beginPath();
    ctx.moveTo(top[0].sx, top[0].sy);
    for (let i = 1; i < top.length; i++) ctx.lineTo(top[i].sx, top[i].sy);
    ctx.closePath();
    if (heatRoof) {
      ctx.fillStyle = this.sampleSurfaceHeatColor(
        obj.x,
        obj.y + obj.height + 0.12,
        obj.z,
        0,
        1,
        0,
        obj.id,
        0.95
      );
    } else {
      ctx.fillStyle = this.shadeHex(baseColor, isDay ? 6 : -35);
    }
    ctx.fill();
    ctx.strokeStyle = isSel ? '#ffe434' : 'rgba(0,0,0,0.2)';
    ctx.lineWidth = isSel ? 2.5 : 1;
    ctx.stroke();
  }

  private shadeHex(hex: string, delta: number): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return hex;
    const r = Math.max(0, Math.min(255, parseInt(clean.slice(0, 2), 16) + delta));
    const g = Math.max(0, Math.min(255, parseInt(clean.slice(2, 4), 16) + delta));
    const b = Math.max(0, Math.min(255, parseInt(clean.slice(4, 6), 16) + delta));
    return `rgb(${r}, ${g}, ${b})`;
  }

  private convexHull(points: Vec2[]): Vec2[] {
    if (points.length <= 3) return points;
    const pts = [...points].sort((a, b) => (a.x === b.x ? a.z - b.z : a.x - b.x));
    const cross = (o: Vec2, a: Vec2, b: Vec2) =>
      (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
    const lower: Vec2[] = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
        lower.pop();
      }
      lower.push(p);
    }
    const upper: Vec2[] = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
        upper.pop();
      }
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  // ---- Pointer Events ----

  private snapValue(val: number, step: number): number {
    return this.snapEnabled ? Math.round(val / step) * step : val;
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.isPointerDown = true;
    this.pointerStart = { x: e.clientX, y: e.clientY };
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.activeGizmoHandle = null;
    this.gizmoDraftPatch = null;

    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    // 1. Check if pointer hit an active 3D gizmo handle on the selected object
    if (
      this.selectedId &&
      this.toolMode !== 'draw-polygon' &&
      this.toolMode !== 'place-marker' &&
      this.toolMode !== 'inspect-point'
    ) {
      const selObj = this.objects.find((o) => o.id === this.selectedId);
      if (selObj && selObj.visible) {
        const handles = this.getGizmoHandlePositions(selObj);
        for (const h of handles) {
          if (Math.hypot(px - h.sx, py - h.sy) <= 15) {
            this.activeGizmoHandle = h.kind;
            this.gizmoStartObj = { ...selObj };
            this.gizmoStartGround = this.screenToGround(px, py);
            this.gizmoStartAngle = Math.atan2(
              this.gizmoStartGround.z - selObj.z,
              this.gizmoStartGround.x - selObj.x
            );
            this.canvas.style.cursor = 'grabbing';
            return;
          }
        }
      }
    }

    if (this.toolMode === 'move' && this.selectedId) {
      const selObj = this.objects.find((o) => o.id === this.selectedId);
      if (selObj) {
        this.activeGizmoHandle = 'move-xz';
        this.gizmoStartObj = { ...selObj };
        this.gizmoStartGround = this.screenToGround(px, py);
        this.canvas.style.cursor = 'grabbing';
        return;
      }
    }

    this.draggingOrbit = true;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isPointerDown) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };

    if (this.activeGizmoHandle && this.gizmoStartObj) {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const curG = this.screenToGround(px, py);
      const start = this.gizmoStartObj;
      let patch: ObjectTransformPatch = {};
      let label = '';

      if (this.activeGizmoHandle === 'move-xz') {
        const nx = Number(this.snapValue(start.x + (curG.x - this.gizmoStartGround.x), 0.5).toFixed(1));
        const nz = Number(this.snapValue(start.z + (curG.z - this.gizmoStartGround.z), 0.5).toFixed(1));
        patch = { x: nx, z: nz };
        label = `Move: X ${nx}m, Z ${nz}m`;
      } else if (this.activeGizmoHandle === 'move-y') {
        const deltaMeters = (this.pointerStart.y - e.clientY) / Math.max(3, this.zoom * Math.cos(this.pitch));
        const ny = Number(Math.max(0, this.snapValue(start.y + deltaMeters, 0.25)).toFixed(2));
        patch = { y: ny };
        label = `Elevation: Y ${ny}m`;
      } else if (this.activeGizmoHandle === 'rotate-y') {
        const curAng = Math.atan2(curG.z - start.z, curG.x - start.x);
        const deltaDeg = ((curAng - this.gizmoStartAngle) * 180) / Math.PI;
        const rot = Math.round(this.snapValue(start.rotationDeg + deltaDeg, 15)) % 360;
        patch = { rotationDeg: rot };
        label = `Rotate: ${rot}°`;
      } else if (this.activeGizmoHandle === 'scale-h') {
        const deltaMeters = (this.pointerStart.y - e.clientY) / Math.max(3, this.zoom * Math.cos(this.pitch));
        const nh = Number(Math.max(0.5, Math.min(60, this.snapValue(start.height + deltaMeters, 0.25))).toFixed(2));
        patch = { height: nh };
        label = `Height: ${nh}m`;
      } else if (this.activeGizmoHandle === 'scale-w') {
        const rad = (start.rotationDeg * Math.PI) / 180;
        const proj =
          (curG.x - this.gizmoStartGround.x) * Math.cos(rad) +
          (curG.z - this.gizmoStartGround.z) * Math.sin(rad);
        const nw = Number(Math.max(0.6, Math.min(80, this.snapValue(start.width + proj * 2, 0.5))).toFixed(1));
        patch = { width: nw };
        if (start.footprint) {
          const factor = nw / Math.max(0.5, start.width);
          patch.footprint = start.footprint.map((p) => ({
            x: Number((p.x * factor).toFixed(2)),
            z: p.z,
          }));
        }
        label = `Width: ${nw}m`;
      } else if (this.activeGizmoHandle === 'scale-d') {
        const rad = (start.rotationDeg * Math.PI) / 180;
        const proj =
          -(curG.x - this.gizmoStartGround.x) * Math.sin(rad) +
          (curG.z - this.gizmoStartGround.z) * Math.cos(rad);
        const nd = Number(Math.max(0.6, Math.min(80, this.snapValue(start.depth + proj * 2, 0.5))).toFixed(1));
        patch = { depth: nd };
        if (start.footprint) {
          const factor = nd / Math.max(0.5, start.depth);
          patch.footprint = start.footprint.map((p) => ({
            x: p.x,
            z: Number((p.z * factor).toFixed(2)),
          }));
        }
        label = `Depth: ${nd}m`;
      }

      this.gizmoDraftPatch = patch;
      this.callbacks.onTransformLiveLabel?.(label);
      this.render();
      return;
    }

    if (this.draggingOrbit) {
      this.yaw += dx * 0.008;
      this.pitch = Math.max(0.25, Math.min(1.48, this.pitch + dy * 0.006));
      this.render();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const moved = Math.hypot(e.clientX - this.pointerStart.x, e.clientY - this.pointerStart.y);
    const hadGizmo = this.activeGizmoHandle !== null;
    const draft = this.gizmoDraftPatch;
    const startObj = this.gizmoStartObj;

    this.isPointerDown = false;
    this.draggingOrbit = false;
    this.activeGizmoHandle = null;
    this.gizmoDraftPatch = null;
    this.gizmoStartObj = null;
    this.callbacks.onTransformLiveLabel?.(null);
    this.canvas.style.cursor =
      this.toolMode === 'draw-polygon' ||
      this.toolMode === 'inspect-point' ||
      this.toolMode === 'place-marker'
        ? 'crosshair'
        : this.toolMode === 'move'
          ? 'grab'
          : 'default';

    if (hadGizmo) {
      if (draft && startObj && moved > 3) {
        this.callbacks.onTransformObject(startObj.id, draft);
      }
      this.render();
      return;
    }

    if (moved > 6) return;
    const rect = this.canvas.getBoundingClientRect();
    const g = this.screenToGround(e.clientX - rect.left, e.clientY - rect.top);

    if (this.toolMode === 'place-marker') {
      const sx = Number((Math.round(g.x * 2) / 2).toFixed(1));
      const sz = Number((Math.round(g.z * 2) / 2).toFixed(1));
      this.callbacks.onPlaceMarker(sx, sz);
      return;
    }

    if (this.toolMode === 'draw-polygon') {
      const snapped = { x: Math.round(g.x * 2) / 2, z: Math.round(g.z * 2) / 2 };
      this.drawPoints = [...this.drawPoints, snapped];
      this.callbacks.onPolygonPointsChange(this.drawPoints);
      this.render();
      return;
    }

    if (this.toolMode === 'inspect-point' || this.viewMode === 'analyze') {
      // Check if user clicked on a 3D object first (to inspect that 3D object's roof/facade solar potential!)
      let clickedObj: SceneObject | null = null;
      for (let i = this.objects.length - 1; i >= 0; i--) {
        const o = this.objects[i];
        if (!o.visible) continue;
        if (
          Math.abs(g.x - o.x) <= Math.max(1.5, o.width / 2) &&
          Math.abs(g.z - o.z) <= Math.max(1.5, o.depth / 2)
        ) {
          clickedObj = o;
          break;
        }
      }

      const visibleObjs = this.objects.filter(
        (o) => o.visible && (!clickedObj || o.id !== clickedObj.id)
      );
      const px = clickedObj ? clickedObj.x : g.x;
      const py = clickedObj ? clickedObj.y + clickedObj.height + 0.15 : 0.25;
      const pz = clickedObj ? clickedObj.z : g.z;
      const surface: PointInspection['surface'] = clickedObj
        ? clickedObj.kind === 'custom-model'
          ? 'object'
          : clickedObj.kind === 'roof'
            ? 'roof'
            : 'roof'
        : 'terrain';

      let mH = 0;
      let aH = 0;
      let kwh = 0;
      let blockedCount = 0;
      for (const sd of this.dailySunSteps) {
        let blocked = false;
        for (const o of visibleObjs) {
          if (rayHitsObject(px, py, pz, sd.dx, sd.dy, sd.dz, o)) {
            blocked = true;
            break;
          }
        }
        if (blocked) blockedCount += 1;
        else if (sd.isMorning) mH += sd.weightHours;
        else aH += sd.weightHours;
        kwh += (computeSurfaceWm2(0, 1, 0, sd.dx, sd.dy, sd.dz, sd.clearSky, blocked) * sd.weightHours) / 1000;
      }

      // Compute 12-month profile for clicked surface
      const monthlyKwh: number[] = [];
      for (let m = 0; m < 12; m++) {
        const mm = String(m + 1).padStart(2, '0');
        const dateIso = `${this.lastSunParams.year}-${mm}-15`;
        let dayKwh = 0;
        for (let min = 0; min < 1440; min += 90) {
          const pos = computeSolarPosition(
            this.lastSunParams.lat,
            this.lastSunParams.lng,
            dateIso,
            min + 45,
            this.lastSunParams.tzOffsetHours
          );
          if (pos.altitudeDeg <= 2) continue;
          let blocked = false;
          for (const o of visibleObjs) {
            if (rayHitsObject(px, py, pz, pos.direction.x, pos.direction.y, pos.direction.z, o)) {
              blocked = true;
              break;
            }
          }
          const sky = computeClearSkyIrradiance(pos.altitudeDeg);
          dayKwh +=
            (computeSurfaceWm2(0, 1, 0, pos.direction.x, pos.direction.y, pos.direction.z, sky, blocked) *
              1.5) /
            1000;
        }
        monthlyKwh.push(Math.round(dayKwh * DAYS_IN_MONTH[m]));
      }

      const liveSky = computeClearSkyIrradiance(this.sunPos.altitudeDeg);
      let blockedNow = this.sunPos.altitudeDeg <= 0.5;
      if (!blockedNow) {
        for (const o of visibleObjs) {
          if (
            rayHitsObject(
              px,
              py,
              pz,
              this.sunPos.direction.x,
              this.sunPos.direction.y,
              this.sunPos.direction.z,
              o
            )
          ) {
            blockedNow = true;
            break;
          }
        }
      }
      const liveWm2 = Math.round(
        computeSurfaceWm2(
          0,
          1,
          0,
          this.sunPos.direction.x,
          this.sunPos.direction.y,
          this.sunPos.direction.z,
          liveSky,
          blockedNow
        )
      );

      const total = mH + aH;
      this.inspectPt = { x: px, z: pz };
      this.callbacks.onInspectPoint({
        x: Number(px.toFixed(1)),
        y: clickedObj ? Number((clickedObj.y + clickedObj.height).toFixed(1)) : undefined,
        z: Number(pz.toFixed(1)),
        surface,
        objectName: clickedObj ? clickedObj.name : 'Terrain / Ground',
        totalHours: Number(total.toFixed(1)),
        morningHours: Number(mH.toFixed(1)),
        afternoonHours: Number(aH.toFixed(1)),
        irradianceKwh: Number(kwh.toFixed(2)),
        periodKwh: Math.round(kwh * this.rangeTotalDays),
        liveWm2,
        shadowPct:
          this.dailySunSteps.length > 0
            ? Math.round((blockedCount / this.dailySunSteps.length) * 100)
            : 100,
        monthlyKwh,
        zone: classifyZone(total, 'full-day'),
      });
      this.render();
      return;
    }

    // Hit-test visible objects by proximity to ground click
    let hit: SceneObject | null = null;
    for (let i = this.objects.length - 1; i >= 0; i--) {
      const o = this.objects[i];
      if (!o.visible) continue;
      if (
        Math.abs(g.x - o.x) <= Math.max(1.5, o.width / 2) &&
        Math.abs(g.z - o.z) <= Math.max(1.5, o.depth / 2)
      ) {
        hit = o;
        break;
      }
    }
    this.callbacks.onSelectObject(hit ? hit.id : null);
  };

  private onDoubleClick = (): void => {
    if (this.toolMode === 'draw-polygon' && this.drawPoints.length >= 3) {
      this.finishDrawPolygon();
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoom = Math.max(4, Math.min(24, this.zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
    this.render();
  };

  public dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
