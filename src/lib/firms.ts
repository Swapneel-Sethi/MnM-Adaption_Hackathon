import { BUNDLED_SNAPSHOT, FIRMS_24H_SOURCES, FIRMS_7D_SOURCES } from "./constants";
import { enrichDetections } from "./classify";
import type { EnrichedDetection, FireDetection, FiresApiResponse } from "./types";
import { inIndia } from "./geo";

function parseCsvLine(line: string): string[] {
  // Simple CSV parser (FIRMS fields do not contain commas/quotes in practice)
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

export function parseFirmsCsv(csv: string, source: string): FireDetection[] {
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (name: string) => header.indexOf(name);

  const iLat = idx("latitude");
  const iLon = idx("longitude");
  const iBright = idx("bright_ti4") !== -1 ? idx("bright_ti4") : idx("brightness");
  const iBrightTi5 = idx("bright_ti5");
  const iScan = idx("scan");
  const iTrack = idx("track");
  const iDate = idx("acq_date");
  const iTime = idx("acq_time");
  const iSat = idx("satellite");
  const iInst = idx("instrument");
  const iConf = idx("confidence");
  const iVer = idx("version");
  const iFrp = idx("frp");
  const iDay = idx("daynight");
  const iType = idx("type");

  if (iLat === -1 || iLon === -1 || iDate === -1) return [];

  const detections: FireDetection[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 5) continue;
    const lat = parseFloat(cols[iLat]);
    const lon = parseFloat(cols[iLon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!inIndia(lat, lon)) continue;

    const acq_date = cols[iDate] || "";
    const acq_time = (cols[iTime] || "").padStart(4, "0");
    const satellite = iSat !== -1 ? cols[iSat] : "";
    const instrument = iInst !== -1 ? cols[iInst] : "VIIRS";
    const confidence = iConf !== -1 ? cols[iConf] : "n";
    const version = iVer !== -1 ? cols[iVer] : "";
    const frp = iFrp !== -1 ? parseFloat(cols[iFrp]) || 0 : 0;
    const brightness = iBright !== -1 ? parseFloat(cols[iBright]) || 0 : 0;
    const bright_ti5 = iBrightTi5 !== -1 ? parseFloat(cols[iBrightTi5]) || 0 : 0;
    const scan = iScan !== -1 ? parseFloat(cols[iScan]) || 0 : 0;
    const track = iTrack !== -1 ? parseFloat(cols[iTrack]) || 0 : 0;
    const daynight = iDay !== -1 ? cols[iDay] : "";
    const type = iType !== -1 ? parseInt(cols[iType], 10) || 0 : -1;

    const id = `${lat.toFixed(4)}_${lon.toFixed(4)}_${acq_date}_${acq_time}_${satellite}_${frp}`;
    detections.push({
      id,
      latitude: lat,
      longitude: lon,
      brightness,
      bright_ti5,
      scan,
      track,
      acq_date,
      acq_time,
      satellite,
      instrument,
      confidence,
      version,
      frp,
      daynight,
      type,
      source,
    });
  }

  // Sort newest first, then by FRP desc
  detections.sort((a, b) => {
    const da = `${a.acq_date} ${a.acq_time}`;
    const db = `${b.acq_date} ${b.acq_time}`;
    if (db !== da) return db.localeCompare(da);
    return b.frp - a.frp;
  });

  return detections;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 12000): Promise<string> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "AgniTrace/1.0 (thermal intelligence dashboard)" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

export async function loadBundledSnapshot(baseUrl?: string): Promise<FireDetection[]> {
  // Read from filesystem on server
  const fs = await import("fs/promises");
  const path = await import("path");
  const candidates = [
    path.join(process.cwd(), "data", "viirs-snpp_2023_India_10000.csv"),
    path.join(process.cwd(), "public", "data", "viirs-snpp_2023_India_10000.csv"),
  ];
  let csv = "";
  let lastErr: unknown = null;
  for (const filePath of candidates) {
    try {
      csv = await fs.readFile(filePath, "utf8");
      if (csv.length > 0) break;
    } catch (e) {
      lastErr = e;
    }
  }

  // Fallback: fetch the static public copy (works on Vercel even if file tracing misses the CSV)
  if (!csv) {
    const urls: string[] = [];
    if (baseUrl) urls.push(`${baseUrl.replace(/\/$/, "")}/data/viirs-snpp_2023_India_10000.csv`);
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) urls.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/data/viirs-snpp_2023_India_10000.csv`);
    if (process.env.VERCEL_URL) urls.push(`https://${process.env.VERCEL_URL}/data/viirs-snpp_2023_India_10000.csv`);
    for (const url of urls) {
      try {
        const txt = await fetchTextWithTimeout(url, 12000);
        if (txt && txt.includes("latitude")) {
          csv = txt;
          break;
        }
      } catch (e) {
        lastErr = e;
      }
    }
  }

  if (!csv) {
    throw lastErr instanceof Error ? lastErr : new Error("Bundled snapshot not found");
  }
  return parseFirmsCsv(csv, BUNDLED_SNAPSHOT.name);
}

