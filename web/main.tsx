import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { History, OnlineOffers, PhysicalNotice, PhysicalStock, ProductCards, Retailers, groupBranches, productGroups,
  type DetailTab } from "./dashboard.js";
import { AlertsMenu } from "./alerts.js";
import { branchesOf, distanceKm, mapProduct, productName, readLocal, request, time, useLocal, useMonitor, visibleBranch,
  type Coordinates, type Product } from "./data.js";
import { LocationPicker, StockMap, type MapFocus } from "./map.js";
import { Settings } from "./settings.js";
import { Catalog, WatchSearches } from "./catalog.js";
import { Modal } from "./ui/dialog.js";
import { Button, Icon, TabsContent, TabsList, TabsRoot, TabsTrigger } from "./ui/form.js";
import "./theme.css";

type Theme = "system" | "light" | "dark";
const themes: Theme[] = ["system", "light", "dark"];
const themeLabels: Record<Theme, string> = { system: "Tema automático", light: "Tema claro", dark: "Tema escuro" };
function applyTheme(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}
applyTheme(readLocal<Theme>("theme", "system"));

function App() {
  const [theme, setTheme] = useLocal<Theme>("theme", "system");
  useEffect(() => applyTheme(theme), [theme]);
  const nextTheme = themes[(themes.indexOf(theme) + 1) % themes.length]!;
  const { state, connected } = useMonitor();
  const [models, setModels] = useLocal<string[]>("models", []);
  const [market, setMarket] = useLocal("market", "");
  const [category, setCategory] = useLocal("category", "");
  const [shopFilter, setShopFilter] = useLocal("shop-filter", "");
  const [family, setFamily] = useLocal("product-family", "");
  const [dealsOnly, setDealsOnly] = useLocal("campaign-deals", false);
  const [radius, setRadius] = useLocal("radius", "");
  const [location, setLocation] = useLocal<Coordinates | null>("location", null);
  const [mapSelection, setMapSelection] = useLocal("map-product", "");
  const [coordinateDraft, setCoordinateDraft] = useLocal<[string, string]>("coordinate-draft", ["", ""]);
  const [modal, setModal] = useState<"filters" | "settings" | "map" | "history" | "catalog" | "stores" | "product">();
  const [detail, setDetail] = useState<{ key: string; tab: DetailTab; allDistances: boolean }>();
  const [modalOpen, setModalOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [history, setHistory] = useState<Product>();
  const [message, setMessage] = useState("");
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [pickingLocation, setPickingLocation] = useState(false);
  const [sending, setSending] = useState(false);
  const [scanStart, setScanStart] = useState<typeof state>();
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 5000);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty("--header-height", element.offsetHeight + "px"));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  async function scan(store?: string) {
    if (!state || !connected || sending) return;
    setSending(true);
    try {
      const { accepted } = await request<{ accepted: number }>("/api/check", state.csrf, store ? { store } : {});
      if (accepted) setScanStart(state);
      setMessage(accepted ? "Verificação agendada." : "Nenhuma nova verificação foi agendada. Consulta o estado em Lojas.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao agendar."); }
    finally { setSending(false); }
  }
  function locate() {
    setLocating(true);
    setLocationMessage("");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLocation([coords.latitude, coords.longitude]);
      setLocating(false);
    }, error => {
      setLocationMessage(error.code === 1 ? "Permite a localização nas definições do browser ou indica as coordenadas." :
        "Não foi possível obter a localização. Podes indicar as coordenadas.");
      setLocating(false);
    }, { timeout: 10000 });
  }
  function manualLocation(event: FormEvent) {
    event.preventDefault();
    const [lat, lng] = coordinateDraft.map(Number);
    if (lat === undefined || lng === undefined) return;
    setLocation([lat, lng]);
    setLocationMessage("");
  }
  function openModal(kind: NonNullable<typeof modal>) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPickingLocation(false);
    setModal(kind);
    setModalOpen(true);
  }
  const modalProps = { open: modalOpen, close: () => setModalOpen(false), restoreFocus: () => opener.current?.focus() };
  function openHistory(item: Product) { setHistory(item); openModal("history"); }
  function openProduct(key: string, tab: DetailTab, allDistances = false) {
    setDetail({ key, tab, allDistances });
    openModal("product");
  }
  const showMap = (selected?: MapFocus) => { setFocus(selected ?? null); openModal("map"); };
  const busy = sending || (!!scanStart && scanStart === state) || Boolean(state && (state.monitor.busy.length || state.monitor.queued.length));
  const monitorStatus = !connected ? (state ? "Sem ligação ao monitor" : "A ligar…") :
    state?.monitor.stopping ? "A parar" : state?.monitor.busy.length ? "A verificar " + state.monitor.busy.length + " loja(s)" :
      state?.monitor.queued.length ? state.monitor.queued.length + " loja(s) na fila" : "Monitor ativo";
  const listings = new Map(state?.listings.map(item => [item.id, item]));
  const categories = [...new Set(state?.listings.map(item => item.category))].sort();
  const families = new Map(state?.listings.filter(item => !category || item.category === category)
    .map(item => [String(item.familyId), item.family]));
  const chosen = state?.products.filter(item => {
    const listing = listings.get(item.id);
    return (!models.length || item.model === "general" || models.includes(item.model)) &&
      (!category || listing?.category === category) && (!shopFilter || item.storeId === shopFilter) &&
      (!family || listing?.familyId === Number(family)) && (!market || state.markets[item.storeId]?.code === market);
  }) ?? [];
  const online = chosen.filter(item => !state?.campaign.active || !dealsOnly ||
    item.status === "IN_STOCK" && item.cents !== null && item.campaignMinimum !== null && item.cents < item.campaignMinimum);
  const physical = chosen.filter(item => item.enabled && (item.model !== "general" || item.physicalStatus !== null) &&
    state?.pickupRetailers.includes(item.storeId));
  const options = new Map(state ? physical.map(item => [mapProduct(state, item), productName(state, item)]) : []);
  const activeRadius = location ? radius : "";
  const allStock = state ? physical.flatMap(item => branchesOf(item.physicalBranches).filter(visibleBranch).map(branch => ({
    branch, item, product: productName(state, item),
    km: location && branch.coordinates ? distanceKm(location, branch.coordinates) : null,
  }))).sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity)) : [];
  const stock = activeRadius ? allStock.filter(entry => entry.km !== null && entry.km <= Number(activeRadius)) : allStock;
  const onMap = state ? (focus?.allDistances ? allStock : stock).filter(entry => focus?.products
    ? focus.products.includes(entry.item.id) : !options.has(mapSelection) || mapProduct(state, entry.item) === mapSelection) : [];
  const latest = Math.max(0, ...online.map(item => item.at ?? 0));
  const onlineIds = new Set(online.map(item => item.id));
  const physicalIds = new Set(physical.map(item => item.id));
  const dealIds = state?.campaign.active && dealsOnly ? onlineIds : null;
  const groups = state ? productGroups(state, chosen, models)
    .filter(group => !dealIds || group.items.some(item => dealIds.has(item.id))) : [];
  const openGroup = detail && groups.find(group => group.key === detail.key);
  const detailIds = new Set(openGroup?.items.map(item => item.id));
  const detailOffers = (detail?.allDistances ? allStock : stock).filter(offer => detailIds.has(offer.item.id));
  const pulse = !connected ? "pm-pulse pm-pulse--off" : busy ? "pm-pulse pm-pulse--busy" : "pm-pulse";

  return <>
    <header className="pm-header" ref={header}><div className="shell pm-header__inner">
      <div className="pm-header__brand"><span className="pm-header__eyebrow">Portugal · Stock e preços</span><h1 className="pm-header__title">Monitor de Produtos</h1></div>
      <div className="pm-header__actions">
        <span className={pulse} role="status">{monitorStatus}</span>
        <Button variant="outline" aria-haspopup="dialog" aria-label="Filtros" disabled={!state} onClick={() => openModal("filters")}><Icon name="filter" /><span className="label">Filtros</span></Button>
        <Button variant="outline" aria-haspopup="dialog" aria-label="Catálogo" disabled={!state} onClick={() => openModal("catalog")}><Icon name="box" /><span className="label">Catálogo</span></Button>
        <Button variant="outline" aria-haspopup="dialog" aria-label="Lojas" disabled={!state} onClick={() => openModal("stores")}><Icon name="store" /><span className="label">Lojas</span></Button>
        {state && <AlertsMenu state={state} />}
        <Button variant="outline" size="icon" aria-label={themeLabels[theme] + ". Mudar para " + themeLabels[nextTheme].toLowerCase()}
          title={themeLabels[theme]} onClick={() => setTheme(nextTheme)}><Icon name={theme === "system" ? "auto" : theme === "light" ? "sun" : "moon"} /></Button>
        <Button variant="outline" size="icon" aria-haspopup="dialog" aria-label="Definições" title="Definições" disabled={!state} onClick={() => openModal("settings")}><Icon name="settings" /></Button>
        <Button id="check-all" aria-busy={busy} disabled={!connected || busy || state?.monitor.stopping ||
          !state?.stores.some(shop => shop.enabled)} onClick={() => void scan()}>{!busy && <Icon name="refresh" />}{busy ? "A verificar…" : "Verificar agora"}</Button>
      </div>
    </div></header>
    {message && <p className="toast" role="status">{message}</p>}
    <main className="shell">
      {!state && <p className="empty">{connected ? "A carregar o estado do monitor…" : "A ligar ao monitor…"}</p>}
      {state && <>
        {state.campaign.active && <div className="pm-campaign"><span className="pm-campaign__tag">Black Friday</span>
          <div className="pm-campaign__text"><strong>Campanha ativa até {state.campaign.windowThrough.split("-").reverse().join("/")}</strong>
            <small>Os preços são comparados com o mínimo observado nos 30 dias anteriores, por oferta e vendedor.</small></div>
          <label><input type="checkbox" checked={dealsOnly} onChange={event => setDealsOnly(event.target.checked)} /> Só abaixo do mínimo</label>
        </div>}
        <section id="products" aria-labelledby="products-title">
          <div className="section-heading"><div className="lead"><h2 id="products-title">Produtos</h2>
            <small>{latest ? "Atualizado " + time(latest) : "À espera da primeira verificação"} · {location ? activeRadius
              ? "lojas até " + activeRadius + " km de ti" : "lojas ordenadas por distância" : "define a localização em Filtros para ver as lojas mais próximas"}</small></div>
            <Button variant="outline" onClick={() => showMap()}><Icon name="map" />Mapa geral</Button></div>
          <div className="stack g-4">
            <PhysicalNotice state={state} items={physical} />
            <ProductCards state={state} groups={groups} online={onlineIds} physical={physicalIds}
              stock={stock} allStock={allStock} radius={activeRadius} located={Boolean(location)}
              open={openProduct} showMap={showMap} />
          </div>
        </section>
      </>}
    </main>
    {state && modal === "filters" && <Modal title="Filtros" {...modalProps}>
      <div className="settings-group">
        <h3>Produtos</h3>
        <div className="filter-grid">
          <label className="pm-field"><span className="pm-field__label">Categoria</span>
            <select id="category-filter" value={category} onChange={event => { setCategory(event.target.value); setFamily(""); }}>
              <option value="">Todas</option>{categories.map(name => <option key={name}>{name}</option>)}
            </select></label>
          <label className="pm-field"><span className="pm-field__label">Produto</span>
            <select id="family-filter" value={family} onChange={event => setFamily(event.target.value)}>
              <option value="">Todos</option>{[...families].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          <label className="pm-field"><span className="pm-field__label">Loja</span>
            <select id="shop-filter" value={shopFilter} onChange={event => setShopFilter(event.target.value)}>
              <option value="">Todas</option>{state.stores.map(shop => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
            </select></label>
        </div>
        <fieldset className="pm-field"><legend className="pm-field__label legend">Modelos</legend>
          <div className="chips" id="model-options">{Object.entries(state.models).map(([id, title]) => <label key={id} className="chip">
            <input type="checkbox" checked={models.includes(id)} onChange={event =>
              setModels(event.target.checked ? [...models, id] : models.filter(model => model !== id))} />{title}
          </label>)}
            <Button variant="ghost" size="sm" disabled={!models.length} onClick={() => setModels([])}>Mostrar todos</Button></div>
        </fieldset>
      </div>
      <div className="settings-group">
        <h3>Mercado</h3>
        <label className="pm-field"><select id="market-filter" value={market} onChange={event => setMarket(event.target.value)}>
          <option value="">Todos os mercados</option><option value="PT">Portugal</option><option value="EU">União Europeia</option><option value="US">Estados Unidos</option>
        </select><span className="pm-field__hint">Ofertas internacionais só contam com entrega para Portugal confirmada.</span></label>
      </div>
      <div className="settings-group">
        <h3>Localização e distância</h3>
        <div className="map-toolbar">
          {navigator.geolocation && isSecureContext && <Button variant="outline" onClick={locate} disabled={locating}><Icon name="pin" />{locating ? "A obter localização…" :
            location ? "Atualizar localização" : "Usar a minha localização"}</Button>}
          <Button variant="outline" type="button" aria-expanded={pickingLocation} onClick={() => setPickingLocation(!pickingLocation)}>
            <Icon name="map" />{pickingLocation ? "Fechar seleção no mapa" : "Escolher no mapa"}
          </Button>
          <select id="stock-radius" aria-label="Distância" disabled={!location} value={activeRadius} onChange={event => setRadius(event.target.value)}>
            <option value="">Qualquer distância</option>
            {[10, 25, 50, 100].map(km => <option key={km} value={km}>Até {km} km</option>)}
          </select>
          {location && <Button variant="ghost" disabled={locating} onClick={() => { setLocation(null); setRadius(""); setCoordinateDraft(["", ""]); }}>Limpar localização</Button>}
        </div>
        <span role="status" className="pm-field__hint">{locationMessage || (location ? "Distâncias em linha reta. Localização guardada neste browser." :
          !isSecureContext ? "A localização automática precisa de HTTPS. Escolhe o ponto no mapa ou indica as coordenadas." : "")}</span>
        {pickingLocation && <LocationPicker location={location} confirm={position => {
          setLocation(position);
          setLocationMessage("");
          setPickingLocation(false);
        }} />}
        <details><summary>Indicar coordenadas</summary>
          <form className="map-toolbar coordinates" onSubmit={manualLocation}>
            <label className="pm-field"><span className="pm-field__label">Latitude</span><input type="number" min="-90" max="90" step="any" required value={coordinateDraft[0]}
              onChange={event => setCoordinateDraft([event.target.value, coordinateDraft[1]])} /></label>
            <label className="pm-field"><span className="pm-field__label">Longitude</span><input type="number" min="-180" max="180" step="any" required value={coordinateDraft[1]}
              onChange={event => setCoordinateDraft([coordinateDraft[0], event.target.value])} /></label>
            <Button variant="outline" className="self-end">Usar coordenadas</Button>
          </form>
        </details>
      </div>
      <div className="settings-group">
        <h3>Mapa</h3>
        <label className="pm-field"><span className="pm-field__label">Produto no mapa</span>
          <select id="stock-map-product" value={options.has(mapSelection) ? mapSelection : ""} onChange={event => setMapSelection(event.target.value)}>
            <option value="">Todos os produtos</option>{[...options].sort((a, b) => a[1].localeCompare(b[1], "pt")).map(([id, title]) =>
              <option key={id} value={id}>{title}</option>)}
          </select></label>
      </div>
    </Modal>}
    {state && modal === "settings" && <Modal title="Definições" {...modalProps}><Settings state={state} connected={connected} /></Modal>}
    {state && modal === "catalog" && <Modal title="Catálogo" {...modalProps}><Catalog state={state} connected={connected} /></Modal>}
    {modal === "map" && <Modal title="Mapa de stock físico" {...modalProps} wide="x">
      <StockMap key={onMap.map(({ item, branch }) => item.id + ":" + branch.id + ":" + branch.status).join(",")} offers={onMap} focus={focus} />
    </Modal>}
    {state && modal === "stores" && <Modal title="Lojas e produtos online" {...modalProps} wide>
      <Retailers state={state} items={online} connected={connected && !sending} scan={id => void scan(id)} history={openHistory} />
    </Modal>}
    {state && modal === "product" && openGroup && detail && <Modal title={openGroup.title} {...modalProps} wide>
      <TabsRoot value={detail.tab} onValueChange={tab => setDetail({ ...detail, tab: tab as DetailTab })} className="stack g-4">
        <TabsList aria-label="Stock do produto">
          <TabsTrigger value="online">Online ({openGroup.items.filter(item => onlineIds.has(item.id)).length} lojas)</TabsTrigger>
          <TabsTrigger value="physical">Lojas físicas ({groupBranches(openGroup, allStock).length})</TabsTrigger>
        </TabsList>
        <TabsContent value="online"><OnlineOffers state={state} items={openGroup.items.filter(item => onlineIds.has(item.id))} history={openHistory} />
          {state.watches.some(watch => watch.id === openGroup.key) && <WatchSearches state={state} id={openGroup.key} />}</TabsContent>
        <TabsContent value="physical" className="stack g-4">
          <div className="map-toolbar">
            {activeRadius && (detail.allDistances || detailOffers.length > 0) &&
              <Button variant="ghost" size="sm" onClick={() => setDetail({ ...detail, allDistances: !detail.allDistances })}>
                {detail.allDistances ? "Limitar a " + activeRadius + " km" : "Mostrar todas as distâncias"}
              </Button>}
            {detailOffers.some(offer => offer.branch.coordinates) && <Button variant="outline" size="sm"
              onClick={() => showMap({ products: [...detailIds], allDistances: detail.allDistances })}><Icon name="map" />Ver no mapa</Button>}
          </div>
          <PhysicalStock state={state} items={openGroup.items.filter(item => physicalIds.has(item.id))}
            offers={detailOffers} radius={detail.allDistances ? "" : activeRadius}
            showMap={selected => showMap({ ...selected, products: [...detailIds], allDistances: detail.allDistances })}
            history={openHistory} clearRadius={() => setDetail({ ...detail, allDistances: true })} />
        </TabsContent>
      </TabsRoot>
    </Modal>}
    {state && modal === "history" && history && <Modal title={productName(state, history) + " · " + history.store} {...modalProps} wide>
      <History item={history} currency={state.markets[history.storeId]?.currency} />
    </Modal>}
  </>;
}

const root = document.getElementById("root");
if (!root) throw new Error("Dashboard root missing");
createRoot(root).render(<App />);
