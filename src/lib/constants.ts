import type { ClassificationKey } from "./types";

export const INDIA_BBOX = {
  minLat: 6.0,
  maxLat: 38.5,
  minLon: 68.0,
  maxLon: 98.0,
};

export const FIRMS_24H_SOURCES = [
  {
    name: "VIIRS_NOAA20_NRT",
    label: "NASA FIRMS VIIRS NOAA-20 (near real time, 24h)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv",
  },
  {
    name: "VIIRS_SNPP_NRT",
    label: "NASA FIRMS VIIRS Suomi NPP (near real time, 24h)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv",
  },
  {
    name: "VIIRS_NOAA21_NRT",
    label: "NASA FIRMS VIIRS NOAA-21 (near real time, 24h)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv",
  },
  {
    name: "MODIS_NRT",
    label: "NASA FIRMS MODIS (near real time, 24h)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_Global_24h.csv",
  },
];

export const FIRMS_7D_SOURCES = [
  {
    name: "VIIRS_NOAA20_NRT_7D",
    label: "NASA FIRMS VIIRS NOAA-20 (near real time, 7 days)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv",
  },
  {
    name: "VIIRS_SNPP_NRT_7D",
    label: "NASA FIRMS VIIRS Suomi NPP (near real time, 7 days)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv",
  },
  {
    name: "VIIRS_NOAA21_NRT_7D",
    label: "NASA FIRMS VIIRS NOAA-21 (near real time, 7 days)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv",
  },
  {
    name: "MODIS_NRT_7D",
    label: "NASA FIRMS MODIS (near real time, 7 days)",
    url: "https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_Global_7d.csv",
  },
];

export const BUNDLED_SNAPSHOT = {
  path: "/data/viirs-snpp_2023_India_10000.csv",
  label: "NASA FIRMS VIIRS Suomi NPP archive (India, January 2023 sample, 10,000 real records)",
  name: "VIIRS_SNPP_SP_INDIA_2023_01_SAMPLE",
};

export const CATEGORY_META: Record<
  ClassificationKey,
  { label: string; shortLabel: string; color: string; mutedColor: string; description: string }
> = {
  crop_burning: {
    label: "Likely crop residue burning",
    shortLabel: "Crop burning",
    color: "#D97706",
    mutedColor: "#B45309",
    description: "Heat pattern and location are consistent with agricultural residue burning.",
  },
  vegetation_fire: {
    label: "Likely vegetation or forest fire",
    shortLabel: "Vegetation fire",
    color: "#DC2626",
    mutedColor: "#B91C1C",
    description: "Heat pattern and land context are consistent with vegetation or forest fire.",
  },
  industrial_persistent: {
    label: "Likely persistent industrial heat source",
    shortLabel: "Industrial persistent",
    color: "#2563EB",
    mutedColor: "#1D4ED8",
    description: "A repeating heat source near industrial activity, consistent with a flare or ongoing industrial process.",
  },
  gas_flare: {
    label: "Likely gas flare or controlled industrial heat",
    shortLabel: "Gas flare",
    color: "#7C3AED",
    mutedColor: "#6D28D9",
    description: "Persistent high heat at a fixed location, consistent with gas flaring or controlled industrial heat.",
  },
  mining_heat: {
    label: "Likely mining related heat source",
    shortLabel: "Mining heat",
    color: "#A16207",
    mutedColor: "#854D0E",
    description: "Heat near mining or quarry activity, possibly from extraction, equipment, or associated burning.",
  },
  waste_burning: {
    label: "Likely waste or landfill burning",
    shortLabel: "Waste burning",
    color: "#EA580C",
    mutedColor: "#C2410C",
    description: "Heat near urban or waste disposal context, consistent with landfill or waste burning.",
  },
  volcanic: {
    label: "Volcanic activity",
    shortLabel: "Volcanic",
    color: "#991B1B",
    mutedColor: "#7F1D1D",
    description: "Thermal source classified by FIRMS as volcanic activity.",
  },
  offshore: {
    label: "Offshore thermal source",
    shortLabel: "Offshore",
    color: "#0F766E",
    mutedColor: "#115E59",
    description: "Thermal source located offshore.",
  },
  unknown: {
    label: "Unclassified heat source (needs review)",
    shortLabel: "Needs review",
    color: "#6B7280",
    mutedColor: "#4B5563",
    description: "Not enough evidence to classify this source confidently.",
  },
};

export const CATEGORY_ORDER: ClassificationKey[] = [
  "industrial_persistent",
  "gas_flare",
  "crop_burning",
  "vegetation_fire",
  "mining_heat",
  "waste_burning",
  "volcanic",
  "offshore",
  "unknown",
];
