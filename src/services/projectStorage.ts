import type { EmbeddedModelData } from '../engine/customModelStore';
import { createStarterProjects } from '../data/presets';
import type {
  ExposureZoneKey,
  GardenMarker,
  GardenMarkerKind,
  SceneObject,
  SolarProject,
} from '../types';

const STORAGE_KEY = 'sombra_solar_projects_v1';
const ACTIVE_ID_KEY = 'sombra_solar_active_project_v1';

const VALID_KINDS = new Set([
  'cuboid',
  'cylinder',
  'roof',
  'tree',
  'polygon',
  'osm-building',
  'custom-model',
]);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Strictly sanitize an imported or persisted project JSON object */
export function sanitizeProject(raw: unknown): SolarProject | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.name !== 'string') return null;
  if (!r.location || typeof r.location !== 'object') return null;
  const loc = r.location as Record<string, unknown>;
  if (!isFiniteNum(loc.lat) || !isFiniteNum(loc.lng)) return null;
  if (loc.lat < -90 || loc.lat > 90 || loc.lng < -180 || loc.lng > 180) return null;

  const objectsRaw = Array.isArray(r.objects) ? r.objects.slice(0, 250) : [];
  const objects: SceneObject[] = [];

  for (const item of objectsRaw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.name !== 'string') continue;
    if (typeof o.kind !== 'string' || !VALID_KINDS.has(o.kind)) continue;
    if (
      !isFiniteNum(o.x) ||
      !isFiniteNum(o.y) ||
      !isFiniteNum(o.z) ||
      !isFiniteNum(o.width) ||
      !isFiniteNum(o.depth) ||
      !isFiniteNum(o.height)
    ) {
      continue;
    }

    const footprint = Array.isArray(o.footprint)
      ? o.footprint
          .slice(0, 120)
          .filter(
            (p): p is { x: number; z: number } =>
              !!p &&
              typeof p === 'object' &&
              isFiniteNum((p as Record<string, unknown>).x) &&
              isFiniteNum((p as Record<string, unknown>).z)
          )
      : undefined;

    objects.push({
      id: o.id.slice(0, 80),
      name: o.name.slice(0, 80),
      kind: o.kind as SceneObject['kind'],
      x: Math.max(-200, Math.min(200, o.x)),
      y: Math.max(0, Math.min(150, o.y)),
      z: Math.max(-200, Math.min(200, o.z)),
      width: Math.max(0.2, Math.min(150, o.width)),
      depth: Math.max(0.2, Math.min(150, o.depth)),
      height: Math.max(0.2, Math.min(250, o.height)),
      rotationDeg: isFiniteNum(o.rotationDeg) ? o.rotationDeg % 360 : 0,
      color: typeof o.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(o.color) ? o.color : '#e2e0d8',
      visible: typeof o.visible === 'boolean' ? o.visible : true,
      category:
        o.category === 'property' ||
        o.category === 'neighbor' ||
        o.category === 'vegetation' ||
        o.category === 'custom'
          ? o.category
          : 'custom',
      roofStyle:
        o.roofStyle === 'gable' ||
        o.roofStyle === 'hip' ||
        o.roofStyle === 'shed' ||
        o.roofStyle === 'pyramid'
          ? o.roofStyle
          : undefined,
      treeStyle:
        o.treeStyle === 'broadleaf' ||
        o.treeStyle === 'palm' ||
        o.treeStyle === 'conifer' ||
        o.treeStyle === 'hedge'
          ? o.treeStyle
          : undefined,
      footprint: footprint && footprint.length >= 3 ? footprint : undefined,
      customModelId:
        typeof o.customModelId === 'string' ? o.customModelId.slice(0, 80) : undefined,
      customModelName:
        typeof o.customModelName === 'string' ? o.customModelName.slice(0, 80) : undefined,
      osmId: typeof o.osmId === 'string' ? o.osmId.slice(0, 40) : undefined,
      levels: isFiniteNum(o.levels) ? Math.max(1, Math.min(100, Math.round(o.levels))) : undefined,
    });
  }

  const boundsRaw = (r.gardenBounds as Record<string, unknown> | undefined) ?? {};
  const gardenBounds = {
    minX: isFiniteNum(boundsRaw.minX) ? boundsRaw.minX : -22,
    maxX: isFiniteNum(boundsRaw.maxX) ? boundsRaw.maxX : 22,
    minZ: isFiniteNum(boundsRaw.minZ) ? boundsRaw.minZ : -20,
    maxZ: isFiniteNum(boundsRaw.maxZ) ? boundsRaw.maxZ : 22,
  };

  const VALID_MARKER_KINDS = new Set<GardenMarkerKind>([
    'tropical-sun',
    'tropical-shade',
    'veggie-bed',
    'patio-seating',
    'shade-foliage',
  ]);
  const VALID_ZONES = new Set<ExposureZoneKey>([
    'full-sun',
    'partial-sun',
    'partial-shade',
    'shaded',
  ]);

  const markersRaw = Array.isArray(r.markers) ? r.markers.slice(0, 80) : [];
  const markers: GardenMarker[] = [];
  for (const m of markersRaw) {
    if (!m || typeof m !== 'object') continue;
    const rec = m as Record<string, unknown>;
    if (
      typeof rec.id !== 'string' ||
      typeof rec.name !== 'string' ||
      typeof rec.kind !== 'string' ||
      !VALID_MARKER_KINDS.has(rec.kind as GardenMarkerKind) ||
      !isFiniteNum(rec.x) ||
      !isFiniteNum(rec.z)
    ) {
      continue;
    }
    const pref = Array.isArray(rec.preferredZones)
      ? rec.preferredZones.filter(
          (z): z is ExposureZoneKey =>
            typeof z === 'string' && VALID_ZONES.has(z as ExposureZoneKey)
        )
      : (['full-sun'] as ExposureZoneKey[]);
    markers.push({
      id: rec.id.slice(0, 80),
      name: rec.name.slice(0, 80),
      kind: rec.kind as GardenMarkerKind,
      x: Math.max(-200, Math.min(200, rec.x)),
      z: Math.max(-200, Math.min(200, rec.z)),
      preferredZones: pref.length > 0 ? pref : ['full-sun'],
    });
  }

  return {
    id: r.id.slice(0, 80),
    name: r.name.slice(0, 80),
    description: typeof r.description === 'string' ? r.description.slice(0, 260) : '',
    location: {
      name: typeof loc.name === 'string' ? loc.name.slice(0, 100) : 'Custom Location',
      subtitle: typeof loc.subtitle === 'string' ? loc.subtitle.slice(0, 100) : '',
      lat: loc.lat,
      lng: loc.lng,
      tzOffsetHours: isFiniteNum(loc.tzOffsetHours)
        ? Math.max(-12, Math.min(14, loc.tzOffsetHours))
        : Math.round(loc.lng / 15),
    },
    dateIso:
      typeof r.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dateIso)
        ? r.dateIso
        : new Date().toISOString().slice(0, 10),
    minutesOfDay: isFiniteNum(r.minutesOfDay)
      ? Math.max(0, Math.min(1439, Math.round(r.minutesOfDay)))
      : 615,
    gardenBounds,
    objects,
    markers,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString(),
  };
}

