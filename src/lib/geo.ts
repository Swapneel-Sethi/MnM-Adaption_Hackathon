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

export function inIndia(lat: number, lon: number): boolean {
  return lat >= 6 && lat <= 38.5 && lon >= 68 && lon <= 98;
}
