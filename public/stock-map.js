const dialog = document.getElementById("stock-map-dialog");
const surface = document.getElementById("stock-map");
const summary = document.getElementById("stock-map-count");
const warning = document.getElementById("stock-map-warning");
const rank = { AVAILABLE: 0, LOW: 1, DISPLAY: 2 };
let map;
let pins;
let wheelTimer;
let wheelDelta = 0;
let wheelPoint;

export const branchKey = (storeId, branchId) => storeId + ":" + branchId;

export function isMappable(branch) {
  const point = branch.coordinates;
  return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
    && Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180 && (point[0] !== 0 || point[1] !== 0);
}

function node(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  return element;
}

export function osmLink(branch, text) {
  const url = new URL("https://www.openstreetmap.org");
  if (isMappable(branch)) {
    const [lat, lng] = branch.coordinates;
    url.search = new URLSearchParams({ mlat: lat, mlon: lng }).toString();
    url.hash = "map=16/" + lat + "/" + lng;
  } else {
    url.pathname = "/search";
    url.searchParams.set("query", [branch.name, branch.address || branch.city, "Portugal"].filter(Boolean).join(", "));
  }
  const link = node("a", text);
  link.href = url.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function popup(group) {
  const { branch } = group[0];
  const content = node("div");
  content.className = "map-popup";
  content.append(node("h3", branch.name));
  if (branch.address || branch.city) content.append(node("p", branch.address || branch.city));
  if (group[0].distance) content.append(node("p", group[0].distance + " em linha reta"));
  const list = node("ul");
  for (const entry of group) {
    const line = node("li");
    const product = node("a", entry.product);
    product.href = entry.productUrl;
    product.target = "_blank";
    product.rel = "noopener noreferrer";
    line.append(product, " · " + entry.statusLabel);
    if (entry.checkedAt) line.append(node("small", " · " + entry.checkedAt));
    list.append(line);
  }
  content.append(list, osmLink(branch, "Ver no OpenStreetMap"));
  return content;
}

function showWarning(message) {
  warning.textContent = message;
  warning.hidden = !message;
}

function initializeMap() {
  const L = window.L;
  map = L.map(surface, { scrollWheelZoom: false, zoomControl: false, maxZoom: 19 });
  map.attributionControl.setPrefix(false);
  L.control.zoom({ zoomInTitle: "Aproximar", zoomOutTitle: "Afastar" }).addTo(map);
  let hasLoaded = false;
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
    updateWhenIdle: true,
    keepBuffer: 1,
  })
    .on("tileerror", () => {
      if (!hasLoaded) showWarning("O fundo do mapa está indisponível. Os marcadores e os links das lojas continuam acessíveis.");
    })
    .on("tileload", () => {
      if (!hasLoaded) showWarning("");
      hasLoaded = true;
    })
    .addTo(map);
  pins = L.featureGroup().addTo(map);
}

function zoomBy(steps, point) {
  if (!map || !dialog.open) return;
  const current = map.getZoom();
  const target = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), current + steps));
  if (target === current) return;
  if (point) map.setZoomAround(point, target, { animate: false });
  else map.setZoom(target, { animate: false });
}

surface.addEventListener("wheel", event => {
  if (!event.ctrlKey || !map || !dialog.open) return;
  event.preventDefault();
  wheelDelta += window.L.DomEvent.getWheelDelta(event);
  wheelPoint = map.mouseEventToContainerPoint(event);
  if (wheelTimer !== undefined) return;
  wheelTimer = setTimeout(() => {
    wheelTimer = undefined;
    const steps = Math.sign(wheelDelta) * Math.min(2, Math.max(1, Math.floor(Math.abs(wheelDelta) / 100)));
    wheelDelta = 0;
    if (steps) zoomBy(steps, wheelPoint);
  }, 40);
}, { passive: false, capture: true });

surface.addEventListener("keydown", event => {
  if (!event.ctrlKey || !map || !dialog.open) return;
  const step = event.key === "+" || event.key === "=" ? 1 : event.key === "-" ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  zoomBy(step);
});

function render(visible, focusKey, radiusFilter) {
  const groups = new Map();
  for (const entry of visible) {
    const group = groups.get(entry.key) ?? [];
    group.push(entry);
    groups.set(entry.key, group);
  }
  surface.hidden = groups.size === 0 || !window.L;
  summary.textContent = groups.size + (groups.size === 1 ? " loja no mapa" : " lojas no mapa") +
    (radiusFilter === null ? "" : " · até " + radiusFilter + " km");
  if (surface.hidden) {
    showWarning(groups.size ? "Mapa indisponível. Usa os links OpenStreetMap nas fichas das lojas." :
      radiusFilter === null ? "Sem lojas com stock e coordenadas confirmadas para mostrar."
        : "Sem lojas com stock e coordenadas confirmadas dentro de " + radiusFilter + " km.");
    return;
  }
  if (!map) initializeMap();
  pins.clearLayers();
  let focused;
  for (const [key, group] of groups) {
    group.sort((a, b) => rank[a.branch.status] - rank[b.branch.status]);
    const { branch } = group[0];
    const label = branch.name + " · " + group[0].statusLabel;
    const icon = window.L.divIcon({ className: "map-marker " + branch.status, iconSize: [24, 24], iconAnchor: [12, 12] });
    const marker = window.L.marker(branch.coordinates, { icon, title: label, alt: label }).bindPopup(popup(group));
    marker.addTo(pins);
    if (key === focusKey) focused = marker;
  }
  map.invalidateSize({ pan: false });
  if (focused) {
    map.setView(focused.getLatLng(), 15);
    focused.openPopup();
  } else {
    map.fitBounds(pins.getBounds(), { padding: [28, 28], maxZoom: 13 });
  }
}

export function openStockMap(stock, focus, radius = null) {
  if (dialog.open) return;
  const entries = stock.filter(entry => isMappable(entry.branch) && Object.hasOwn(rank, entry.branch.status));
  showWarning("");
  dialog.showModal();
  render(entries, focus?.key, radius);
}

dialog.addEventListener("close", () => {
  clearTimeout(wheelTimer);
  wheelTimer = undefined;
  wheelDelta = 0;
  wheelPoint = undefined;
  map?.remove();
  map = undefined;
  pins = undefined;
});
