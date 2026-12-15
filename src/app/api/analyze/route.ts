import { NextRequest, NextResponse } from "next/server";
import type {
  AiAnalysis,
  AnalyzeApiRequest,
  AnalyzeApiResponse,
  ClassificationKey,
  ConfidenceLevel,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

const ALLOWED_KEYS = new Set<ClassificationKey>([
  "crop_burning",
  "vegetation_fire",
  "industrial_persistent",
  "gas_flare",
  "mining_heat",
  "volcanic",
  "offshore",
  "persistent_unclassified",
  "unknown",
]);

const LABELS: Record<ClassificationKey, string> = {
  crop_burning: "Likely crop residue burning",
  vegetation_fire: "Likely vegetation or forest fire",
  industrial_persistent: "Likely persistent industrial heat source",
  gas_flare: "Likely gas flare or controlled industrial heat",
  mining_heat: "Likely mining related heat source",
  volcanic: "Volcanic activity",
  offshore: "Offshore thermal source",
  persistent_unclassified: "Persistent heat source (needs review)",
  unknown: "Unclassified heat source (needs review)",
};

function asConfidence(v: unknown): ConfidenceLevel {
  return v === "high" || v === "medium" || v === "low" ? v : "low";
}

function asKey(v: unknown): ClassificationKey {
  return typeof v === "string" && ALLOWED_KEYS.has(v as ClassificationKey)
    ? (v as ClassificationKey)
    : "unknown";
}

function asStringArray(v: unknown, max = 8): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
}

function buildRuleBasedAnalysis(
  classification: ClassificationKey | undefined,
  score: number | undefined,
  reasons: string[] | undefined,
): AiAnalysis {
  const key = asKey(classification);
  const conf = asConfidence(score !== undefined ? (score >= 72 ? "high" : score >= 45 ? "medium" : "low") : "low");
  return {
    ok: true,
    provider: "rule-based",
    model: undefined,
    source_type: key,
    label: LABELS[key],
    confidence: conf,
    summary: "Deterministic rule-based classification from FIRMS signals, persistence, location, and season. Not a calibrated probability.",
    reasons: asStringArray(reasons, 8).length > 0 ? asStringArray(reasons, 8) : ["Rule-based evidence score."],
    verification_steps: ["Verify the location on satellite/map view before action."],
    disagrees_with_rule_based: false,
    fallback: false,
  };
}

const cache = new Map<string, { at: number; value: AiAnalysis }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;

function cacheKey(body: AnalyzeApiRequest): string {
  const d = body.detection;
  const cls = body.classification;
  return [
    d.id,
    d.latitude.toFixed(4),
    d.longitude.toFixed(4),
    d.acq_date,
    d.acq_time,
    d.frp,
    d.daynight,
    d.type,
    cls?.key || "",
    cls?.score || 0,
  ].join("|");
}

function getCached(key: string): AiAnalysis | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function setCached(key: string, value: AiAnalysis) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
}

export async function POST(req: NextRequest) {
  let body: AnalyzeApiRequest;
  try {
    body = (await req.json()) as AnalyzeApiRequest;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" } satisfies AnalyzeApiResponse, { status: 400 });
  }

  const d = body?.detection;
  if (!d || !Number.isFinite(d.latitude) || !Number.isFinite(d.longitude) || !d.acq_date) {
    return NextResponse.json({ ok: false, error: "Missing detection data" } satisfies AnalyzeApiResponse, { status: 400 });
  }

  const key = cacheKey(body);
  const cached = getCached(key);
  if (cached) {
    return NextResponse.json({ ok: true, analysis: cached } satisfies AnalyzeApiResponse, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Deterministic rule-based analysis only. No external AI provider.
  const cls = body.classification;
  const analysis = buildRuleBasedAnalysis(
    cls?.key,
    typeof cls?.score === "number" ? cls.score : undefined,
    Array.isArray(cls?.reasons) ? (cls.reasons as string[]) : undefined,
  );
  setCached(key, analysis);
  return NextResponse.json({ ok: true, analysis } satisfies AnalyzeApiResponse, {
    headers: { "Cache-Control": "no-store" },
  });
}
