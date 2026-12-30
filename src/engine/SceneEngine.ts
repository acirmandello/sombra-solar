import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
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
  RoofStyle,
  SceneObject,
  SolarAnalysisMode,
  SolarAnalysisResult,
  SolarGridSample,
  SurfaceIrradianceStats,
  ToolMode,
  TransformGizmoMode,
  TreeStyle,
  Vec2,
} from '../types';
import { instantiateCustomModel } from './customModelStore';
import { FallbackCanvasEngine } from './FallbackCanvasEngine';
import {
  buildMonthRangeSunSamples,
  computeClearSkyIrradiance,
  computeSurfaceWm2,
  DAYS_IN_MONTH,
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

export interface SceneEngineCallbacks {
  onSelectObject: (id: string | null) => void;
  onMoveObject: (id: string, x: number, z: number) => void;
  onTransformObject: (id: string, patch: ObjectTransformPatch) => void;
  onTransformLiveLabel?: (label: string | null) => void;
  onPolygonPointsChange: (points: Vec2[]) => void;
  onPolygonComplete: (points: Vec2[]) => void;
  onInspectPoint: (inspection: PointInspection | null) => void;
  onPlaceMarker: (x: number, z: number) => void;
}

const SOLAR_YELLOW = 0xffe434;
const MAP_GREY = 0xc2c2c2;

/** Classify daily sunlight hours into the 4 garden exposure zones */
export function classifyExposureZone(hours: number, mode: SolarAnalysisMode): ExposureZoneKey {
  if (mode === 'morning' || mode === 'afternoon') {
    // Half-day windows scale thresholds proportionally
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

function zoneToRgba(zone: ExposureZoneKey): [number, number, number, number] {
  switch (zone) {
    case 'full-sun':
      return [255, 228, 52, 215]; // #ffe434
    case 'partial-sun':
      return [245, 158, 11, 205]; // #f59e0b
    case 'partial-shade':
      return [96, 165, 250, 198]; // #60a5fa
    case 'shaded':
      return [51, 65, 85, 215]; // #334155
  }
}

export class SceneEngine {
  private container: HTMLElement;
  private fallback: FallbackCanvasEngine | null = null;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private transformControls!: TransformControls;
  private callbacks: SceneEngineCallbacks;

  // Lighting & Atmosphere
  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private ambientLight!: THREE.AmbientLight;
  private sunOrb!: THREE.Mesh;
  private sunArcGroup!: THREE.Group;

  // Ground & Map Surface
  private groundMesh!: THREE.Mesh;
  private mapTileMesh!: THREE.Mesh;
  private gardenPlotMesh!: THREE.Mesh;
  private heatmapMesh!: THREE.Mesh;
  private compassGroup!: THREE.Group;

  // Scene Objects & Garden Markers
  private objectsGroup!: THREE.Group;
  private surfaceHeatmapGroup!: THREE.Group;
  private markersGroup!: THREE.Group;
  private objectMeshMap = new Map<string, THREE.Group>();
  private objectDataMap = new Map<string, SceneObject>();
  private currentObjects: SceneObject[] = [];
  private selectionOutline: THREE.Box3Helper | null = null;
  private selectedId: string | null = null;
  private transformMode: TransformGizmoMode = 'translate';
  private snapEnabled = true;
  private isGizmoDragging = false;
  private gizmoJustReleased = false;

  // Sun & irradiance cache for real-time 3D facade/roof/terrain/object heatmaps
  private currentSunPos: SolarPosition = {
    altitudeDeg: 55,
    azimuthDeg: 95,
    direction: { x: 0.57, y: 0.82, z: -0.05 },
    isDaylight: true,
  };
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

  // Interaction & Drawing
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private toolMode: ToolMode = 'select';
  private isDraggingObject = false;
  private dragOffset = new THREE.Vector3();
  private pointerDownPos = { x: 0, y: 0 };

  // Polygon drawing state
  private drawPoints: Vec2[] = [];
  private drawPreviewGroup!: THREE.Group;

  // Solar heatmap cache
  private lastAnalysis: SolarAnalysisResult | null = null;
  private showHeatmap = false;
  private heatmapOpacity = 0.78;
  private heatmapMetric: HeatmapMetric = 'irradiance-daily';
  private heatmapSurfaces: HeatmapSurfaces = {
    terrain: true,
    roofs: true,
    facades: true,
  };
  private inspectPin!: THREE.Group;

  // Lifecycle
  private rafId = 0;
  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: SceneEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    // Gracefully fall back to interactive Isometric 2D Canvas 3D engine if WebGL is unavailable
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
      });
      const gl = renderer.getContext();
      if (!gl || gl.isContextLost()) {
        renderer.dispose();
        throw new Error('WebGL context unavailable');
      }
    } catch {
      this.fallback = new FallbackCanvasEngine(container, callbacks);
      return;
    }

    // Renderer
    this.renderer = renderer;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdbe8f4);
    this.scene.fog = new THREE.Fog(0xdbe8f4, 130, 320);

    // Camera
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.5, 650);
    this.camera.position.set(42, 38, 46);
    this.renderer.setSize(w, h, false);

    // OrbitControls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 220;
    this.controls.target.set(0, 2, 0);

    // Interactive 3D TransformControls Gizmo (Move / Rotate / Scale directly on objects)
    this.transformControls = new TransformControls(this.camera, this.renderer.domElement);
    this.transformControls.setSize(0.85);
    this.transformControls.setSpace('local');
    this.applyTransformGizmoSettings();
    this.scene.add(this.transformControls.getHelper());

    this.transformControls.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean(event.value);
      this.isGizmoDragging = dragging;
      this.controls.enabled = !dragging;
      if (!dragging) {
        this.gizmoJustReleased = true;
        this.commitGizmoTransform();
        this.callbacks.onTransformLiveLabel?.(null);
        window.setTimeout(() => {
          this.gizmoJustReleased = false;
        }, 60);
      }
    });

    this.transformControls.addEventListener('objectChange', () => {
      if (!this.isGizmoDragging || !this.selectedId) return;
      const grp = this.objectMeshMap.get(this.selectedId);
      const data = this.objectDataMap.get(this.selectedId);
      if (!grp || !data) return;

      // Prevent sinking below ground plane
      if (grp.position.y < 0) grp.position.y = 0;

      // Clamp scale safely while dragging
      grp.scale.x = Math.max(0.15, Math.min(8, grp.scale.x));
      grp.scale.y = Math.max(0.1, Math.min(12, grp.scale.y));
      grp.scale.z = Math.max(0.15, Math.min(8, grp.scale.z));

      this.updateSelectionOutline();

      if (this.transformMode === 'translate') {
        this.callbacks.onTransformLiveLabel?.(
          `Move: X ${grp.position.x.toFixed(1)}m · Y ${grp.position.y.toFixed(1)}m · Z ${grp.position.z.toFixed(1)}m`
        );
      } else if (this.transformMode === 'rotate') {
        const deg = Math.round(((grp.rotation.y * 180) / Math.PI) % 360);
        this.callbacks.onTransformLiveLabel?.(`Rotate: ${deg}°`);
      } else {
        const nw = (data.width * grp.scale.x).toFixed(1);
        const nh = (data.height * grp.scale.y).toFixed(1);
        const nd = (data.depth * grp.scale.z).toFixed(1);
        this.callbacks.onTransformLiveLabel?.(`Resize: W ${nw}m × D ${nd}m × H ${nh}m`);
      }
    });

    // Lighting
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xdff0ff, 0x9fa399, 0.62);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff6dc, 2.3);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 260;
    const d = 68;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.035;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Sun Orb
    const sunGeo = new THREE.SphereGeometry(2.6, 24, 24);
    const sunMat = new THREE.MeshBasicMaterial({ color: SOLAR_YELLOW });
    this.sunOrb = new THREE.Mesh(sunGeo, sunMat);
    this.scene.add(this.sunOrb);

    // Sun Arc Group
    this.sunArcGroup = new THREE.Group();
    this.scene.add(this.sunArcGroup);

    // Base Map Ground (#c2c2c2 from capture.json)
    const groundGeo = new THREE.PlaneGeometry(420, 420);
    const groundMat = new THREE.MeshStandardMaterial({
      color: MAP_GREY,
      roughness: 0.94,
      metalness: 0.02,
    });
    this.groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    // Optional Stitched Map / Satellite Tile Overlay Plane
    const tileGeo = new THREE.PlaneGeometry(140, 140);
    const tileMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
    });
    this.mapTileMesh = new THREE.Mesh(tileGeo, tileMat);
    this.mapTileMesh.rotation.x = -Math.PI / 2;
    this.mapTileMesh.position.y = 0.015;
    this.mapTileMesh.receiveShadow = true;
    this.mapTileMesh.visible = false;
    this.scene.add(this.mapTileMesh);

    // Architectural metric grid
    const grid = new THREE.GridHelper(160, 40, 0x9b9b9b, 0xb0b0b0);
    grid.position.y = 0.02;
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.45;
    this.scene.add(grid);

    // Property / Garden Turf Patch
    const gardenGeo = new THREE.PlaneGeometry(44, 42);
    const gardenMat = new THREE.MeshStandardMaterial({
      color: 0xb7c99e,
      roughness: 0.95,
      metalness: 0,
    });
    this.gardenPlotMesh = new THREE.Mesh(gardenGeo, gardenMat);
    this.gardenPlotMesh.rotation.x = -Math.PI / 2;
    this.gardenPlotMesh.position.y = 0.03;
    this.gardenPlotMesh.receiveShadow = true;
    this.scene.add(this.gardenPlotMesh);

    // Solar Heatmap Overlay Plane (sits just above turf)
    const heatGeo = new THREE.PlaneGeometry(44, 42);
    const heatMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: this.heatmapOpacity,
      depthWrite: false,
    });
    this.heatmapMesh = new THREE.Mesh(heatGeo, heatMat);
    this.heatmapMesh.rotation.x = -Math.PI / 2;
    this.heatmapMesh.position.y = 0.08;
    this.heatmapMesh.visible = false;
    this.scene.add(this.heatmapMesh);

    // Compass Ring & Cardinal Labels
    this.compassGroup = this.buildCompassRing(30);
    this.scene.add(this.compassGroup);

    // Scene Objects, 3D Surface Heatmaps & Garden Markers Container
    this.objectsGroup = new THREE.Group();
    this.scene.add(this.objectsGroup);

    this.surfaceHeatmapGroup = new THREE.Group();
    this.scene.add(this.surfaceHeatmapGroup);

    this.markersGroup = new THREE.Group();
    this.scene.add(this.markersGroup);

    // Polygon draw preview container
    this.drawPreviewGroup = new THREE.Group();
    this.scene.add(this.drawPreviewGroup);

    // Point inspection pin
    this.inspectPin = this.buildInspectPin();
    this.inspectPin.visible = false;
    this.scene.add(this.inspectPin);

    // Events
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('dblclick', this.handleDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  private buildCompassRing(radius: number): THREE.Group {
    const group = new THREE.Group();
    const ringGeo = new THREE.RingGeometry(radius - 0.18, radius + 0.18, 96);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x333333,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.28,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    group.add(ring);

    const cardinals: Array<{ label: string; x: number; z: number; highlight?: boolean }> = [
      { label: 'N', x: 0, z: -(radius + 2.5), highlight: true },
      { label: 'E', x: radius + 2.5, z: 0 },
      { label: 'S', x: 0, z: radius + 2.5 },
      { label: 'W', x: -(radius + 2.5), z: 0 },
    ];

    for (const c of cardinals) {
      const sprite = this.createTextBadgeSprite(
        c.label,
        c.highlight ? '#ffe434' : '#1f2328',
        c.highlight ? '#000000' : '#ffffff'
      );
      sprite.position.set(c.x, 0.9, c.z);
      sprite.scale.set(3.2, 3.2, 1);
      group.add(sprite);
    }
    return group;
  }

  private createTextBadgeSprite(text: string, bg: string, fg: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.arc(64, 64, 52, 0, Math.PI * 2);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.stroke();

      ctx.fillStyle = fg;
      ctx.font = '700 62px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 64, 68);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    return new THREE.Sprite(mat);
  }

  private buildInspectPin(): THREE.Group {
    const g = new THREE.Group();
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 2.2, 12),
      new THREE.MeshStandardMaterial({ color: 0x111111 })
    );
    stem.position.y = 1.1;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 16, 16),
      new THREE.MeshStandardMaterial({
        color: SOLAR_YELLOW,
        emissive: 0x554400,
        roughness: 0.3,
      })
    );
    head.position.y = 2.4;
    g.add(stem, head);
    return g;
  }

  public setGardenBounds(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    if (this.fallback) {
      this.fallback.setGardenBounds(bounds);
      return;
    }
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;

    this.gardenPlotMesh.geometry.dispose();
    this.gardenPlotMesh.geometry = new THREE.PlaneGeometry(w, d);
    this.gardenPlotMesh.position.set(cx, 0.03, cz);

    this.heatmapMesh.geometry.dispose();
    this.heatmapMesh.geometry = new THREE.PlaneGeometry(w, d);
    this.heatmapMesh.position.set(cx, 0.08, cz);
  }

  public setToolMode(mode: ToolMode): void {
    if (this.fallback) {
      this.fallback.setToolMode(mode);
      return;
    }
    this.toolMode = mode;
    if (mode !== 'draw-polygon') {
      this.clearDrawPolygon();
    }
    if (mode !== 'inspect-point') {
      this.inspectPin.visible = false;
    }
    this.renderer.domElement.style.cursor =
      mode === 'draw-polygon' || mode === 'inspect-point' || mode === 'place-marker'
        ? 'crosshair'
        : mode === 'move'
          ? 'grab'
          : 'default';
    this.attachGizmoToSelection();
  }

  public setTransformMode(mode: TransformGizmoMode): void {
    this.transformMode = mode;
    if (this.fallback) {
      this.fallback.setTransformMode(mode);
      return;
    }
    this.applyTransformGizmoSettings();
  }

  public setSnapEnabled(enabled: boolean): void {
    this.snapEnabled = enabled;
    if (this.fallback) {
      this.fallback.setSnapEnabled(enabled);
      return;
    }
    this.applyTransformGizmoSettings();
  }

  private applyTransformGizmoSettings(): void {
    if (!this.transformControls) return;
    this.transformControls.setMode(this.transformMode);
    if (this.transformMode === 'rotate') {
      // Keep buildings and trees upright while spinning around vertical Y axis
      this.transformControls.showX = false;
      this.transformControls.showZ = false;
      this.transformControls.showY = true;
      this.transformControls.setSpace('world');
    } else if (this.transformMode === 'scale') {
      this.transformControls.showX = true;
      this.transformControls.showY = true;
      this.transformControls.showZ = true;
      this.transformControls.setSpace('local');
    } else {
      this.transformControls.showX = true;
      this.transformControls.showY = true;
      this.transformControls.showZ = true;
      this.transformControls.setSpace('world');
    }
    this.transformControls.setTranslationSnap(this.snapEnabled ? 0.5 : null);
    this.transformControls.setRotationSnap(this.snapEnabled ? (15 * Math.PI) / 180 : null);
    this.transformControls.setScaleSnap(this.snapEnabled ? 0.05 : null);
  }

  private attachGizmoToSelection(): void {
    if (!this.transformControls) return;
    const allowGizmo =
      this.toolMode !== 'draw-polygon' &&
      this.toolMode !== 'inspect-point' &&
      this.toolMode !== 'place-marker';
    if (!allowGizmo || !this.selectedId) {
      this.transformControls.detach();
      return;
    }
    const target = this.objectMeshMap.get(this.selectedId);
    if (target) {
      this.transformControls.attach(target);
      this.applyTransformGizmoSettings();
    } else {
      this.transformControls.detach();
    }
  }

  private commitGizmoTransform(): void {
    if (!this.selectedId) return;
    const grp = this.objectMeshMap.get(this.selectedId);
    const data = this.objectDataMap.get(this.selectedId);
    if (!grp || !data) return;

    const patch: ObjectTransformPatch = {};
    if (this.transformMode === 'translate') {
      patch.x = Number(grp.position.x.toFixed(2));
      patch.y = Number(Math.max(0, grp.position.y).toFixed(2));
      patch.z = Number(grp.position.z.toFixed(2));
    } else if (this.transformMode === 'rotate') {
      const deg = Math.round(((grp.rotation.y * 180) / Math.PI) % 360);
      patch.rotationDeg = deg;
    } else {
      const sx = Math.max(0.15, Math.min(8, grp.scale.x));
      const sy = Math.max(0.1, Math.min(12, grp.scale.y));
      const sz = Math.max(0.15, Math.min(8, grp.scale.z));
      patch.width = Number(Math.max(0.4, Math.min(120, data.width * sx)).toFixed(2));
      patch.height = Number(Math.max(0.3, Math.min(150, data.height * sy)).toFixed(2));
      patch.depth = Number(Math.max(0.4, Math.min(120, data.depth * sz)).toFixed(2));
      if (data.footprint && data.footprint.length >= 3) {
        patch.footprint = data.footprint.map((p) => ({
          x: Number((p.x * sx).toFixed(2)),
          z: Number((p.z * sz).toFixed(2)),
        }));
      }
      grp.scale.set(1, 1, 1);
    }

    this.callbacks.onTransformObject(this.selectedId, patch);
  }

  public setGroundMap(map: StitchedGroundMap | null): void {
    if (this.fallback) {
      this.fallback.setGroundMap(map);
      return;
    }
    const mat = this.mapTileMesh.material as THREE.MeshStandardMaterial;
    if (!map) {
      this.mapTileMesh.visible = false;
      this.gardenPlotMesh.visible = true;
      return;
    }
    if (mat.map) mat.map.dispose();
    const tex = new THREE.CanvasTexture(map.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    mat.map = tex;
    mat.needsUpdate = true;

    this.mapTileMesh.geometry.dispose();
    this.mapTileMesh.geometry = new THREE.PlaneGeometry(map.metersSpan, map.metersSpan);
    this.mapTileMesh.position.set(map.offsetX, 0.015, map.offsetZ);
    this.mapTileMesh.visible = true;
    // Keep garden lawn semi-transparent outline when real satellite/map tiles are shown
    this.gardenPlotMesh.visible = false;
  }

  public syncGardenMarkers(markers: GardenMarker[]): void {
    if (this.fallback) {
      this.fallback.syncGardenMarkers(markers);
      return;
    }
    this.clearGroup(this.markersGroup);
    for (const m of markers) {
      const preset = GARDEN_MARKER_PRESETS[m.kind];
      const pinGroup = new THREE.Group();
      pinGroup.position.set(m.x, 0.08, m.z);

      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 1.8, 10),
        new THREE.MeshStandardMaterial({ color: 0x14171f })
      );
      stem.position.y = 0.9;
      pinGroup.add(stem);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.42, 14, 14),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(preset.color), roughness: 0.35 })
      );
      head.position.y = 1.95;
      pinGroup.add(head);

      const labelSprite = this.createMarkerLabelSprite(m.name);
      labelSprite.position.y = 3.1;
      labelSprite.scale.set(6.2, 1.55, 1);
      pinGroup.add(labelSprite);

      this.markersGroup.add(pinGroup);
    }
  }

  private createMarkerLabelSprite(text: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const clean = text.length > 22 ? `${text.slice(0, 21)}…` : text;
      ctx.fillStyle = 'rgba(20, 23, 31, 0.9)';
      ctx.beginPath();
      ctx.roundRect(8, 10, 240, 44, 14);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 20px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(clean, 128, 33);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    return new THREE.Sprite(mat);
  }

  public clearDrawPolygon(): void {
    if (this.fallback) {
      this.fallback.clearDrawPolygon();
      return;
    }
    this.drawPoints = [];
    this.rebuildDrawPreview();
    this.callbacks.onPolygonPointsChange([]);
  }

  public finishDrawPolygon(): void {
    if (this.fallback) {
      this.fallback.finishDrawPolygon();
      return;
    }
    if (this.drawPoints.length >= 3) {
      const pts = [...this.drawPoints];
      this.clearDrawPolygon();
      this.callbacks.onPolygonComplete(pts);
    }
  }

  public setCameraPreset(preset: 'perspective' | 'top' | 'north' | 'reset'): void {
    if (this.fallback) {
      this.fallback.setCameraPreset(preset);
      return;
    }
    if (preset === 'top') {
      this.camera.position.set(0, 78, 0.01);
      this.controls.target.set(0, 0, 0);
    } else if (preset === 'north') {
      this.camera.position.set(0, 34, 62);
      this.controls.target.set(0, 2, 0);
    } else {
      this.camera.position.set(42, 38, 46);
      this.controls.target.set(0, 2, 0);
    }
    this.controls.update();
  }

  /** Update real-time sun light, sky color, sun orb, and solar path arcs */
  public updateSun(
    lat: number,
    lng: number,
    dateIso: string,
    minutesOfDay: number,
    tzOffsetHours: number,
    showSunPath: boolean,
    showSeasonalArcs: boolean
  ): void {
    if (this.fallback) {
      this.fallback.updateSun(lat, lng, dateIso, minutesOfDay, tzOffsetHours, showSunPath);
      return;
    }
    const sun = computeSolarPosition(lat, lng, dateIso, minutesOfDay, tzOffsetHours);
    this.currentSunPos = sun;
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
    const radius = 92;
    const sx = sun.direction.x * radius;
    const sy = sun.direction.y * radius;
    const sz = sun.direction.z * radius;

    this.sunOrb.position.set(sx, sy, sz);
    this.sunOrb.visible = sun.altitudeDeg > -2;

    if (sun.altitudeDeg > 0.5) {
      this.sunLight.position.set(sx, Math.max(sy, 4), sz);
      this.sunLight.castShadow = true;

      // Atmospheric sun color & intensity based on elevation
      const elevNorm = Math.min(1, sun.altitudeDeg / 45);
      const goldenFactor = Math.max(0, 1 - sun.altitudeDeg / 18);

      const sunColor = new THREE.Color().setRGB(
        1.0,
        0.96 - goldenFactor * 0.24,
        0.88 - goldenFactor * 0.45
      );
      this.sunLight.color.copy(sunColor);
      this.sunLight.intensity = 1.15 + elevNorm * 1.45;

      const skyColor = new THREE.Color().lerpColors(
        new THREE.Color(0xf2bfa0), // warm sunrise/sunset sky
        new THREE.Color(0xd2e4f4), // crisp daylight sky
        Math.min(1, sun.altitudeDeg / 22)
      );
      this.scene.background = skyColor;
      if (this.scene.fog instanceof THREE.Fog) {
        this.scene.fog.color.copy(skyColor);
      }
      this.hemiLight.intensity = 0.42 + elevNorm * 0.3;
      this.ambientLight.intensity = 0.2 + elevNorm * 0.1;
    } else {
      // Twilight / Night
      const twilight = Math.max(0, 1 + sun.altitudeDeg / 12);
      this.sunLight.position.set(sx, 25, sz);
      this.sunLight.intensity = twilight * 0.18;
      this.sunLight.castShadow = false;

      const nightSky = new THREE.Color().lerpColors(
        new THREE.Color(0x161c28),
        new THREE.Color(0x3a4a6b),
        twilight
      );
      this.scene.background = nightSky;
      if (this.scene.fog instanceof THREE.Fog) {
        this.scene.fog.color.copy(nightSky);
      }
      this.hemiLight.intensity = 0.22 + twilight * 0.12;
      this.ambientLight.intensity = 0.16;
    }

    // Rebuild solar path arc(s)
    this.clearGroup(this.sunArcGroup);
    if (showSunPath) {
      const arcR = 54;
      const activeArc = this.buildSolarArcLine(
        lat,
        lng,
        dateIso,
        tzOffsetHours,
        arcR,
        SOLAR_YELLOW,
        0.92
      );
      if (activeArc) this.sunArcGroup.add(activeArc);

      // Sun marker projected on arc
      if (sun.altitudeDeg > 0) {
        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(1.15, 16, 16),
          new THREE.MeshBasicMaterial({ color: SOLAR_YELLOW })
        );
        dot.position.set(
          sun.direction.x * arcR,
          sun.direction.y * arcR,
          sun.direction.z * arcR
        );
        this.sunArcGroup.add(dot);
      }

      if (showSeasonalArcs) {
        const year = Number(dateIso.slice(0, 4)) || 2026;
        const seasons = getSeasonalDates(lat, year);
        const summerArc = this.buildSolarArcLine(
          lat,
          lng,
          seasons.summerSolstice,
          tzOffsetHours,
          arcR,
          0xf59e0b,
          0.52
        );
        const winterArc = this.buildSolarArcLine(
          lat,
          lng,
          seasons.winterSolstice,
          tzOffsetHours,
          arcR,
          0x60a5fa,
          0.52
        );
        if (summerArc) this.sunArcGroup.add(summerArc);
        if (winterArc) this.sunArcGroup.add(winterArc);
      }
    }

    // Real-time live W/m² heatmap refresh when scrubbing time of day
    if (this.showHeatmap && this.heatmapMetric === 'irradiance-live') {
      if (this.lastAnalysis) {
        this.renderHeatmapTexture(this.lastAnalysis);
      }
      this.rebuild3DSurfaceHeatmaps();
    }
  }

  private buildSolarArcLine(
    lat: number,
    lng: number,
    dateIso: string,
    tzOffsetHours: number,
    radius: number,
    colorHex: number,
    opacity: number
  ): THREE.Line | null {
    const pts: THREE.Vector3[] = [];
    for (let m = 0; m <= 1440; m += 15) {
      const p = computeSolarPosition(lat, lng, dateIso, m, tzOffsetHours);
      if (p.altitudeDeg > 0) {
        pts.push(
          new THREE.Vector3(
            p.direction.x * radius,
            p.direction.y * radius,
            p.direction.z * radius
          )
        );
      }
    }
    if (pts.length < 2) return null;
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
    });
    return new THREE.Line(geo, mat);
  }

  /** Synchronize React SceneObject[] array to Three.js meshes */
  public syncObjects(objects: SceneObject[], selectedId: string | null): void {
    if (this.fallback) {
      this.fallback.syncObjects(objects, selectedId);
      return;
    }
    this.selectedId = selectedId;
    this.currentObjects = objects;

    // Detach gizmo before rebuilding object meshes cleanly
    this.transformControls?.detach();

    // Clear existing object meshes cleanly
    this.clearGroup(this.objectsGroup);
    this.objectMeshMap.clear();
    this.objectDataMap.clear();

    for (const obj of objects) {
      this.objectDataMap.set(obj.id, obj);
      if (!obj.visible) continue;
      const group = this.buildObjectGroup(obj);
      group.userData.objectId = obj.id;
      group.position.set(obj.x, obj.y, obj.z);
      group.rotation.y = (obj.rotationDeg * Math.PI) / 180;
      this.objectsGroup.add(group);
      this.objectMeshMap.set(obj.id, group);
    }

    this.updateSelectionOutline();
    this.attachGizmoToSelection();
    if (this.showHeatmap) {
      this.rebuild3DSurfaceHeatmaps();
    }
  }

  private updateSelectionOutline(): void {
    if (this.selectionOutline) {
      this.scene.remove(this.selectionOutline);
      this.selectionOutline.dispose();
      this.selectionOutline = null;
    }
    if (!this.selectedId) return;
    const target = this.objectMeshMap.get(this.selectedId);
    if (!target) return;
    target.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(target);
    if (!box.isEmpty()) {
      box.expandByScalar(0.18);
      this.selectionOutline = new THREE.Box3Helper(box, new THREE.Color(SOLAR_YELLOW));
      this.scene.add(this.selectionOutline);
    }
  }

  private buildObjectGroup(obj: SceneObject): THREE.Group {
    const group = new THREE.Group();

    if (obj.kind === 'custom-model' && obj.customModelId) {
      const model = instantiateCustomModel(
        obj.customModelId,
        obj.width,
        obj.height,
        obj.depth
      );
      if (model) {
        group.add(model);
        return group;
      }
      // Fallback placeholder if project reloaded across browser sessions without model binary
    }

    const baseColor = new THREE.Color(obj.color || '#e5e3dc');

    if (obj.kind === 'tree') {
      return this.buildTreeGroup(obj, obj.treeStyle ?? 'broadleaf', baseColor);
    }

    if (obj.kind === 'roof') {
      return this.buildRoofGroup(obj, obj.roofStyle ?? 'gable', baseColor);
    }

    if (obj.kind === 'cylinder') {
      const radius = Math.max(0.25, (obj.width + obj.depth) / 4);
      const geo = new THREE.CylinderGeometry(radius, radius, obj.height, 28);
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.78,
        metalness: 0.05,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = obj.height / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return group;
    }

    if ((obj.kind === 'polygon' || obj.kind === 'osm-building') && obj.footprint && obj.footprint.length >= 3) {
      return this.buildExtrudedFootprint(obj.footprint, obj.height, baseColor, obj.kind === 'osm-building');
    }

    // Default cuboid / architectural block
    const geo = new THREE.BoxGeometry(obj.width, obj.height, obj.depth);
    const mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: 0.8,
      metalness: 0.04,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = obj.height / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // Subtle crisp architectural wireframe edges
    const edges = new THREE.EdgesGeometry(geo);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.14 })
    );
    line.position.y = obj.height / 2;
    group.add(line);

    return group;
  }

  private buildExtrudedFootprint(
    footprint: Vec2[],
    height: number,
    color: THREE.Color,
    isOsm: boolean
  ): THREE.Group {
    const group = new THREE.Group();
    const shape = new THREE.Shape();
    // Shape X = world X, Shape Y = -world Z so rotating -90 deg around X puts it back to (X, +Y, Z)
    shape.moveTo(footprint[0].x, -footprint[0].z);
    for (let i = 1; i < footprint.length; i++) {
      shape.lineTo(footprint[i].x, -footprint[i].z);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.3, height),
      bevelEnabled: false,
    });
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: isOsm ? 0.86 : 0.78,
      metalness: 0.04,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    const edges = new THREE.EdgesGeometry(geo, 22);
    const outline = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.16 })
    );
    group.add(outline);
    return group;
  }

  private buildRoofGroup(obj: SceneObject, style: RoofStyle, color: THREE.Color): THREE.Group {
    const group = new THREE.Group();
    const w = Math.max(0.5, obj.width);
    const d = Math.max(0.5, obj.depth);
    const h = Math.max(0.3, obj.height);
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.76,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });

    if (style === 'gable') {
      const shape = new THREE.Shape();
      shape.moveTo(-d / 2, 0);
      shape.lineTo(d / 2, 0);
      shape.lineTo(0, h);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
      geo.translate(0, 0, -w / 2);
      geo.rotateY(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return group;
    }

    if (style === 'shed') {
      const shape = new THREE.Shape();
      shape.moveTo(-d / 2, 0);
      shape.lineTo(d / 2, 0);
      shape.lineTo(d / 2, h);
      shape.lineTo(-d / 2, 0.08);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
      geo.translate(0, 0, -w / 2);
      geo.rotateY(Math.PI / 2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return group;
    }

    if (style === 'pyramid') {
      const hw = w / 2;
      const hd = d / 2;
      const positions = new Float32Array([
        // 4 sloped faces
        -hw, 0, hd,   hw, 0, hd,    0, h, 0,
         hw, 0, hd,   hw, 0, -hd,   0, h, 0,
         hw, 0, -hd, -hw, 0, -hd,   0, h, 0,
        -hw, 0, -hd, -hw, 0, hd,    0, h, 0,
        // base
        -hw, 0, -hd,  hw, 0, -hd,   hw, 0, hd,
        -hw, 0, -hd,  hw, 0, hd,   -hw, 0, hd,
      ]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return group;
    }

    // Hip roof
    const hw = w / 2;
    const hd = d / 2;
    const ridgeHalf = Math.max(0, hw - hd * 0.65);
    const positions = new Float32Array([
      // South slope
      -hw, 0, hd,   hw, 0, hd,    ridgeHalf, h, 0,
      -hw, 0, hd,   ridgeHalf, h, 0, -ridgeHalf, h, 0,
      // North slope
       hw, 0, -hd, -hw, 0, -hd,  -ridgeHalf, h, 0,
       hw, 0, -hd, -ridgeHalf, h, 0, ridgeHalf, h, 0,
      // East hip
       hw, 0, hd,   hw, 0, -hd,   ridgeHalf, h, 0,
      // West hip
      -hw, 0, -hd, -hw, 0, hd,   -ridgeHalf, h, 0,
      // Base
      -hw, 0, -hd,  hw, 0, -hd,   hw, 0, hd,
      -hw, 0, -hd,  hw, 0, hd,   -hw, 0, hd,
    ]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return group;
  }

  private buildTreeGroup(obj: SceneObject, style: TreeStyle, foliageColor: THREE.Color): THREE.Group {
    const group = new THREE.Group();
    const h = Math.max(1.2, obj.height);
    const canopyR = Math.max(0.6, (obj.width + obj.depth) / 4);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({ color: foliageColor, roughness: 0.86 });
    const leafDarkMat = new THREE.MeshStandardMaterial({
      color: foliageColor.clone().multiplyScalar(0.85),
      roughness: 0.88,
    });

    if (style === 'hedge') {
      const geo = new THREE.BoxGeometry(obj.width, h, obj.depth);
      const mesh = new THREE.Mesh(geo, leafMat);
      mesh.position.y = h / 2;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return group;
    }

    if (style === 'palm') {
      // Slightly tapered trunk
      const trunkH = h * 0.78;
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.28, trunkH, 10),
        trunkMat
      );
      trunk.position.y = trunkH / 2;
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      group.add(trunk);

      // Crown cluster of arching palm fronds
      const frondCount = 9;
      for (let i = 0; i < frondCount; i++) {
        const angle = (i / frondCount) * Math.PI * 2;
        const frond = new THREE.Mesh(
          new THREE.ConeGeometry(canopyR * 0.26, canopyR * 1.15, 5),
          i % 2 === 0 ? leafMat : leafDarkMat
        );
        frond.scale.set(1, 1, 0.22);
        frond.position.set(
          Math.cos(angle) * canopyR * 0.48,
          trunkH + 0.15,
          Math.sin(angle) * canopyR * 0.48
        );
        frond.rotation.order = 'YXZ';
        frond.rotation.y = -angle + Math.PI / 2;
        frond.rotation.x = Math.PI * 0.62;
        frond.castShadow = true;
        frond.receiveShadow = true;
        group.add(frond);
      }
      return group;
    }

    if (style === 'conifer') {
      const trunkH = h * 0.24;
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.26, trunkH, 8),
        trunkMat
      );
      trunk.position.y = trunkH / 2;
      trunk.castShadow = true;
      group.add(trunk);

      const tiers = 3;
      for (let i = 0; i < tiers; i++) {
        const tierR = canopyR * (1 - i * 0.22);
        const tierH = h * 0.42;
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(tierR, tierH, 10),
          i % 2 === 0 ? leafMat : leafDarkMat
        );
        cone.position.y = trunkH + i * (h * 0.22) + tierH * 0.35;
        cone.castShadow = true;
        cone.receiveShadow = true;
        group.add(cone);
      }
      return group;
    }

    // Default Broadleaf Shade Tree
    const trunkH = h * 0.42;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.36, trunkH, 10),
      trunkMat
    );
    trunk.position.y = trunkH / 2;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);

    const puffs: Array<[number, number, number, number]> = [
      [0, h * 0.68, 0, canopyR * 0.85],
      [canopyR * 0.42, h * 0.6, canopyR * 0.2, canopyR * 0.58],
      [-canopyR * 0.4, h * 0.62, -canopyR * 0.22, canopyR * 0.6],
      [0.12 * canopyR, h * 0.78, -0.22 * canopyR, canopyR * 0.55],
    ];
    puffs.forEach(([px, py, pz, pr], idx) => {
      const puff = new THREE.Mesh(
        new THREE.DodecahedronGeometry(pr, 1),
        idx % 2 === 0 ? leafMat : leafDarkMat
      );
      puff.position.set(px, py, pz);
      puff.castShadow = true;
      puff.receiveShadow = true;
      group.add(puff);
    });

    return group;
  }

  /**
   * Compute a real geometric 3D raycast Solar Exposure Map across the garden/property bounds.
   * Casts rays from every grid point toward the sun at 30-minute intervals from sunrise to sunset
   * against all visible scene objects (houses, neighbors, roofs, trees, custom models).
   */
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
    if (this.fallback) {
      return this.fallback.runSolarAnalysis(params);
    }
    const gridSize = params.gridSize ?? 36;
    const { minX, maxX, minZ, maxZ } = params.bounds;

    // Collect all visible meshes for raycasting
    this.objectsGroup.updateMatrixWorld(true);
    const allMeshes: THREE.Mesh[] = [];
    const buildingMeshes: THREE.Mesh[] = [];
    const buildingIds = new Set(
      params.objects
        .filter((o) => o.visible && o.kind !== 'tree')
        .map((o) => o.id)
    );

    this.objectMeshMap.forEach((grp, id) => {
      const isBldg = buildingIds.has(id);
      grp.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          allMeshes.push(child);
          if (isBldg) buildingMeshes.push(child);
        }
      });
    });

    const stepMinutes = 30;
    const stepHours = stepMinutes / 60;

    const evaluateDate = (targetDateIso: string, meshes: THREE.Mesh[]) => {
      const sunDirs: Array<{
        vec: THREE.Vector3;
        clearSky: ClearSkyComponents;
        isMorning: boolean;
      }> = [];
      for (let m = 0; m < 1440; m += stepMinutes) {
        const pos = computeSolarPosition(
          params.lat,
          params.lng,
          targetDateIso,
          m + stepMinutes / 2,
          params.tzOffsetHours
        );
        if (pos.altitudeDeg > 3) {
          sunDirs.push({
            vec: new THREE.Vector3(pos.direction.x, pos.direction.y, pos.direction.z).normalize(),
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

      const origin = new THREE.Vector3();
      const raycaster = new THREE.Raycaster();
      raycaster.near = 0.05;
      raycaster.far = 220;
      const dx = (maxX - minX) / gridSize;
      const dz = (maxZ - minZ) / gridSize;

      for (let iz = 0; iz < gridSize; iz++) {
        const wz = minZ + (iz + 0.5) * dz;
        for (let ix = 0; ix < gridSize; ix++) {
          const wx = minX + (ix + 0.5) * dx;
          origin.set(wx, 0.25, wz);

          let mHours = 0;
          let aHours = 0;
          let kwh = 0;
          let blockedCount = 0;

          for (let s = 0; s < sunDirs.length; s++) {
            const sd = sunDirs[s];
            raycaster.set(origin, sd.vec);
            const hits = raycaster.intersectObjects(meshes, false);
            const blocked = hits.length > 0;
            if (blocked) {
              blockedCount += 1;
            } else {
              if (sd.isMorning) mHours += stepHours;
              else aHours += stepHours;
            }
            const wm2 = computeSurfaceWm2(
              0,
              1,
              0,
              sd.vec.x,
              sd.vec.y,
              sd.vec.z,
              sd.clearSky,
              blocked
            );
            kwh += (wm2 * stepHours) / 1000;
          }

          const total = mHours + aHours;
          const displayHours =
            params.mode === 'morning'
              ? mHours
              : params.mode === 'afternoon'
                ? aHours
                : total;
          const zone = classifyExposureZone(displayHours, params.mode);
          const shadowPct =
            sunDirs.length > 0 ? Math.round((blockedCount / sunDirs.length) * 100) : 100;
          counts[zone] += 1;

          totalSum += total;
          morningSum += mHours;
          afternoonSum += aHours;
          irrSum += kwh;
          if (displayHours > maxH) maxH = displayHours;
          if (displayHours < minH) minH = displayHours;

          samples.push({
            x: wx,
            z: wz,
            totalHours: Number(total.toFixed(1)),
            morningHours: Number(mHours.toFixed(1)),
            afternoonHours: Number(aHours.toFixed(1)),
            irradianceKwh: Number(kwh.toFixed(2)),
            shadowPct,
            zone,
          });
        }
      }

      const n = Math.max(1, samples.length);
      const zonePercentages: Record<ExposureZoneKey, number> = {
        'full-sun': Math.round((counts['full-sun'] / n) * 100),
        'partial-sun': Math.round((counts['partial-sun'] / n) * 100),
        'partial-shade': Math.round((counts['partial-shade'] / n) * 100),
        shaded: Math.round((counts.shaded / n) * 100),
      };

      const maxPossibleHours = sunDirs.length * stepHours;

      return {
        samples,
        zonePercentages,
        avgHours: Number((totalSum / n).toFixed(1)),
        morningAvgHours: Number((morningSum / n).toFixed(1)),
        afternoonAvgHours: Number((afternoonSum / n).toFixed(1)),
        avgIrradianceKwh: Number((irrSum / n).toFixed(2)),
        maxHours: Number(maxH.toFixed(1)),
        minHours: Number((minH === Infinity ? 0 : minH).toFixed(1)),
        maxPossibleHours,
        sunDirs,
      };
    };

    const primary = evaluateDate(params.dateIso, allMeshes);
    const surfaceStats = this.computeWebglSurfaceStats(
      params.objects.filter((o) => o.visible),
      primary.sunDirs,
      primary.avgIrradianceKwh,
      stepHours
    );

    // Quick building-only shadow loss estimate (coarse 16x16 pass for speed)
    const bldgShadowLossPct = this.estimateBuildingShadowImpact(
      params.lat,
      params.lng,
      params.dateIso,
      params.tzOffsetHours,
      params.bounds,
      buildingMeshes
    );

    // Optional seasonal comparison when in seasonal mode
    let seasonalComparison: SolarAnalysisResult['seasonalComparison'];
    if (params.mode === 'seasonal') {
      const year = Number(params.dateIso.slice(0, 4)) || 2026;
      const seasons = getSeasonalDates(params.lat, year);
      const summerEval = evaluateDate(seasons.summerSolstice, allMeshes);
      const winterEval = evaluateDate(seasons.winterSolstice, allMeshes);
      const summerSummary = computeDaySolarSummary(
        params.lat,
        params.lng,
        seasons.summerSolstice,
        params.tzOffsetHours
      );
      const winterSummary = computeDaySolarSummary(
        params.lat,
        params.lng,
        seasons.winterSolstice,
        params.tzOffsetHours
      );
      seasonalComparison = {
        summerDateIso: seasons.summerSolstice,
        winterDateIso: seasons.winterSolstice,
        summerAvgHours: summerEval.avgHours,
        winterAvgHours: winterEval.avgHours,
        summerZones: summerEval.zonePercentages,
        winterZones: winterEval.zonePercentages,
        summerPeakAltDeg: Number(summerSummary.maxAltitudeDeg.toFixed(1)),
        winterPeakAltDeg: Number(winterSummary.maxAltitudeDeg.toFixed(1)),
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
      buildingShadowImpactPct: bldgShadowLossPct,
      surfaceStats,
      seasonalComparison,
    };

    this.lastAnalysis = result;
    this.renderHeatmapTexture(result);
    if (this.showHeatmap) {
      this.rebuild3DSurfaceHeatmaps();
    }
    return result;
  }

  private rayHitsBox(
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
    const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
    const invY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;
    const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;
    const tx1 = (obj.x - hw - ox) * invX;
    const tx2 = (obj.x + hw - ox) * invX;
    const ty1 = (minY - oy) * invY;
    const ty2 = (maxY - oy) * invY;
    const tz1 = (obj.z - hd - oz) * invZ;
    const tz2 = (obj.z + hd - oz) * invZ;
    const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
    const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
    return tmax >= Math.max(0.05, tmin);
  }

  public setAnalyzeConfig(
    viewMode: AppViewMode,
    monthRange: MonthRange,
    targetObjectId: string | null
  ): void {
    this.viewMode = viewMode;
    this.monthRange = monthRange;
    this.heatmapTargetObjectId = targetObjectId;
    if (this.fallback) {
      this.fallback.setAnalyzeConfig(viewMode, monthRange, targetObjectId);
      return;
    }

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

    if (viewMode === 'analyze') {
      this.renderer.domElement.style.cursor = 'crosshair';
      this.transformControls?.detach();
    } else {
      this.setToolMode(this.toolMode);
    }

    if (this.showHeatmap) {
      if (this.lastAnalysis) {
        this.renderHeatmapTexture(this.lastAnalysis);
      }
      this.heatmapMesh.visible =
        this.heatmapSurfaces.terrain &&
        this.heatmapTargetObjectId === null &&
        this.lastAnalysis !== null;
      this.rebuild3DSurfaceHeatmaps();
    } else {
      this.restoreBakedMeshMaterials();
    }
  }

  private restoreBakedMeshMaterials(): void {
    this.objectMeshMap.forEach((grp) => {
      grp.traverse((node) => {
        if (node instanceof THREE.Mesh && node.userData.originalMaterial) {
          node.material = node.userData.originalMaterial;
          delete node.userData.originalMaterial;
        }
      });
    });
  }

  /**
   * Directly bake smooth per-vertex solar potential heatmap colors onto ANY 3D mesh
   * (including uploaded .glb/.gltf/.obj custom 3D models, spherical trees, and cylinders!).
   */
  private bakeHeatmapOntoObjectGroup(obj: SceneObject, grp: THREE.Group): void {
    grp.updateMatrixWorld(true);
    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3();

    grp.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.geometry) return;
      const geo = node.geometry as THREE.BufferGeometry;
      const posAttr = geo.getAttribute('position');
      if (!posAttr) return;
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
      const normAttr = geo.getAttribute('normal');
      if (!normAttr) return;

      if (!node.userData.originalMaterial) {
        node.userData.originalMaterial = node.material;
      }

      normalMatrix.getNormalMatrix(node.matrixWorld);
      const count = posAttr.count;
      const colors = new Float32Array(count * 3);
      const stride = count > 2400 ? Math.ceil(count / 1200) : 1;
      let lastRgb: [number, number, number] = [0.6, 0.3, 0.5];

      for (let i = 0; i < count; i++) {
        if (i % stride === 0) {
          vPos.fromBufferAttribute(posAttr, i).applyMatrix4(node.matrixWorld);
          vNorm.fromBufferAttribute(normAttr, i).applyMatrix3(normalMatrix).normalize();
          lastRgb = this.sampleSurfaceRgbNormalized(
            vPos.x + vNorm.x * 0.1,
            vPos.y + vNorm.y * 0.1,
            vPos.z + vNorm.z * 0.1,
            vNorm.x,
            vNorm.y,
            vNorm.z,
            obj.id
          );
        }
        colors[i * 3] = lastRgb[0];
        colors[i * 3 + 1] = lastRgb[1];
        colors[i * 3 + 2] = lastRgb[2];
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      node.material = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      });
    });
  }

  private computeWebglSurfaceStats(
    visibleObjs: SceneObject[],
    sunDirs: Array<{ vec: THREE.Vector3; clearSky: ClearSkyComponents }>,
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
      const rx = obj.x;
      const ry = obj.y + obj.height + 0.15;
      const rz = obj.z;
      let roofKwh = 0;
      for (const sd of sunDirs) {
        let blocked = false;
        for (const other of visibleObjs) {
          if (other.id === obj.id) continue;
          if (this.rayHitsBox(rx, ry, rz, sd.vec.x, sd.vec.y, sd.vec.z, other)) {
            blocked = true;
            break;
          }
        }
        roofKwh +=
          (computeSurfaceWm2(0, 1, 0, sd.vec.x, sd.vec.y, sd.vec.z, sd.clearSky, blocked) *
            stepHours) /
          1000;
      }
      roofSum += roofKwh;
      roofCount += 1;
      if (roofKwh > roofPeak) roofPeak = roofKwh;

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
            const facing = nx * sd.vec.x + nz * sd.vec.z > 0.02;
            let blocked = !facing;
            if (facing) {
              for (const other of visibleObjs) {
                if (other.id === obj.id) continue;
                if (this.rayHitsBox(obj.x + ox, fy, obj.z + oz, sd.vec.x, sd.vec.y, sd.vec.z, other)) {
                  blocked = true;
                  break;
                }
              }
            }
            facadeChecks += 1;
            if (blocked) facadeBlocked += 1;
            fKwh +=
              (computeSurfaceWm2(nx, 0, nz, sd.vec.x, sd.vec.y, sd.vec.z, sd.clearSky, blocked) *
                stepHours) /
              1000;
          }
          facadeSum += fKwh;
          facadeCount += 1;
        }
      }
    }

    const liveSky = computeClearSkyIrradiance(this.currentSunPos.altitudeDeg);
    const livePeakWm2 = Math.round(
      computeSurfaceWm2(
        0,
        1,
        0,
        this.currentSunPos.direction.x,
        this.currentSunPos.direction.y,
        this.currentSunPos.direction.z,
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

  /** Compute RGB [0..1] color for a single 3D vertex on a facade or roof */
  private sampleSurfaceRgbNormalized(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    ny: number,
    nz: number,
    ignoreId: string
  ): [number, number, number] {
    const occluders = this.currentObjects.filter((o) => o.visible && o.id !== ignoreId);

    if (this.heatmapMetric === 'irradiance-live') {
      const clearSky = computeClearSkyIrradiance(this.currentSunPos.altitudeDeg);
      const sx = this.currentSunPos.direction.x;
      const sy = this.currentSunPos.direction.y;
      const sz = this.currentSunPos.direction.z;
      const facing = nx * sx + ny * sy + nz * sz > 0.01;
      let blocked = !facing || this.currentSunPos.altitudeDeg <= 0.5;
      if (!blocked) {
        for (const o of occluders) {
          if (this.rayHitsBox(wx, wy, wz, sx, sy, sz, o)) {
            blocked = true;
            break;
          }
        }
      }
      const wm2 = computeSurfaceWm2(nx, ny, nz, sx, sy, sz, clearSky, blocked);
      const [r, g, b] = thermalRgb(wm2 / 950);
      const col = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      return [col.r, col.g, col.b];
    }

    const steps = this.dailySunSteps;
    if (steps.length === 0) return [0.17, 0.08, 0.33];
    let kwh = 0;
    let blockedCount = 0;
    for (let s = 0; s < steps.length; s++) {
      const sd = steps[s];
      const facing = nx * sd.dx + ny * sd.dy + nz * sd.dz > 0.01;
      let blocked = !facing;
      if (facing) {
        for (const o of occluders) {
          if (this.rayHitsBox(wx, wy, wz, sd.dx, sd.dy, sd.dz, o)) {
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

    const [r, g, b] =
      this.heatmapMetric === 'shadow-impact'
        ? shadowImpactRgb(blockedCount / steps.length)
        : thermalRgb(kwh / 7.5);
    const col = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
    return [col.r, col.g, col.b];
  }

  /** Build GPU vertex-colored 3D heatmap overlays directly on facades, roofs, trees, and custom 3D models */
  private rebuild3DSurfaceHeatmaps(): void {
    this.clearGroup(this.surfaceHeatmapGroup);
    this.restoreBakedMeshMaterials();
    if (!this.showHeatmap || this.heatmapMetric === 'garden-zones') return;
    if (!this.heatmapSurfaces.facades && !this.heatmapSurfaces.roofs && !this.heatmapTargetObjectId) {
      return;
    }

    const heatMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: Math.min(0.95, this.heatmapOpacity + 0.12),
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const addColoredQuad = (
      p00: THREE.Vector3,
      p10: THREE.Vector3,
      p11: THREE.Vector3,
      p01: THREE.Vector3,
      nx: number,
      ny: number,
      nz: number,
      segsU: number,
      segsV: number,
      ignoreId: string
    ) => {
      const positions: number[] = [];
      const colors: number[] = [];
      const indices: number[] = [];

      for (let iv = 0; iv <= segsV; iv++) {
        const v = iv / segsV;
        for (let iu = 0; iu <= segsU; iu++) {
          const u = iu / segsU;
          // Bilinear interpolation
          const x =
            (1 - u) * (1 - v) * p00.x +
            u * (1 - v) * p10.x +
            u * v * p11.x +
            (1 - u) * v * p01.x;
          const y =
            (1 - u) * (1 - v) * p00.y +
            u * (1 - v) * p10.y +
            u * v * p11.y +
            (1 - u) * v * p01.y;
          const z =
            (1 - u) * (1 - v) * p00.z +
            u * (1 - v) * p10.z +
            u * v * p11.z +
            (1 - u) * v * p01.z;
          positions.push(x + nx * 0.04, y + ny * 0.04, z + nz * 0.04);
          const [r, g, b] = this.sampleSurfaceRgbNormalized(
            x + nx * 0.12,
            y + ny * 0.12,
            z + nz * 0.12,
            nx,
            ny,
            nz,
            ignoreId
          );
          colors.push(r, g, b);
        }
      }

      const stride = segsU + 1;
      for (let iv = 0; iv < segsV; iv++) {
        for (let iu = 0; iu < segsU; iu++) {
          const a = iv * stride + iu;
          const b = a + 1;
          const c = a + stride + 1;
          const d = a + stride;
          indices.push(a, b, c, a, c, d);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.setIndex(indices);
      this.surfaceHeatmapGroup.add(new THREE.Mesh(geo, heatMat));
    };

    for (const obj of this.currentObjects) {
      if (!obj.visible) continue;
      // If user chose "Put heatmap on selected 3D object only", skip all other objects
      if (this.heatmapTargetObjectId && obj.id !== this.heatmapTargetObjectId) continue;

      // Directly bake smooth per-vertex 3D heatmap onto custom uploaded 3D models, trees, and cylinders!
      if (obj.kind === 'custom-model' || obj.kind === 'tree' || obj.kind === 'cylinder') {
        const grp = this.objectMeshMap.get(obj.id);
        if (grp) {
          this.bakeHeatmapOntoObjectGroup(obj, grp);
        }
        continue;
      }

      const rad = (obj.rotationDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const toWorld = (lx: number, ly: number, lz: number) =>
        new THREE.Vector3(
          obj.x + lx * cos - lz * sin,
          obj.y + ly,
          obj.z + lx * sin + lz * cos
        );

      // Pitched Roofs
      if (obj.kind === 'roof') {
        if (!this.heatmapSurfaces.roofs) continue;
        const hw = obj.width / 2;
        const hd = obj.depth / 2;
        const h = obj.height;
        const style = obj.roofStyle ?? 'gable';
        const c0 = toWorld(-hw, 0, -hd);
        const c1 = toWorld(hw, 0, -hd);
        const c2 = toWorld(hw, 0, hd);
        const c3 = toWorld(-hw, 0, hd);

        if (style === 'pyramid') {
          const apex = toWorld(0, h, 0);
          const tilt = Math.atan2(h, Math.max(0.5, hd));
          const ny = Math.cos(tilt);
          const nh = Math.sin(tilt);
          addColoredQuad(c0, c1, apex, apex, sin * nh, ny, -cos * nh, 3, 3, obj.id);
          addColoredQuad(c1, c2, apex, apex, cos * nh, ny, sin * nh, 3, 3, obj.id);
          addColoredQuad(c2, c3, apex, apex, -sin * nh, ny, cos * nh, 3, 3, obj.id);
          addColoredQuad(c3, c0, apex, apex, -cos * nh, ny, -sin * nh, 3, 3, obj.id);
        } else if (style === 'shed') {
          const t2 = toWorld(hw, h, hd);
          const t3 = toWorld(-hw, h, hd);
          const tilt = Math.atan2(h, Math.max(0.5, obj.depth));
          addColoredQuad(c0, c1, t2, t3, sin * Math.sin(tilt), Math.cos(tilt), -cos * Math.sin(tilt), 4, 4, obj.id);
        } else {
          const ridgeHalf = style === 'hip' ? Math.max(0.4, hw - hd * 0.65) : hw;
          const rL = toWorld(-ridgeHalf, h, 0);
          const rR = toWorld(ridgeHalf, h, 0);
          const tilt = Math.atan2(h, Math.max(0.5, hd));
          const ny = Math.cos(tilt);
          const nh = Math.sin(tilt);
          addColoredQuad(c0, c1, rR, rL, sin * nh, ny, -cos * nh, 4, 3, obj.id);
          addColoredQuad(c2, c3, rL, rR, -sin * nh, ny, cos * nh, 4, 3, obj.id);
        }
        continue;
      }

      // Building Footprint (Cuboid, Polygon, OSM Building, Cylinder approximation)
      const localPts: Vec2[] =
        obj.footprint && obj.footprint.length >= 3
          ? obj.footprint
          : [
              { x: -obj.width / 2, z: -obj.depth / 2 },
              { x: obj.width / 2, z: -obj.depth / 2 },
              { x: obj.width / 2, z: obj.depth / 2 },
              { x: -obj.width / 2, z: obj.depth / 2 },
            ];

      // Building Facades
      if (this.heatmapSurfaces.facades) {
        for (let i = 0; i < localPts.length; i++) {
          const a = localPts[i];
          const b = localPts[(i + 1) % localPts.length];
          const p00 = toWorld(a.x, 0, a.z);
          const p10 = toWorld(b.x, 0, b.z);
          const p11 = toWorld(b.x, obj.height, b.z);
          const p01 = toWorld(a.x, obj.height, a.z);
          const ex = p10.x - p00.x;
          const ez = p10.z - p00.z;
          const len = Math.hypot(ex, ez) || 1;
          let nx = ez / len;
          let nz = -ex / len;
          const mx = (p00.x + p10.x) * 0.5;
          const mz = (p00.z + p10.z) * 0.5;
          if (nx * (mx - obj.x) + nz * (mz - obj.z) < 0) {
            nx = -nx;
            nz = -nz;
          }
          addColoredQuad(p00, p10, p11, p01, nx, 0, nz, 3, 4, obj.id);
        }
      }

      // Building Flat Roof Top
      if (this.heatmapSurfaces.roofs && localPts.length === 4) {
        const r0 = toWorld(localPts[0].x, obj.height, localPts[0].z);
        const r1 = toWorld(localPts[1].x, obj.height, localPts[1].z);
        const r2 = toWorld(localPts[2].x, obj.height, localPts[2].z);
        const r3 = toWorld(localPts[3].x, obj.height, localPts[3].z);
        addColoredQuad(r0, r1, r2, r3, 0, 1, 0, 3, 3, obj.id);
      }
    }
  }

  private estimateBuildingShadowImpact(
    lat: number,
    lng: number,
    dateIso: string,
    tzOffsetHours: number,
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    buildingMeshes: THREE.Mesh[]
  ): number {
    if (buildingMeshes.length === 0) return 0;
    const sunDirs: THREE.Vector3[] = [];
    for (let m = 0; m < 1440; m += 45) {
      const pos = computeSolarPosition(lat, lng, dateIso, m + 22, tzOffsetHours);
      if (pos.altitudeDeg > 5) {
        sunDirs.push(new THREE.Vector3(pos.direction.x, pos.direction.y, pos.direction.z).normalize());
      }
    }
    if (sunDirs.length === 0) return 0;

    const grid = 14;
    const dx = (bounds.maxX - bounds.minX) / grid;
    const dz = (bounds.maxZ - bounds.minZ) / grid;
    const raycaster = new THREE.Raycaster();
    raycaster.near = 0.1;
    raycaster.far = 220;
    const origin = new THREE.Vector3();
    let shadedChecks = 0;
    let totalChecks = 0;

    for (let iz = 0; iz < grid; iz++) {
      const wz = bounds.minZ + (iz + 0.5) * dz;
      for (let ix = 0; ix < grid; ix++) {
        const wx = bounds.minX + (ix + 0.5) * dx;
        origin.set(wx, 0.25, wz);
        for (let s = 0; s < sunDirs.length; s++) {
          totalChecks += 1;
          raycaster.set(origin, sunDirs[s]);
          if (raycaster.intersectObjects(buildingMeshes, false).length > 0) {
            shadedChecks += 1;
          }
        }
      }
    }

    return Math.round((shadedChecks / Math.max(1, totalChecks)) * 100);
  }

  private renderHeatmapTexture(result: SolarAnalysisResult): void {
    const n = result.gridSize;
    const canvas = document.createElement('canvas');
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const liveSky = computeClearSkyIrradiance(this.currentSunPos.altitudeDeg);
    const visibleObjs = this.currentObjects.filter((o) => o.visible);

    const img = ctx.createImageData(n, n);
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const sample = result.samples[iz * n + ix];
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 215;

        if (this.heatmapMetric === 'garden-zones') {
          [r, g, b, a] = zoneToRgba(sample.zone);
        } else if (this.heatmapMetric === 'shadow-impact') {
          [r, g, b] = shadowImpactRgb(sample.shadowPct / 100);
        } else if (this.heatmapMetric === 'irradiance-live') {
          let blocked = this.currentSunPos.altitudeDeg <= 0.5;
          if (!blocked) {
            for (const o of visibleObjs) {
              if (
                this.rayHitsBox(
                  sample.x,
                  0.25,
                  sample.z,
                  this.currentSunPos.direction.x,
                  this.currentSunPos.direction.y,
                  this.currentSunPos.direction.z,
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
            this.currentSunPos.direction.x,
            this.currentSunPos.direction.y,
            this.currentSunPos.direction.z,
            liveSky,
            blocked
          );
          [r, g, b] = thermalRgb(wm2 / 950);
        } else {
          [r, g, b] = thermalRgb(sample.irradianceKwh / 7.5);
        }

        const idx = (iz * n + ix) * 4;
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = b;
        img.data[idx + 3] = a;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Upscale smoothly for clean visual presentation
    const smoothCanvas = document.createElement('canvas');
    smoothCanvas.width = 256;
    smoothCanvas.height = 256;
    const sctx = smoothCanvas.getContext('2d');
    if (sctx) {
      sctx.imageSmoothingEnabled = true;
      sctx.drawImage(canvas, 0, 0, 256, 256);
    }

    const mat = this.heatmapMesh.material as THREE.MeshBasicMaterial;
    if (mat.map) mat.map.dispose();
    const tex = new THREE.CanvasTexture(smoothCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    mat.map = tex;
    mat.opacity = this.heatmapOpacity;
    mat.needsUpdate = true;
  }

  public setHeatmapVisibility(
    visible: boolean,
    opacity?: number,
    metric?: HeatmapMetric,
    surfaces?: HeatmapSurfaces
  ): void {
    if (this.fallback) {
      this.fallback.setHeatmapVisibility(visible, opacity, metric, surfaces);
      return;
    }
    this.showHeatmap = visible;
    if (opacity !== undefined) {
      this.heatmapOpacity = opacity;
      const mat = this.heatmapMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = opacity;
    }
    if (metric !== undefined) {
      this.heatmapMetric = metric;
    }
    if (surfaces !== undefined) {
      this.heatmapSurfaces = surfaces;
    }
    if (this.lastAnalysis) {
      this.renderHeatmapTexture(this.lastAnalysis);
    }
    this.heatmapMesh.visible =
      visible &&
      this.heatmapSurfaces.terrain &&
      this.heatmapTargetObjectId === null &&
      this.lastAnalysis !== null;

    // Tint surrounding ground plane warm apricot during full Analyze Magma mode (matches picture-1.png)
    const gMat = this.groundMesh.material as THREE.MeshStandardMaterial;
    const isFullMagma =
      visible &&
      this.heatmapTargetObjectId === null &&
      this.heatmapSurfaces.terrain &&
      this.heatmapMetric === 'irradiance-daily';
    gMat.color.setHex(isFullMagma ? 0xf6b37f : MAP_GREY);

    this.rebuild3DSurfaceHeatmaps();
  }

  public captureScreenshot(): string {
    if (this.fallback) {
      return this.fallback.captureScreenshot();
    }
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  // ---- Pointer Interaction ----

  private updatePointerFromEvent(e: PointerEvent | MouseEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private getGroundIntersection(): THREE.Vector3 | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }

  private pickObjectId(): string | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.objectsGroup.children, true);
    if (hits.length === 0) return null;
    let node: THREE.Object3D | null = hits[0].object;
    while (node && node !== this.objectsGroup) {
      if (typeof node.userData.objectId === 'string') {
        return node.userData.objectId;
      }
      node = node.parent;
    }
    return null;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || this.isGizmoDragging) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.updatePointerFromEvent(e);

    if (this.toolMode === 'move' && this.selectedId) {
      const hitId = this.pickObjectId();
      if (hitId === this.selectedId) {
        const groundPt = this.getGroundIntersection();
        const grp = this.objectMeshMap.get(this.selectedId);
        if (groundPt && grp) {
          this.isDraggingObject = true;
          this.controls.enabled = false;
          this.dragOffset.set(grp.position.x - groundPt.x, 0, grp.position.z - groundPt.z);
          this.renderer.domElement.style.cursor = 'grabbing';
        }
      }
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.isDraggingObject || !this.selectedId) return;
    this.updatePointerFromEvent(e);
    const groundPt = this.getGroundIntersection();
    const grp = this.objectMeshMap.get(this.selectedId);
    if (groundPt && grp) {
      const nx = Math.round((groundPt.x + this.dragOffset.x) * 2) / 2;
      const nz = Math.round((groundPt.z + this.dragOffset.z) * 2) / 2;
      grp.position.x = nx;
      grp.position.z = nz;
      this.updateSelectionOutline();
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button !== 0 || this.isGizmoDragging || this.gizmoJustReleased) return;
    if (this.isDraggingObject && this.selectedId) {
      this.isDraggingObject = false;
      this.controls.enabled = true;
      this.renderer.domElement.style.cursor = 'grab';
      const grp = this.objectMeshMap.get(this.selectedId);
      if (grp) {
        this.callbacks.onMoveObject(
          this.selectedId,
          Number(grp.position.x.toFixed(1)),
          Number(grp.position.z.toFixed(1))
        );
      }
      return;
    }

    // Ignore orbit drag releases
    const dist = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y
    );
    if (dist > 6) return;

    this.updatePointerFromEvent(e);

    if (this.toolMode === 'place-marker') {
      const pt = this.getGroundIntersection();
      if (!pt) return;
      this.callbacks.onPlaceMarker(
        Number((Math.round(pt.x * 2) / 2).toFixed(1)),
        Number((Math.round(pt.z * 2) / 2).toFixed(1))
      );
      return;
    }

    if (this.toolMode === 'draw-polygon') {
      const pt = this.getGroundIntersection();
      if (!pt) return;
      const snapped: Vec2 = {
        x: Math.round(pt.x * 2) / 2,
        z: Math.round(pt.z * 2) / 2,
      };
      // Closing polygon if user clicks near first vertex
      if (this.drawPoints.length >= 3) {
        const first = this.drawPoints[0];
        if (Math.hypot(first.x - snapped.x, first.z - snapped.z) < 1.5) {
          this.finishDrawPolygon();
          return;
        }
      }
      this.drawPoints = [...this.drawPoints, snapped];
      this.rebuildDrawPreview();
      this.callbacks.onPolygonPointsChange(this.drawPoints);
      return;
    }

    if (this.toolMode === 'inspect-point' || this.viewMode === 'analyze') {
      // First check if user clicked directly on any 3D object (custom model, facade, roof, tree)
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const objHits = this.raycaster.intersectObjects(this.objectsGroup.children, true);
      const firstHit = objHits[0];
      if (firstHit && firstHit.face) {
        const normal = firstHit.face.normal
          .clone()
          .transformDirection(firstHit.object.matrixWorld)
          .normalize();
        const pt = firstHit.point;
        let hitObjId: string | null = null;
        let node: THREE.Object3D | null = firstHit.object;
        while (node && node !== this.objectsGroup) {
          if (typeof node.userData.objectId === 'string') {
            hitObjId = node.userData.objectId;
            break;
          }
          node = node.parent;
        }
        const hitObj = hitObjId ? this.objectDataMap.get(hitObjId) : undefined;
        const surface: 'roof' | 'facade' | 'object' =
          hitObj?.kind === 'custom-model'
            ? 'object'
            : normal.y > 0.45
              ? 'roof'
              : 'facade';
        this.inspect3DSurfacePoint(
          pt.x,
          pt.y,
          pt.z,
          normal.x,
          normal.y,
          normal.z,
          surface,
          hitObjId,
          hitObj?.name
        );
        return;
      }

      const pt = this.getGroundIntersection();
      if (!pt || !this.lastAnalysis) return;
      this.inspectGroundPoint(pt.x, pt.z);
      return;
    }

    // Select or Move mode click selection
    const picked = this.pickObjectId();
    this.callbacks.onSelectObject(picked);
  };

  private handleDoubleClick = (): void => {
    if (this.toolMode === 'draw-polygon' && this.drawPoints.length >= 3) {
      this.finishDrawPolygon();
    }
  };

  private computeMonthlyProfile(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    occluders: SceneObject[]
  ): number[] {
    const monthly: number[] = [];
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
        const facing = nx * pos.direction.x + ny * pos.direction.y + nz * pos.direction.z > 0.01;
        let blocked = !facing;
        if (facing) {
          for (const o of occluders) {
            if (this.rayHitsBox(px, py, pz, pos.direction.x, pos.direction.y, pos.direction.z, o)) {
              blocked = true;
              break;
            }
          }
        }
        const sky = computeClearSkyIrradiance(pos.altitudeDeg);
        dayKwh +=
          (computeSurfaceWm2(nx, ny, nz, pos.direction.x, pos.direction.y, pos.direction.z, sky, blocked) *
            1.5) /
          1000;
      }
      monthly.push(Math.round(dayKwh * DAYS_IN_MONTH[m]));
    }
    return monthly;
  }

  private inspect3DSurfacePoint(
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    ny: number,
    nz: number,
    surface: 'roof' | 'facade' | 'object',
    ignoreId: string | null,
    objectName?: string
  ): void {
    const occluders = this.currentObjects.filter((o) => o.visible && o.id !== ignoreId);
    const px = wx + nx * 0.12;
    const py = wy + ny * 0.12;
    const pz = wz + nz * 0.12;

    let mH = 0;
    let aH = 0;
    let kwh = 0;
    let blockedCount = 0;
    for (const sd of this.dailySunSteps) {
      const facing = nx * sd.dx + ny * sd.dy + nz * sd.dz > 0.01;
      let blocked = !facing;
      if (facing) {
        for (const o of occluders) {
          if (this.rayHitsBox(px, py, pz, sd.dx, sd.dy, sd.dz, o)) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) blockedCount += 1;
      else if (sd.isMorning) mH += sd.weightHours;
      else aH += sd.weightHours;
      kwh +=
        (computeSurfaceWm2(nx, ny, nz, sd.dx, sd.dy, sd.dz, sd.clearSky, blocked) *
          sd.weightHours) /
        1000;
    }

    const monthlyKwh = this.computeMonthlyProfile(px, py, pz, nx, ny, nz, occluders);
    const periodKwh = Math.round(kwh * this.rangeTotalDays);

    const liveSky = computeClearSkyIrradiance(this.currentSunPos.altitudeDeg);
    const facingNow =
      nx * this.currentSunPos.direction.x +
        ny * this.currentSunPos.direction.y +
        nz * this.currentSunPos.direction.z >
      0.01;
    let blockedNow = !facingNow || this.currentSunPos.altitudeDeg <= 0.5;
    if (!blockedNow) {
      for (const o of occluders) {
        if (
          this.rayHitsBox(
            px,
            py,
            pz,
            this.currentSunPos.direction.x,
            this.currentSunPos.direction.y,
            this.currentSunPos.direction.z,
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
        nx,
        ny,
        nz,
        this.currentSunPos.direction.x,
        this.currentSunPos.direction.y,
        this.currentSunPos.direction.z,
        liveSky,
        blockedNow
      )
    );

    const total = mH + aH;
    this.inspectPin.position.set(wx, wy, wz);
    this.inspectPin.visible = true;
    this.callbacks.onInspectPoint({
      x: Number(wx.toFixed(1)),
      y: Number(wy.toFixed(1)),
      z: Number(wz.toFixed(1)),
      surface,
      objectName,
      totalHours: Number(total.toFixed(1)),
      morningHours: Number(mH.toFixed(1)),
      afternoonHours: Number(aH.toFixed(1)),
      irradianceKwh: Number(kwh.toFixed(2)),
      periodKwh,
      liveWm2,
      shadowPct:
        this.dailySunSteps.length > 0
          ? Math.round((blockedCount / this.dailySunSteps.length) * 100)
          : 100,
      monthlyKwh,
      zone: classifyExposureZone(total, 'full-day'),
    });
  }

  private inspectGroundPoint(wx: number, wz: number): void {
    const analysis = this.lastAnalysis;
    if (!analysis) return;
    const { minX, maxX, minZ, maxZ } = analysis.bounds;
    if (wx < minX || wx > maxX || wz < minZ || wz > maxZ) {
      this.inspectPin.visible = false;
      this.callbacks.onInspectPoint(null);
      return;
    }

    const n = analysis.gridSize;
    const ix = Math.max(0, Math.min(n - 1, Math.floor(((wx - minX) / (maxX - minX)) * n)));
    const iz = Math.max(0, Math.min(n - 1, Math.floor(((wz - minZ) / (maxZ - minZ)) * n)));
    const sample = analysis.samples[iz * n + ix];

    const liveSky = computeClearSkyIrradiance(this.currentSunPos.altitudeDeg);
    const occluders = this.currentObjects.filter((o) => o.visible);
    let blockedNow = this.currentSunPos.altitudeDeg <= 0.5;
    if (!blockedNow) {
      for (const o of occluders) {
        if (
          this.rayHitsBox(
            wx,
            0.25,
            wz,
            this.currentSunPos.direction.x,
            this.currentSunPos.direction.y,
            this.currentSunPos.direction.z,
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
        this.currentSunPos.direction.x,
        this.currentSunPos.direction.y,
        this.currentSunPos.direction.z,
        liveSky,
        blockedNow
      )
    );

    const monthlyKwh = this.computeMonthlyProfile(wx, 0.25, wz, 0, 1, 0, occluders);
    const periodKwh = Math.round(sample.irradianceKwh * this.rangeTotalDays);

    this.inspectPin.position.set(wx, 0.08, wz);
    this.inspectPin.visible = true;
    this.callbacks.onInspectPoint({
      x: Number(wx.toFixed(1)),
      z: Number(wz.toFixed(1)),
      surface: 'terrain',
      objectName: 'Terrain / Ground',
      totalHours: sample.totalHours,
      morningHours: sample.morningHours,
      afternoonHours: sample.afternoonHours,
      irradianceKwh: sample.irradianceKwh,
      periodKwh,
      liveWm2,
      shadowPct: sample.shadowPct,
      monthlyKwh,
      zone: sample.zone,
    });
  }

  private rebuildDrawPreview(): void {
    this.clearGroup(this.drawPreviewGroup);
    if (this.drawPoints.length === 0) return;

    const markerGeo = new THREE.SphereGeometry(0.42, 12, 12);
    const markerMat = new THREE.MeshBasicMaterial({ color: SOLAR_YELLOW });
    const firstMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

    this.drawPoints.forEach((p, idx) => {
      const m = new THREE.Mesh(markerGeo, idx === 0 ? firstMat : markerMat);
      m.position.set(p.x, 0.3, p.z);
      this.drawPreviewGroup.add(m);
    });

    if (this.drawPoints.length >= 2) {
      const pts = this.drawPoints.map((p) => new THREE.Vector3(p.x, 0.25, p.z));
      if (this.drawPoints.length >= 3) {
        pts.push(new THREE.Vector3(this.drawPoints[0].x, 0.25, this.drawPoints[0].z));
      }
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(
        lineGeo,
        new THREE.LineBasicMaterial({ color: SOLAR_YELLOW, linewidth: 2 })
      );
      this.drawPreviewGroup.add(line);
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((node) => {
        if (node instanceof THREE.Mesh || node instanceof THREE.Line) {
          node.geometry?.dispose();
          const mat = node.material;
          if (Array.isArray(mat)) {
            mat.forEach((m) => m.dispose());
          } else if (mat) {
            mat.dispose();
          }
        }
      });
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    this.disposed = true;
    if (this.fallback) {
      this.fallback.dispose();
      this.fallback = null;
      return;
    }
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('dblclick', this.handleDoubleClick);
    this.transformControls?.detach();
    this.transformControls?.dispose();
    this.controls.dispose();
    this.clearGroup(this.objectsGroup);
    this.clearGroup(this.surfaceHeatmapGroup);
    this.clearGroup(this.markersGroup);
    this.clearGroup(this.sunArcGroup);
    this.clearGroup(this.drawPreviewGroup);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
