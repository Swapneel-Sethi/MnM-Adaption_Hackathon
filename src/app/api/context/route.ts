import { NextRequest, NextResponse } from "next/server";
import { haversineKm } from "@/lib/geo";
import type { ContextApiResponse, NearbyFeature } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type CacheEntry = { at: number; payload: ContextApiResponse };
const contextCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CACHE_MAX = 500;

function cacheKey(lat: number, lon: number): string {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}

function getCached(lat: number, lon: number): ContextApiResponse | null {
  const k = cacheKey(lat, lon);
  const entry = contextCache.get(k);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    contextCache.delete(k);
    return null;
  }
  return entry.payload;
}

function setCached(lat: number, lon: number, payload: ContextApiResponse) {
  const k = cacheKey(lat, lon);
  contextCache.set(k, { at: Date.now(), payload });
  if (contextCache.size > CACHE_MAX) {
    // drop oldest entry
    const first = contextCache.keys().next().value;
    if (first) contextCache.delete(first);
  }
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

async function fetchJsonWithTimeout(url: string, options: RequestInit, timeoutMs = 10000) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function categorize(tags: Record<string, string>): string {
  const landuse = tags.landuse || "";
  const manMade = tags.man_made || "";
  const industrial = tags.industrial || "";
  const power = tags.power || "";
  const amenity = tags.amenity || "";
  const natural = tags.natural || "";
  const building = tags.building || "";

  if (landuse === "industrial" || industrial || manMade === "works" || building === "industrial") return "Industrial area/facility";
  if (power === "plant" || power === "generator" || power === "station") return "Power/energy facility";
  if (manMade === "flare" || manMade === "chimney" || manMade === "petroleum_well" || industrial === "refinery" || industrial === "oil") return "Oil/gas/flare related facility";
  if (landuse === "quarry" || industrial === "mine" || manMade === "mineshaft" || tags.mine) return "Mine/quarry";
  if (landuse === "landfill" || amenity === "waste_disposal" || amenity === "waste_transfer_station" || manMade === "wastewater_plant") return "Waste/landfill site";
  if (landuse === "farmland" || landuse === "farmyard" || landuse === "orchard" || tags.crop) return "Farmland";
  if (natural === "wood" || landuse === "forest") return "Forest/woodland";
  if (landuse === "residential") return "Residential area";
  return "Notable nearby feature";
}

function featureName(tags: Record<string, string>, category: string): string {
  return tags.name || tags["name:en"] || tags.operator || category;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lat = parseFloat(searchParams.get("lat") || "");
  const lon = parseFloat(searchParams.get("lon") || "");
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return NextResponse.json({ ok: false, error: "Invalid coordinates", nearbyFeatures: [], landContext: "Invalid coordinates" } satisfies ContextApiResponse, { status: 400 });
  }

  const latClamped = clamp(lat, -90, 90);
  const lonClamped = clamp(lon, -180, 180);

  const cached = getCached(latClamped, lonClamped);
  if (cached) {
    return NextResponse.json(cached, { headers: { "Cache-Control": "s-maxage=600, stale-while-revalidate=3600" } });
  }

  const radius = 3000; // meters

  const overpassQuery = `
[out:json][timeout:10];
(
  node(around:${radius},${latClamped},${lonClamped})["landuse"~"industrial|quarry|landfill|farmland|forest|farmyard|residential|orchard"];
  way(around:${radius},${latClamped},${lonClamped})["landuse"~"industrial|quarry|landfill|farmland|forest|farmyard|residential|orchard"];
  node(around:${radius},${latClamped},${lonClamped})["power"~"plant|generator|station"];
  way(around:${radius},${latClamped},${lonClamped})["power"~"plant|generator|station"];
  node(around:${radius},${latClamped},${lonClamped})["man_made"~"works|flare|chimney|petroleum_well|mineshaft|wastewater_plant"];
  way(around:${radius},${latClamped},${lonClamped})["man_made"~"works|flare|chimney|petroleum_well|mineshaft|wastewater_plant"];
  node(around:${radius},${latClamped},${lonClamped})["industrial"];
  way(around:${radius},${latClamped},${lonClamped})["industrial"];
  node(around:${radius},${latClamped},${lonClamped})["amenity"~"waste_disposal|waste_transfer_station"];
  way(around:${radius},${latClamped},${lonClamped})["amenity"~"waste_disposal|waste_transfer_station"];
  node(around:${radius},${latClamped},${lonClamped})["natural"="wood"];
  way(around:${radius},${latClamped},${lonClamped})["natural"="wood"];
);
out center tags 20;
`.trim();

  const nearbyFeatures: NearbyFeature[] = [];
  let landContext = "No nearby context found from OpenStreetMap within 3 km.";
  let placeName: string | undefined = undefined;
  let overpassOk = false;

  try {
    const overpassData = await fetchJsonWithTimeout(
      "https://overpass-api.de/api/interpreter",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "AgniTrace/1.0 (thermal source intelligence dashboard)",
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        cache: "no-store",
      },
      12000
    );

    const elements = Array.isArray(overpassData?.elements) ? overpassData.elements : [];
    const features: NearbyFeature[] = [];
    for (const el of elements) {
      const tags = (el.tags || {}) as Record<string, string>;
      const elLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
      const elLon = typeof el.lon === "number" ? el.lon : el.center?.lon;
      if (typeof elLat !== "number" || typeof elLon !== "number") continue;
      const category = categorize(tags);
      const name = featureName(tags, category);
      const distanceKm = haversineKm(latClamped, lonClamped, elLat, elLon);
      features.push({
        name,
        category,
        distanceKm,
        osmType: el.type || "node",
        osmId: el.id,
      });
    }

    // Deduplicate by name+category and sort by distance
    const seen = new Set<string>();
    features.sort((a, b) => a.distanceKm - b.distanceKm);
    for (const f of features) {
      const k = `${f.category}|${f.name.toLowerCase()}`;
      if (seen.has(k)) continue;
      seen.add(k);
      nearbyFeatures.push(f);
      if (nearbyFeatures.length >= 8) break;
    }

    if (nearbyFeatures.length > 0) {
      const top = nearbyFeatures[0];
      const cats = Array.from(new Set(nearbyFeatures.map((f) => f.category)));
      const catSummary = cats.slice(0, 3).join(", ");
      landContext = `Nearest notable feature: ${top.name} (${top.category}, ${top.distanceKm.toFixed(2)} km away). Nearby context includes: ${catSummary}.`;
    }
    overpassOk = true;
  } catch {
    // OSM context is best-effort
    landContext = "Nearby map context is temporarily unavailable. Use the satellite links to verify this location.";
  }

  // Reverse geocode (best effort)
  try {
    const nom = await fetchJsonWithTimeout(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latClamped}&lon=${lonClamped}&zoom=10`,
      {
        headers: { "User-Agent": "AgniTrace/1.0 (thermal intelligence dashboard)" },
        cache: "no-store",
      },
      8000
    );
    if (nom?.display_name) {
      placeName = String(nom.display_name);
    }
  } catch {
    // ignore
  }

  const payload: ContextApiResponse = {
    ok: true,
    placeName,
    nearbyFeatures,
    landContext,
  };

  // Cache only successful overpass results to avoid locking in transient outages
  if (overpassOk || placeName) {
    setCached(latClamped, lonClamped, payload);
  }

  return NextResponse.json(payload, { headers: { "Cache-Control": "s-maxage=600, stale-while-revalidate=3600" } });
}
