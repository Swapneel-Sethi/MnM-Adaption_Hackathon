import type { Classification, EnrichedDetection, FireDetection } from "./types";
import { gridKey } from "./geo";
import { CATEGORY_META } from "./constants";

function getSeason(month: number): string {
  if (month >= 3 && month <= 5) return "pre-monsoon (Mar-May)";
  if (month >= 6 && month <= 9) return "monsoon (Jun-Sep)";
  if (month >= 10 && month <= 11) return "post-monsoon (Oct-Nov)";
  return "winter (Dec-Feb)";
}

function isCropBurningSeason(month: number): boolean {
  // NW India crop residue burning peaks: Oct-Nov (paddy) and Apr-May (wheat)
  return month === 10 || month === 11 || month === 4 || month === 5;
}

function isNWIndia(lat: number, lon: number): boolean {
  return lat >= 28 && lat <= 33.5 && lon >= 73 && lon <= 77.5;
}

function isCentralMiningBelt(lat: number, lon: number): boolean {
  // Jharkhand/Odisha/Chhattisgarh/east MP/West Bengal mining areas (approx)
  return lat >= 18 && lat <= 25.5 && lon >= 80 && lon <= 87.5;
}

function isNEIndia(lat: number, lon: number): boolean {
  return lat >= 22 && lat <= 29.5 && lon >= 89 && lon <= 97.5;
}

function confidenceFromScore(score: number): "high" | "medium" | "low" {
  if (score >= 72) return "high";
  if (score >= 45) return "medium";
  return "low";
}

function normalizeFirmsConfidence(c: string | undefined): "high" | "nominal" | "low" | "unknown" {
  const v = String(c || "").trim().toLowerCase();
  if (v === "h" || v === "high") return "high";
  if (v === "n" || v === "nominal") return "nominal";
  if (v === "l" || v === "low") return "low";
  return "unknown";
}

function isPunjabHaryanaAdjacent(lat: number, lon: number): boolean {
  return lat >= 27 && lat <= 33.5 && lon >= 73 && lon <= 78.5;
}

function isIndoGangeticPlain(lat: number, lon: number): boolean {
  // Rough belt across Punjab/Haryana/UP/Bihar plains
  return lat >= 24 && lat <= 33.5 && lon >= 74 && lon <= 88;
}

function isWesternIndia(lat: number, lon: number): boolean {
  // Gujarat/Rajasthan/Maharashtra west side (approx)
  return lat >= 15 && lat <= 28 && lon >= 68 && lon <= 76.5;
}

function isHimalayanFoothills(lat: number, lon: number): boolean {
  return lat >= 29 && lat <= 35 && lon >= 74 && lon <= 81;
}

function isOffshoreIndia(lat: number, lon: number): boolean {
  // Conservative offshore boxes around India (Arabian Sea / Bay of Bengal / Indian Ocean).
  // Excludes Sri Lanka and mainland to avoid mislabeling land as offshore.
  const clearlyArabian = lat >= 5 && lat <= 23 && lon >= 60 && lon <= 68.2;
  const clearlyBay = lat >= 5 && lat <= 20 && lon >= 89.8 && lon <= 95;
  const deepSouth = lat >= 5 && lat < 7.5 && lon >= 68 && lon <= 90 && !(lat >= 5.8 && lat <= 7.5 && lon >= 79.4 && lon <= 82.1);
  const mumbaiHighOffshore = lat >= 18 && lat <= 20.5 && lon >= 70 && lon <= 72.0;
  return clearlyArabian || clearlyBay || deepSouth || mumbaiHighOffshore;
}

function isGujaratOilBelt(lat: number, lon: number): boolean {
  // Gujarat / Rajasthan western belt (onshore oil/gas/industrial activity common)
  return lat >= 20 && lat <= 28.5 && lon >= 69 && lon <= 73.8;
}