export function loadStoredProjects(): { projects: SolarProject[]; activeId: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const clean = parsed
          .map((p) => sanitizeProject(p))
          .filter((p): p is SolarProject => p !== null);
        if (clean.length > 0) {
          const savedActive = localStorage.getItem(ACTIVE_ID_KEY);
          const activeId =
            savedActive && clean.some((p) => p.id === savedActive)
              ? savedActive
              : clean[0].id;
          return { projects: clean, activeId };
        }
      }
    }
  } catch {
    // Corrupted localStorage falls back cleanly to starter projects
  }

  const starters = createStarterProjects();
  return { projects: starters, activeId: starters[0].id };
}

export function sanitizeEmbeddedModels(raw: unknown): EmbeddedModelData[] {
  if (!raw || typeof raw !== 'object') return [];
  const list = (raw as Record<string, unknown>).embeddedModels;
  if (!Array.isArray(list)) return [];

  const validExt = new Set(['glb', 'gltf', 'obj']);
  const out: EmbeddedModelData[] = [];

  for (const item of list.slice(0, 24)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.id !== 'string' ||
      typeof rec.name !== 'string' ||
      typeof rec.ext !== 'string' ||
      typeof rec.dataBase64 !== 'string'
    ) {
      continue;
    }
    const ext = rec.ext.toLowerCase();
    if (!validExt.has(ext)) continue;
    out.push({
      id: rec.id.slice(0, 80),
      name: rec.name.slice(0, 80),
      ext,
      dataBase64: rec.dataBase64,
    });
  }

  return out;
}

export function saveStoredProjects(projects: SolarProject[], activeId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    localStorage.setItem(ACTIVE_ID_KEY, activeId);
  } catch {
    // Ignore storage quota errors gracefully
  }
}
