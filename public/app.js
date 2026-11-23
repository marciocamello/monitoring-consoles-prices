import { branchKey, isMappable, openStockMap, osmLink } from "/stock-map.js";

const $ = id => document.getElementById(id);
const money = new Map(["EUR", "USD"].map(currency => [currency,
  new Intl.NumberFormat("pt-PT", { style: "currency", currency })]));
const time = new Intl.DateTimeFormat("pt-PT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Lisbon" });
const states = { IN_STOCK: "Disponível", OUT_OF_STOCK: "Indisponível", UNKNOWN: "Por confirmar",
  BLOCKED: "Acesso limitado", LISTING_UNAVAILABLE: "Ficha indisponível", ERROR: "Falha de consulta" };
const branchStates = { AVAILABLE: "Disponível", LOW: "Últimas unidades", DISPLAY: "Exposição", NONE: "Indisponível", UNKNOWN: "Por confirmar" };
const visibleBranch = branch => ["AVAILABLE", "LOW", "DISPLAY"].includes(branch.status);
const pickupStates = { OK: "", PARTIAL: "Consulta parcial", UNKNOWN: "Por confirmar", BLOCKED: "Bloqueado", ERROR: "Erro" };
const deliveries = { pending: "Pendente", sending: "A enviar", sent: "Enviado", failed: "Falhou", uncertain: "Envio por confirmar", disabled: "Desativado" };
let data;
let selected;
let rows = [];
let refreshInFlight;
let monitorConnected = false;
let requestingCheck = false;
let dashboardRevision;
const local = new Map();
const storageKey = key => "console-monitor:v1:" + key;
function localValue(key) {
  if (!local.has(key)) {
    try { local.set(key, JSON.parse(localStorage.getItem(storageKey(key)))); }
    catch { return null; }
  }
  return local.get(key);
}
function remember(key, value) {
  local.set(key, value);
  try {
    if (value === null) localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), JSON.stringify(value));
  } catch {
    $("configuration-message").hidden = false;
    $("configuration-message").textContent = "O armazenamento local está indisponível. As alterações podem perder-se ao recarregar.";
  }
}
const savedModels = localValue("models");
const selectedModels = new Set(Array.isArray(savedModels) ? savedModels : []);
const savedPosition = localValue("location");
let userPosition = Array.isArray(savedPosition) && savedPosition.length === 2 &&
  savedPosition.every(Number.isFinite) && Math.abs(savedPosition[0]) <= 90 && Math.abs(savedPosition[1]) <= 180
  ? savedPosition : undefined;