export function classifyDetection(
  d: FireDetection,
  persistenceDays: number
): Classification {
  const month = Number(d.acq_date.slice(5, 7));
  const season = getSeason(month);
  const reasons: string[] = [];
  let key: Classification["key"] = "unknown";
  let score = 35;

  const frp = d.frp || 0;
  const bright = d.brightness || 0;
  const isNight = d.daynight === "N";
  const isDay = d.daynight === "D";
  const cropSeason = isCropBurningSeason(month);
  const nw = isNWIndia(d.latitude, d.longitude);
  const miningBelt = isCentralMiningBelt(d.latitude, d.longitude);
  const ne = isNEIndia(d.latitude, d.longitude);
  const firmsConf = normalizeFirmsConfidence(d.confidence);

  // FIRMS type: 0 presumed vegetation fire, 1 active volcano, 2 other static land source, 3 offshore
  const firmsType = Number(d.type);

  if (firmsType === 1) {
    key = "volcanic";
    score = 96;
    reasons.push("FIRMS source type marks this detection as volcanic activity.");
    reasons.push(`Satellite: ${d.instrument} ${d.satellite}, confidence ${d.confidence}.`);
  } else if (firmsType === 3) {
    const offshoreByCoord = isOffshoreIndia(d.latitude, d.longitude);
    key = "offshore";
    if (offshoreByCoord) {
      score = 92;
      reasons.push("FIRMS source type marks this detection as an offshore/water source (FIRMS type 3).");
      reasons.push(`Detected at ${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)} in an offshore/coastal-water zone.`);
    } else {
      // FIRMS type 3 means water-related, but coordinate is inland/coastal-land by our check.
      // Common for rivers, reservoirs, ponds, or port-adjacent pixels.
      score = 72;
      reasons.push("FIRMS source type marks this detection as a water-related thermal source (FIRMS type 3).");
      reasons.push(`Detected at ${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}, which appears inland or very close to land by coordinate check.`);
      reasons.push("This may be a river, reservoir, coastal/harbour water body, or a land-water edge detection. It is not labeled as open-sea offshore.");
      reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
    }
  } else if (firmsType === 2) {
    // Static land source (industrial, gas flare, mine, etc.)
    const inOilGasBelt = isGujaratOilBelt(d.latitude, d.longitude);

    if (persistenceDays >= 5 && frp >= 8 && (isNight || inOilGasBelt)) {
      key = "gas_flare";
      score = 74;
      reasons.push("FIRMS source type is 'other static land source' (type 2), which includes industrial heat and possible flaring.");
      reasons.push(`This location was detected on ${persistenceDays} different days in the selected window, which indicates a repeating fixed source.`);
      reasons.push(`FRP ${frp.toFixed(1)} MW, ${isNight ? "night" : "day"} detection, brightness ${bright.toFixed(1)} K.`);
      if (inOilGasBelt) {
        reasons.push("Location is in a western India belt with known oil, gas, and industrial activity (coordinate based check).");
        score += 3;
      }
      if (isNight) {
        reasons.push("Night detection strengthens the case for a persistent industrial heat source rather than open field burning.");
        score += 3;
      }
      if (frp >= 20) {
        reasons.push("Higher FRP is consistent with a strong controlled heat source.");
        score += 2;
      }
      reasons.push("Gas flare is possible, but confirm with map/satellite context because other fixed industrial sources can look similar.");
    } else if (miningBelt) {
      key = "mining_heat";
      score = 64;
      reasons.push("FIRMS source type is 'other static land source' (type 2).");
      reasons.push("Location falls in a known mining belt (central/eastern India), which raises the chance of mining related heat.");
      if (persistenceDays >= 2) {
        reasons.push(`Detected on ${persistenceDays} different days at the same location.`);
        score += 6;
      }
      reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K.`);
      reasons.push("Confirm with nearby map context because industrial plants and kilns can also appear in this region.");
    } else if (persistenceDays >= 2) {
      key = "industrial_persistent";
      score = 68;
      reasons.push("FIRMS source type is 'other static land source' (type 2).");
      reasons.push(`Detected on ${persistenceDays} different days at the same location, which suggests a fixed source.`);
      reasons.push(`FRP ${frp.toFixed(1)} MW, ${isNight ? "night" : "day"} detection.`);
      if (isNight) score += 4;
      if (frp >= 15) score += 2;
      reasons.push("This is consistent with a persistent industrial heat source; specific source type (flare, plant, kiln, mine) needs map verification.");
    } else {
      key = "industrial_persistent";
      score = 56;
      reasons.push("FIRMS source type is 'other static land source' (type 2).");
      reasons.push("This suggests a fixed land heat source (industrial, flare, mine, or similar) rather than a moving vegetation fire.");
      reasons.push(`FRP ${frp.toFixed(1)} MW, ${isNight ? "night" : "day"} detection.`);
      if (frp >= 15) {
        reasons.push("Higher FRP increases confidence in an active fixed heat source.");
        score += 5;
      }
      reasons.push("More days of observation would strengthen persistence evidence.");
    }
  } else {
    // type 0 (presumed vegetation fire) or unknown/missing type (common in NRT feeds)
    const vegBase = firmsType === 0;
    const typeMissing = firmsType !== 0;

    // Baseline evidence score from real FIRMS signals (used especially when type is missing)
    let evidence = 28;
    if (firmsConf === "high") evidence += 10;
    else if (firmsConf === "nominal") evidence += 6;
    else if (firmsConf === "low") evidence += 2;

    if (frp >= 30) evidence += 12;
    else if (frp >= 15) evidence += 9;
    else if (frp >= 8) evidence += 7;
    else if (frp >= 3) evidence += 4;
    else evidence += 1;

    if (bright >= 345) evidence += 6;
    else if (bright >= 330) evidence += 4;
    else if (bright >= 320) evidence += 2;

    if (persistenceDays >= 5) evidence += 14;
    else if (persistenceDays >= 3) evidence += 10;
    else if (persistenceDays >= 2) evidence += 5;

    if (vegBase) evidence += 8;

    if (vegBase) {
      reasons.push("FIRMS source type is 'presumed vegetation fire' (type 0).");
      score = 52;
    } else {
      reasons.push("FIRMS source type is not included in this feed record; classification uses heat pattern, timing, location, and persistence.");
      score = evidence; // will be refined below
    }

    // Coordinate-based special cases (useful when NRT feed omits FIRMS type)
    const offshore = isOffshoreIndia(d.latitude, d.longitude);
    const barrenIsland = d.latitude >= 12.1 && d.latitude <= 12.4 && d.longitude >= 93.7 && d.longitude <= 94.0;

    if (barrenIsland) {
      key = "volcanic";
      score = 82;
      reasons.push("Location is near Barren Island (Andaman), India's only known active volcano (coordinate based check).");
      reasons.push(`Heat signature recorded (FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K).`);
      if (typeMissing) reasons.push("FIRMS source type is missing in this feed; volcanic label is based on location and thermal signal.");
    } else if (offshore) {
      key = "offshore";
      score = 78;
      reasons.push("Location is in an offshore area (Arabian Sea / Bay of Bengal / offshore India zone, coordinate based check).");
      reasons.push(`Heat signature recorded (FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K).`);
      reasons.push("Offshore thermal anomalies can be gas flares, platform activity, or sensor artifacts; verify on map/satellite view.");
      if (typeMissing) reasons.push("FIRMS source type is missing in this feed; offshore label is based on coordinates.");
    } else if (cropSeason && (nw || isPunjabHaryanaAdjacent(d.latitude, d.longitude))) {
      key = "crop_burning";
      score = (vegBase ? 72 : 62) + (firmsConf === "high" ? 6 : firmsConf === "nominal" ? 3 : 0) + (persistenceDays >= 2 ? 2 : 0);
      reasons.push(`Detection falls in ${season}, which matches the crop residue burning window in north west India.`);
      if (nw) {
        reasons.push("Location is in the Punjab/Haryana/NCR influence region where seasonal crop burning is common.");
        score += 4;
      } else {
        reasons.push("Location is near the north west India crop burning belt.");
        score += 2;
      }
      if (isDay) {
        reasons.push("Daytime detection is common for field burning.");
        score += 2;
      }
      if (persistenceDays <= 2) {
        reasons.push("Short lived at this exact spot, which fits field burning better than a fixed industrial source.");
        score += 2;
      } else {
        reasons.push(`Detected on ${persistenceDays} days at this spot; could indicate repeated burning nearby.`);
      }
      reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K, FIRMS confidence ${d.confidence || "unknown"}.`);
    } else if (cropSeason && isDay && frp < 50 && isIndoGangeticPlain(d.latitude, d.longitude)) {
      key = "crop_burning";
      score = (vegBase ? 60 : 52) + (firmsConf === "high" ? 5 : firmsConf === "nominal" ? 2 : 0);
      reasons.push(`Detection falls in ${season}, a common crop burning period in the Indo-Gangetic plain.`);
      reasons.push("Daytime detection with moderate FRP can be consistent with open field residue burning.");
      if (persistenceDays <= 2) {
        reasons.push("Short lived at this exact spot, which fits a field fire pattern.");
        score += 2;
      }
      reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K, FIRMS confidence ${d.confidence || "unknown"}.`);
    } else if (typeMissing && miningBelt && ((persistenceDays >= 4 && frp >= 2) || (persistenceDays >= 3 && isNight && frp >= 2) || (persistenceDays >= 3 && frp >= 8) || (persistenceDays >= 2 && isNight && frp >= 5))) {
      key = "mining_heat";
      score = 56 + (firmsConf === "high" ? 4 : 0) + (isNight ? 3 : 0) + Math.min(3, persistenceDays - 2) + (frp >= 8 ? 2 : 0);
      reasons.push("Location is in a central/eastern India mining/industrial belt (real coordinate based check).");
      reasons.push(`Detected on ${persistenceDays} different days at the same location, which suggests a fixed source such as mining, kiln, or industrial heat.`);
      reasons.push(`FRP ${frp.toFixed(1)} MW, ${isNight ? "night" : "day"} detection, FIRMS confidence ${d.confidence || "unknown"}.`);
      if (isNight) {
        reasons.push("Night detection strengthens the case for a persistent heat source.");
      } else {
        reasons.push("Daytime detection can also come from agricultural/vegetation burning; verify map context before confirming a mining/industrial source.");
        score -= 2;
      }
      reasons.push("FIRMS source type is not in this feed; this is a possible mining/industrial heat source and should be verified on map/satellite view before confirming.");
      reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
    } else if (typeMissing && miningBelt && persistenceDays >= 3 && frp >= 2) {
      key = "persistent_unclassified";
      score = 48 + (firmsConf === "high" ? 3 : firmsConf === "nominal" ? 2 : 0) + Math.min(4, persistenceDays - 2);
      reasons.push("Location is in a central/eastern India belt where mining/industrial activity exists, but this coordinate box also includes farmland and villages (real coordinate based check).");
      reasons.push(`Detected on ${persistenceDays} different UTC days at the same location, which suggests a repeating/persistent heat source.`);
      reasons.push(`FRP ${frp.toFixed(1)} MW, ${isNight ? "night" : "day"} detection, FIRMS confidence ${d.confidence || "unknown"}.`);
      reasons.push("The signal is not strong enough to confirm mining/industrial heat from satellite evidence alone; it could also be repeated agricultural burning or another local source.");
      reasons.push("FIRMS source type is missing. Verify on map/satellite view and use AI analysis for a context-aware second opinion.");
      reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
    } else if (typeMissing && persistenceDays >= 3 && frp >= 2 && isNight && isGujaratOilBelt(d.latitude, d.longitude)) {
      key = "gas_flare";
      score = 56 + (firmsConf === "high" ? 3 : 0) + Math.min(4, persistenceDays - 2);
      reasons.push("Location is in a western India belt where oil/gas/industrial activity is common (real coordinate based check).");
      reasons.push(`Detected on ${persistenceDays} different days at the same location, which suggests a fixed repeating source.`);
      reasons.push(`Night detection with FRP ${frp.toFixed(1)} MW is consistent with a possible gas flare or persistent industrial heat source.`);
      reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}.`);
      reasons.push("FIRMS source type is not in this feed; verify with satellite/map context before confirming a flare.");
      reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
    } else if (typeMissing && persistenceDays >= 3 && frp >= 3 && isGujaratOilBelt(d.latitude, d.longitude)) {
      key = "industrial_persistent";
      score = 54 + (firmsConf === "high" ? 3 : 0) + Math.min(4, persistenceDays - 2);
      reasons.push("Location is in a western India oil/gas/industrial belt (real coordinate based check).");
      reasons.push(`Detected on ${persistenceDays} different UTC days at the same location, which suggests a fixed repeating source.`);
      reasons.push(`FRP ${frp.toFixed(1)} MW, ${isNight ? "night" : "day"} detection, FIRMS confidence ${d.confidence || "unknown"}.`);
      reasons.push("FIRMS source type is missing; this may be an industrial heat source or flare, but it needs map/satellite verification.");
      reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
    } else if (ne && frp < 60) {
      key = "vegetation_fire";
      score = (vegBase ? 58 : 48) + (firmsConf === "high" ? 6 : firmsConf === "nominal" ? 3 : 0) + (persistenceDays >= 2 ? 4 : 0);
      reasons.push("Location is in the north east/hilly region where vegetation and forest fires are common in dry periods.");
      reasons.push(`${isNight ? "Night" : "Day"} detection with FRP ${frp.toFixed(1)} MW and brightness ${bright.toFixed(1)} K.`);
      reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}.`);
      if (persistenceDays >= 2) {
        reasons.push(`Detected on ${persistenceDays} days near this location, suggesting a continuing fire.`);
      }
    } else if (frp >= 80) {
      key = "vegetation_fire";
      score = (vegBase ? 64 : 56) + (firmsConf === "high" ? 5 : 0) + (persistenceDays >= 2 ? 4 : 0);
      reasons.push(`Very high FRP (${frp.toFixed(1)} MW) indicates an intense active fire.`);
      reasons.push("Without nearby industrial map evidence, this is more consistent with an active vegetation or wildfire event.");
      reasons.push(`Brightness ${bright.toFixed(1)} K, FIRMS confidence ${d.confidence || "unknown"}, ${isNight ? "night" : "day"} detection.`);
      if (persistenceDays >= 2) {
        reasons.push(`Detected on ${persistenceDays} days near this location.`);
      }
    } else if (persistenceDays >= 2 && (frp >= 3 || typeMissing)) {
      // Repeating source in a short window
      const repeatedIndustrialLike =
        typeMissing &&
        (persistenceDays >= 4 || isNight || miningBelt || isGujaratOilBelt(d.latitude, d.longitude) || frp < 2);

      if (typeMissing && repeatedIndustrialLike) {
        if (persistenceDays >= 3) {
          key = "persistent_unclassified";
          score = 50 + (firmsConf === "high" ? 4 : firmsConf === "nominal" ? 2 : 0) + Math.min(10, persistenceDays);
          reasons.push(`Detected on ${persistenceDays} different UTC days at the same location, which indicates a repeating/persistent heat source.`);
          reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K, ${isNight ? "night" : "day"} detection.`);
          reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}.`);
          if (miningBelt) reasons.push("Location is in a mining/industrial belt; source could be mining, industrial, kiln, or another fixed heat source.");
          else if (isGujaratOilBelt(d.latitude, d.longitude)) reasons.push("Location is in a western India oil/gas/industrial belt; source could be industrial heat, flare, or another fixed source.");
          else reasons.push("The source could be vegetation fire, agricultural burning, industrial heat, waste burning, or another local persistent source.");
          reasons.push("FIRMS source type is missing, so the exact source type is not confirmed. Verify on map/satellite view.");
          reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
        } else {
          key = "unknown";
          score = 44 + (firmsConf === "high" ? 4 : firmsConf === "nominal" ? 2 : 0) + Math.min(6, persistenceDays);
          reasons.push(`Detected on ${persistenceDays} different UTC days at the same location, so this source is worth watching.`);
          reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K, ${isNight ? "night" : "day"} detection.`);
          reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}.`);
          reasons.push("The feed record does not include a FIRMS source type, so the source could be vegetation fire, agricultural burning, or a local persistent heat source.");
          reasons.push("Use nearby map context and satellite view to verify before treating this as a confirmed source type.");
        }
      } else if (typeMissing) {
        // Short-lived (2-3 day) daytime repeating fire with no industrial-belt/night signal:
        // possible vegetation/biomass fire, but type is unconfirmed.
        key = "vegetation_fire";
        score = 40 + (firmsConf === "high" ? 4 : 2) + (frp >= 5 ? 2 : 0) + (isDay ? 1 : 0);
        score = Math.min(score, 46);
        reasons.push(`Detected on ${persistenceDays} different UTC days at the same location, which suggests a short repeating fire.`);
        reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K, ${isNight ? "night" : "day"} detection.`);
        reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}.`);
        reasons.push("FIRMS source type is missing; short-lived repeating daytime heat is more consistent with vegetation/biomass burning than a fixed industrial source, but it is not confirmed.");
        reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
      } else {
        key = "vegetation_fire";
        score = 54 + (firmsConf === "high" ? 4 : firmsConf === "nominal" ? 2 : 0) + Math.min(6, persistenceDays);
        reasons.push(`Detected on ${persistenceDays} different UTC days at the same location, so this source is worth watching.`);
        reasons.push(`FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K, ${isNight ? "night" : "day"} detection.`);
        reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}.`);
        reasons.push("Short persistence window; could be an active fire that continued across the day boundary.");
      }
    } else if (frp >= 15 && isNight) {
      key = "unknown";
      score = 42 + (firmsConf === "high" ? 6 : firmsConf === "nominal" ? 3 : 0) + (frp >= 30 ? 4 : 0);
      reasons.push(`Night detection with moderate/high FRP (${frp.toFixed(1)} MW) can indicate an active fire or an industrial heat source.`);
      reasons.push(`Brightness ${bright.toFixed(1)} K, FIRMS confidence ${d.confidence || "unknown"}.`);
      reasons.push("Use nearby map context and satellite view to help separate vegetation fire from an industrial or other persistent heat source.");
    } else {
      // Generic fallback
      if (typeMissing) {
        // Missing FIRMS type: require stronger vegetation-specific evidence before
        // labeling as vegetation fire; otherwise mark as needs review.
        const inIndustrialBelt = miningBelt || isGujaratOilBelt(d.latitude, d.longitude);
        const hasVegetationEvidence =
          (firmsConf === "nominal" || firmsConf === "high") &&
          frp >= 1.0 &&
          frp < 80 &&
          persistenceDays <= 2 &&
          (isDay || frp >= 10) &&
          (!inIndustrialBelt || (isDay && persistenceDays <= 1 && frp < 40));

        const hasStrongVegetationRegion =
          isIndoGangeticPlain(d.latitude, d.longitude) ||
          isPunjabHaryanaAdjacent(d.latitude, d.longitude) ||
          nw ||
          isHimalayanFoothills(d.latitude, d.longitude) ||
          ne ||
          isWesternIndia(d.latitude, d.longitude);

        if (hasVegetationEvidence && (hasStrongVegetationRegion || (isDay && frp >= 3))) {
          key = "vegetation_fire";
          score = 38 + (firmsConf === "high" ? 4 : 2) + (frp >= 5 ? 2 : 0) + (frp >= 15 ? 1 : 0) + (isDay ? 1 : 0);
          score = Math.min(score, 44); // type-missing vegetation guess stays conservative ("Possible", not "Likely")
          reasons.push(`Heat signature recorded (FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K).`);
          reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}, ${isDay ? "day" : "night"} detection, ${season}.`);
          if (persistenceDays <= 1) {
            reasons.push("Short lived detection (1 day in this window), which is more consistent with open burning/fire than a fixed industrial source.");
          } else {
            reasons.push(`Detected on ${persistenceDays} days near this location; could be a short-lived fire or repeated local burning.`);
          }
          if (nw || isPunjabHaryanaAdjacent(d.latitude, d.longitude) || isIndoGangeticPlain(d.latitude, d.longitude)) {
            reasons.push("Location is in or near the Indo-Gangetic/plain crop-burning belt, which supports a vegetation/crop-burning possibility (not confirmed).");
          } else if (isHimalayanFoothills(d.latitude, d.longitude)) {
            reasons.push("Location is near Himalayan foothills where forest or scrub fires can occur.");
          } else if (ne) {
            reasons.push("Location is in the north east/hilly region where vegetation and forest fires are common.");
          } else {
            reasons.push("Location and signal are more consistent with vegetation/biomass burning than a confirmed industrial source, but the type is not confirmed.");
          }
          if (inIndustrialBelt) {
            reasons.push("This point is also inside a broader mining/industrial belt; if it repeats on later days, treat it as higher priority for industrial verification.");
          }
          reasons.push("FIRMS source type is missing, so this is marked as possible vegetation fire and should be verified on map/satellite view.");
          reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
        } else {
          key = "unknown";
          score = Math.max(evidence, 40);
          reasons.push(`Heat signature recorded (FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K).`);
          reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}, ${isNight ? "night" : "day"} detection, ${season}.`);

          if (persistenceDays >= 2) {
            reasons.push(`Detected on ${persistenceDays} days near this location, which suggests a repeating source, but the source type is still unclear.`);
          } else {
            reasons.push("Short lived detection (1 day in this window).");
          }

          if (nw || isPunjabHaryanaAdjacent(d.latitude, d.longitude) || isIndoGangeticPlain(d.latitude, d.longitude)) {
            reasons.push("Location is in or near the Indo-Gangetic plain; agricultural burning, vegetation fire, or local industrial heat are possible.");
          } else if (miningBelt) {
            reasons.push("Location is in a central/eastern India belt with mining and industrial activity; local context should be checked.");
          } else if (isWesternIndia(d.latitude, d.longitude)) {
            reasons.push("Location is in western India; source could be vegetation, agricultural, or local industrial activity.");
          } else if (isHimalayanFoothills(d.latitude, d.longitude)) {
            reasons.push("Location is near Himalayan foothills where forest/scrub fires or other local heat sources are possible.");
          } else if (ne) {
            reasons.push("Location is in the north east/hilly region where vegetation and forest fires are common, but the source type is not confirmed.");
          } else {
            reasons.push("The thermal signal is real, but the source type is uncertain from the satellite signal alone.");
          }

          reasons.push("FIRMS source type is missing, so this is marked for review instead of guessing a vegetation fire.");
          reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
        }
      } else {
        key = "vegetation_fire";
        score = 55 + (firmsConf === "high" ? 6 : firmsConf === "nominal" ? 2 : 0) + (frp >= 10 ? 3 : 0);
        reasons.push(`Heat signature recorded (FRP ${frp.toFixed(1)} MW, brightness ${bright.toFixed(1)} K).`);
        reasons.push(`FIRMS confidence: ${d.confidence || "unknown"}, ${isNight ? "night" : "day"} detection.`);
        if (persistenceDays >= 2) {
          reasons.push(`Detected on ${persistenceDays} days near this location.`);
          score += 3;
        } else {
          reasons.push("Short lived detection pattern.");
        }
        reasons.push("Nearby OpenStreetMap context can help a human verify this classification.");
      }
    }
  }

  // Pixel-quality / sensor context (real FIRMS fields when available)
  const scan = typeof d.scan === "number" ? d.scan : 0;
  const track = typeof d.track === "number" ? d.track : 0;
  const brightTi5 = typeof d.bright_ti5 === "number" ? d.bright_ti5 : 0;
  if (scan > 0 && track > 0 && (scan > 0.6 || track > 0.6)) {
    reasons.push(`Pixel geometry: scan ${scan.toFixed(2)}, track ${track.toFixed(2)} (larger edge-of-scan pixel can add geolocation uncertainty).`);
    if (scan > 0.75 || track > 0.75) score -= 2;
  }
  if (bright > 0 && brightTi5 > 0) {
    const delta = bright - brightTi5;
    if (delta >= 20) {
      reasons.push(`Thermal contrast: TI4-TI5 delta ${delta.toFixed(1)} K supports an active heat source.`);
      score += 1;
    } else if (delta > 0 && delta < 8 && frp < 5) {
      reasons.push(`Thermal contrast is weak (TI4-TI5 ${delta.toFixed(1)} K), so the signal may be weaker/noisier.`);
      score -= 2;
    }
  }

  // Clamp and build
  score = Math.max(25, Math.min(98, Math.round(score)));
  const typeMissing = firmsType !== 0 && firmsType !== 1 && firmsType !== 2 && firmsType !== 3;
  // Missing-type records should not look fully certain; cap confidence.
  if (typeMissing && key !== "volcanic" && key !== "offshore") {
    score = Math.min(score, 68);
  }
  const meta = CATEGORY_META[key];
  const landContextHint = landContextHintFor(key);
  const conf = confidenceFromScore(score);

  // Soften label when evidence is weak or source type is missing.
  let label = meta.label;
  if ((conf === "low" || typeMissing) && key !== "unknown" && key !== "volcanic" && key !== "offshore") {
    label = label.replace(/^Likely /, "Possible ");
  }
  if (conf === "low" && key === "unknown") {
    label = "Thermal anomaly (needs review)";
  }
  if (key === "offshore" && score < 85) {
    label = "Possible water-related thermal source (needs review)";
  }

  return {
    key,
    label,
    shortLabel: meta.shortLabel,
    confidence: conf,
    score,
    reasons,
    persistenceDays,
    season,
    landContextHint,
  };
}


