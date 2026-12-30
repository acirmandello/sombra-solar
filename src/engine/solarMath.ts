/**
 * Astronomical Solar Position Engine (NOAA / Jean Meeus equations).
 *
 * Coordinate convention in our 3D scene:
 *   +X = East
 *   -X = West
 *   +Y = Up (Zenith)
 *   -Z = North
 *   +Z = South
 *
 * Azimuth convention returned:
 *   0° = North, 90° = East, 180° = South, 270° = West (standard compass bearing).
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface SolarPosition {
  /** Sun elevation angle above horizon in degrees (-90 to +90) */
  altitudeDeg: number;
  /** Compass bearing in degrees (0=N, 90=E, 180=S, 270=W) */
  azimuthDeg: number;
  /** Unit vector in Three.js world space pointing FROM origin TOWARD the sun */
  direction: { x: number; y: number; z: number };
  /** True if sun is above geometric horizon (altitude > -0.833°) */
  isDaylight: boolean;
}

export interface DaySolarSummary {
  sunriseMinutes: number | null;
  solarNoonMinutes: number;
  sunsetMinutes: number | null;
  daylightHours: number;
  maxAltitudeDeg: number;
}

/** Parse YYYY-MM-DD safely without browser timezone shifting */
export function parseDateIso(dateIso: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) {
    return { year: 2026, month: 6, day: 21 };
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** Convert calendar date + UTC fractional hours to Julian Day */
function toJulianDay(year: number, month: number, day: number, utcHours: number): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    utcHours / 24 +
    B -
    1524.5
  );
}

/**
 * Compute exact solar altitude, compass azimuth, and 3D unit vector
 * for a given latitude, longitude, local date, local minutes since midnight, and UTC offset.
 */
export function computeSolarPosition(
  lat: number,
  lng: number,
  dateIso: string,
  localMinutes: number,
  tzOffsetHours: number
): SolarPosition {
  const { year, month, day } = parseDateIso(dateIso);
  const localHours = localMinutes / 60;
  const utcHours = localHours - tzOffsetHours;

  const jd = toJulianDay(year, month, day, utcHours);
  const jc = (jd - 2451545.0) / 36525.0; // Julian century

  // Geometric mean longitude of the sun (deg)
  const L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  // Geometric mean anomaly of the sun (deg)
  const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const Mrad = M * DEG2RAD;
  // Eccentricity of Earth's orbit
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  // Sun's equation of center (deg)
  const C =
    Math.sin(Mrad) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * Mrad) * 0.000289;

  // Sun true longitude & apparent longitude
  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD);

  // Mean & corrected obliquity of the ecliptic
  const meanObliq =
    23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * DEG2RAD);

  // Sun declination (rad)
  const sinDecl = Math.sin(obliqCorr * DEG2RAD) * Math.sin(appLong * DEG2RAD);
  const declRad = Math.asin(Math.max(-1, Math.min(1, sinDecl)));

  // Equation of time (minutes)
  const y = Math.tan((obliqCorr / 2) * DEG2RAD) ** 2;
  const L0rad = L0 * DEG2RAD;
  const eqTime =
    4 *
    RAD2DEG *
    (y * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * y * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y * y * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad));

  // True solar time (minutes)
  const timeOffset = eqTime + 4 * lng - 60 * tzOffsetHours;
  const tst = (((localMinutes + timeOffset) % 1440) + 1440) % 1440;

  // Hour angle (deg): negative in morning, 0 at solar noon, positive in afternoon
  const haDeg = tst / 4 - 180;
  const haRad = haDeg * DEG2RAD;
  const latRad = lat * DEG2RAD;

  // Zenith & altitude angle
  const cosZenith =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad);
  const clampedCosZ = Math.max(-1, Math.min(1, cosZenith));
  const zenithRad = Math.acos(clampedCosZ);
  let altitudeDeg = 90 - zenithRad * RAD2DEG;

  // Simple atmospheric refraction correction near horizon
  if (altitudeDeg > -0.575) {
    const tanAlt = Math.tan((altitudeDeg + 10.3 / (altitudeDeg + 5.11)) * DEG2RAD);
    const refraction = 1.02 / (60 * tanAlt);
    if (altitudeDeg < 85 && Number.isFinite(refraction)) {
      altitudeDeg += Math.max(0, Math.min(0.6, refraction));
    }
  }

  // Azimuth angle (0=N, 90=E, 180=S, 270=W)
  const sinZ = Math.sin(zenithRad);
  let azimuthDeg = 180;
  if (sinZ > 1e-6 && Math.abs(Math.cos(latRad)) > 1e-6) {
    const cosAz =
      (Math.sin(declRad) - Math.sin(latRad) * clampedCosZ) /
      (Math.cos(latRad) * sinZ);
    const clampedCosAz = Math.max(-1, Math.min(1, cosAz));
    const azFromNorth = Math.acos(clampedCosAz) * RAD2DEG;
    azimuthDeg = haDeg > 0 ? (360 - azFromNorth) % 360 : azFromNorth % 360;
  }

  // Convert (altitudeDeg, azimuthDeg) to 3D unit vector (+X=E, +Y=Up, -Z=N, +Z=S)
  const altRad = altitudeDeg * DEG2RAD;
  const azRad = azimuthDeg * DEG2RAD;
  const cosAlt = Math.cos(altRad);
  const direction = {
    x: cosAlt * Math.sin(azRad),
    y: Math.sin(altRad),
    z: -cosAlt * Math.cos(azRad),
  };

  return {
    altitudeDeg,
    azimuthDeg,
    direction,
    isDaylight: altitudeDeg > -0.833,
  };
}

