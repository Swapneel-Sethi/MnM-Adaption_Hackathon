"use client";

import { useEffect, useMemo } from "react";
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
    const bounds = detections.map((d) => [d.latitude, d.longitude] as [number, number]);
    if (bounds.length === 1) {
      map.setView(bounds[0], 8);
      return;
    }
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: 7 });
  }, [detections, map]);
  return null;
}

function FlyToSelected({ selected }: { selected: EnrichedDetection | null }) {
  const map = useMap();
  useEffect(() => {
    if (!selected) return;
    map.flyTo([selected.latitude, selected.longitude], Math.max(map.getZoom(), 8), {
      duration: 0.8,
    });
  }, [selected, map]);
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

  // Limit markers rendered for performance
  const visible = useMemo(() => detections.slice(0, 1200), [detections]);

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
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          className="map-tiles-dark"
        />
        <SizeFixer />
        <FitBounds detections={visible} />
        <FlyToSelected selected={selected} />
        {visible.map((d) => {
          const meta = CATEGORY_META[d.classification.key];
          const isSelected = d.id === selectedId;
          const radius = isSelected ? 8 : Math.max(4, Math.min(9, 3 + d.frp / 15));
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
