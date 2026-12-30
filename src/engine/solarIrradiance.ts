/**
 * Clear-sky Solar Irradiance Physics & Scientific Thermal Color Mapping.
 *
 * Uses the Meinel / Kasten-Young air-mass model to compute Direct Normal Irradiance (DNI)
 * and Diffuse Horizontal Irradiance (DHI) in W/m², plus tilted surface incidence (cos θ)
 * for facades, pitched roofs, and horizontal terrain.
 */

import { computeSolarPosition } from './solarMath';

export interface ClearSkyComponents {
  /** Direct Normal Irradiance (W/m²) perpendicular to sun rays */
  dniWm2: number;
  /** Diffuse Sky Irradiance (W/m²) on an unobstructed horizontal plane */
  dhiWm2: number;
}

/** Compute clear-sky DNI & DHI in W/m² from solar altitude angle in degrees */
export function computeClearSkyIrradiance(altitudeDeg: number): ClearSkyComponents {
  if (altitudeDeg <= 0.5) {
    return { dniWm2: 0, dhiWm2: 0 };
  }
  const altRad = (altitudeDeg * Math.PI) / 180;
  const sinAlt = Math.max(0.01, Math.sin(altRad));
  // Kasten-Young optical air mass
  const airMass = 1 / (sinAlt + 0.50572 * Math.pow(altitudeDeg + 6.07995, -1.6364));
  // Meinel clear-sky direct normal irradiance (solar constant ~1361 W/m²)
  const dniWm2 = Math.min(1050, 1361 * Math.pow(0.7, Math.pow(Math.max(1, airMass), 0.678)));
  // Clear-sky diffuse horizontal irradiance (~12-16% of GHI)
  const dhiWm2 = dniWm2 * sinAlt * 0.145;
  return { dniWm2, dhiWm2 };
}

/**
 * Compute instantaneous incident solar irradiance (W/m²) on any 3D surface
 * given its unit normal (nx, ny, nz), unit sun direction (sx, sy, sz),
 * clear-sky DNI/DHI, and whether direct sunlight is blocked by shadow.
 */
export function computeSurfaceWm2(
  nx: number,
  ny: number,
  nz: number,
  sx: number,
  sy: number,
  sz: number,
  clearSky: ClearSkyComponents,
  inShadow: boolean
): number {
  if (sy <= 0.01) return 0;
  // Sky view factor: horizontal roof/ground sees full sky (1.0), vertical facade sees half sky (0.5)
  const skyView = Math.max(0.25, (1 + ny) * 0.5);
  const diffuse = clearSky.dhiWm2 * skyView;

  if (inShadow) {
    return diffuse * 0.72; // slight reduction from nearby occluders
  }

  const cosIncidence = Math.max(0, nx * sx + ny * sy + nz * sz);
  const direct = clearSky.dniWm2 * cosIncidence;
  return direct + diffuse;
}

/**
 * Magma / Solar-Potential 6-stop perceptual palette (matching 3D solar potential heatmaps):
 * Deep Violet (#2c1453) -> Royal Plum (#651f76) -> Magenta Coral (#b73d6f)
 * -> Warm Salmon (#ec7b65) -> Apricot Gold (#fbb175) -> Luminous Cream (#fff6c8)
 */
const THERMAL_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [44, 20, 83]],
  [0.2, [101, 31, 118]],
  [0.42, [183, 61, 111]],
  [0.64, [236, 123, 101]],
  [0.84, [251, 177, 117]],
  [1.0, [255, 246, 200]],
];

/**
 * Shadow-impact palette (0 = unobstructed sunny -> 1 = heavy persistent shadow):
 * Bright Yellow (#ffe434) -> Soft Sky (#60a5fa) -> Deep Indigo (#1e2952)
 */
const SHADOW_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [255, 228, 52]],
  [0.35, [251, 191, 36]],
  [0.62, [96, 165, 250]],
  [0.85, [59, 82, 139]],
  [1.0, [23, 30, 56]],
];

function sampleStops(
  t: number,
  stops: Array<[number, [number, number, number]]>
): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (clamped >= t0 && clamped <= t1) {
      const f = (clamped - t0) / Math.max(1e-6, t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function thermalRgb(normalized: number): [number, number, number] {
  return sampleStops(normalized, THERMAL_STOPS);
}

export function shadowImpactRgb(shadowFraction: number): [number, number, number] {
  return sampleStops(shadowFraction, SHADOW_STOPS);
}

export function rgbToCss(rgb: [number, number, number], alpha = 1): string {
  return alpha >= 0.999
    ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
    : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTH_INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
export const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export interface SunStepSample {
  dx: number;
  dy: number;
  dz: number;
  clearSky: ClearSkyComponents;
  isMorning: boolean;
  monthIndex: number;
  /** Weight in hours per day represented by this sample */
  weightHours: number;
}

/**
 * Sample representative solar positions across the selected month range [startMonth..endMonth]
 * (using the 15th of each month at hourly intervals) so multi-month / annual 3D solar potential
 * computation runs smoothly in real time across every 3D object, custom model, roof, facade & terrain.
 */
export function buildMonthRangeSunSamples(
  lat: number,
  lng: number,
  year: number,
  tzOffsetHours: number,
  startMonth: number,
  endMonth: number
): { samples: SunStepSample[]; totalDays: number; monthCount: number } {
  const s = Math.max(0, Math.min(11, Math.min(startMonth, endMonth)));
  const e = Math.max(0, Math.min(11, Math.max(startMonth, endMonth)));
  const monthCount = e - s + 1;
  let totalDays = 0;

  // Pick up to 4 representative months evenly spaced across the range for fast 3D baking
  const pickedMonths: number[] = [];
  if (monthCount <= 4) {
    for (let m = s; m <= e; m++) pickedMonths.push(m);
  } else {
    for (let i = 0; i < 4; i++) {
      const m = Math.round(s + ((e - s) * i) / 3);
      if (!pickedMonths.includes(m)) pickedMonths.push(m);
    }
  }

  for (let m = s; m <= e; m++) {
    totalDays += DAYS_IN_MONTH[m];
  }

  const samples: SunStepSample[] = [];
  const stepMin = monthCount === 1 ? 30 : 60;
  const stepHours = stepMin / 60;
  const monthWeight = 1 / Math.max(1, pickedMonths.length);

  for (const mIdx of pickedMonths) {
    const mm = String(mIdx + 1).padStart(2, '0');
    const dateIso = `${year}-${mm}-15`;
    for (let min = 0; min < 1440; min += stepMin) {
      const pos = computeSolarPosition(lat, lng, dateIso, min + stepMin / 2, tzOffsetHours);
      if (pos.altitudeDeg > 2) {
        samples.push({
          dx: pos.direction.x,
          dy: pos.direction.y,
          dz: pos.direction.z,
          clearSky: computeClearSkyIrradiance(pos.altitudeDeg),
          isMorning: min < 720,
          monthIndex: mIdx,
          weightHours: stepHours * monthWeight,
        });
      }
    }
  }

  return { samples, totalDays, monthCount };
}

