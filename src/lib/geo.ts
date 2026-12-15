import indiaBoundary from "./india-boundary-simplified.json";

type Position = [number, number]; // [lon, lat]
type Ring = Position[];
type Polygon = Ring[];
type MultiPolygon = Polygon[];

const INDIA_MULTIPOLYGON = (indiaBoundary.geometry.coordinates as unknown) as MultiPolygon;

// Conservative border tolerance (~2.2km) to avoid dropping real coastal/border
// detections because of boundary simplification. The boundary itself is a real
// simplified public India boundary (Natural Earth via datasets/geo-countries).
const BORDER_BUFFER_DEG = 0.02;

export function toRad(value: number): number {
  return (value * Math.PI) / 180;
}

export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// ~1km grid for persistence grouping
export function gridKey(lat: number, lon: number, precision = 2): string {
  const factor = Math.pow(10, precision);
  const rLat = Math.round(lat * factor) / factor;
  const rLon = Math.round(lon * factor) / factor;
  return `${rLat.toFixed(precision)}:${rLon.toFixed(precision)}`;
}

export function formatCoord(lat: number, lon: number): string {
  const latDir = lat >= 0 ? "N" : "S";
  const lonDir = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
}

function pointInRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const denom = yj - yi;
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (denom === 0 ? 1e-30 : denom) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon: number, lat: number, poly: Polygon): boolean {
  if (!pointInRing(lon, lat, poly[0])) return false;
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(lon, lat, poly[i])) return false;
  }
  return true;
}

function pointInMultiPolygon(lon: number, lat: number, mp: MultiPolygon): boolean {
  for (const poly of mp) {
    if (pointInPolygon(lon, lat, poly)) return true;
  }
  return false;
}

function distPointToSegmentDeg(lon: number, lat: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) {
    const dLon = (lon - ax) * Math.cos((lat * Math.PI) / 180);
    const dLat = lat - ay;
    return Math.hypot(dLon, dLat);
  }
  let t = ((lon - ax) * dx + (lat - ay) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx;
  const py = ay + t * dy;
  const dLon = (lon - px) * Math.cos((lat * Math.PI) / 180);
  const dLat = lat - py;
  return Math.hypot(dLon, dLat);
}

function minDistToRingDeg(lon: number, lat: number, ring: Ring): number {
  let min = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const d = distPointToSegmentDeg(lon, lat, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
    if (d < min) min = d;
    if (min === 0) return 0;
  }
  return min;
}

function minDistToMultiPolygonDeg(lon: number, lat: number, mp: MultiPolygon): number {
  let min = Infinity;
  for (const poly of mp) {
    // outer ring is enough for border tolerance
    const d = minDistToRingDeg(lon, lat, poly[0]);
    if (d < min) min = d;
    if (min === 0) return 0;
  }
  return min;
}

// Coarse bounding box for fast rejection only (performance). The actual
// inclusion decision is made by the real simplified India boundary polygon below.
const INDIA_COARSE_BBOX = { minLat: 5.5, maxLat: 36.0, minLon: 67.5, maxLon: 98.5 };

export function inIndia(lat: number, lon: number): boolean {
  // Fast reject: skip expensive polygon check for points clearly outside India region.
  if (lat < INDIA_COARSE_BBOX.minLat || lat > INDIA_COARSE_BBOX.maxLat || lon < INDIA_COARSE_BBOX.minLon || lon > INDIA_COARSE_BBOX.maxLon) {
    return false;
  }
  if (pointInMultiPolygon(lon, lat, INDIA_MULTIPOLYGON)) return true;
  // Conservative tolerance near the simplified border so real coastal/border
  // detections are not dropped due to simplification.
  return minDistToMultiPolygonDeg(lon, lat, INDIA_MULTIPOLYGON) <= BORDER_BUFFER_DEG;
}
