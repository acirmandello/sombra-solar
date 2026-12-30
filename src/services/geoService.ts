import { BUILTIN_LOCATIONS } from '../data/presets';
import { estimateTzOffset } from '../engine/solarMath';
import type { LocationInfo, SceneObject, Vec2 } from '../types';

/** Parse coordinate input like "-23.5505, -46.6333" or "48.2082 16.3738" */
export function parseCoordinatesQuery(raw: string): LocationInfo | null {
  const cleaned = raw.trim();
  const match = /^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/.exec(cleaned);
  if (!match) return null;

  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  const hemi = lat < 0 ? 'Southern Hemisphere' : 'Northern Hemisphere';
  return {
    name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    subtitle: `Custom Coordinates · ${hemi}`,
    lat,
    lng,
    tzOffsetHours: estimateTzOffset(lng),
  };
}

/**
 * Search locations: supports direct coordinates, built-in presets,
 * and live OpenStreetMap Nominatim geocoding (with graceful offline fallback).
 */
export async function searchLocations(
  query: string,
  signal?: AbortSignal
): Promise<LocationInfo[]> {
  const trimmed = query.trim();
  if (!trimmed) return BUILTIN_LOCATIONS.slice(0, 6);

  // 1. Direct coordinates
  const coords = parseCoordinatesQuery(trimmed);
  if (coords) {
    return [coords];
  }

  // 2. Match built-in locations immediately
  const lower = trimmed.toLowerCase();
  const localMatches = BUILTIN_LOCATIONS.filter(
    (loc) =>
      loc.name.toLowerCase().includes(lower) ||
      loc.subtitle.toLowerCase().includes(lower)
  );

  // 3. Query OpenStreetMap Nominatim when user typed at least 3 chars
  if (trimmed.length >= 3) {
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', trimmed);
      url.searchParams.set('format', 'json');
      url.searchParams.set('limit', '5');

      const res = await fetch(url.toString(), {
        signal,
        headers: {
          Accept: 'application/json',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as Array<{
          display_name?: string;
          lat?: string;
          lon?: string;
        }>;
        const remote: LocationInfo[] = [];
        for (const item of data) {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const parts = (item.display_name ?? '').split(',').map((s) => s.trim());
          const title = parts.slice(0, 2).join(', ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          const subtitle = parts.slice(2, 4).join(', ') || (lat < 0 ? 'Southern Hemisphere' : 'Northern Hemisphere');
          remote.push({
            name: title,
            subtitle,
            lat,
            lng,
            tzOffsetHours: estimateTzOffset(lng),
          });
        }
        if (remote.length > 0) {
          // Deduplicate by close coords
          const combined = [...localMatches];
          for (const r of remote) {
            const exists = combined.some(
              (c) => Math.abs(c.lat - r.lat) < 0.02 && Math.abs(c.lng - r.lng) < 0.02
            );
            if (!exists) combined.push(r);
          }
          return combined.slice(0, 6);
        }
      }
    } catch {
      // Offline or aborted — fall through to local matches cleanly
    }
  }

  return localMatches;
}

interface OverpassElement {
  type: 'way' | 'node';
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
}

/**
 * Fetch nearby OpenStreetMap building footprints around (lat, lng) within radiusMeters
 * via Overpass API and convert them into local-meter SceneObjects (kind: 'osm-building').
 */
export async function fetchNearbyOsmBuildings(
  lat: number,
  lng: number,
  radiusMeters = 70,
  signal?: AbortSignal
): Promise<{ objects: SceneObject[]; source: 'osm' | 'fallback' }> {
  const safeRadius = Math.max(25, Math.min(120, Math.round(radiusMeters)));
  const query = `[out:json][timeout:12];(way["building"](around:${safeRadius},${lat},${lng}););out body geom 45;`;

  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
    });

    if (!res.ok) {
      throw new Error(`Overpass returned ${res.status}`);
    }

    const payload = (await res.json()) as { elements?: OverpassElement[] };
    const elements = payload.elements ?? [];
    const metersPerLat = 111320;
    const metersPerLng = 111320 * Math.cos((lat * Math.PI) / 180);

    const buildings: SceneObject[] = [];
    for (const el of elements) {
      if (el.type !== 'way' || !el.geometry || el.geometry.length < 3) continue;

      const worldPts: Vec2[] = el.geometry.map((pt) => ({
        x: (pt.lon - lng) * metersPerLng,
        z: -(pt.lat - lat) * metersPerLat,
      }));

      // Remove closing duplicate vertex if present
      if (worldPts.length > 3) {
        const first = worldPts[0];
        const last = worldPts[worldPts.length - 1];
        if (Math.hypot(first.x - last.x, first.z - last.z) < 0.05) {
          worldPts.pop();
        }
      }
      if (worldPts.length < 3) continue;

      // Compute centroid and local footprint
      let cx = 0;
      let cz = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of worldPts) {
        cx += p.x;
        cz += p.z;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      cx /= worldPts.length;
      cz /= worldPts.length;

      // Skip huge out-of-range footprints
      const width = maxX - minX;
      const depth = maxZ - minZ;
      if (width < 1.5 || depth < 1.5 || width > 120 || depth > 120) continue;

      const localFootprint: Vec2[] = worldPts.map((p) => ({
        x: Number((p.x - cx).toFixed(2)),
        z: Number((p.z - cz).toFixed(2)),
      }));

      const tags = el.tags ?? {};
      const parsedHeight = parseOsmHeight(tags);
      const levels = Number(tags['building:levels']) || Math.max(1, Math.round(parsedHeight / 3.2));
      const label =
        tags.name ||
        (tags['addr:housenumber'] ? `Building #${tags['addr:housenumber']}` : `OSM Building ${el.id % 1000}`);

      buildings.push({
        id: `osm-${el.id}`,
        osmId: String(el.id),
        name: label,
        kind: 'osm-building',
        x: Number(cx.toFixed(2)),
        y: 0,
        z: Number(cz.toFixed(2)),
        width: Number(width.toFixed(2)),
        depth: Number(depth.toFixed(2)),
        height: parsedHeight,
        rotationDeg: 0,
        color: '#dcdbd6',
        visible: true,
        category: 'neighbor',
        levels,
        footprint: localFootprint,
      });

      if (buildings.length >= 40) break;
    }

    if (buildings.length > 0) {
      return { objects: buildings, source: 'osm' };
    }
  } catch {
    // Graceful fallback below
  }

  return { objects: [], source: 'fallback' };
}

function parseOsmHeight(tags: Record<string, string>): number {
  if (tags.height) {
    const val = parseFloat(tags.height.replace(/[^\d.]/g, ''));
    if (Number.isFinite(val) && val >= 2 && val <= 250) {
      return Number(val.toFixed(1));
    }
  }
  if (tags['building:levels']) {
    const lvls = parseFloat(tags['building:levels']);
    if (Number.isFinite(lvls) && lvls >= 1 && lvls <= 80) {
      return Number((lvls * 3.2).toFixed(1));
    }
  }
  const type = tags.building ?? '';
  if (type === 'house' || type === 'detached' || type === 'residential') return 6.4;
  if (type === 'garage' || type === 'shed') return 3.2;
  if (type === 'apartments' || type === 'commercial') return 12.8;
  return 8.5;
}
