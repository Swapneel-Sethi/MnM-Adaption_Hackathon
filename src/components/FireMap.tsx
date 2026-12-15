"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  useMap,
} from "react-leaflet";
import type { EnrichedDetection } from "@/lib/types";
import { CATEGORY_META } from "@/lib/constants";
import { gridKey } from "@/lib/geo";
import "leaflet/dist/leaflet.css";

type Props = {
  detections: EnrichedDetection[];
  selectedId: string | null;
  onSelect: (d: EnrichedDetection) => void;
};

type LocationGroup = {
  key: string;
  representative: EnrichedDetection;
  records: EnrichedDetection[];
  count: number;
  lat: number;
  lon: number;
};

function groupByLocation(detections: EnrichedDetection[]): LocationGroup[] {
  const map = new Map<string, LocationGroup>();
  for (const d of detections) {
    const k = gridKey(d.latitude, d.longitude, 2);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, {
        key: k,
        representative: d,
        records: [d],
        count: 1,
        lat: d.latitude,
        lon: d.longitude,
      });
      continue;
    }
    existing.records.push(d);
    existing.count += 1;
    // Representative: highest persistence, then latest time, then highest FRP
    const r = existing.representative;
    const dTime = `${d.acq_date} ${d.acq_time}`;
    const rTime = `${r.acq_date} ${r.acq_time}`;
    const better =
      d.classification.persistenceDays > r.classification.persistenceDays ||
      (d.classification.persistenceDays === r.classification.persistenceDays && dTime > rTime) ||
      (d.classification.persistenceDays === r.classification.persistenceDays && dTime === rTime && d.frp > r.frp);
    if (better) {
      existing.representative = d;
      existing.lat = d.latitude;
      existing.lon = d.longitude;
    }
  }
  return Array.from(map.values());
}

function FitBounds({ points }: { points: LocationGroup[] }) {
  const map = useMap();
  useEffect(() => {
    if (!points.length) return;
    const lats = points.map((d) => d.lat);
    const lons = points.map((d) => d.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const span = Math.max(maxLat - minLat, maxLon - minLon);
    // Tight clusters (same facility/area) need more zoom so points don't look like one dot.
    const maxZoom = span < 0.05 ? 14 : span < 0.2 ? 12 : span < 1 ? 10 : span < 5 ? 8 : 6;

    if (points.length === 1 || span < 0.0005) {
      map.setView([points[0].lat, points[0].lon], Math.max(10, maxZoom));
      return;
    }
    map.fitBounds(
      [
        [minLat, minLon],
        [maxLat, maxLon],
      ],
      { padding: [30, 30], maxZoom }
    );
  }, [points, map]);
  return null;
}

function FlyToSelected({
  selectedGroup,
  points,
}: {
  selectedGroup: LocationGroup | null;
  points: LocationGroup[];
}) {
  const map = useMap();
  const lastPointsRef = useRef<LocationGroup[] | null>(null);
  const lastIdRef = useRef<string | null>(null);

  useEffect(() => {
    const pointsChanged = lastPointsRef.current !== points;
    lastPointsRef.current = points;

    if (!selectedGroup) {
      lastIdRef.current = null;
      return;
    }

    const idChanged = lastIdRef.current !== selectedGroup.key;
    lastIdRef.current = selectedGroup.key;

    // If detections changed (filter/data refresh), let FitBounds handle the view.
    // Only fly/pan when the user explicitly selects a different point.
    if (pointsChanged) return;
    if (!idChanged) return;

    const currentZoom = map.getZoom();
    if (currentZoom < 7) {
      map.flyTo([selectedGroup.lat, selectedGroup.lon], 9, { duration: 0.6 });
    } else {
      map.panTo([selectedGroup.lat, selectedGroup.lon], { animate: true, duration: 0.4 });
    }
  }, [selectedGroup?.key, selectedGroup, points, map]);
  return null;
}

function SizeFixer() {
  const map = useMap();
  useEffect(() => {
    const fix = () => map.invalidateSize();
    fix();
    // Run a few times to catch layout settling
    const t1 = setTimeout(fix, 0);
    const t2 = setTimeout(fix, 200);
    const t3 = setTimeout(fix, 600);
    const t4 = setTimeout(fix, 1500);
    window.addEventListener("resize", fix);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
      window.removeEventListener("resize", fix);
    };
  }, [map]);
  return null;
}

export default function FireMap({ detections, selectedId, onSelect }: Props) {
  const groups = useMemo(() => groupByLocation(detections), [detections]);

  const selectedGroup = useMemo(() => {
    if (!selectedId) return null;
    // selectedId is a detection id; find the group containing it
    for (const g of groups) {
      if (g.representative.id === selectedId) return g;
      if (g.records.some((r) => r.id === selectedId)) return g;
    }
    // fallback: no match in current filtered view
    return null;
  }, [groups, selectedId]);

  return (
    <div className="map-wrap">
      <MapContainer
        center={[22.5, 79.0]}
        zoom={5}
        scrollWheelZoom={true}
        style={{ width: "100%", height: "620px" }}
        preferCanvas={true}
      >
        <TileLayer
          attribution='Tiles &copy; Esri, OpenStreetMap contributors'
          url="https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
        />
        <SizeFixer />
        <FitBounds points={groups} />
        <FlyToSelected selectedGroup={selectedGroup} points={groups} />
        {groups.map((g) => {
          const d = g.representative;
          const meta = CATEGORY_META[d.classification.key];
          const isSelected = selectedGroup?.key === g.key;
          const base = groups.length <= 50 ? 5 : 4;
          const radius = isSelected ? 9 : Math.max(base, Math.min(10, base - 1 + d.frp / 15));
          return (
            <CircleMarker
              key={g.key}
              center={[g.lat, g.lon]}
              radius={radius}
              pathOptions={{
                color: isSelected ? "#FFFFFF" : meta.color,
                weight: isSelected ? 2 : 1,
                fillColor: meta.color,
                fillOpacity: isSelected ? 0.95 : 0.72,
              }}
              eventHandlers={{
                click: () => onSelect(d),
              }}
            >
              <Popup>
                <div style={{ minWidth: 180 }}>
                  <div style={{ fontSize: 10, letterSpacing: "0.05em", textTransform: "uppercase", color: "#767676", marginBottom: 6 }}>
                    {d.classification.shortLabel}
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 500, color: "#1E1F2B", marginBottom: 6, lineHeight: 1.3 }}>
                    {d.classification.label}
                  </div>
                  <div style={{ fontSize: 12, color: "#444" }}>
                    FRP: {d.frp.toFixed(1)} MW | {d.daynight === "N" ? "Night" : "Day"}
                  </div>
                  <div style={{ fontSize: 12, color: "#444" }}>
                    {d.acq_date} {d.acq_time.slice(0, 2)}:{d.acq_time.slice(2, 4)} UTC
                  </div>
                  {g.count > 1 && (
                    <div style={{ fontSize: 11, color: "#666", marginTop: 6 }}>
                      {g.count} detection records at this location
                    </div>
                  )}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