const distanceFormat = new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 1 });
function element(tag, content, className) {
  const result = document.createElement(tag);
  if (content !== undefined) result.textContent = content;
  if (className) result.className = className;
  return result;
}
const marketOf = storeId => data.markets[storeId]?.code ?? "PT";
const currencyOf = item => data.markets[item?.storeId]?.currency ?? "EUR";
const priceText = (cents, item) => cents == null ? "—" : money.get(currencyOf(item)).format(cents / 100);
const chosenMarket = storeId => !$("market-filter").value || marketOf(storeId) === $("market-filter").value;
const chosenModel = model => !selectedModels.size || selectedModels.has(model);
const paused = shop => shop.retryAt != null && shop.retryAt > Date.now();
const date = ms => ms == null ? "—" : time.format(ms);
const storageLabel = item => item.storage < 1000 ? item.storage + " GB" : item.storage / 1000 + " TB";
const label = item => [data.productNames[item.id] ?? data.models[item.model], storageLabel(item), data.productBundles[item.id]].filter(Boolean).join(" · ");
function link(item, text = label(item)) {
  const a = element("a", text);
  a.href = item.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function button(text, handler) {
  const control = element("button", text);
  control.type = "button";
  control.addEventListener("click", handler);
  return control;
}
function feedback(text) {
  const target = $("configuration").open ? $("configuration-message") : $("message");
  target.textContent = text;
  target.hidden = !text;
}
function finishDraft(key, values) {
  if (JSON.stringify(localValue(key)) === JSON.stringify(values)) remember(key, null);
}
async function request(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json", "X-Monitor-Token": data.csrf },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Pedido falhou");
  return result;
}
async function operate(control, run) {
  control.disabled = true;
  try { await run(); } catch (error) { feedback(error.message); }
  finally { control.disabled = false; }
}
async function queueCheck(store) {
  const { accepted } = await request("/api/check", store ? { store } : {});
  const candidates = data.stores.filter(shop => shop.enabled && (!store || shop.id === store));
  const deferred = candidates.filter(paused).length;
  feedback(accepted ? "Verificação agendada." : deferred ? "Há lojas em pausa. Consulta a hora indicada junto à loja." :
    "As lojas ativas já estão na fila ou em verificação.");
}
async function check(control, store) {
  await operate(control, async () => {
    await queueCheck(store);
    await refresh();
  });
}
function renderCheckButton() {
  const button = $("check-all");
  const monitoring = monitorConnected && (data.monitor.busy.length > 0 || data.monitor.queued.length > 0);
  const loading = requestingCheck || monitoring;
  button.disabled = loading || !monitorConnected || data.monitor.stopping || !data.stores.some(shop => shop.enabled);
  button.setAttribute("aria-busy", String(loading));
  button.textContent = loading ? "A verificar…" : "Verificar agora";
}
async function checkAll() {
  if ($("check-all").disabled) return;
  requestingCheck = true;
  renderCheckButton();
  try {
    await queueCheck();
    await refreshInFlight?.catch(() => {});
    await refresh();
  } catch (error) {
    feedback(error.message);
  } finally {
    requestingCheck = false;
    renderCheckButton();
  }
}
function evidence(item) {
  const details = element("details");
  const list = element("ul");
  const lines = item.evidence ? JSON.parse(item.evidence) : [];
  details.append(element("summary", "Ver evidências"), list);
  for (const line of lines) list.append(element("li", line));
  return lines.length ? details : element("span", "—");
}
function row(items, parent) {
  const tr = element("tr");
  for (const item of items) {
    const td = element("td");
    td.append(item);
    tr.append(td);
  }
  parent.append(tr);
  return tr;
}
function renderOffers() {
  const cards = Object.entries(data.models).filter(([model]) => chosenModel(model)).map(([model, name]) => {
    const matches = data.products.filter(item => item.model === model && item.enabled && chosenMarket(item.storeId) &&
      item.status === "IN_STOCK" && item.cents != null && (marketOf(item.storeId) === "PT" || item.deliveryPortugal === 1))
      .sort((a, b) => a.cents - b.cents);
    const card = element("article", undefined, "card");
    card.append(element("h3", name));
    if (!matches.length) card.append(element("strong", "Sem oferta confirmada"));
    for (const currency of money.keys()) {
      const sameCurrency = matches.filter(item => currencyOf(item) === currency);
      const offer = sameCurrency[0];
      if (!offer) continue;
      card.append(element("strong", priceText(offer.cents, offer)), link(offer,
        [offer.store, data.productNames[offer.id], data.productBundles[offer.id], sameCurrency.length === 1 ? "1 oferta" : sameCurrency.length + " ofertas"]
          .filter(Boolean).join(" · ")));
    }
    return card;
  });
  $("offers").replaceChildren(...cards);
}
const badge = status => element("span", states[status] ?? "Por verificar", "badge " + (status ?? ""));
function checkbox(text, checked) {
  const label = element("label");
  const input = element("input");
  input.type = "checkbox";
  input.checked = Boolean(checked);
  label.append(input, " " + text);
  return { label, input };
}
function renderModelFilters() {
  if (!$("model-filter").hidden) return;
  for (const model of selectedModels) if (!Object.hasOwn(data.models, model)) selectedModels.delete(model);
  for (const [model, name] of Object.entries(data.models)) {
    const { label, input } = checkbox(name, selectedModels.has(model));
    input.value = model;
    $("model-options").append(label);
  }
  $("model-filter").hidden = false;
  $("reset-models").disabled = selectedModels.size === 0;
}
function applyStoreFilters(section) {
  let hasModels = false;
  for (const row of section.querySelectorAll("tr[data-model]")) {
    row.hidden = !chosenModel(row.dataset.model);
    hasModels ||= !row.hidden;
  }
  section.hidden = !hasModels || !chosenMarket(section.dataset.store);
}
function renderStore(shop) {
  const items = data.products.filter(item => item.storeId === shop.id);
  const section = element("article", undefined, "store");
  section.dataset.store = shop.id;
  const top = element("div", undefined, "store-top");
  const busy = data.monitor.busy.includes(shop.id);
  const queued = data.monitor.queued.includes(shop.id);
  const running = busy ? "A verificar" : queued ? "Na fila" : !shop.enabled ? "Desativada" :
    paused(shop) ? "Pausa até " + date(shop.retryAt) : "Verificação automática";
  const title = element("div");
  title.append(element("h3", shop.name ?? shop.id),
    element("small", running + (shop.lastFinished ? " · Última verificação " + date(shop.lastFinished) : "")));
  const catalogUrl = data.catalogLinks?.[shop.id];
  if (catalogUrl) title.append(" · ", link({ url: catalogUrl }, "Consultar catálogo oficial"));
  const scan = button("Verificar loja", () => check(scan, shop.id));
  scan.disabled = !shop.enabled || busy || queued || paused(shop);
  top.append(title, scan);
  const viewport = element("div", undefined, "table-scroll");
  const table = element("table");
  const columns = element("tr");
  for (const value of ["Produto", "Preço", "Estado", "Última verificação", "Evidências", "Histórico"]) columns.append(element("th", value));
  table.createTHead().append(columns);
  const tableBody = table.createTBody();
  for (const item of items) {
    const price = element("div", priceText(item.cents, item));
    if (item.cents != null && item.previousCents > item.cents) {
      const reduction = Math.round(100 * (item.previousCents - item.cents) / item.previousCents);
      price.append(" ", element("del", priceText(item.previousCents, item)));
      if (reduction > 0) price.append(" ", element("small", "−" + reduction + "%"));
    }
    if (item.cents == null && item.lastPrice != null) price.append(element("div", "Último preço: " + priceText(item.lastPrice, item), "muted"));
    const current = element("div");
    current.append(badge(item.status));
    if (marketOf(item.storeId) !== "PT" && item.status && ["IN_STOCK", "OUT_OF_STOCK", "UNKNOWN"].includes(item.status)) {
      const delivery = item.deliveryPortugal === 1 ? "Entrega para Portugal confirmada" :
        item.deliveryPortugal === 0 ? "Sem entrega para Portugal" : "Entrega para Portugal por confirmar";
      current.append(element("div", delivery, "muted"));
    }
    if (item.lastConfirmed && item.status !== item.lastConfirmed) {
      current.append(element("div", "Último confirmado: " + states[item.lastConfirmed] + " · " + date(item.confirmedAt), "muted"));
    }
    const entry = row([link(item), price, current, date(item.at), evidence(item), button("Consultar", () => showHistory(item))], tableBody);
    entry.dataset.model = item.model;
  }
  viewport.append(table);
  section.append(top, viewport);
  applyStoreFilters(section);
  return section;
}
function renderPreferences() {
  const group = $("preferences");
  const prefs = data.preferences;
  const draft = localValue("preferences");
  const main = checkbox("Notificações", draft?.notifications ?? prefs.notifications);
  const windows = checkbox("Notificações do Windows", draft?.windows ?? prefs.windows);
  const telegram = checkbox(data.telegramConfigured ? "Telegram" : "Telegram (configure em .env)",
    (draft?.telegram ?? prefs.telegram) && data.telegramConfigured);
  telegram.input.disabled = !data.telegramConfigured;
  const fields = Object.entries(data.models).map(([model, title]) => {
    const container = element("label", title + " · máximo (€)", "settings-row");
    const input = element("input");
    const savedPrice = prefs.thresholds[model] == null ? "" : prefs.thresholds[model] / 100;
    Object.assign(input, { type: "number", min: "0.01", max: "10000", step: "0.01", value: draft?.thresholds?.[model] ?? savedPrice });
    container.append(input);
    return { model, container, input };
  });
  group.replaceChildren(main.label, windows.label, telegram.label, ...fields.map(field => field.container));
  const values = () => ({
    notifications: main.input.checked, windows: windows.input.checked, telegram: telegram.input.checked,
    thresholds: Object.fromEntries(fields.map(({ model, input }) => [model, input.value])),
  });
  group.oninput = () => remember("preferences", values());
  return {
    key: "preferences", label: "Notificações e limites de preço", values,
    saved: () => ({
      notifications: data.preferences.notifications, windows: data.preferences.windows,
      telegram: data.telegramConfigured && data.preferences.telegram,
      thresholds: Object.fromEntries(fields.map(({ model }) => [model,
        data.preferences.thresholds[model] == null ? "" : String(data.preferences.thresholds[model] / 100)])),
    }),
    save: submitted => request("/api/preferences", {
      ...submitted, telegram: data.telegramConfigured ? submitted.telegram : data.preferences.telegram,
      thresholds: Object.fromEntries(Object.entries(submitted.thresholds).map(([model, value]) =>
        [model, value === "" ? null : Math.round(Number(value) * 100)])),
    }),
  };
}
function renderStoreSettings() {
  const groups = data.stores.map(shop => {
    const key = "store:" + shop.id;
    const draft = localValue(key);
    const group = element("div", undefined, "store-setting");
    group.dataset.store = shop.id;
    const active = checkbox("Ativa", draft?.enabled ?? shop.enabled);
    const interval = element("label", "Intervalo ");
    const minutes = element("input");
    Object.assign(minutes, { type: "number", min: 10, max: 1440, required: true, value: draft?.minutes ?? shop.minutes });
    interval.append(minutes, " min");
    group.append(element("strong", shop.name), active.label, interval);
    const values = () => ({ enabled: active.input.checked, minutes: minutes.value });
    group.oninput = () => remember(key, values());
    return {
      group, key, values, label: shop.name,
      saved: () => {
        const current = data.stores.find(store => store.id === shop.id);
        return { enabled: Boolean(current.enabled), minutes: String(current.minutes) };
      },
      save: submitted => request("/api/store", { ...submitted, id: shop.id, minutes: Number(submitted.minutes) }),
    };
  });
  $("store-settings").replaceChildren(...groups.map(({ group }) => group));
  return groups;
}
function configureSettingsForm() {
  const groups = [renderPreferences(), ...renderStoreSettings()];
  $("settings-form").onsubmit = event => {
    event.preventDefault();
    void operate($("save-settings"), async () => {
      const changes = [];
      for (const group of groups) {
        const submitted = group.values();
        if (JSON.stringify(submitted) === JSON.stringify(group.saved())) finishDraft(group.key, submitted);
        else changes.push({ group, submitted });
      }
      if (!changes.length) {
        feedback("Não há alterações para guardar.");
        return;
      }
      const results = await Promise.allSettled(changes.map(async ({ group, submitted }) => {
        await group.save(submitted);
        finishDraft(group.key, submitted);
      }));
      const failed = results.flatMap((result, index) => result.status === "rejected"
        ? [changes[index].group.label + " (" + result.reason.message + ")"] : []);
      feedback(failed.length ? "Falhou a gravação de " + failed.join(", ") + ". Os rascunhos foram mantidos." : "Definições guardadas.");
      await refresh();
    });
  };
}
function renderAlerts() {
  const cards = data.alerts.map(alert => {
    const item = data.products.find(product => product.id === alert.productId);
    const container = element("div", undefined, "alert");
    if (item) container.append(link(item, label(item) + " · " + item.store));
    container.append(element("div", alert.reasons + (alert.cents == null ? "" : " · " + priceText(alert.cents, item) + " online")),
      element("small", date(alert.at) + " · " + (alert.channel === "windows" ? "Windows" : "Telegram") + " · " +
        (deliveries[alert.state] ?? alert.state) + (alert.error ? " · " + alert.error : "")));
    return container;
  });
  $("alerts").replaceChildren(...(cards.length ? cards : [element("p", "Ainda não há alertas.", "muted")]));
}
function branchesFor(item) {
  return item.physicalBranches ? JSON.parse(item.physicalBranches) : [];
}
function physicalProducts() {
  return data.products.filter(item => item.enabled && chosenModel(item.model) && data.pickupRetailers.includes(item.storeId));
}
function distanceToBranch(branch) {
  if (!userPosition || !isMappable(branch)) return null;
  const radians = Math.PI / 180;
  const [lat1, lon1] = userPosition.map(value => value * radians);
  const [lat2, lon2] = branch.coordinates.map(value => value * radians);
  const haversine = Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}
