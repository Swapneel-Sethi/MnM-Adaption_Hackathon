"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type {
  AiAnalysis,
  AnalyzeApiResponse,
  ContextApiResponse,
  EnrichedDetection,
  FiresApiResponse,
  ClassificationKey,
} from "@/lib/types";
import { CATEGORY_META, CATEGORY_ORDER } from "@/lib/constants";
import { formatCoord, gridKey } from "@/lib/geo";
import { summarizeByCategory, topPersistent } from "@/lib/classify";

const FireMap = dynamic(() => import("./FireMap"), {
  ssr: false,
  loading: () => (
    <div className="map-wrap" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
      <p className="t-body" style={{ color: "#AAAAAA" }}>Loading map...</p>
    </div>
  ),
});

type Filters = {
  category: "all" | ClassificationKey;
  daynight: "all" | "D" | "N";
  confidence: "all" | "high" | "medium" | "low";
  minFrp: number;
  search: string;
};

const DEFAULT_FILTERS: Filters = {
  category: "all",
  daynight: "all",
  confidence: "all",
  minFrp: 0,
  search: "",
};

function formatAcq(date: string, time: string): string {
  const t = (time || "").padStart(4, "0");
  return `${date} ${t.slice(0, 2)}:${t.slice(2, 4)} UTC`;
}

function parseAcqMs(date: string, time: string): number {
  const t = (time || "0000").padStart(4, "0");
  const hh = t.slice(0, 2);
  const mm = t.slice(2, 4);
  const ms = Date.parse(`${date}T${hh}:${mm}:00Z`);
  return Number.isFinite(ms) ? ms : 0;
}

function googleMapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
}

function googleSatelliteUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/@${lat},${lon},1000m/data=!3m1!1e3`;
}

function googleEarthUrl(lat: number, lon: number): string {
  return `https://earth.google.com/web/search/${lat},${lon}`;
}

function buildEvidenceReport(d: EnrichedDetection, context: ContextApiResponse | null, aiAnalysis?: AiAnalysis | null): string {
  const lines = [
    "AgniTrace Evidence Report",
    "========================",
    `Generated: ${new Date().toISOString()}`,
    "",
    "Classification (rule-based baseline)",
    `  Label: ${d.classification.label}`,
    `  Key: ${d.classification.key}`,
    `  Evidence score: ${d.classification.score}/100 (${d.classification.confidence} evidence)`,
    `  Score note: Rule based evidence score from available signals, not a calibrated probability.`, 
    `  Persistence: ${d.classification.persistenceDays} day(s) in selected window`,
    `  Season: ${d.classification.season}`,
    "",
    "Satellite record (NASA FIRMS)",
    `  Source: ${d.source}`,
    `  Satellite: ${d.satellite}`,
    `  Instrument: ${d.instrument}`,
    `  Detected: ${formatAcq(d.acq_date, d.acq_time)}`,
    `  Coordinates: ${formatCoord(d.latitude, d.longitude)}`,
    `  Latitude: ${d.latitude}`,
    `  Longitude: ${d.longitude}`,
    `  FRP: ${d.frp} MW`,
    `  Brightness: ${d.brightness} K`,
    `  Day/Night: ${d.daynight === "D" ? "Day" : d.daynight === "N" ? "Night" : d.daynight}`,
    `  FIRMS confidence: ${confidenceLabel(d.confidence)}`,
    "",
    "Why this label (rule-based)",
    ...d.classification.reasons.map((r) => `  - ${r}`),
    "",
    "Adaption AI analysis",
    ...(aiAnalysis && aiAnalysis.ok && !aiAnalysis.fallback
      ? [
          `  Provider: Adaption AI`,
          `  Model: ${aiAnalysis.model || "unknown"}`,
          `  Label: ${aiAnalysis.label}`,
          `  Source type: ${aiAnalysis.source_type}`,
          `  Confidence: ${aiAnalysis.confidence}`,
          `  Summary: ${aiAnalysis.summary}`,
          ...(aiAnalysis.disagrees_with_rule_based && aiAnalysis.disagreement_note
            ? [`  Difference from rule-based: ${aiAnalysis.disagreement_note}`]
            : []),
          "  AI reasons:",
          ...aiAnalysis.reasons.map((r) => `  - ${r}`),
          "  Verification steps:",
          ...aiAnalysis.verification_steps.map((r) => `  - ${r}`),
        ]
      : [
          `  ${aiAnalysis?.fallback ? "Fallback mode (rule-based result shown)." : "Not run."}`,
          ...(aiAnalysis?.summary ? [`  Note: ${aiAnalysis.summary}`] : []),
        ]),
    "",
    "Map context (OpenStreetMap)",
    `  ${context?.landContext || "Not loaded"}`,
    ...(context?.placeName ? [`  Place: ${context.placeName}`] : []),
    ...(context?.nearbyFeatures && context.nearbyFeatures.length > 0 ? ["  Nearby features:", ...context.nearbyFeatures.slice(0, 8).map((f) => `  - ${f.name} (${f.category}, ${f.distanceKm.toFixed(2)} km)`)] : []),
    "",
    "Verification links",
    `  Google Maps: ${googleMapsUrl(d.latitude, d.longitude)}`,
    `  Satellite view: ${googleSatelliteUrl(d.latitude, d.longitude)}`,
    `  Google Earth: ${googleEarthUrl(d.latitude, d.longitude)}`,
    "",
    "Note: AI and rule-based classifications are evidence-based decision aids. Verify on map/satellite before action.",
  ];
  return lines.join("\n");
}

function confidenceLabel(c: string): string {
  if (c === "h" || c === "high") return "High";
  if (c === "n" || c === "nominal" || c === "medium") return "Nominal";
  if (c === "l" || c === "low") return "Low";
  return String(c);
}