function landContextHintFor(key: Classification["key"]): string {
  switch (key) {
    case "crop_burning":
      return "Check for farmland/cropland nearby.";
    case "vegetation_fire":
      return "Check for forest, scrub, or grassland nearby.";
    case "industrial_persistent":
      return "Check for factories, industrial areas, or power plants nearby.";
    case "gas_flare":
      return "Check for refineries, oil/gas facilities, or industrial plants nearby.";
    case "mining_heat":
      return "Check for mines, quarries, or coal fields nearby.";
    case "volcanic":
      return "Volcanic source reported by FIRMS.";
    case "offshore":
      return "Offshore source reported by FIRMS.";
    case "persistent_unclassified":
      return "Check nearby map context to identify whether this repeating source is industrial, mining, waste burning, or another fixed source.";
    default:
      return "Use map context to verify the source.";
  }
}


export function computePersistenceMap(detections: FireDetection[]): Map<string, number> {
  const byCell = new Map<string, Set<string>>();
  for (const d of detections) {
    const key = gridKey(d.latitude, d.longitude, 2); // ~1km grid
    if (!byCell.has(key)) byCell.set(key, new Set());
    byCell.get(key)!.add(d.acq_date);
  }
  const out = new Map<string, number>();
  byCell.forEach((dates, key) => {
    out.set(key, dates.size);
  });
  return out;
}

export function enrichDetections(detections: FireDetection[]): EnrichedDetection[] {
  const persistence = computePersistenceMap(detections);
  return detections.map((d) => {
    const pKey = gridKey(d.latitude, d.longitude, 2);
    const persistenceDays = persistence.get(pKey) || 1;
    return {
      ...d,
      classification: classifyDetection(d, persistenceDays),
    };
  });
}

export function summarizeByCategory(detections: EnrichedDetection[]) {
  const counts: Record<string, number> = {};
  for (const d of detections) {
    counts[d.classification.key] = (counts[d.classification.key] || 0) + 1;
  }
  return counts;
}

export function topPersistent(detections: EnrichedDetection[], limit = 12): EnrichedDetection[] {
  const seen = new Set<string>();
  const sorted = [...detections].sort((a, b) => {
    if (b.classification.persistenceDays !== a.classification.persistenceDays) {
      return b.classification.persistenceDays - a.classification.persistenceDays;
    }
    return b.frp - a.frp;
  });
  const out: EnrichedDetection[] = [];
  for (const d of sorted) {
    const key = gridKey(d.latitude, d.longitude, 2);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
    if (out.length >= limit) break;
  }
  return out;
}
