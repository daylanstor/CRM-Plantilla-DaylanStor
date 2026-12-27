"use client";
import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, LayerGroup } from "leaflet";
import { LIMA_CENTER, type MapPoint } from "@/lib/reparto-rules";

// Mapa de la Hoja de reparto (OpenStreetMap + Leaflet). Cada entrega es un punto con su número:
// verde = ubicación que mandó el cliente; naranja punteado = zona aproximada del distrito. Tocar un punto lleva a su tarjeta.
type Props = { points: (MapPoint & { label: string; done?: boolean })[]; mapKey?: string | null };

export default function RepartoMap({ points, mapKey }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const me = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    let alive = true;
    let observer: ResizeObserver | null = null;
    void import("leaflet").then((L) => {
      if (!alive || !box.current || map.current) return;
      map.current = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(LIMA_CENTER, 11);
      // Con MAPTILER_KEY: estilo "Streets" de MapTiler (parecido a Google Maps). Sin clave: OpenStreetMap.
      const tiles = mapKey
        ? L.tileLayer(`https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=${encodeURIComponent(mapKey)}`, { maxZoom: 20, attribution: '© <a href="https://www.maptiler.com/copyright/">MapTiler</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' })
        : L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" });
      tiles.addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current);
      me.current = L.layerGroup().addTo(map.current);
      // El mapa se arma antes de que la caja tenga su tamaño final: se le avisa cada vez que cambia para que no queden partes grises.
      const fit = () => map.current?.invalidateSize();
      observer = new ResizeObserver(fit); observer.observe(box.current);
      setTimeout(fit, 250);
      setReady(true);
    });
    return () => { alive = false; observer?.disconnect(); map.current?.remove(); map.current = null; };
  }, [mapKey]);

  useEffect(() => {
    if (!ready) return;
    void import("leaflet").then((L) => {
      if (!map.current || !layer.current) return;
      layer.current.clearLayers();
      for (const p of points) {
        const icon = L.divIcon({ className: "", html: `<span class="rp-pin ${p.exact ? "exact" : "zone"}${p.done ? " out" : ""}">${p.n}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
        L.marker([p.lat, p.lng], { icon, title: p.label, keyboard: true }).addTo(layer.current)
          .on("click", () => document.getElementById(`rp-${p.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
      }
      map.current.invalidateSize();
      if (points.length) map.current.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])).pad(0.25), { maxZoom: 15 });
    });
  }, [points, ready]);

  function locate() {
    if (!navigator.geolocation) { setNote("Este celular no permite ver tu ubicación."); return; }
    setLocating(true); setNote("");
    navigator.geolocation.getCurrentPosition((pos) => {
      setLocating(false);
      void import("leaflet").then((L) => {
        if (!map.current || !me.current) return;
        me.current.clearLayers();
        const here: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        L.circleMarker(here, { radius: 9, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }).addTo(me.current).bindTooltip("Estás aquí");
        map.current.fitBounds(L.latLngBounds([here, ...points.map((p) => [p.lat, p.lng] as [number, number])]).pad(0.2), { maxZoom: 15 });
      });
    }, () => { setLocating(false); setNote("No se pudo ver tu ubicación. Revisa que el permiso de ubicación esté activado."); }, { enableHighAccuracy: true, timeout: 15000 });
  }

  return <div className="rp-mapwrap">
    <div ref={box} className="rp-map" role="region" aria-label="Mapa de las entregas" />
    <div className="rp-legend"><span><i className="rp-pin exact">1</i> ubicación del cliente</span><span><i className="rp-pin zone">2</i> zona aproximada (sin ubicación)</span>
      <button type="button" className="sx-ghost" disabled={locating} onClick={locate}>{locating ? "Buscando…" : "📍 Dónde estoy"}</button></div>
    {note ? <small className="rp-hint">{note}</small> : null}
  </div>;
}
