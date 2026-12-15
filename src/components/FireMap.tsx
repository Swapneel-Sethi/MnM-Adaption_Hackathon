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
import "leaflet/dist/leaflet.css";

type Props = {
  detections: EnrichedDetection[];
  selectedId: string | null;
  onSelect: (d: EnrichedDetection) => void;
};

function FitBounds({ detections }: { detections: EnrichedDetection[] }) {
  const map = useMap();
  useEffect(() => {
    if (!detections.length) return;
    const lats = detections.map((d) => d.latitude);
    const lons = detections.map((d) => d.longitude);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const span = Math.max(maxLat - minLat, maxLon - minLon);
    // Tight clusters (same facility/area) need more zoom so points don't look like one dot.
    const maxZoom = span < 0.05 ? 14 : span < 0.2 ? 12 : span < 1 ? 10 : span < 5 ? 8 : 6;

    if (detections.length === 1 || span < 0.0005) {
      map.setView([detections[0].latitude, detections[0].longitude], Math.max(10, maxZoom));
      return;
    }
    map.fitBounds(
      [
        [minLat, minLon],
        [maxLat, maxLon],
      ],
      { padding: [30, 30], maxZoom }
    );
  }, [detections, map]);
  return null;
}

function FlyToSelected({
  selected,
  detections,
}: {
  selected: EnrichedDetection | null;
  detections: EnrichedDetection[];
}) {
  const map = useMap();
  const lastDetectionsRef = useRef<EnrichedDetection[] | null>(null);
  const lastIdRef = useRef<string | null>(null);

  useEffect(() => {
    const detectionsChanged = lastDetectionsRef.current !== detections;
    lastDetectionsRef.current = detections;

    if (!selected) {
      lastIdRef.current = null;
      return;
    }

    const idChanged = lastIdRef.current !== selected.id;
    lastIdRef.current = selected.id;

    // If detections changed (filter/data refresh), let FitBounds handle the view.
    // Only fly/pan when the user explicitly selects a different point.
    if (detectionsChanged) return;
    if (!idChanged) return;

    const currentZoom = map.getZoom();
    if (currentZoom < 7) {
      map.flyTo([selected.latitude, selected.longitude], 9, { duration: 0.6 });
    } else {
      map.panTo([selected.latitude, selected.longitude], { animate: true, duration: 0.4 });
    }
  }, [selected?.id, selected, detections, map]);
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
  const selected = useMemo(
    () => detections.find((d) => d.id === selectedId) || null,
    [detections, selectedId]
  );

  // Render all detections (canvas renderer handles this well)
  const visible = detections;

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
        <FitBounds detections={visible} />
        <FlyToSelected selected={selected} detections={visible} />
        {visible.map((d) => {
          const meta = CATEGORY_META[d.classification.key];
          const isSelected = d.id === selectedId;
          const base = visible.length <= 50 ? 5 : 4;
          const radius = isSelected ? 9 : Math.max(base, Math.min(10, base - 1 + d.frp / 15));
          return (
            <CircleMarker
              key={d.id}
              center={[d.latitude, d.longitude]}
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
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
