import type { GroundLayerStyle } from '../types';

export interface StitchedGroundMap {
  canvas: HTMLCanvasElement;
  /** Physical width/height represented by this 3x3 tile canvas in meters */
  metersSpan: number;
  /** Sub-tile offset in meters so the exact (lat, lng) aligns with world (0, 0) */
  offsetX: number;
  offsetZ: number;
}

const TILE_SIZE = 256;
const EARTH_CIRCUMFERENCE_M = 40075016.686;

function latLngToTileFloat(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const n = 2 ** zoom;
  const x = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function getTileUrl(style: Extract<GroundLayerStyle, 'streets' | 'satellite'>, z: number, x: number, y: number): string {
  if (style === 'satellite') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  }
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}

function loadImageWithTimeout(url: string, timeoutMs = 8000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const done = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };
    const timer = window.setTimeout(() => done(null), timeoutMs);
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}

/**
 * Fetch and stitch a 3x3 grid of web map or satellite tiles centered on (lat, lng)
 * at zoom 18 so real streets, lots, or aerial imagery align beneath the 3D buildings.
 */
export async function fetchGroundMapTiles(
  lat: number,
  lng: number,
  style: Extract<GroundLayerStyle, 'streets' | 'satellite'>
): Promise<StitchedGroundMap | null> {
  const zoom = 18;
  const maxTile = 2 ** zoom;
  const exact = latLngToTileFloat(lat, lng, zoom);
  const cx = Math.floor(exact.x);
  const cy = Math.floor(exact.y);
  const fracX = exact.x - cx; // [0..1) inside center tile
  const fracY = exact.y - cy;

  const metersPerTile =
    (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / maxTile;
  const metersSpan = metersPerTile * 3;

  const canvas = document.createElement('canvas');
  canvas.width = TILE_SIZE * 3;
  canvas.height = TILE_SIZE * 3;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#c2c2c2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const jobs: Array<Promise<boolean>> = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = (((cx + dx) % maxTile) + maxTile) % maxTile;
      const ty = Math.max(0, Math.min(maxTile - 1, cy + dy));
      const url = getTileUrl(style, zoom, tx, ty);
      jobs.push(
        loadImageWithTimeout(url).then((img) => {
          if (!img) return false;
          ctx.drawImage(img, (dx + 1) * TILE_SIZE, (dy + 1) * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          return true;
        })
      );
    }
  }

  const results = await Promise.all(jobs);
  const loadedCount = results.filter(Boolean).length;
  if (loadedCount === 0) {
    return null;
  }

  // Offset so exact (lat, lng) sits at world origin (0, 0)
  const offsetX = (0.5 - fracX) * metersPerTile;
  const offsetZ = (0.5 - fracY) * metersPerTile;

  return {
    canvas,
    metersSpan,
    offsetX,
    offsetZ,
  };
}
