"use client";

import { useRef, useState } from "react";
import { Crosshair, Minus, Plus, MapPin, Loader2 } from "lucide-react";

const TILE_SIZE = 256;

function latLngToWorld(lat: number, lng: number, zoom: number) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldToLatLng(x: number, y: number, zoom: number) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return {
    lat: Math.max(-85, Math.min(85, lat)),
    lng: Math.max(-180, Math.min(180, lng)),
  };
}

/**
 * Zero-dependency interactive OpenStreetMap slippy-map pin picker.
 * Works on desktop mouse & mobile touch via Pointer Events.
 */
export default function LocationPickerMap({
  lat,
  lng,
  accuracyMeters,
  busy,
  onConfirmPin,
  onRetryGps,
}: {
  lat: number;
  lng: number;
  accuracyMeters?: number;
  busy?: boolean;
  onConfirmPin: (coords: { lat: number; lng: number }) => void;
  onRetryGps?: () => void;
}) {
  const [zoom, setZoom] = useState(18);
  const [center, setCenter] = useState({ lat, lng });
  const [dragDelta, setDragDelta] = useState({ x: 0, y: 0 });
  const draggingRef = useRef<{ startX: number; startY: number } | null>(null);

  const width = 460;
  const height = 220;

  const worldCenter = latLngToWorld(center.lat, center.lng, zoom);
  const displayWorldX = worldCenter.x - dragDelta.x;
  const displayWorldY = worldCenter.y - dragDelta.y;
  const displayLatLng = worldToLatLng(displayWorldX, displayWorldY, zoom);

  // Build visible tile grid (covering viewport with 1-tile padding)
  const minTileX = Math.floor((displayWorldX - width / 2) / TILE_SIZE);
  const maxTileX = Math.floor((displayWorldX + width / 2) / TILE_SIZE);
  const minTileY = Math.floor((displayWorldY - height / 2) / TILE_SIZE);
  const maxTileY = Math.floor((displayWorldY + height / 2) / TILE_SIZE);
  const maxIndex = Math.pow(2, zoom);

  const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
  for (let tx = minTileX; tx <= maxTileX; tx++) {
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      if (ty < 0 || ty >= maxIndex) continue;
      const wrappedX = ((tx % maxIndex) + maxIndex) % maxIndex;
      tiles.push({
        key: `${zoom}-${tx}-${ty}`,
        url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
        left: tx * TILE_SIZE - displayWorldX + width / 2,
        top: ty * TILE_SIZE - displayWorldY + height / 2,
      });
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = { startX: e.clientX, startY: e.clientY };
    setDragDelta({ x: 0, y: 0 });
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    setDragDelta({
      x: e.clientX - draggingRef.current.startX,
      y: e.clientY - draggingRef.current.startY,
    });
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    const dx = e.clientX - draggingRef.current.startX;
    const dy = e.clientY - draggingRef.current.startY;
    draggingRef.current = null;
    const nextWorld = latLngToWorld(center.lat, center.lng, zoom);
    const nextCoords = worldToLatLng(nextWorld.x - dx, nextWorld.y - dy, zoom);
    setCenter(nextCoords);
    setDragDelta({ x: 0, y: 0 });
  }

  const movedFromInitial =
    Math.abs(displayLatLng.lat - lat) > 0.00003 || Math.abs(displayLatLng.lng - lng) > 0.00003;

  return (
    <div className="rounded-2xl border border-gold-300 bg-white overflow-hidden shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-cream-50 border-b border-cream-200 text-[11px] text-charcoal-700">
        <span className="font-semibold">Drag map to place pin on your exact building</span>
        <span className="font-mono text-[10px] opacity-80">
          {displayLatLng.lat.toFixed(5)}, {displayLatLng.lng.toFixed(5)}
          {accuracyMeters ? ` · ±${accuracyMeters}m` : ""}
        </span>
      </div>

      <div
        className="relative w-full overflow-hidden select-none touch-none cursor-grab active:cursor-grabbing bg-charcoal-100"
        style={{ height }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* Centering wrapper so tile coordinates align cleanly across any container width */}
        <div
          className="absolute left-1/2 top-0 h-full pointer-events-none"
          style={{ width, marginLeft: -width / 2 }}
        >
          {tiles.map((t) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              className="absolute w-64 h-64 max-w-none select-none"
              style={{ left: t.left, top: t.top }}
            />
          ))}
        </div>

        {/* Fixed Center Pin */}
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full drop-shadow-md">
          <div className="w-8 h-8 rounded-full bg-burgundy-700 border-2 border-white flex items-center justify-center text-white">
            <MapPin className="w-4 h-4" />
          </div>
          <div className="w-1.5 h-1.5 rounded-full bg-charcoal-900/50 mx-auto mt-0.5" />
        </div>

        {/* Map Controls */}
        <div className="absolute right-2.5 top-2.5 flex flex-col gap-1 z-10">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setZoom((z) => Math.min(19, z + 1)); }}
            className="w-7 h-7 rounded-lg bg-white border border-charcoal-200 flex items-center justify-center text-charcoal-800 shadow-sm hover:bg-cream-50"
            aria-label="Zoom in"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setZoom((z) => Math.max(14, z - 1)); }}
            className="w-7 h-7 rounded-lg bg-white border border-charcoal-200 flex items-center justify-center text-charcoal-800 shadow-sm hover:bg-cream-50"
            aria-label="Zoom out"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setCenter({ lat, lng }); setZoom(18); }}
            className="w-7 h-7 rounded-lg bg-white border border-charcoal-200 flex items-center justify-center text-charcoal-800 shadow-sm hover:bg-cream-50"
            aria-label="Recenter"
            title="Recenter to GPS"
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="absolute bottom-1 left-2 text-[9px] bg-white/85 px-1.5 py-0.5 rounded text-charcoal-600 pointer-events-none">
          © OpenStreetMap
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-cream-50 border-t border-cream-200">
        {onRetryGps ? (
          <button
            type="button"
            onClick={onRetryGps}
            disabled={busy}
            className="text-xs font-semibold text-gold-800 hover:underline disabled:opacity-50"
          >
            Retry GPS
          </button>
        ) : <span />}
        <button
          type="button"
          disabled={busy}
          onClick={() => onConfirmPin(displayLatLng)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gold-600 hover:bg-gold-700 text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
          {movedFromInitial ? "Update Address from Pin" : "Re-check Address Here"}
        </button>
      </div>
    </div>
  );
}
