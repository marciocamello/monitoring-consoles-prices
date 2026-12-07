import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { branchLabels, distanceText, type Branch, type Coordinates, type Product } from "./data.js";

export interface BranchOffer { branch: Branch; item: Product; product: string; km: number | null }
export interface MapFocus { storeId?: string; branchId?: string; products?: string[]; allDistances?: boolean }
const rank = { AVAILABLE: 0, LOW: 1, DISPLAY: 2, NONE: 3, UNKNOWN: 4 };

function addBaseMap(map: L.Map) {
  map.attributionControl.setPrefix(false);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
}

export function LocationPicker({ location, confirm }: {
  location: Coordinates | null; confirm: (coordinates: Coordinates) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [point, setPoint] = useState(location);
  useEffect(() => {
    if (!surface.current) return;
    const map = L.map(surface.current, { scrollWheelZoom: false, maxZoom: 19 })
      .setView(location ?? [39.6, -8.1], location ? 11 : 6);
    addBaseMap(map);
    let marker: L.CircleMarker | undefined;
    function mark(position: Coordinates) {
      if (marker) marker.setLatLng(position);
      else marker = L.circleMarker(position, { radius: 8, color: "#193482", fillColor: "#6382ff", fillOpacity: 1,
        interactive: false }).addTo(map);
    }
    if (location) mark(location);
    map.on("click", event => {
      const position: Coordinates = [event.latlng.lat, event.latlng.wrap().lng];
      mark(position);
      setPoint(position);
    });
    return () => { map.remove(); };
  }, [location]);

  return <div className="mb-3">
    <p className="muted mb-2">Toca num ponto no mapa para definir o centro da pesquisa.</p>
    <div ref={surface} className="location-map" role="region" aria-label="Mapa para escolher a localização" />
    <div className="map-toolbar mt-2">
      <button disabled={!point} onClick={() => { if (point) confirm(point); }}>Usar este ponto</button>
      {point && <span className="muted" role="status">{point[0].toFixed(4)}, {point[1].toFixed(4)}</span>}
    </div>
  </div>;
}
export function osmLink(branch: Branch): string {
  const url = new URL("https://www.openstreetmap.org");
  if (branch.coordinates) {
    const [lat, lng] = branch.coordinates;
    url.hash = "map=16/" + lat + "/" + lng;
    url.search = new URLSearchParams({ mlat: String(lat), mlon: String(lng) }).toString();
  } else {
    url.pathname = "/search";
    url.searchParams.set("query", [branch.name, branch.address ?? branch.city, "Portugal"].filter(Boolean).join(", "));
  }
  return url.href;
}
export function StockMap({ offers, focus }: { offers: BranchOffer[]; focus: MapFocus | null }) {
  const surface = useRef<HTMLDivElement>(null);
  const entries = useRef(offers);
  const initialFocus = useRef(focus);
  useEffect(() => {
    const container = surface.current;
    if (!container) return;
    const groups = new Map<string, BranchOffer[]>();
    for (const offer of entries.current) {
      if (!offer.branch.coordinates) continue;
      const key = offer.item.storeId + ":" + offer.branch.id;
      groups.set(key, [...groups.get(key) ?? [], offer]);
    }
    if (!groups.size) return;
    const map = L.map(container, { scrollWheelZoom: false, maxZoom: 19 });
    addBaseMap(map);
    const pins = L.featureGroup().addTo(map);
    let focused: L.Marker | undefined;
    for (const group of groups.values()) {
      group.sort((a, b) => rank[a.branch.status] - rank[b.branch.status]);
      const first = group[0];
      if (!first?.branch.coordinates) continue;
      const { branch, item, km } = first;
      const coordinates = first.branch.coordinates;
      const popup = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = branch.name;
      popup.append(title);
      const details = document.createElement("p");
      details.textContent = [branch.address ?? branch.city, km === null ? null : distanceText.format(km) + " km em linha reta"].filter(Boolean).join(" · ");
      popup.append(details);
      const lines = document.createElement("ul");
      for (const offer of group) {
        const line = document.createElement("li");
        const link = document.createElement("a");
        link.href = offer.item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = offer.product;
        line.append(link, " · " + branchLabels[offer.branch.status]);
        lines.append(line);
      }
      popup.append(lines);
      const icon = L.divIcon({ className: "map-marker " + branch.status, iconSize: [24, 24], iconAnchor: [12, 12] });
      const marker = L.marker(coordinates, { icon, title: branch.name, alt: branch.name }).bindPopup(popup).addTo(pins);
      if (initialFocus.current?.storeId === item.storeId && initialFocus.current.branchId === branch.id) focused = marker;
    }
    map.invalidateSize();
    if (focused) map.setView(focused.getLatLng(), 15);
    else map.fitBounds(pins.getBounds(), { maxZoom: 13, padding: [28, 28] });
    focused?.openPopup();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delta = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const point = map.mouseEventToContainerPoint(event);
      delta += L.DomEvent.getWheelDelta(event);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (delta) map.setZoomAround(point, map.getZoom() + Math.sign(delta), { animate: false });
        delta = 0;
      }, 40);
    };
    const keydown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !["+", "=", "-"].includes(event.key)) return;
      event.preventDefault();
      map.setZoom(map.getZoom() + (event.key === "-" ? -1 : 1), { animate: false });
    };
    container.addEventListener("wheel", wheel, { passive: false });
    container.addEventListener("keydown", keydown);
    return () => {
      clearTimeout(timer);
      container.removeEventListener("wheel", wheel);
      container.removeEventListener("keydown", keydown);
      map.remove();
    };
  }, []);
  const count = new Set(offers.filter(offer => offer.branch.coordinates).map(offer => offer.item.storeId + ":" + offer.branch.id)).size;
  return <>
    <p className="mb-2 muted">{count ? count + " loja(s) · Ctrl + roda do rato para fazer zoom" : "Sem lojas com stock e coordenadas confirmadas para mostrar."}</p>
    {count > 0 && <div id="stock-map" ref={surface} aria-label="Mapa de lojas com stock físico" />}
    <ul className="map-legend" aria-label="Legenda">{(["AVAILABLE", "LOW", "DISPLAY"] as const).map(status =>
      <li key={status} className={status}>{branchLabels[status]}</li>)}</ul>
  </>;
}
