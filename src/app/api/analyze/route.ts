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

type JsonRecord = Record<string, unknown>;

function isRecord(v: unknown): v is JsonRecord {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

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

function getString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function extractOutputText(payload: unknown): string {
  if (!isRecord(payload)) return "";
  const output = Array.isArray(payload.output) ? payload.output : [];
  const parts: string[] = [];
  for (const item of output) {
    if (!isRecord(item)) continue;
    // Adaption returns reasoning messages with content[].text
    if (Array.isArray(item.content)) {
      for (const c of item.content) {
        if (!isRecord(c)) continue;
        if (typeof c.text === "string") {
          parts.push(c.text);
        }
      }
    } else if (item.type === "message" && Array.isArray(item.content)) {
      for (const c of item.content) {
        if (!isRecord(c)) continue;
        if (c.type === "output_text" && typeof c.text === "string") {
          parts.push(c.text);
        }
      }
    } else if (typeof item.text === "string") {
      parts.push(item.text);
    }
  }
  if (parts.length > 0) return parts.join("\n").trim();
  if (typeof payload.output_text === "string") return payload.output_text.trim();
  return "";
}

function parseJsonObject(text: string): JsonRecord | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : null;
  } catch {
    // try to extract the first JSON object
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed: unknown = JSON.parse(trimmed.slice(start, end + 1));
        return isRecord(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function buildFallback(reason: string, model?: string): AiAnalysis {
  return {
    ok: false,
    provider: "adaption",
    model,
    source_type: "unknown",
    label: "AI analysis unavailable",
    confidence: "low",
    summary: reason,
    reasons: [],
    verification_steps: ["Use the rule-based evidence and verify on map/satellite view."],
    disagrees_with_rule_based: false,
    fallback: true,
    error: reason,
  };
}

function sanitizeAnalysis(raw: JsonRecord, model?: string): AiAnalysis {
  const source_type = asKey(raw.source_type ?? raw.key);
  const label =
    typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim().slice(0, 120)
      : LABELS[source_type];
  const confidence = asConfidence(raw.confidence);
  const summary =
    typeof raw.summary === "string" && raw.summary.trim()
      ? raw.summary.trim().slice(0, 500)
      : "AI analysis completed.";
  const reasons = asStringArray(raw.reasons, 8);
  const verification_steps = asStringArray(raw.verification_steps, 6);
  const disagrees_with_rule_based = raw.disagrees_with_rule_based === true;
  const disagreement_note =
    typeof raw.disagreement_note === "string" && raw.disagreement_note.trim()
      ? raw.disagreement_note.trim().slice(0, 300)
      : undefined;

  return {
    ok: true,
    provider: "adaption",
    model,
    source_type,
    label,
    confidence,
    summary,
    reasons: reasons.length > 0 ? reasons : ["No reasons returned."],
    verification_steps:
      verification_steps.length > 0
        ? verification_steps
        : ["Verify the location on satellite/map view before action."],
    disagrees_with_rule_based,
    disagreement_note,
  };
}

const cache = new Map<string, { at: number; value: AiAnalysis }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;

function cacheKey(body: AnalyzeApiRequest): string {
  const d = body.detection;
  const ctx = body.context;
  const ctxSig = ctx
    ? `${ctx.placeName || ""}|${ctx.landContext || ""}|${(ctx.nearbyFeatures || [])
        .slice(0, 5)
        .map((f) => `${f.category}:${f.name}:${f.distanceKm.toFixed(2)}`)
        .join(",")}`
    : "noctx";
  return [
    d.id,
    d.latitude.toFixed(4),
    d.longitude.toFixed(4),
    d.acq_date,
    d.acq_time,
    d.frp,
    d.daynight,
    d.type,
    body.classification?.key || "",
    body.classification?.score || 0,
    ctxSig,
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

async function listHostedModelIds(apiKey: string): Promise<string[]> {
  try {
    const resp = await fetch("https://api.prod.adaptionlabs.ai/api/v1/models?type=hosted", {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return [];
    const data: unknown = await resp.json();
    if (!isRecord(data) || !Array.isArray(data.data)) return [];
    return data.data
      .map((m) => (isRecord(m) ? getString(m.id) : undefined))
      .filter((id): id is string => Boolean(id));
  } catch {
    return [];
  }
}

type AdaptionCallResult =
  | { ok: true; payload: unknown }
  | { ok: false; status: number; message: string };

async function callAdaption(
  apiKey: string,
  model: string,
  system: string,
  userPayload: unknown
): Promise<AdaptionCallResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch("https://api.prod.adaptionlabs.ai/api/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        instructions: system,
        input: `Analyze this detection and return JSON only.\n\n${JSON.stringify(userPayload)}`,
        max_output_tokens: 1500,
        temperature: 0.1,
        store: false,
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    const text = await resp.text();
    let payload: unknown = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }

    if (!resp.ok) {
      let msg = `Adaption API error (HTTP ${resp.status})`;
      if (isRecord(payload)) {
        const errObj = isRecord(payload.error) ? payload.error : null;
        msg =
          (errObj && getString(errObj.message)) ||
          getString(payload.message) ||
          getString(payload.detail) ||
          msg;
      } else if (text) {
        msg = text.slice(0, 200);
      }
      return { ok: false, status: resp.status, message: msg };
    }
    return { ok: true, payload };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { ok: false, status: 0, message: msg };
  } finally {
    clearTimeout(timeout);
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

  const apiKey = process.env.ADAPTION_API_KEY;
  const configuredModel = process.env.ADAPTION_MODEL || "qwen3.5-397b";
  if (!apiKey) {
    const fallback = buildFallback("ADAPTION_API_KEY is not configured on the server. Showing rule-based classification.", configuredModel);
    return NextResponse.json({ ok: true, analysis: fallback } satisfies AnalyzeApiResponse);
  }

  const system = [
    "You are AgniTrace AI, an evidence-based thermal source analyst for satellite fire detections in India.",
    "You classify a NASA FIRMS thermal detection using only the evidence provided.",
    "Be conservative. Never guess. Never invent map features, facilities, or causes that are not in the evidence.",
    "Use nearby OpenStreetMap context only as verification/context evidence; if it is missing or generic, say so.",
    "If evidence is ambiguous (especially farmland/plain land vs mining/industrial), prefer 'persistent_unclassified' or 'unknown' and explain what to verify.",
    "Return ONLY a JSON object with this exact schema:",
    '{"source_type":"crop_burning|vegetation_fire|industrial_persistent|gas_flare|mining_heat|volcanic|offshore|persistent_unclassified|unknown","label":"short human label","confidence":"high|medium|low","summary":"1-2 sentence evidence summary","reasons":["reason 1","reason 2"],"verification_steps":["step 1","step 2"],"disagrees_with_rule_based":false,"disagreement_note":"optional short note"}',
    "Labels should be cautious (use 'Likely' or 'Possible' where appropriate; use 'needs review' when unconfirmed).",
  ].join(" ");

  const userPayload = {
    task: "Classify this thermal detection and explain the evidence.",
    detection: {
      latitude: d.latitude,
      longitude: d.longitude,
      acq_date: d.acq_date,
      acq_time: d.acq_time,
      satellite: d.satellite,
      instrument: d.instrument,
      source: d.source,
      confidence: d.confidence,
      frp: d.frp,
      brightness: d.brightness,
      bright_ti5: d.bright_ti5 ?? null,
      scan: d.scan ?? null,
      track: d.track ?? null,
      daynight: d.daynight,
      firms_type: d.type,
    },
    rule_based_classification: body.classification,
    osm_context: body.context ?? null,
    notes: [
      "FIRMS type 0=vegetation,1=volcano,2=other static land source,3=offshore; -1/other missing means type not provided.",
      "Persistence is measured as distinct UTC days in the selected feed window at the same ~1km grid location.",
      "A 'mining belt' or 'industrial belt' coordinate hint is coarse and can include farmland; do not treat it as proof of mining/industry.",
      "If OSM nearby features indicate farmland/residential/forest and no industrial facility, do not label as mining/industrial unless thermal evidence is very strong.",
    ],
  };

  // Try configured model first, then discover hosted models if it looks like a model-name issue.
  const modelsToTry: string[] = [configuredModel];
  let result = await callAdaption(apiKey, configuredModel, system, userPayload);
  let usedModel = configuredModel;

  if (!result.ok) {
    const msg = result.message.toLowerCase();
    const looksLikeModelIssue =
      result.status === 400 ||
      result.status === 404 ||
      msg.includes("model") ||
      msg.includes("not found") ||
      msg.includes("unsupported");
    if (looksLikeModelIssue) {
      const hosted = await listHostedModelIds(apiKey);
      for (const m of hosted) {
        if (modelsToTry.includes(m)) continue;
        modelsToTry.push(m);
        const r = await callAdaption(apiKey, m, system, userPayload);
        if (r.ok) {
          result = r;
          usedModel = m;
          break;
        }
        // if it's not a model issue, stop trying
        const mmsg = r.message.toLowerCase();
        const modelIssue =
          r.status === 400 ||
          r.status === 404 ||
          mmsg.includes("model") ||
          mmsg.includes("not found") ||
          mmsg.includes("unsupported");
        if (!modelIssue) {
          result = r;
          usedModel = m;
          break;
        }
        result = r;
        usedModel = m;
      }
    }
  }

  if (!result.ok) {
    const fallback = buildFallback(`Adaption AI request failed: ${result.message}`.slice(0, 300), usedModel);
    return NextResponse.json({ ok: true, analysis: fallback } satisfies AnalyzeApiResponse);
  }

  const outText = extractOutputText(result.payload);
  const parsed = parseJsonObject(outText);
  if (!parsed) {
    const payloadModel = isRecord(result.payload) ? getString(result.payload.model) : undefined;
    const fallback = buildFallback(
      "Adaption AI returned an unreadable response. Showing rule-based classification.",
      payloadModel || usedModel
    );
    return NextResponse.json({ ok: true, analysis: fallback } satisfies AnalyzeApiResponse);
  }

  const payloadModel = isRecord(result.payload) ? getString(result.payload.model) : undefined;
  const analysis = sanitizeAnalysis(parsed, payloadModel || usedModel);
  setCached(key, analysis);
  return NextResponse.json({ ok: true, analysis } satisfies AnalyzeApiResponse, {
    headers: { "Cache-Control": "no-store" },
  });
}