/**
 * Estimate sunrise, solar noon, sunset, daylight duration, and max altitude
 * by sampling the day at 4-minute resolution + linear interpolation at crossings.
 */
export function computeDaySolarSummary(
  lat: number,
  lng: number,
  dateIso: string,
  tzOffsetHours: number
): DaySolarSummary {
  const step = 4;
  let sunrise: number | null = null;
  let sunset: number | null = null;
  let maxAlt = -90;
  let noonMin = 720;
  let prevAlt = computeSolarPosition(lat, lng, dateIso, 0, tzOffsetHours).altitudeDeg;
  let daylightMinutes = 0;

  for (let m = step; m <= 1440; m += step) {
    const pos = computeSolarPosition(lat, lng, dateIso, m, tzOffsetHours);
    const alt = pos.altitudeDeg;

    if (alt > maxAlt) {
      maxAlt = alt;
      noonMin = m;
    }

    if (alt > 0) {
      daylightMinutes += step;
    }

    if (prevAlt <= 0 && alt > 0 && sunrise === null) {
      const frac = -prevAlt / (alt - prevAlt);
      sunrise = Math.round(m - step + frac * step);
    }
    if (prevAlt > 0 && alt <= 0) {
      const frac = prevAlt / (prevAlt - alt);
      sunset = Math.round(m - step + frac * step);
    }
    prevAlt = alt;
  }

  const daylightHours =
    sunrise !== null && sunset !== null && sunset > sunrise
      ? (sunset - sunrise) / 60
      : daylightMinutes / 60;

  return {
    sunriseMinutes: sunrise,
    solarNoonMinutes: noonMin,
    sunsetMinutes: sunset,
    daylightHours,
    maxAltitudeDeg: maxAlt,
  };
}

/** Return hemisphere-aware seasonal preset dates for a given latitude and year */
export function getSeasonalDates(lat: number, year: number): {
  summerSolstice: string;
  winterSolstice: string;
  springEquinox: string;
  autumnEquinox: string;
} {
  const southern = lat < 0;
  return {
    summerSolstice: southern ? `${year}-12-21` : `${year}-06-21`,
    winterSolstice: southern ? `${year}-06-21` : `${year}-12-21`,
    springEquinox: southern ? `${year}-09-22` : `${year}-03-20`,
    autumnEquinox: southern ? `${year}-03-20` : `${year}-09-22`,
  };
}

/** Format minutes [0..1439] to HH:MM */
export function formatMinutes(minutes: number): string {
  const clamped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Compass cardinal label from azimuth degrees */
export function azimuthToCardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

/** Rough timezone offset estimate from longitude when user searches arbitrary coordinates */
export function estimateTzOffset(lng: number): number {
  return Math.max(-12, Math.min(14, Math.round(lng / 15)));
}
