export type FireDetection = {
  id: string;
  latitude: number;
  longitude: number;
  brightness: number;
  bright_ti5?: number;
  scan?: number;
  track?: number;
  acq_date: string;
  acq_time: string;
  satellite: string;
  instrument: string;
  confidence: "l" | "n" | "h" | string;
  version?: string;
  frp: number;
  daynight: "D" | "N" | string;
  type: number;
  source: string;
};

export type ClassificationKey =
  | "crop_burning"
  | "vegetation_fire"
  | "industrial_persistent"
  | "gas_flare"
  | "mining_heat"
  | "volcanic"
  | "offshore"
  | "persistent_unclassified"
  | "unknown";

export type ConfidenceLevel = "high" | "medium" | "low";

export type Classification = {
  key: ClassificationKey;
  label: string;
  shortLabel: string;
  confidence: ConfidenceLevel;
  score: number;
  reasons: string[];
  persistenceDays: number;
  season?: string;
  landContextHint?: string;
};

export type EnrichedDetection = FireDetection & {
  classification: Classification;
};

export type DataSourceInfo = {
  name: string;
  url: string;
  note: string;
};

export type FiresApiResponse = {
  detections: EnrichedDetection[];
  meta: {
    count: number;
    total?: number;
    offset?: number;
    hasMore?: boolean;
    source: string;
    sourceLabel: string;
    fetchedAt: string;
    isLive: boolean;
    isFallback: boolean;
    window: string;
    note: string;
    dataSources: DataSourceInfo[];
  };
};

export type NearbyFeature = {
  name: string;
  category: string;
  distanceKm: number;
  osmType: string;
  osmId?: number;
};

export type ContextApiResponse = {
  ok: boolean;
  placeName?: string;
  nearbyFeatures: NearbyFeature[];
  landContext: string;
  error?: string;
};

export type AiAnalysis = {
  ok: boolean;
  provider: "rule-based" | "adaption";
  model?: string;
  source_type: ClassificationKey;
  label: string;
  confidence: ConfidenceLevel;
  summary: string;
  reasons: string[];
  verification_steps: string[];
  disagrees_with_rule_based: boolean;
  disagreement_note?: string;
  error?: string;
  fallback?: boolean;
};

export type AnalyzeApiRequest = {
  detection: {
    id: string;
    latitude: number;
    longitude: number;
    brightness: number;
    bright_ti5?: number;
    scan?: number;
    track?: number;
    acq_date: string;
    acq_time: string;
    satellite: string;
    instrument: string;
    confidence: string;
    frp: number;
    daynight: string;
    type: number;
    source: string;
  };
  classification: Classification;
  context?: {
    placeName?: string;
    landContext?: string;
    nearbyFeatures?: NearbyFeature[];
  } | null;
};

export type AnalyzeApiResponse = {
  ok: boolean;
  analysis?: AiAnalysis;
  error?: string;
};