function slim(d: ReturnType<typeof enrichDetections>[number]): EnrichedDetection {
  // Drop fields not used by the UI to keep payload small.
  const rest: Record<string, unknown> = { ...d };
  delete rest.bright_ti5;
  delete rest.scan;
  delete rest.track;
  delete rest.version;
  const cls = rest.classification as Record<string, unknown> | undefined;
  if (cls) {
    const c: Record<string, unknown> = { ...cls };
    delete c.landContextHint;
    delete c.season;
    rest.classification = c;
  }
  return rest as unknown as EnrichedDetection;
}

function buildResponse(
  detections: ReturnType<typeof enrichDetections>,
  opts: { source: string; sourceLabel: string; isLive: boolean; isFallback: boolean; window: string; note: string; offset?: number; limit?: number }
): FiresApiResponse {
  // Sort by date desc then frp desc for stable paging
  const sorted = [...detections].sort((a, b) => {
    const da = `${a.acq_date} ${a.acq_time}`;
    const db = `${b.acq_date} ${b.acq_time}`;
    if (db !== da) return db.localeCompare(da);
    return b.frp - a.frp;
  });
  const total = sorted.length;
  const offset = Math.max(0, opts.offset ?? 0);
  const limit = Math.max(1, Math.min(opts.limit ?? total, 5000));
  const page = sorted.slice(offset, offset + limit).map(slim);
  return {
    detections: page,
    meta: {
      count: page.length,
      total,
      offset,
      hasMore: offset + page.length < total,
      source: opts.source,
      sourceLabel: opts.sourceLabel,
      fetchedAt: new Date().toISOString(),
      isLive: opts.isLive,
      isFallback: opts.isFallback,
      window: opts.window,
      note: opts.note,
      dataSources: [
        { name: "NASA FIRMS", url: "https://firms.modaps.eosdis.nasa.gov/", note: "Active fire / thermal anomaly detections (VIIRS/MODIS). Real satellite data." },
        { name: "OpenStreetMap", url: "https://www.openstreetmap.org/", note: "Land use and place context for evidence (queried on demand)." },
      ],
    },
  };
}

type ServerCache = {
  at: number;
  detections: EnrichedDetection[];
  opts: { source: string; sourceLabel: string; isLive: boolean; isFallback: boolean; window: string; note: string };
};
const _serverCache: Record<string, ServerCache> = {};
const SERVER_CACHE_TTL_MS = 60_000;

export async function getFireData(mode: "live" | "live7d" | "archive" = "live", baseUrl?: string, offset = 0, limit = 5000): Promise<FiresApiResponse> {
  const cacheKey = `${mode}`;
  const cached = _serverCache[cacheKey];
  if (cached && Date.now() - cached.at < SERVER_CACHE_TTL_MS) {
    return buildResponse(cached.detections, { ...cached.opts, offset, limit });
  }
  // Try live FIRMS sources in order: NOAA-20 primary -> SNPP fallback -> archive.
  // Only two live sources (no fusion) to keep total wait well under Vercel's 60s limit.
  if (mode === "live" || mode === "live7d") {
    const allSources = mode === "live7d" ? FIRMS_7D_SOURCES : FIRMS_24H_SOURCES;
    const sources = allSources.filter((s) => /NOAA20|SNPP/i.test(s.name)).slice(0, 2);
    const windowLabel = mode === "live7d" ? "Last 7 days (near real time)" : "Last 24 hours (near real time)";
    const perSourceTimeoutMs = mode === "live7d" ? 15000 : 10000;
    for (const src of sources) {
      try {
        const csv = await fetchTextWithTimeout(src.url, perSourceTimeoutMs);
        const detections = parseFirmsCsv(csv, src.name);
        if (detections.length >= 5) {
          // Classify full set (for persistence) then page for the UI.
          const enrichedAll = enrichDetections(detections);
          const opts = {
            source: src.name,
            sourceLabel: src.label,
            isLive: true,
            isFallback: false,
            window: windowLabel,
            note: `Showing real FIRMS detections in the India region from the ${src.label} feed (filtered to the India boundary). Repeating detections across days are used as persistence evidence.`,
          };
          _serverCache[cacheKey] = { at: Date.now(), detections: enrichedAll, opts };
          return buildResponse(enrichedAll, { ...opts, offset, limit });
        }
      } catch {
        // try next source
      }
    }
  }

  // Bundled real snapshot (explicit archive mode, or live fallback)
  const snapshot = await loadBundledSnapshot(baseUrl);
  const enrichedAll = enrichDetections(snapshot);
  const opts = {
    source: BUNDLED_SNAPSHOT.name,
    sourceLabel: BUNDLED_SNAPSHOT.label,
    isLive: false,
    isFallback: mode === "live" || mode === "live7d",
    window: "January 2023 (real archived sample)",
    note:
      (mode === "live" || mode === "live7d")
        ? `Live FIRMS feed was not reachable at this moment, so this view is showing a bundled real FIRMS archive sample: ${BUNDLED_SNAPSHOT.label}. No synthetic data.`
        : `Showing a bundled real FIRMS archive sample: ${BUNDLED_SNAPSHOT.label}. No synthetic data.`,
  };
  _serverCache[cacheKey] = { at: Date.now(), detections: enrichedAll, opts };
  return buildResponse(enrichedAll, { ...opts, offset, limit });
}