const distanceLabel = distance => distance === null ? "" : distanceFormat.format(distance) + " km";
const maxDistance = () => userPosition && $("stock-radius").value ? Number($("stock-radius").value) : null;
function matchingBranches(branches, radius) {
  const matches = branches.filter(visibleBranch).map(branch => ({ branch, distance: distanceToBranch(branch) }));
  const nearby = radius === null ? matches : matches.filter(({ distance }) => distance !== null && distance <= radius);
  if (userPosition) nearby.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  return nearby;
}
const mapProduct = item => [item.model, item.storage, data.productNames[item.id], data.productBundles[item.id]].filter(Boolean).join(":");
function renderMapFilter() {
  const filter = $("stock-map-product");
  const products = new Map(physicalProducts().map(item => [mapProduct(item), label(item)]));
  filter.replaceChildren(new Option("Todos os produtos", ""),
    ...[...products].sort((a, b) => a[1].localeCompare(b[1], "pt")).map(([id, name]) => new Option(name, id)));
  filter.value = products.has(localValue("map-product")) ? localValue("map-product") : "";
}
function showPhysicalMap(focus) {
  renderMapFilter();
  const radius = maxDistance();
  const stock = physicalProducts().flatMap(item => matchingBranches(branchesFor(item), radius).map(({ branch, distance }) => ({
    branch, key: branchKey(item.storeId, branch.id), productId: mapProduct(item),
    product: label(item), productUrl: item.url, statusLabel: branchStates[branch.status],
    checkedAt: date(item.physicalAt), distance: distanceLabel(distance),
  })));
  const product = focus?.productId || $("stock-map-product").value;
  openStockMap(stock.filter(entry => !product || entry.productId === product), focus, radius);
}
function pickupSummary(item, branches) {
  if (!item.physicalStatus) return "Por verificar";
  const buyable = branches.filter(branch => ["AVAILABLE", "LOW"].includes(branch.status)).length;
  const display = branches.filter(branch => branch.status === "DISPLAY").length;
  const summary = [];
  if (pickupStates[item.physicalStatus]) summary.push(pickupStates[item.physicalStatus]);
  if (branches.length) {
    summary.push(buyable + " de " + branches.length + " lojas com stock");
    if (display) summary.push(display + " em exposição");
  }
  return summary.join(" · ");
}
function pickupCard(item, branches, options) {
  const card = element("article", undefined, "pickup-card");
  const top = element("div", undefined, "section-heading");
  const info = [];
  if (item.cents != null) info.push("Preço online " + priceText(item.cents, item));
  if (item.physicalStatus) info.push(date(item.physicalAt));
  top.append(link(item, item.store + " · " + label(item)), element("small", info.join(" · ")));
  card.append(top, element("small", pickupSummary(item, branches)));
  if (options.length) {
    if (maxDistance() !== null) card.append(element("small", options.length === 1
      ? "1 loja dentro da distância escolhida" : options.length + " lojas dentro da distância escolhida"));
    const list = element("ul", undefined, "branch-list");
    for (const { branch, distance } of options) {
      const chip = element("li", undefined, "branch " + branch.status);
      chip.append(element("strong", [branch.name, branchStates[branch.status], distanceLabel(distance)].filter(Boolean).join(" · ")));
      const address = branch.address || branch.city;
      if (address) chip.append(element("span", address, "branch-address"));
      const actions = element("div", undefined, "branch-actions");
      if (isMappable(branch)) {
        const open = button("Ver no mapa", () => showPhysicalMap({
          key: branchKey(item.storeId, branch.id), productId: mapProduct(item),
        }));
        open.setAttribute("aria-label", "Ver no mapa: " + branch.name);
        actions.append(open);
      }
      actions.append(osmLink(branch, isMappable(branch) ? "OpenStreetMap" : "Pesquisar no mapa"));
      const telephone = branch.telephone?.replace(/[^0-9+]/g, "");
      if (telephone && /^\+?\d{7,15}$/.test(telephone)) {
        const dial = element("a", branch.telephone);
        dial.href = "tel:" + telephone;
        actions.append(dial);
      }
      chip.append(actions);
      list.append(chip);
    }
    card.append(list);
  }
  if (item.physicalEvidence) card.append(evidence({ evidence: item.physicalEvidence }));
  return card;
}
function renderPhysical(force = false) {
  const section = $("physical-results");
  if (!data || $("stock-map-dialog").open ||
    (!force && (section.contains(document.activeElement) || section.querySelector("details[open]")))) return;
  const list = element("div", undefined, "pickup-results");
  const others = element("details", undefined, "pickup-details");
  const remainder = element("div", undefined, "pickup-results");
  const radius = maxDistance();
  const results = physicalProducts().map(item => {
    const branches = branchesFor(item);
    return { item, branches, options: matchingBranches(branches, radius) };
  });
  if (userPosition) results.sort((a, b) => (a.options[0]?.distance ?? Infinity) - (b.options[0]?.distance ?? Infinity));
  for (const { item, branches, options } of results) {
    if (options.length) list.append(pickupCard(item, branches, options));
    else if (radius === null || !branches.some(visibleBranch)) remainder.append(pickupCard(item, branches, options));
  }
  if (!list.children.length) list.append(element("p", radius === null
    ? "Sem stock físico confirmado nas lojas consultadas."
    : "Sem stock físico com localização conhecida a até " + radius + " km.", "muted"));
  section.replaceChildren(list);
  if (remainder.children.length) {
    others.append(element("summary", "Outros resultados da consulta física (" + remainder.children.length + ")"), remainder);
    section.append(others);
  }
}
async function refreshState() {
  data = await request("/api/state");
  if (data.dashboardRevision) {
    if (dashboardRevision && dashboardRevision !== data.dashboardRevision) {
      location.reload();
      return;
    }
    dashboardRevision = data.dashboardRevision;
  }
  $("monitor-state").textContent = data.monitor.stopping ? "A parar" :
    data.monitor.busy.length ? "A verificar " + data.monitor.busy.length + " loja(s)" :
    data.monitor.queued.length ? data.monitor.queued.length + " loja(s) na fila" : "Monitor ativo";
  $("open-stock-map").disabled = false;
  $("open-filters").disabled = false;
  $("open-settings").disabled = false;
  const latest = Math.max(...data.products.map(item => item.at ?? 0));
  $("updated").textContent = latest ? "Atualizado " + date(latest) : "À espera da primeira verificação";
  renderModelFilters();
  renderOffers();
  renderPhysical();
  for (const shop of data.stores) {
    const node = $("stores").querySelector('[data-store="' + shop.id + '"]');
    if (node && (node.contains(document.activeElement) || node.querySelector("details[open]"))) continue;
    const replacement = renderStore(shop);
    if (node) node.replaceWith(replacement);
    else $("stores").append(replacement);
  }
  renderAlerts();
  monitorConnected = true;
  renderCheckButton();
}
function restoreChoice(id, key) {
  const select = $(id);
  const saved = localValue(key);
  if ([...select.options].some(option => option.value === saved)) select.value = saved;
}
function renderLocation() {
  $("use-location").disabled = false;
  $("use-location").textContent = userPosition ? "Atualizar localização" : "Usar a minha localização";
  $("stock-radius").disabled = !userPosition;
  $("clear-location").hidden = !userPosition;
  $("clear-location").disabled = false;
  $("location-status").textContent = userPosition ? "Ordenado por distância em linha reta. Localização guardada neste browser." : "";
}
restoreChoice("market-filter", "market");
if (userPosition) restoreChoice("stock-radius", "radius");
renderLocation();
const masthead = document.querySelector(".masthead");
new ResizeObserver(() => {
  document.documentElement.style.setProperty("--header-height", masthead.offsetHeight + "px");
}).observe(masthead);
function openConfiguration(settings) {
  $("configuration-title").textContent = settings ? "Definições" : "Filtros";
  $("settings-form").hidden = !settings;
  $("save-settings").hidden = !settings;
  $("filter-panel").hidden = settings;
  $("configuration-message").hidden = true;
  if (settings) {
    configureSettingsForm();
  } else {
    renderMapFilter();
  }
  $("configuration").showModal();
}
$("open-filters").addEventListener("click", () => openConfiguration(false));
$("open-settings").addEventListener("click", () => openConfiguration(true));
$("open-stock-map").addEventListener("click", () => showPhysicalMap());
$("use-location").addEventListener("click", () => {
  const status = $("location-status");
  const button = $("use-location");
  if (!navigator.geolocation) {
    status.textContent = "O browser não disponibiliza a localização.";
    return;
  }
  button.disabled = true;
  $("clear-location").disabled = true;
  status.textContent = "A obter a localização…";
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    userPosition = [coords.latitude, coords.longitude];
    remember("location", userPosition);
    renderLocation();
    renderPhysical(true);
  }, error => {
    status.textContent = error.code === 1 ? "Permite o acesso à localização nas definições do browser."
      : "Não foi possível obter a localização. Tenta novamente.";
    if (userPosition) status.textContent += " A usar a localização anterior.";
    $("clear-location").disabled = false;
    button.disabled = false;
  }, { timeout: 10000, maximumAge: 0 });
});
$("stock-radius").addEventListener("change", () => {
  remember("radius", $("stock-radius").value);
  renderPhysical(true);
});
$("clear-location").addEventListener("click", () => {
  userPosition = undefined;
  remember("location", null);
  remember("radius", null);
  $("stock-radius").value = "";
  renderLocation();
  $("use-location").focus();
  renderPhysical(true);
});
$("market-filter").addEventListener("change", () => {
  if (!data) return;
  remember("market", $("market-filter").value);
  renderOffers();
  for (const section of $("stores").querySelectorAll("[data-store]")) applyStoreFilters(section);
});
function applyModelFilters() {
  selectedModels.clear();
  for (const input of $("model-options").querySelectorAll("input:checked")) selectedModels.add(input.value);
  $("reset-models").disabled = selectedModels.size === 0;
  remember("models", [...selectedModels]);
  renderMapFilter();
  renderOffers();
  renderPhysical(true);
  for (const section of $("stores").querySelectorAll("[data-store]")) applyStoreFilters(section);
}
$("stock-map-product").addEventListener("change", () => remember("map-product", $("stock-map-product").value));
$("model-options").addEventListener("change", applyModelFilters);
$("reset-models").addEventListener("click", () => {
  for (const input of $("model-options").querySelectorAll("input:checked")) input.checked = false;
  $("model-options").querySelector("input")?.focus();
  applyModelFilters();
});
function refresh() {
  refreshInFlight ??= refreshState().catch(error => {
    monitorConnected = false;
    $("monitor-state").textContent = "Sem ligação ao monitor";
    renderCheckButton();
    throw error;
  }).finally(() => { refreshInFlight = undefined; });
  return refreshInFlight;
}
function draw() {
  const points = rows.filter(item => item.cents != null && ["IN_STOCK", "OUT_OF_STOCK"].includes(item.status)).slice().reverse();
  const canvas = $("chart");
  canvas.hidden = points.length < 2;
  if (canvas.hidden) return;
  const ctx = canvas.getContext("2d");
  const min = Math.min(...points.map(p => p.cents));
  const max = Math.max(...points.map(p => p.cents));
  const start = points[0].at;
  const elapsed = Math.max(1, points.at(-1).at - start);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = "13px Segoe UI";
  ctx.fillStyle = "#505f7a";
  ctx.fillText(priceText(max, selected), 12, 20);
  if (min !== max) ctx.fillText(priceText(min, selected), 12, 160);
  ctx.beginPath();
  ctx.strokeStyle = "#2848b8";
  ctx.lineWidth = 3;
  points.forEach((point, index) => {
    const x = 80 + (canvas.width - 100) * (point.at - start) / elapsed;
    const y = min === max ? 85 : 20 + (max - point.cents) / (max - min) * 135;
    if (index) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.stroke();
}
async function loadHistory(item, before) {
  const suffix = before ? "&before=" + before : "";
  const result = await request("/api/history?product=" + encodeURIComponent(item.id) + suffix);
  if (selected !== item) return;
  rows.push(...result.rows);
  $("history-message").textContent = rows.length ? "" : "Ainda não houve verificações.";
  $("history-more").hidden = result.rows.length < 100;
  for (const historic of result.rows) {
    const physical = historic.physicalStatus ? pickupSummary(historic, branchesFor(historic)) : "—";
    row([date(historic.at), priceText(historic.cents, item), badge(historic.status), physical, evidence(historic)], $("history-rows"));
  }
  draw();
}
function showHistory(item) {
  selected = item;
  rows = [];
  $("history-title").textContent = label(item) + " · " + item.store;
  $("history-rows").replaceChildren();
  $("history-message").textContent = "A carregar";
  $("history-more").hidden = true;
  $("chart").hidden = true;
  $("history").showModal();
  void loadHistory(item).catch(error => { $("history-message").textContent = error.message; });
}
$("history").addEventListener("close", () => { selected = undefined; });
$("history-more").addEventListener("click", () => {
  if (selected && rows.length) void operate($("history-more"), () => loadHistory(selected, rows.at(-1).id));
});
$("check-all").addEventListener("click", checkAll);
function poll() {
  void refresh().catch(() => {});
}
poll();
setInterval(poll, 2500);