export default function Dashboard() {
  const [data, setData] = useState<FiresApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [context, setContext] = useState<ContextApiResponse | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const loadInFlight = useRef(false);
  const prevIdsRef = useRef<Set<string>>(new Set());
  const [newSinceRefresh, setNewSinceRefresh] = useState<number>(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [reportCopied, setReportCopied] = useState(false);
  const [watchlistLimit, setWatchlistLimit] = useState<number>(10);
  const [priorityLimit, setPriorityLimit] = useState<number>(10);
  const [watchlistInput, setWatchlistInput] = useState<string>("10");
  const [priorityInput, setPriorityInput] = useState<string>("10");
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysis | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const aiReqRef = useRef(0);

  const load = async (isRefresh = false) => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      // Prefer live FIRMS (last 7 days). Fetch ALL pages so no detection is left behind.
      const all: EnrichedDetection[] = [];
      let offset = 0;
      const limit = 1000;
      let baseMeta: FiresApiResponse["meta"] | null = null;
      let usedLive = true;

      while (true) {
        const res = await fetch(`/api/fires?mode=live7d&offset=${offset}&limit=${limit}&_=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) {
          usedLive = false;
          break;
        }
        const json = (await res.json()) as FiresApiResponse;
        if (!baseMeta) baseMeta = json.meta;
        if (json.detections && json.detections.length > 0) {
          all.push(...json.detections);
          // Show progress as pages load
          const mergedSoFar: FiresApiResponse = {
            detections: [...all],
            meta: { ...(baseMeta as FiresApiResponse["meta"]), count: all.length, total: json.meta.total ?? all.length, hasMore: json.meta.hasMore === true },
          };
          setData(mergedSoFar);
          if (all.length === json.detections.length) {
            setSelectedId((prev) => prev && all.some((d) => d.id === prev) ? prev : all[0].id);
          }
        }
        offset = (json.meta.offset ?? offset) + (json.meta.count ?? json.detections.length);
        const hasMore = json.meta.hasMore === true;
        if (!hasMore) break;
        // Safety cap to avoid infinite loop
        if (offset > 50000) break;
      }

      if (usedLive && baseMeta && all.length >= 5) {
        const merged: FiresApiResponse = {
          detections: all,
          meta: { ...baseMeta, count: all.length, total: all.length, hasMore: false },
        };
        const newIds = new Set(merged.detections.map((d) => d.id));
        if (prevIdsRef.current.size > 0) {
          let delta = 0;
          newIds.forEach((id) => { if (!prevIdsRef.current.has(id)) delta += 1; });
          setNewSinceRefresh(delta);
        } else {
          setNewSinceRefresh(0);
        }
        prevIdsRef.current = newIds;
        setLastUpdatedAt(new Date().toISOString());
        setData(merged);
        if (merged.detections.length > 0) {
          setSelectedId((prev) => prev && merged.detections.some((d) => d.id === prev) ? prev : merged.detections[0].id);
        } else {
          setSelectedId(null);
        }
        return;
      }

      // Fallback: full real archive (static JSON, all 10,000)
      const res2 = await fetch(`/data/firms_india_enriched.json?_=${Date.now()}`, { cache: "no-store" });
      if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
      const json2 = (await res2.json()) as FiresApiResponse;
      {
        const newIds = new Set(json2.detections.map((d) => d.id));
        if (prevIdsRef.current.size > 0) {
          let delta = 0;
          newIds.forEach((id) => { if (!prevIdsRef.current.has(id)) delta += 1; });
          setNewSinceRefresh(delta);
        } else {
          setNewSinceRefresh(0);
        }
        prevIdsRef.current = newIds;
        setLastUpdatedAt(new Date().toISOString());
      }
      setData(json2);
      if (json2.detections.length > 0) {
        setSelectedId((prev) => prev && json2.detections.some((d) => d.id === prev) ? prev : json2.detections[0].id);
      } else {
        setSelectedId(null);
      }
    } catch {
      // Last resort: static archive
      try {
        const res2 = await fetch(`/data/firms_india_enriched.json?_=${Date.now()}`, { cache: "no-store" });
        if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
        const json2 = (await res2.json()) as FiresApiResponse;
        {
          const newIds = new Set(json2.detections.map((d) => d.id));
          if (prevIdsRef.current.size > 0) {
            let delta = 0;
            newIds.forEach((id) => { if (!prevIdsRef.current.has(id)) delta += 1; });
            setNewSinceRefresh(delta);
          } else {
            setNewSinceRefresh(0);
          }
          prevIdsRef.current = newIds;
          setLastUpdatedAt(new Date().toISOString());
        }
        setData(json2);
        if (json2.detections.length > 0) {
          setSelectedId((prev) => prev && json2.detections.some((d) => d.id === prev) ? prev : json2.detections[0].id);
        } else {
          setSelectedId(null);
        }
        setError(null);
      } catch (e2) {
        setError(e2 instanceof Error ? e2.message : "Failed to load data");
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      loadInFlight.current = false;
    }
  };

  useEffect(() => {
    load(false);
    const id = setInterval(() => {
      load(true);
    }, 5 * 60 * 1000); // auto refresh every 5 minutes (FIRMS NRT updates periodically)
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const detections = useMemo(() => data?.detections || [], [data]);

  const filtered = useMemo(() => {
    return detections.filter((d) => {
      if (filters.category !== "all" && d.classification.key !== filters.category) return false;
      if (filters.daynight !== "all" && d.daynight !== filters.daynight) return false;
      if (filters.confidence !== "all" && d.classification.confidence !== filters.confidence) return false;
      if (d.frp < filters.minFrp) return false;
      if (filters.search.trim()) {
        const q = filters.search.trim().toLowerCase();
        const hay = `${d.latitude} ${d.longitude} ${d.acq_date} ${d.classification.label} ${d.classification.shortLabel} ${d.satellite}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [detections, filters]);

  const selected = useMemo(() => {
    if (filtered.length === 0) return null;
    const inFiltered = filtered.find((d) => d.id === selectedId);
    if (inFiltered) return inFiltered;
    return filtered[0];
  }, [filtered, selectedId]);

  useEffect(() => {
    if (!selected) {
      setContext(null);
      setAiAnalysis(null);
      setAiLoading(false);
      return;
    }
    let cancelled = false;
    const reqId = ++aiReqRef.current;
    const run = async () => {
      setContextLoading(true);
      setContext(null);
      setAiAnalysis(null);
      setAiLoading(true); // AI will run after context loads
      let ctx: ContextApiResponse | null = null;
      try {
        const res = await fetch(`/api/context?lat=${selected.latitude}&lon=${selected.longitude}`);
        ctx = (await res.json()) as ContextApiResponse;
        if (!cancelled) setContext(ctx);
      } catch {
        ctx = { ok: false, nearbyFeatures: [], landContext: "Could not load map context.", error: "Request failed" };
        if (!cancelled) setContext(ctx);
      } finally {
        if (!cancelled) setContextLoading(false);
      }

      if (cancelled || reqId !== aiReqRef.current) return;

      // Run Adaption AI analysis with the detection + OSM context.
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            detection: {
              id: selected.id,
              latitude: selected.latitude,
              longitude: selected.longitude,
              brightness: selected.brightness,
              bright_ti5: selected.bright_ti5,
              scan: selected.scan,
              track: selected.track,
              acq_date: selected.acq_date,
              acq_time: selected.acq_time,
              satellite: selected.satellite,
              instrument: selected.instrument,
              confidence: selected.confidence,
              frp: selected.frp,
              daynight: selected.daynight,
              type: selected.type,
              source: selected.source,
            },
            classification: selected.classification,
            context: ctx
              ? {
                  placeName: ctx.placeName,
                  landContext: ctx.landContext,
                  nearbyFeatures: ctx.nearbyFeatures,
                }
              : null,
          }),
        });
        const json = (await res.json()) as AnalyzeApiResponse;
        if (cancelled || reqId !== aiReqRef.current) return;
        if (json.ok && json.analysis) {
          setAiAnalysis(json.analysis);
        } else {
          setAiAnalysis({
            ok: false,
            provider: "adaption",
            source_type: "unknown",
            label: "AI analysis unavailable",
            confidence: "low",
            summary: json.error || "AI analysis failed. Showing rule-based classification.",
            reasons: [],
            verification_steps: ["Use the rule-based evidence and verify on map/satellite view."],
            disagrees_with_rule_based: false,
            fallback: true,
            error: json.error || "AI analysis failed",
          });
        }
      } catch (e) {
        if (cancelled || reqId !== aiReqRef.current) return;
        setAiAnalysis({
          ok: false,
          provider: "adaption",
          source_type: "unknown",
          label: "AI analysis unavailable",
          confidence: "low",
          summary: "AI analysis request failed. Showing rule-based classification.",
          reasons: [],
          verification_steps: ["Use the rule-based evidence and verify on map/satellite view."],
          disagrees_with_rule_based: false,
          fallback: true,
          error: e instanceof Error ? e.message : "Request failed",
        });
      } finally {
        if (!cancelled && reqId === aiReqRef.current) setAiLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const filteredLocationGroups = useMemo(() => {
    const map = new Map<string, EnrichedDetection>();
    for (const d of filtered) {
      const k = gridKey(d.latitude, d.longitude, 2);
      const existing = map.get(k);
      if (!existing) {
        map.set(k, d);
        continue;
      }
      const dTime = `${d.acq_date} ${d.acq_time}`;
      const rTime = `${existing.acq_date} ${existing.acq_time}`;
      const better =
        d.classification.persistenceDays > existing.classification.persistenceDays ||
        (d.classification.persistenceDays === existing.classification.persistenceDays && dTime > rTime) ||
        (d.classification.persistenceDays === existing.classification.persistenceDays && dTime === rTime && d.frp > existing.frp);
      if (better) map.set(k, d);
    }
    return Array.from(map.values());
  }, [filtered]);
  const filteredLocations = filteredLocationGroups.length;

  const stats = useMemo(() => {
    const byCat: Record<string, number> = {};
    let highConfidence = 0;
    let persistent = 0;
    let industrial = 0;
    for (const d of filteredLocationGroups) {
      const k = d.classification.key;
      byCat[k] = (byCat[k] || 0) + 1;
      if (d.classification.confidence === "high") highConfidence++;
      if (d.classification.persistenceDays >= 2) persistent++;
      if (["industrial_persistent", "gas_flare", "mining_heat"].includes(k)) industrial++;
    }
    return { byCat, highConfidence, persistent, industrial };
  }, [filteredLocationGroups]);

  const allRecordCounts = useMemo(() => summarizeByCategory(detections), [detections]);

  // Group detections by location (same grid cell) and use a representative record.
  // This keeps counts in sync with the map, which renders one marker per location.
  const locationGroupsAll = useMemo(() => {
    const map = new Map<string, EnrichedDetection & { _recordCount: number }>();
    for (const d of detections) {
      const k = gridKey(d.latitude, d.longitude, 2);
      const existing = map.get(k);
      if (!existing) {
        map.set(k, Object.assign({ _recordCount: 1 }, d));
        continue;
      }
      existing._recordCount += 1;
      const dTime = `${d.acq_date} ${d.acq_time}`;
      const rTime = `${existing.acq_date} ${existing.acq_time}`;
      const better =
        d.classification.persistenceDays > existing.classification.persistenceDays ||
        (d.classification.persistenceDays === existing.classification.persistenceDays && dTime > rTime) ||
        (d.classification.persistenceDays === existing.classification.persistenceDays && dTime === rTime && d.frp > existing.frp);
      if (better) {
        const count = existing._recordCount;
        const next = Object.assign({ _recordCount: count }, d);
        map.set(k, next);
      }
    }
    return Array.from(map.values());
  }, [detections]);

  const allCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of locationGroupsAll) {
      counts[d.classification.key] = (counts[d.classification.key] || 0) + 1;
    }
    return counts;
  }, [locationGroupsAll]);

  const allLocationsTotal = locationGroupsAll.length;

  const watchlistAll = useMemo(() => topPersistent(filtered, 999999), [filtered]);

  const feedInsights = useMemo(() => {
    let latestMs = 0;
    for (const d of filtered) {
      const ms = parseAcqMs(d.acq_date, d.acq_time);
      if (ms > latestMs) latestMs = ms;
    }
    const cutoff = latestMs > 0 ? latestMs - 24 * 60 * 60 * 1000 : 0;
    let last24h = 0;
    for (const d of filtered) {
      const ms = parseAcqMs(d.acq_date, d.acq_time);
      if (ms >= cutoff && latestMs > 0) last24h += 1;
    }
    const latestLabel = latestMs > 0 ? new Date(latestMs).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "N/A";
    return { latestMs, last24h, latestLabel };
  }, [filtered]);

  const priorityAll = useMemo(() => {
    const score = (d: EnrichedDetection) => {
      let s = 0;
      s += Math.min(10, d.classification.persistenceDays) * 6;
      s += Math.min(30, d.frp) * 0.8;
      if (["industrial_persistent", "gas_flare", "mining_heat"].includes(d.classification.key)) s += 18;
      if (d.classification.key === "offshore") s += 12;
      if (d.classification.key === "unknown" || d.classification.key === "persistent_unclassified") s += 6;
      if (d.classification.confidence === "high") s += 8;
      else if (d.classification.confidence === "medium") s += 4;
      if (d.daynight === "N") s += 2;
      return s;
    };
    const candidates = filtered.filter((d) => d.classification.persistenceDays >= 2 || ["industrial_persistent","gas_flare","mining_heat","offshore","persistent_unclassified"].includes(d.classification.key));
    const ranked = [...candidates].sort((a, b) => score(b) - score(a) || b.frp - a.frp);
    const seen = new Set<string>();
    const out: EnrichedDetection[] = [];
    for (const d of ranked) {
      const k = gridKey(d.latitude, d.longitude, 2);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(d);
    }
    return out;
  }, [filtered]);

  const priorityQueue = useMemo(() => priorityAll.slice(0, Math.max(1, priorityLimit)), [priorityAll, priorityLimit]);
  const watchlist = useMemo(() => watchlistAll.slice(0, Math.max(1, watchlistLimit)), [watchlistAll, watchlistLimit]);

  const onSelect = (d: EnrichedDetection) => {
    setSelectedId(d.id);
    const el = document.getElementById("evidence-panel");
    if (el && window.innerWidth < 1100) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const rerunAiAnalysis = async () => {
    if (!selected) return;
    const reqId = ++aiReqRef.current;
    setAiAnalysis(null);
    setAiLoading(true);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          detection: {
            id: selected.id,
            latitude: selected.latitude,
            longitude: selected.longitude,
            brightness: selected.brightness,
            bright_ti5: selected.bright_ti5,
            scan: selected.scan,
            track: selected.track,
            acq_date: selected.acq_date,
            acq_time: selected.acq_time,
            satellite: selected.satellite,
            instrument: selected.instrument,
            confidence: selected.confidence,
            frp: selected.frp,
            daynight: selected.daynight,
            type: selected.type,
            source: selected.source,
          },
          classification: selected.classification,
          context: context
            ? {
                placeName: context.placeName,
                landContext: context.landContext,
                nearbyFeatures: context.nearbyFeatures,
              }
            : null,
        }),
      });
      const json = (await res.json()) as AnalyzeApiResponse;
      if (reqId !== aiReqRef.current) return;
      if (json.ok && json.analysis) {
        setAiAnalysis(json.analysis);
      } else {
        setAiAnalysis({
          ok: false,
          provider: "adaption",
          source_type: "unknown",
          label: "AI analysis unavailable",
          confidence: "low",
          summary: json.error || "AI analysis failed. Showing rule-based classification.",
          reasons: [],
          verification_steps: ["Use the rule-based evidence and verify on map/satellite view."],
          disagrees_with_rule_based: false,
          fallback: true,
          error: json.error || "AI analysis failed",
        });
      }
    } catch (e) {
      if (reqId !== aiReqRef.current) return;
      setAiAnalysis({
        ok: false,
        provider: "adaption",
        source_type: "unknown",
        label: "AI analysis unavailable",
        confidence: "low",
        summary: "AI analysis request failed. Showing rule-based classification.",
        reasons: [],
        verification_steps: ["Use the rule-based evidence and verify on map/satellite view."],
        disagrees_with_rule_based: false,
        fallback: true,
        error: e instanceof Error ? e.message : "Request failed",
      });
    } finally {
      if (reqId === aiReqRef.current) setAiLoading(false);
    }
  };

  const copyEvidenceReport = async () => {
    if (!selected) return;
    const text = buildEvidenceReport(selected, context, aiAnalysis);
    try {
      await navigator.clipboard.writeText(text);
      setReportCopied(true);
      setTimeout(() => setReportCopied(false), 1800);
    } catch {
      // fallback
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setReportCopied(true);
      setTimeout(() => setReportCopied(false), 1800);
    }
  };

  const downloadEvidenceReport = () => {
    if (!selected) return;
    const text = buildEvidenceReport(selected, context, aiAnalysis);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `agnitrace-evidence-${selected.id}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ background: "#0D0E10", minHeight: "100vh", color: "#EFEFEF" }}>
      {/* Header */}
      <header style={{ borderBottom: "1px solid #636363", background: "#0D0E10", position: "sticky", top: 0, zIndex: 50 }}>
        <div className="container-shell" style={{ paddingTop: 28, paddingBottom: 28, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 30 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
            <a href="#top" style={{ textDecoration: "none" }}>
              <span style={{ fontSize: "1.375rem", fontWeight: 400, letterSpacing: "-0.01em", color: "#EFEFEF" }}>AgniTrace</span>
            </a>
            <span className="t-label" style={{ color: "#767676", display: "none" }}>THERMAL INTELLIGENCE</span>
          </div>
          <nav style={{ display: "flex", gap: 28, alignItems: "center", flexWrap: "wrap" }}>
            <a className="t-nav" href="#console" style={{ color: "#EFEFEF", fontSize: "1rem" }}>Console</a>
            <a className="t-nav" href="#priority" style={{ color: "#EFEFEF", fontSize: "1rem" }}>Priority</a>
            <a className="t-nav" href="#watchlist" style={{ color: "#EFEFEF", fontSize: "1rem" }}>Watchlist</a>
            <a className="t-nav" href="#method" style={{ color: "#EFEFEF", fontSize: "1rem" }}>Method</a>
            <a className="t-nav" href="#sources" style={{ color: "#EFEFEF", fontSize: "1rem" }}>Sources</a>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section id="top" style={{ background: "#0D0E10", borderBottom: "1px solid #636363" }}>
        <div className="container-shell" style={{ paddingTop: "min(18vw, 180px)", paddingBottom: "min(14vw, 140px)" }}>
          <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 28 }}>NASA FIRMS + OPENSTREETMAP + ADAPTION AI / INDIA REGION</p>
          <h1 className="t-hero-display" style={{ margin: 0, maxWidth: 1100 }}>
            See the heat.
            <br />
            Know the source.
          </h1>
          <p className="t-body-large" style={{ color: "#AAAAAA", marginTop: 36, maxWidth: 760 }}>
            AgniTrace reads real satellite thermal detections and classifies each one with evidence.
            It uses Adaption AI for context-aware source analysis, with a deterministic rule engine as fallback, so you can separate crop burning, forest fire, industrial heat, gas flares, and mining heat.
          </p>
          <div style={{ marginTop: 44, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
            <a className="btn-outline" href="#console">Open the console</a>
            <a className="btn-text" href="#method" style={{ color: "#EFEFEF" }}>How it works</a>
          </div>
        </div>
      </section>

      {/* Status bar */}
      <section style={{ background: "#1E1F2B", borderBottom: "1px solid #636363" }}>
        <div className="container-shell" style={{ paddingTop: 18, paddingBottom: 18, display: "flex", justifyContent: "space-between", gap: 20, flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
            <span className="t-label" style={{ color: "#AAAAAA" }}>DATA STATUS</span>
            <span style={{ fontSize: 14, color: "#EFEFEF" }}>
              {loading ? "Loading real FIRMS data..." : data?.meta.sourceLabel || "No data"}
            </span>
            {data && (
              <span className="tag">
                <span className="tag-dot" style={{ background: data.meta.isFallback ? "#D97706" : (data.meta.isLive ? "#22C55E" : "#60A5FA") }} />
                {data.meta.isLive ? "Live feed" : (data.meta.isFallback ? "Real snapshot (fallback)" : "Real archive sample")}
              </span>
            )}
            <span className="tag" style={{ borderColor: "#4A4A4A" }}>
              <span className="tag-dot" style={{ background: "#22C55E" }} />
              Real data (no synthetic)
            </span>
          </div>
          <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
            {data && <span style={{ fontSize: 13, color: "#AAAAAA" }}>Window: {data.meta.window}</span>}
            <button className="btn-text" onClick={() => load(true)} style={{ padding: 0, fontSize: 13, color: "#EFEFEF" }} disabled={refreshing}>
              {refreshing ? "Refreshing..." : "Refresh data"}
            </button>
          </div>
        </div>
      </section>

      {/* Console */}
      <section id="console" className="section-pad" style={{ background: "#0D0E10", borderBottom: "1px solid #636363" }}>
        <div className="container-shell">
          <div style={{ display: "flex", justifyContent: "space-between", gap: 30, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 50 }}>
            <div>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 18 }}>LIVE CONSOLE</p>
              <h2 className="t-section-display" style={{ margin: 0, maxWidth: 900 }}>Thermal detections, classified.</h2>
            </div>
            <div style={{ maxWidth: 560 }}>
              <p className="t-body" style={{ color: "#AAAAAA", margin: 0 }}>
                Each point is a real NASA FIRMS detection. Select a point to see rule-based evidence, Adaption AI analysis, nearby map context, and satellite links you can verify yourself.
              </p>
              {data?.meta.note && (
                <p className="t-body" style={{ color: "#767676", marginTop: 12, fontSize: 13, lineHeight: 1.7 }}>
                  {data.meta.note}
                </p>
              )}
            </div>
          </div>

          {/* Stats */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 30, marginBottom: 40 }} className="stats-grid">
            <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 14 }}>LOCATIONS IN VIEW</p>
              <div className="stat-value">{loading ? "..." : filteredLocations.toLocaleString()}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 10, fontSize: 14 }}>{loading ? "real satellite records" : `${filtered.length.toLocaleString()} detection records`}</p>
            </div>
            <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 14 }}>STRONG EVIDENCE</p>
              <div className="stat-value">{loading ? "..." : stats.highConfidence.toLocaleString()}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 10, fontSize: 14 }}>high evidence locations</p>
            </div>
            <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 14 }}>REPEATING SOURCES</p>
              <div className="stat-value">{loading ? "..." : stats.persistent.toLocaleString()}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 10, fontSize: 14 }}>locations seen on more than one day</p>
            </div>
            <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 14 }}>INDUSTRIAL/MINING</p>
              <div className="stat-value">{loading ? "..." : stats.industrial.toLocaleString()}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 10, fontSize: 14 }}>persistent/industrial locations</p>
            </div>
          </div>

          {/* Live change strip */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 30, marginBottom: 40 }} className="stats-grid">
            <div style={{ borderTop: "1px solid #2E2E2E", paddingTop: 16 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>LATEST DETECTION</p>
              <div style={{ fontSize: 20, color: "#EFEFEF", lineHeight: 1.3 }}>{loading ? "..." : feedInsights.latestLabel}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 8, fontSize: 13 }}>most recent record in this feed</p>
            </div>
            <div style={{ borderTop: "1px solid #2E2E2E", paddingTop: 16 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>LATEST 24H IN FEED</p>
              <div style={{ fontSize: 28, color: "#EFEFEF", lineHeight: 1.1 }}>{loading ? "..." : feedInsights.last24h}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 8, fontSize: 13 }}>detections in the newest 24 hour slice</p>
            </div>
            <div style={{ borderTop: "1px solid #2E2E2E", paddingTop: 16 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>NEW SINCE LAST REFRESH</p>
              <div style={{ fontSize: 28, color: "#EFEFEF", lineHeight: 1.1 }}>{loading ? "..." : newSinceRefresh}</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 8, fontSize: 13 }}>new records compared to previous load</p>
            </div>
            <div style={{ borderTop: "1px solid #2E2E2E", paddingTop: 16 }}>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>AUTO REFRESH</p>
              <div style={{ fontSize: 20, color: "#EFEFEF", lineHeight: 1.3 }}>Every 5 minutes</div>
              <p className="t-body" style={{ color: "#767676", marginTop: 8, fontSize: 13 }}>{lastUpdatedAt ? `Last updated ${new Date(lastUpdatedAt).toISOString().slice(11, 16)} UTC` : "Updates automatically"}</p>
            </div>
          </div>

          {/* Category legend / filter */}
            <div style={{ marginBottom: 24 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 14 }}>
                <p className="t-label" style={{ color: "#AAAAAA", margin: 0 }}>SOURCE TYPES IN THIS DATA (CLICK TO FILTER) — LOCATION COUNTS</p>
              <button
                onClick={() => setFilters(DEFAULT_FILTERS)}
                className="btn-text"
                style={{ padding: 0, fontSize: 12, color: filters.category === "all" && filters.daynight === "all" && filters.confidence === "all" && filters.minFrp === 0 && !filters.search ? "#767676" : "#EFEFEF" }}
              >
                Show all
              </button>
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                onClick={() => setFilters({ ...filters, category: "all" })}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 14px",
                  border: filters.category === "all" ? "1px solid #EFEFEF" : "1px solid #3A3A3A",
                  background: filters.category === "all" ? "rgba(239,239,239,0.08)" : "transparent",
                  color: "#EFEFEF",
                  fontSize: 12,
                  fontFamily: '"Alliance No 2", sans-serif',
                  letterSpacing: "0.04em",
                  cursor: "pointer",
                }}
                title={`All source types (${allLocationsTotal.toLocaleString()} locations, ${detections.length.toLocaleString()} detection records)`}
              >
                <span style={{ width: 8, height: 8, borderRadius: 999, background: "#EFEFEF", display: "inline-block" }} />
                All
                <span style={{ color: "#AAAAAA" }}>{allLocationsTotal.toLocaleString()}</span>
              </button>
              {CATEGORY_ORDER.filter((k) => (allCounts[k] || 0) > 0).map((k) => {
                const active = filters.category === k;
                const count = allCounts[k] || 0;
                return (
                  <button
                    key={k}
                    onClick={() => setFilters({ ...filters, category: active ? "all" : k })}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 14px",
                      border: active ? `1px solid ${CATEGORY_META[k].color}` : "1px solid #3A3A3A",
                      background: active ? "rgba(239,239,239,0.08)" : "transparent",
                      color: "#EFEFEF",
                      fontSize: 12,
                      fontFamily: '"Alliance No 2", sans-serif',
                      letterSpacing: "0.02em",
                      cursor: "pointer",
                    }}
                    title={`${CATEGORY_META[k].description} (${count.toLocaleString()} locations, ${(allRecordCounts[k] || 0).toLocaleString()} detection records)`}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: CATEGORY_META[k].color, display: "inline-block" }} />
                    {CATEGORY_META[k].shortLabel}
                    <span style={{ color: "#AAAAAA" }}>{count.toLocaleString()}</span>
                  </button>
                );
              })}
            </div>
            <p className="t-body" style={{ color: "#767676", marginTop: 12, fontSize: 13 }}>
              {filters.category === "all"
                ? "Showing all detected source types on the map."
                : `Filtering to ${CATEGORY_META[filters.category].shortLabel}. Click it again to show all.`}
            </p>
          </div>

          {/* Map + Evidence */}
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr)", gap: 30, alignItems: "stretch" }} className="console-grid">
            <div>
              {error ? (
                <div className="map-wrap" style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: 30 }}>
                  <div>
                    <p className="t-body-large" style={{ color: "#EFEFEF", marginBottom: 10 }}>Could not load data.</p>
                    <p className="t-body" style={{ color: "#AAAAAA", marginBottom: 20 }}>{error}</p>
                    <button className="btn-outline" onClick={() => load()}>Try again</button>
                  </div>
                </div>
              ) : (
                <FireMap detections={filtered} selectedId={selected?.id || null} onSelect={onSelect} />
              )}
              <p className="t-body" style={{ color: "#767676", marginTop: 14, fontSize: 13 }}>
                Showing {filteredLocations.toLocaleString()} locations ({filtered.length.toLocaleString()} detection records) on the map. Repeated detections at the same location are grouped into one marker. Click a point for evidence.
              </p>
            </div>

            {/* Evidence panel */}
            <div id="evidence-panel" className="panel-white" style={{ padding: 0, overflow: "hidden", minHeight: 620, display: "flex", flexDirection: "column" }}>
              <div style={{ padding: "24px 28px", borderBottom: "1px solid #D9D9D9", display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start" }}>
                <div>
                  <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>EVIDENCE PANEL</p>
                  <p className="t-body-large" style={{ color: "#1E1F2B", margin: 0 }}>
                    {selected ? "Selected thermal detection" : "Select a point on the map"}
                  </p>
                </div>
                {selected && (() => {
                  const displayAi = aiAnalysis && aiAnalysis.ok && !aiAnalysis.fallback ? aiAnalysis : null;
                  const conf = displayAi ? displayAi.confidence : selected.classification.confidence;
                  const key = displayAi ? displayAi.source_type : selected.classification.key;
                  return (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 10px", border: "1px solid #D9D9D9", fontSize: 11, color: "#1E1F2B" }}>
                      <span className="tag-dot" style={{ background: CATEGORY_META[key]?.color || CATEGORY_META[selected.classification.key].color }} />
                      {conf} evidence
                    </span>
                  );
                })()}
              </div>

              {!selected ? (
                <div style={{ padding: 28, color: "#767676" }} className="t-body">
                  {filtered.length === 0 && !loading
                    ? "No detections match the current filter. Click Show all to see every source on the map."
                    : "Click any point on the map to see its classification and evidence."}
                </div>
              ) : (
                <div style={{ padding: 28, overflowY: "auto", flex: 1 }}>
                  <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>CLASSIFICATION</p>
                  {(() => {
                    const displayAi = aiAnalysis && aiAnalysis.ok && !aiAnalysis.fallback ? aiAnalysis : null;
                    const primaryLabel = displayAi ? displayAi.label : selected.classification.label;
                    const primaryKey = displayAi ? displayAi.source_type : selected.classification.key;
                    const primaryDesc = CATEGORY_META[primaryKey]?.description || CATEGORY_META[selected.classification.key].description;
                    return (
                      <>
                        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
                          <h3 style={{ margin: 0, fontSize: 28, lineHeight: 1.15, letterSpacing: "-0.02em", fontWeight: 400, color: "#1E1F2B" }}>
                            {primaryLabel}
                          </h3>
                          <span style={{ fontSize: 11, color: displayAi ? "#166534" : "#5A5A5A", border: "1px solid #D9D9D9", padding: "4px 8px", background: "#FFFFFF" }}>
                            {displayAi ? "Adaption AI primary" : aiLoading ? "AI analyzing..." : "Rule-based fallback"}
                          </span>
                        </div>
                        <p className="t-body" style={{ color: "#5A5A5A", marginTop: 0, marginBottom: 10 }}>
                          {primaryDesc}
                        </p>
                        {displayAi && (
                          <p className="t-body" style={{ color: "#767676", marginTop: 0, marginBottom: 20, fontSize: 13, lineHeight: 1.7 }}>
                            Rule-based baseline: <span style={{ color: "#333" }}>{selected.classification.label}</span> ({selected.classification.score}/100).
                          </p>
                        )}
                        {!displayAi && <div style={{ marginBottom: 10 }} />}
                      </>
                    );
                  })()}

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 24 }}>
                    <div style={{ borderTop: "1px solid #D9D9D9", paddingTop: 12 }}>
                      <p className="t-label" style={{ color: "#767676", marginBottom: 6 }}>RULE EVIDENCE SCORE</p>
                      <p style={{ margin: 0, fontSize: 24, color: "#1E1F2B", letterSpacing: "-0.02em" }}>{selected.classification.score}/100</p>
                      <p className="t-body" style={{ margin: "8px 0 0 0", fontSize: 12, color: "#767676", lineHeight: 1.6 }}>Rule-based score from available signals. Not a calibrated probability.</p>
                    </div>
                    <div style={{ borderTop: "1px solid #D9D9D9", paddingTop: 12 }}>
                      <p className="t-label" style={{ color: "#767676", marginBottom: 6 }}>PERSISTENCE</p>
                      <p style={{ margin: 0, fontSize: 24, color: "#1E1F2B", letterSpacing: "-0.02em" }}>{selected.classification.persistenceDays} day{selected.classification.persistenceDays === 1 ? "" : "s"}</p>
                    </div>
                  </div>

                  <div style={{ marginBottom: 24 }}>
                    <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>WHY THIS LABEL (RULE-BASED)</p>
                    <ul style={{ margin: 0, paddingLeft: 18, color: "#1E1F2B" }}>
                      {selected.classification.reasons.map((r, i) => (
                        <li key={i} className="t-body" style={{ marginBottom: 8, color: "#333" }}>{r}</li>
                      ))}
                    </ul>
                  </div>

                  <div style={{ marginBottom: 24, border: "1px solid #D9D9D9", background: "#FAFAF8", padding: 18 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 12 }}>
                      <div>
                        <p className="t-label" style={{ color: "#767676", marginBottom: 8 }}>ADAPTION AI ANALYSIS</p>
                        <p className="t-body" style={{ color: "#4A4A4A", margin: 0, fontSize: 13, lineHeight: 1.7 }}>
                          Context-aware AI classification using Adaption AI. Rule-based evidence remains the fallback.
                        </p>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 10px", border: "1px solid #D9D9D9", fontSize: 11, color: "#1E1F2B", background: "#FFFFFF" }}>
                          <span className="tag-dot" style={{ background: aiLoading ? "#D97706" : aiAnalysis?.fallback ? "#6B7280" : "#16A34A" }} />
                          {aiLoading ? "Analyzing..." : aiAnalysis?.fallback ? "Fallback mode" : "Adaption AI"}
                        </span>
                        <button
                          className="btn-text"
                          style={{ padding: 0, fontSize: 12, color: "#1E1F2B", cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}
                          onClick={rerunAiAnalysis}
                          disabled={aiLoading}
                        >
                          {aiLoading ? "Running..." : "Re-run AI analysis"}
                        </button>
                      </div>
                    </div>

                    {aiLoading && !aiAnalysis ? (
                      <p className="t-body" style={{ color: "#5A5A5A", margin: 0, fontSize: 14 }}>
                        Analyzing this detection with Adaption AI using satellite signals and map context...
                      </p>
                    ) : aiAnalysis ? (
                      <div>
                        {aiAnalysis.fallback ? (
                          <div style={{ padding: "12px 14px", border: "1px solid #E5E5E0", background: "#FFFFFF", marginBottom: 12 }}>
                            <p className="t-body" style={{ color: "#1E1F2B", margin: 0, fontSize: 14, fontWeight: 500 }}>Rule-based classification shown (AI fallback)</p>
                            <p className="t-body" style={{ color: "#5A5A5A", margin: "6px 0 0 0", fontSize: 13, lineHeight: 1.7 }}>{aiAnalysis.summary}</p>
                          </div>
                        ) : (
                          <>
                            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
                              <span style={{ width: 10, height: 10, borderRadius: 99, background: CATEGORY_META[aiAnalysis.source_type]?.color || "#6B7280", display: "inline-block" }} />
                              <p style={{ margin: 0, fontSize: 18, color: "#1E1F2B", fontWeight: 500, lineHeight: 1.25 }}>{aiAnalysis.label}</p>
                              <span style={{ fontSize: 11, color: "#5A5A5A", border: "1px solid #D9D9D9", padding: "3px 8px", background: "#FFFFFF" }}>
                                {aiAnalysis.confidence} confidence
                              </span>
                              {aiAnalysis.model && (
                                <span style={{ fontSize: 11, color: "#767676" }}>Model: {aiAnalysis.model}</span>
                              )}
                            </div>
                            <p className="t-body" style={{ color: "#333", margin: "0 0 12px 0", fontSize: 14, lineHeight: 1.75 }}>{aiAnalysis.summary}</p>

                            {aiAnalysis.disagrees_with_rule_based && aiAnalysis.disagreement_note && (
                              <div style={{ padding: "10px 12px", borderLeft: "3px solid #D97706", background: "#FFF8EB", marginBottom: 12 }}>
                                <p className="t-body" style={{ color: "#7C4A03", margin: 0, fontSize: 13, lineHeight: 1.7 }}>
                                  <strong>Different from rule-based label:</strong> {aiAnalysis.disagreement_note}
                                </p>
                              </div>
                            )}

                            {aiAnalysis.reasons.length > 0 && (
                              <div style={{ marginBottom: 12 }}>
                                <p className="t-label" style={{ color: "#767676", marginBottom: 8 }}>AI REASONING</p>
                                <ul style={{ margin: 0, paddingLeft: 18 }}>
                                  {aiAnalysis.reasons.map((r, i) => (
                                    <li key={i} className="t-body" style={{ marginBottom: 6, color: "#333", fontSize: 14 }}>{r}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {aiAnalysis.verification_steps.length > 0 && (
                              <div>
                                <p className="t-label" style={{ color: "#767676", marginBottom: 8 }}>WHAT TO VERIFY</p>
                                <ul style={{ margin: 0, paddingLeft: 18 }}>
                                  {aiAnalysis.verification_steps.map((r, i) => (
                                    <li key={i} className="t-body" style={{ marginBottom: 6, color: "#333", fontSize: 14 }}>{r}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    ) : (
                      <p className="t-body" style={{ color: "#767676", margin: 0, fontSize: 14 }}>
                        AI analysis will appear here.
                      </p>
                    )}
                  </div>

                  <div style={{ marginBottom: 24 }}>
                    <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>SATELLITE RECORD (REAL FIRMS DATA)</p>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 16px" }}>
                      {[
                        ["Source", selected.source],
                        ["Satellite", `${selected.instrument} ${selected.satellite}`],
                        ["Detected", formatAcq(selected.acq_date, selected.acq_time)],
                        ["Coordinates", formatCoord(selected.latitude, selected.longitude)],
                        ["FRP", `${selected.frp.toFixed(2)} MW`],
                        ["Brightness", `${selected.brightness.toFixed(2)} K`],
                        ["Day/Night", selected.daynight === "N" ? "Night" : "Day"],
                        ["FIRMS confidence", confidenceLabel(selected.confidence)],
                      ].map(([k, v]) => (
                        <div key={k}>
                          <p className="t-label" style={{ color: "#767676", marginBottom: 4 }}>{k}</p>
                          <p className="t-body" style={{ color: "#1E1F2B", margin: 0, fontSize: 14 }}>{v}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div style={{ marginBottom: 24 }}>
                    <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>NEARBY CONTEXT (OPENSTREETMAP)</p>
                    {contextLoading ? (
                      <p className="t-body" style={{ color: "#767676", margin: 0 }}>Loading nearby place context...</p>
                    ) : context ? (
                      <div>
                        {context.placeName && (
                          <p className="t-body" style={{ color: "#1E1F2B", marginTop: 0, marginBottom: 10, fontSize: 14 }}>
                            <span style={{ color: "#767676" }}>Area: </span>{context.placeName}
                          </p>
                        )}
                        <p className="t-body" style={{ color: "#1E1F2B", marginTop: 0, marginBottom: 10, fontSize: 14 }}>{context.landContext}</p>
                        {context.nearbyFeatures.length > 0 ? (
                          <ul style={{ margin: 0, paddingLeft: 18 }}>
                            {context.nearbyFeatures.slice(0, 5).map((f, i) => (
                              <li key={i} className="t-body" style={{ color: "#333", marginBottom: 6, fontSize: 14 }}>
                                {f.name} <span style={{ color: "#767676" }}>({f.category}, {f.distanceKm.toFixed(2)} km)</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="t-body" style={{ color: "#767676", margin: 0, fontSize: 14 }}>
                            No tagged industrial/land use feature found within 3 km in OpenStreetMap. This does not rule out a source; it may be missing from OSM.
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="t-body" style={{ color: "#767676", margin: 0 }}>No context loaded.</p>
                    )}
                  </div>

                  <div style={{ borderTop: "1px solid #D9D9D9", paddingTop: 20, display: "flex", gap: 12, flexWrap: "wrap" }}>
                    <a className="btn-filled" href={googleSatelliteUrl(selected.latitude, selected.longitude)} target="_blank" rel="noreferrer">
                      Verify on satellite view
                    </a>
                    <a className="btn-outline" style={{ color: "#1E1F2B", borderColor: "#767676" }} href={googleMapsUrl(selected.latitude, selected.longitude)} target="_blank" rel="noreferrer">
                      Open in Google Maps
                    </a>
                    <a className="btn-outline" style={{ color: "#1E1F2B", borderColor: "#767676" }} href={googleEarthUrl(selected.latitude, selected.longitude)} target="_blank" rel="noreferrer">
                      Google Earth
                    </a>
                  </div>
                  <p className="t-label" style={{ color: "#767676", marginTop: 14 }}>
                    OPEN THE LOCATION YOURSELF TO VERIFY THE SOURCE
                  </p>

                  <div style={{ borderTop: "1px solid #D9D9D9", marginTop: 20, paddingTop: 20 }}>
                    <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>EVIDENCE REPORT</p>
                    <p className="t-body" style={{ color: "#4A4A4A", marginTop: 0, marginBottom: 14, fontSize: 13, lineHeight: 1.7 }}>
                      Copy or download this detection as a plain evidence record (real FIRMS values, rule-based reasons, Adaption AI analysis when available, and verification links).
                    </p>
                    <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                      <button className="btn-outline" style={{ color: "#1E1F2B", borderColor: "#767676", background: "transparent", cursor: "pointer" }} onClick={copyEvidenceReport}>
                        {reportCopied ? "Copied" : "Copy evidence report"}
                      </button>
                      <button className="btn-outline" style={{ color: "#1E1F2B", borderColor: "#767676", background: "transparent", cursor: "pointer" }} onClick={downloadEvidenceReport}>
                        Download report
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Priority queue */}
      <section id="priority" className="section-pad" style={{ background: "#16171B", borderBottom: "1px solid #636363" }}>
        <div className="container-shell">
          <div style={{ display: "flex", justifyContent: "space-between", gap: 30, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 50 }}>
            <div>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 18 }}>PRIORITY ACTION QUEUE</p>
              <h2 className="t-section-display" style={{ margin: 0, maxWidth: 900 }}>What needs attention first.</h2>
            </div>
            <p className="t-body" style={{ color: "#AAAAAA", maxWidth: 560, margin: 0 }}>
              This list is computed from real FIRMS signals: repeating locations, higher FRP, and source types that usually need inspection (industrial, gas flare, mining, offshore). It is a decision aid, not an automatic enforcement action.
            </p>
          </div>

          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 18 }}>
            <span className="t-body" style={{ color: "#AAAAAA", fontSize: 14 }}>
              Showing {Math.min(priorityQueue.length, priorityAll.length)} of {priorityAll.length} locations
            </span>
            <label className="t-label" style={{ color: "#767676", display: "flex", alignItems: "center", gap: 8 }}>
              SHOW
              <input
                value={priorityInput}
                onChange={(e) => setPriorityInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const n = parseInt(priorityInput, 10);
                    if (Number.isFinite(n) && n > 0) setPriorityLimit(n);
                  }
                }}
                inputMode="numeric"
                style={{ width: 90, background: "#0D0E10", color: "#EFEFEF", border: "1px solid #636363", padding: "8px 10px", fontSize: 13 }}
                placeholder="10"
              />
            </label>
            <button
              className="btn-text"
              style={{ padding: 0, fontSize: 13, color: "#EFEFEF" }}
              onClick={() => {
                const n = parseInt(priorityInput, 10);
                if (Number.isFinite(n) && n > 0) setPriorityLimit(n);
              }}
            >
              Apply
            </button>
            <button className="btn-text" style={{ padding: 0, fontSize: 13, color: "#EFEFEF" }} onClick={() => { setPriorityLimit(priorityAll.length || 1); setPriorityInput(String(priorityAll.length || 0)); }}>
              Show all
            </button>
            <button className="btn-text" style={{ padding: 0, fontSize: 13, color: "#AAAAAA" }} onClick={() => { setPriorityLimit(10); setPriorityInput("10"); }}>
              Reset to 10
            </button>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 920 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #636363" }}>
                  {["Priority", "Location", "Classification", "Why this needs attention", "Days seen", "FRP (MW)", "Last seen", "Action"].map((h) => (
                    <th key={h} className="t-label" style={{ color: "#AAAAAA", textAlign: "left", padding: "14px 12px 14px 0", fontWeight: 400 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {priorityQueue.map((d, idx) => {
                  const reasons: string[] = [];
                  if (d.classification.persistenceDays >= 3) reasons.push(`Repeats ${d.classification.persistenceDays} days`);
                  else if (d.classification.persistenceDays >= 2) reasons.push("Repeats 2 days");
                  if (d.frp >= 20) reasons.push("High FRP");
                  else if (d.frp >= 8) reasons.push("Moderate FRP");
                  if (["industrial_persistent", "gas_flare", "mining_heat"].includes(d.classification.key)) reasons.push("Fixed source signal");
                  if (d.classification.key === "offshore") reasons.push("Offshore heat source");
                  if (d.classification.key === "unknown" || d.classification.key === "persistent_unclassified") reasons.push("Needs review");
                  if (d.daynight === "N") reasons.push("Night detection");
                  const why = reasons.slice(0, 3).join(" · ");
                  return (
                    <tr key={d.id} style={{ borderBottom: "1px solid #2E2E2E", cursor: "pointer" }} onClick={() => onSelect(d)}>
                      <td style={{ padding: "16px 12px 16px 0", color: "#AAAAAA", fontSize: 13 }}>#{idx + 1}</td>
                      <td style={{ padding: "16px 12px 16px 0", color: "#EFEFEF", fontSize: 14 }}>{formatCoord(d.latitude, d.longitude)}</td>
                      <td style={{ padding: "16px 12px 16px 0" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "#EFEFEF", fontSize: 14 }}>
                          <span style={{ width: 8, height: 8, borderRadius: 99, background: CATEGORY_META[d.classification.key].color, display: "inline-block" }} />
                          {d.classification.shortLabel}
                        </span>
                      </td>
                      <td style={{ padding: "16px 12px 16px 0", color: "#AAAAAA", fontSize: 14 }}>{why || "Review evidence"}</td>
                      <td style={{ padding: "16px 12px 16px 0", color: "#EFEFEF", fontSize: 14 }}>{d.classification.persistenceDays}</td>
                      <td style={{ padding: "16px 12px 16px 0", color: "#EFEFEF", fontSize: 14 }}>{d.frp.toFixed(1)}</td>
                      <td style={{ padding: "16px 12px 16px 0", color: "#AAAAAA", fontSize: 14 }}>{formatAcq(d.acq_date, d.acq_time)}</td>
                      <td style={{ padding: "16px 0 16px 0" }}>
                        <button
                          className="btn-text"
                          style={{ padding: 0, fontSize: 13, color: "#EFEFEF" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelect(d);
                          }}
                        >
                          View evidence
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {priorityQueue.length === 0 && !loading && (
              <p className="t-body" style={{ color: "#AAAAAA", marginTop: 20 }}>No priority sources found in the current filter.</p>
            )}
          </div>
        </div>
      </section>

      {/* Watchlist */}
      <section id="watchlist" className="section-pad" style={{ background: "#1E1F2B", borderBottom: "1px solid #636363" }}>
        <div className="container-shell">
          <div style={{ display: "flex", justifyContent: "space-between", gap: 30, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 50 }}>
            <div>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 18 }}>PERSISTENCE WATCHLIST</p>
              <h2 className="t-section-display" style={{ margin: 0, maxWidth: 900 }}>Sources that keep coming back.</h2>
            </div>
            <p className="t-body" style={{ color: "#AAAAAA", maxWidth: 520, margin: 0 }}>
              Locations detected on more than one day deserve attention. Repeating heat at the same spot is a strong signal of industrial activity, flaring, mining, or ongoing burning.
            </p>
          </div>

          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 18 }}>
            <span className="t-body" style={{ color: "#AAAAAA", fontSize: 14 }}>
              Showing {Math.min(watchlist.length, watchlistAll.length)} of {watchlistAll.length} locations
            </span>
            <label className="t-label" style={{ color: "#767676", display: "flex", alignItems: "center", gap: 8 }}>
              SHOW
              <input
                value={watchlistInput}
                onChange={(e) => setWatchlistInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const n = parseInt(watchlistInput, 10);
                    if (Number.isFinite(n) && n > 0) setWatchlistLimit(n);
                  }
                }}
                inputMode="numeric"
                style={{ width: 90, background: "#0D0E10", color: "#EFEFEF", border: "1px solid #636363", padding: "8px 10px", fontSize: 13 }}
                placeholder="10"
              />
            </label>
            <button
              className="btn-text"
              style={{ padding: 0, fontSize: 13, color: "#EFEFEF" }}
              onClick={() => {
                const n = parseInt(watchlistInput, 10);
                if (Number.isFinite(n) && n > 0) setWatchlistLimit(n);
              }}
            >
              Apply
            </button>
            <button className="btn-text" style={{ padding: 0, fontSize: 13, color: "#EFEFEF" }} onClick={() => { setWatchlistLimit(watchlistAll.length || 1); setWatchlistInput(String(watchlistAll.length || 0)); }}>
              Show all
            </button>
            <button className="btn-text" style={{ padding: 0, fontSize: 13, color: "#AAAAAA" }} onClick={() => { setWatchlistLimit(10); setWatchlistInput("10"); }}>
              Reset to 10
            </button>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 860 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #636363" }}>
                  {["Location", "Classification", "Days seen", "FRP (MW)", "Last seen", "Action"].map((h) => (
                    <th key={h} className="t-label" style={{ color: "#AAAAAA", textAlign: "left", padding: "14px 12px 14px 0", fontWeight: 400 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {watchlist.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="t-body" style={{ padding: "20px 0", color: "#AAAAAA" }}>No repeating sources in the current view.</td>
                  </tr>
                ) : (
                  watchlist.map((d) => (
                    <tr key={d.id} style={{ borderBottom: "1px solid #3A3B45", cursor: "pointer" }} onClick={() => onSelect(d)}>
                      <td className="t-body" style={{ padding: "16px 12px 16px 0", color: "#EFEFEF", fontSize: 14 }}>
                        {formatCoord(d.latitude, d.longitude)}
                      </td>
                      <td style={{ padding: "16px 12px 16px 0" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 14, color: "#EFEFEF" }}>
                          <span className="tag-dot" style={{ background: CATEGORY_META[d.classification.key].color }} />
                          {d.classification.shortLabel}
                        </span>
                      </td>
                      <td className="t-body" style={{ padding: "16px 12px 16px 0", color: "#EFEFEF", fontSize: 14 }}>{d.classification.persistenceDays}</td>
                      <td className="t-body" style={{ padding: "16px 12px 16px 0", color: "#EFEFEF", fontSize: 14 }}>{d.frp.toFixed(2)}</td>
                      <td className="t-body" style={{ padding: "16px 12px 16px 0", color: "#AAAAAA", fontSize: 14 }}>{formatAcq(d.acq_date, d.acq_time)}</td>
                      <td style={{ padding: "16px 0 16px 0" }}>
                        <button className="btn-text" style={{ padding: 0, fontSize: 14, color: "#EFEFEF" }} onClick={(e) => { e.stopPropagation(); onSelect(d); document.getElementById("console")?.scrollIntoView({ behavior: "smooth" }); }}>
                          View evidence
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Impact */}
      <section className="section-pad" style={{ background: "#FFFFFF", color: "#1E1F2B", borderBottom: "1px solid #D9D9D9" }}>
        <div className="container-shell">
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.2fr)", gap: 60, alignItems: "start" }} className="impact-grid">
            <div>
              <p className="t-label" style={{ color: "#767676", marginBottom: 18 }}>IMPACT VIEW</p>
              <h2 className="t-section-display" style={{ margin: 0, color: "#1E1F2B" }}>From raw hotspots to action.</h2>
              <p className="t-body-large" style={{ color: "#444", marginTop: 28, maxWidth: 520 }}>
                A heat dot is not enough. AgniTrace turns satellite detections into a clear breakdown that helps teams decide what needs urgent response, what needs monitoring, and what affects air quality and emissions.
              </p>
              <div style={{ marginTop: 36, borderTop: "1px solid #D9D9D9", paddingTop: 20 }}>
                <p className="t-label" style={{ color: "#767676", marginBottom: 10 }}>HOW THIS SUPPORTS ACTION</p>
                <div style={{ display: "grid", gap: 14 }}>
                  {[
                    ["Crop burning", "Helps pollution control teams spot seasonal burning clusters and act early."],
                    ["Industrial / flare / mining", "Helps regulators monitor repeating sources and check compliance."],
                    ["Forest or vegetation fire", "Helps disaster and forest teams see active fire signals fast."],
                    ["Persistent (needs review)", "Repeating source detected across days, but the exact source type still needs human verification."],
                    ["Needs review", "Flags unclear hotspots so an officer can verify them before action."],
                  ].map(([title, desc]) => (
                    <div key={title} style={{ display: "grid", gridTemplateColumns: "180px 1fr", gap: 16 }} className="impact-row">
                      <p className="t-body" style={{ margin: 0, color: "#1E1F2B" }}>{title}</p>
                      <p className="t-body" style={{ margin: 0, color: "#5A5A5A" }}>{desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <p className="t-label" style={{ color: "#767676", marginBottom: 18 }}>BREAKDOWN (CURRENT VIEW)</p>
              <div style={{ display: "grid", gap: 0 }}>
                {CATEGORY_ORDER.filter((k) => (stats.byCat[k] || 0) > 0 || k === "unknown" || k === "persistent_unclassified").map((k) => {
                  const count = stats.byCat[k] || 0;
                  const total = filtered.length || 1;
                  const pct = (count / total) * 100;
                  return (
                    <div key={k} style={{ display: "grid", gridTemplateColumns: "220px 1fr 60px", gap: 16, alignItems: "center", padding: "14px 0", borderBottom: "1px solid #E5E5E5" }} className="breakdown-row">
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span className="tag-dot" style={{ background: CATEGORY_META[k].color }} />
                        <span className="t-body" style={{ color: "#1E1F2B", fontSize: 14 }}>{CATEGORY_META[k].shortLabel}</span>
                      </div>
                      <div style={{ height: 6, background: "#EFEFEF", position: "relative" }}>
                        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct}%`, background: CATEGORY_META[k].color }} />
                      </div>
                      <div className="t-body" style={{ color: "#1E1F2B", fontSize: 14, textAlign: "right" }}>{count}</div>
                    </div>
                  );
                })}
              </div>
              <p className="t-body" style={{ color: "#767676", marginTop: 18, fontSize: 14 }}>
                Counts show unique locations (grouped by ~1km grid cell) based on real FIRMS records currently loaded in the console.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Methodology */}
      <section id="method" className="section-pad" style={{ background: "#0D0E10", borderBottom: "1px solid #636363" }}>
        <div className="container-shell">
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 0.9fr) minmax(0, 1.1fr)", gap: 60 }} className="method-grid">
            <div>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 18 }}>METHOD</p>
              <h2 className="t-section-display" style={{ margin: 0 }}>Rules + AI. Real evidence.</h2>
              <p className="t-body-large" style={{ color: "#AAAAAA", marginTop: 28, maxWidth: 520 }}>
                AgniTrace does not guess blindly. It applies transparent rules on satellite signals, then uses Adaption AI to interpret the full context (including nearby map features). If AI is unavailable, the deterministic rule engine remains the fallback.
              </p>
            </div>
            <div style={{ display: "grid", gap: 0 }}>
              {[
                ["01", "Collect", "Load real thermal anomaly detections from NASA FIRMS (satellite, time, coordinates, FRP, brightness, confidence)."],
                ["02", "Group", "Check whether the same location appears again on other days. Repetition suggests a fixed source like a plant, flare, or mine."],
                ["03", "Classify (rules)", "Apply transparent deterministic rules using FIRMS source type (when available), persistence, FRP, brightness, day/night, season, and location to assign a baseline source label."],
                ["04", "Analyze (AI)", "Send the detection evidence and nearby OpenStreetMap context to Adaption AI for context-aware classification. AI can confirm or challenge the rule-based label, but it must stay evidence-based."],
                ["05", "Verify & explain", "Show both AI and rule-based evidence, verification links, and a clear note when evidence is weak. If AI fails, the rule-based result is shown as fallback."],
              ].map(([num, title, desc]) => (
                <div key={num} style={{ display: "grid", gridTemplateColumns: "60px 160px 1fr", gap: 20, padding: "22px 0", borderBottom: "1px solid #3A3B45" }} className="method-row">
                  <span className="t-label" style={{ color: "#767676" }}>{num}</span>
                  <span className="t-body-large" style={{ color: "#EFEFEF" }}>{title}</span>
                  <span className="t-body" style={{ color: "#AAAAAA" }}>{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Sources */}
      <section id="sources" className="section-pad" style={{ background: "#1E1F2B", borderBottom: "1px solid #636363" }}>
        <div className="container-shell">
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 0.9fr) minmax(0, 1.1fr)", gap: 60 }} className="method-grid">
            <div>
              <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 18 }}>DATA SOURCES</p>
              <h2 className="t-section-display" style={{ margin: 0 }}>Real data only.</h2>
              <p className="t-body-large" style={{ color: "#AAAAAA", marginTop: 28, maxWidth: 520 }}>
                No synthetic data. No fake demo rows. Every detection shown in the console comes from NASA FIRMS records.
              </p>
            </div>
            <div style={{ display: "grid", gap: 24 }}>
              <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
                <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>NASA FIRMS</p>
                <p className="t-body" style={{ color: "#EFEFEF", marginTop: 0, marginBottom: 8 }}>
                  Fire Information for Resource Management System. Real satellite thermal anomaly detections from VIIRS and MODIS.
                </p>
                <a className="btn-text" style={{ color: "#EFEFEF", padding: 0, fontSize: 14 }} href="https://firms.modaps.eosdis.nasa.gov/" target="_blank" rel="noreferrer">
                  firms.modaps.eosdis.nasa.gov
                </a>
              </div>
              <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
                <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>OPENSTREETMAP</p>
                <p className="t-body" style={{ color: "#EFEFEF", marginTop: 0, marginBottom: 8 }}>
                  Real map features and place context (industrial areas, land use, mines, power plants, forests, farmland) via Overpass and Nominatim.
                </p>
                <a className="btn-text" style={{ color: "#EFEFEF", padding: 0, fontSize: 14 }} href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">
                  openstreetmap.org
                </a>
              </div>
              <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
                <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>ADAPTION AI</p>
                <p className="t-body" style={{ color: "#EFEFEF", marginTop: 0, marginBottom: 8 }}>
                  Context-aware AI analysis for selected detections. The model receives the FIRMS evidence and OSM context and returns a structured, evidence-based classification. If the AI is unavailable, AgniTrace falls back to the deterministic rule engine.
                </p>
                <a className="btn-text" style={{ color: "#EFEFEF", padding: 0, fontSize: 14 }} href="https://adaptionlabs.ai/" target="_blank" rel="noreferrer">
                  adaptionlabs.ai
                </a>
              </div>
              <div style={{ borderTop: "1px solid #636363", paddingTop: 20 }}>
                <p className="t-label" style={{ color: "#AAAAAA", marginBottom: 10 }}>PROBLEM CONTEXT</p>
                <p className="t-body" style={{ color: "#EFEFEF", marginTop: 0, marginBottom: 8 }}>
                  Built for the Adaptics Open Innovation Hackathon (Makers Need More / MnM), inspired by SIH 2026 Problem Statement SIH26162 (National Technical Research Organisation) on detection and classification of industrial fires and persistent thermal sources using NASA FIRMS, OSM, and satellite data. AgniTrace uses Adaption AI for context-aware analysis with a deterministic rule-based fallback engine.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer style={{ background: "#0D0E10", paddingTop: 90, paddingBottom: 90 }}>
        <div className="container-shell">
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)", gap: 60 }} className="footer-grid">
            <div>
              <p style={{ fontSize: 24, margin: 0, letterSpacing: "-0.01em", color: "#EFEFEF" }}>AgniTrace</p>
              <p className="t-body" style={{ color: "#AAAAAA", marginTop: 16, maxWidth: 320 }}>
                Thermal source intelligence built on real satellite data.
              </p>
              <div style={{ marginTop: 28, display: "flex", gap: 12, flexWrap: "wrap" }}>
                <a className="pill-btn" href="https://firms.modaps.eosdis.nasa.gov/" target="_blank" rel="noreferrer">FIRMS</a>
                <a className="pill-btn" href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">OSM</a>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 30 }} className="footer-links">
              <div>
                <p className="t-label" style={{ color: "#767676", marginBottom: 16 }}>PRODUCT</p>
                <div style={{ display: "grid", gap: 12 }}>
                  <a className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }} href="#console">Console</a>
                  <a className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }} href="#watchlist">Watchlist</a>
                  <a className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }} href="#method">Method</a>
                </div>
              </div>
              <div>
                <p className="t-label" style={{ color: "#767676", marginBottom: 16 }}>DATA</p>
                <div style={{ display: "grid", gap: 12 }}>
                  <a className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }} href="https://firms.modaps.eosdis.nasa.gov/" target="_blank" rel="noreferrer">NASA FIRMS</a>
                  <a className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }} href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">OpenStreetMap</a>
                  <a className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }} href="https://adaptionlabs.ai/" target="_blank" rel="noreferrer">Adaption AI</a>
                </div>
              </div>
              <div>
                <p className="t-label" style={{ color: "#767676", marginBottom: 16 }}>CONTEXT</p>
                <div style={{ display: "grid", gap: 12 }}>
                  <span className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }}>Adaptics Open Innovation (MnM)</span>
                  <span className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }}>Based on SIH 2026 PS SIH26162</span>
                  <span className="t-body" style={{ color: "#EFEFEF", fontSize: 14 }}>NTRO / Disaster Management</span>
                </div>
              </div>
            </div>
          </div>
          <div style={{ marginTop: 60, paddingTop: 24, borderTop: "1px solid #3A3B45", display: "flex", justifyContent: "space-between", gap: 20, flexWrap: "wrap" }}>
            <p className="t-body" style={{ color: "#767676", margin: 0, fontSize: 14 }}>
              Built for the Adaptics Open Innovation Hackathon (MnM). Based on SIH 2026 PS SIH26162. Real data from NASA FIRMS and OpenStreetMap. AI analysis by Adaption AI.
            </p>
            <p className="t-body" style={{ color: "#767676", margin: 0, fontSize: 14 }}>
              AgniTrace
            </p>
          </div>
        </div>
      </footer>

      <style jsx>{`
        @media (max-width: 1100px) {
          .console-grid { grid-template-columns: 1fr !important; }
          .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
          .filters-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
          .impact-grid { grid-template-columns: 1fr !important; }
          .method-grid { grid-template-columns: 1fr !important; }
          .footer-grid { grid-template-columns: 1fr !important; }
        }
        @media (max-width: 700px) {
          .stats-grid { grid-template-columns: 1fr !important; }
          .filters-grid { grid-template-columns: 1fr !important; }
          .footer-links { grid-template-columns: 1fr !important; }
          .impact-row { grid-template-columns: 1fr !important; gap: 4px !important; }
          .breakdown-row { grid-template-columns: 140px 1fr 40px !important; gap: 10px !important; }
          .method-row { grid-template-columns: 40px 1fr !important; gap: 10px !important; }
          .method-row span:nth-child(3) { grid-column: 1 / -1; }
        }
      `}</style>
    </div>
  );
}
