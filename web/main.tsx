import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Offers, History, PhysicalStock, ProductLink, Retailers } from "./dashboard.js";
import { branchesOf, distanceKm, mapProduct, money, productName, request, time, useLocal, useMonitor, visibleBranch,
  type Coordinates, type Product } from "./data.js";
import { StockMap, type MapFocus } from "./map.js";
import { Settings } from "./settings.js";
import "./theme.css";

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} aria-labelledby="modal-title" onClose={close}>
    <div className="section-heading"><h2 id="modal-title">{title}</h2>
      <button type="button" onClick={() => dialog.current?.close()}>Fechar</button></div>
    {children}
  </dialog>;
}

function App() {
  const { state, connected } = useMonitor();
  const [models, setModels] = useLocal<string[]>("models", []);
  const [market, setMarket] = useLocal("market", "");
  const [radius, setRadius] = useLocal("radius", "");
  const [location, setLocation] = useLocal<Coordinates | null>("location", null);
  const [mapSelection, setMapSelection] = useLocal("map-product", "");
  const [coordinateDraft, setCoordinateDraft] = useLocal<[string, string]>("coordinate-draft", ["", ""]);
  const [modal, setModal] = useState<"filters" | "settings" | "map" | "history">();
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [history, setHistory] = useState<Product>();
  const [message, setMessage] = useState("");
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [scanStart, setScanStart] = useState<typeof state>();
  const header = useRef<HTMLElement>(null);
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
      setMessage(accepted ? "Verificação agendada." : "As lojas estão em pausa, na fila ou em verificação.");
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
  const close = () => setModal(undefined);
  const showMap = (selected?: MapFocus) => { setFocus(selected ?? null); setModal("map"); };
  const busy = sending || (!!scanStart && scanStart === state) || Boolean(state && (state.monitor.busy.length || state.monitor.queued.length));
  const monitorStatus = !connected ? (state ? "Sem ligação ao monitor" : "A ligar…") :
    state?.monitor.stopping ? "A parar" : state?.monitor.busy.length ? "A verificar " + state.monitor.busy.length + " loja(s)" :
      state?.monitor.queued.length ? state.monitor.queued.length + " loja(s) na fila" : "Monitor ativo";
  const chosen = state?.products.filter(item => !models.length || models.includes(item.model)) ?? [];
  const online = chosen.filter(item => !market || state?.markets[item.storeId]?.code === market);
  const physical = chosen.filter(item => item.enabled && state?.pickupRetailers.includes(item.storeId));
  const options = new Map(state ? physical.map(item => [mapProduct(state, item), productName(state, item)]) : []);
  const activeRadius = location ? radius : "";
  const stock = state ? physical.flatMap(item => branchesOf(item.physicalBranches).filter(visibleBranch).map(branch => ({
    branch, item, product: productName(state, item),
    km: location && branch.coordinates ? distanceKm(location, branch.coordinates) : null,
  }))).filter(entry => !activeRadius || entry.km !== null && entry.km <= Number(activeRadius))
    .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity)) : [];
  const onMap = state ? stock.filter(entry => focus?.product
    ? entry.item.id === focus.product : !options.has(mapSelection) || mapProduct(state, entry.item) === mapSelection) : [];
  const latest = Math.max(0, ...online.map(item => item.at ?? 0));
  const alertState: Record<string, string> = { pending: "Pendente", sending: "A enviar", sent: "Enviado", failed: "Falhou",
    uncertain: "Envio por confirmar", disabled: "Desativado" };

  return <>
    <header className="masthead" ref={header}><div className="shell mast-content">
      <div><p className="eyebrow">Portugal · PlayStation e Xbox</p><h1>Monitor de Consolas</h1></div>
      <div className="mast-actions">
        <span id="monitor-state" role="status">{monitorStatus}</span>
        <button aria-haspopup="dialog" disabled={!state} onClick={() => setModal("filters")}>Filtros</button>
        <button aria-haspopup="dialog" disabled={!state} onClick={() => setModal("settings")}>Definições</button>
        <button id="check-all" className="primary" aria-busy={busy} disabled={!connected || busy || state?.monitor.stopping ||
          !state?.stores.some(shop => shop.enabled)} onClick={() => void scan()}>{busy ? "A verificar…" : "Verificar agora"}</button>
      </div>
    </div></header>
    <main className="shell">
      <p id="message" role="status">{message}</p>
      <nav className="view-nav" aria-label="Canais de venda"><a href="#online">Compra online</a><a href="#physical">Stock em loja física</a></nav>
      {state && <>
        <section id="online" aria-labelledby="offers-title">
          <div className="section-heading"><h2 id="offers-title">Melhores preços online</h2><span>{latest ? "Atualizado " + time(latest) : "À espera da primeira verificação"}</span></div>
          <Offers state={state} items={online} models={models} />
        </section>
        <section id="physical" aria-labelledby="physical-title">
          <div className="section-heading"><h2 id="physical-title">Stock em loja física</h2><button onClick={() => showMap()}>Abrir mapa de stock</button></div>
          <PhysicalStock state={state} items={physical} offers={stock} radius={activeRadius} showMap={showMap} />
        </section>
        <section aria-labelledby="retailers-title">
          <div className="section-heading"><h2 id="retailers-title">Lojas e produtos online</h2><span>Última tentativa por produto</span></div>
          <Retailers state={state} items={online} connected={connected && !sending} scan={id => void scan(id)}
            history={item => { setHistory(item); setModal("history"); }} />
        </section>
        <section className="panel" aria-labelledby="alerts-title"><h2 id="alerts-title">Histórico de alertas</h2>
          <div id="alerts">{state.alerts.length ? state.alerts.map(alert => {
            const item = state.products.find(product => product.id === alert.productId);
            return <article className="alert" key={alert.id + ":" + alert.channel}>
              {item && <><ProductLink state={state} item={item} /> · {item.store}</>}
              <p>{alert.reasons}{alert.cents !== null && " · " + money(alert.cents, item ? state.markets[item.storeId]?.currency : undefined)}</p>
              <small>{time(alert.at)} · {alert.channel === "windows" ? "Windows" : "Telegram"} · {alertState[alert.state] ?? alert.state}{alert.error && " · " + alert.error}</small>
            </article>;
          }) : <p className="muted">Ainda não há alertas.</p>}</div>
        </section>
      </>}
    </main>
    {state && modal === "filters" && <Modal title="Filtros" close={close}>
      <fieldset className="model-filter"><legend>Filtrar por modelo</legend>
        <div id="model-options">{Object.entries(state.models).map(([id, title]) => <label key={id}>
          <input type="checkbox" checked={models.includes(id)} onChange={event =>
            setModels(event.target.checked ? [...models, id] : models.filter(model => model !== id))} /> {title}
        </label>)}</div>
        <button disabled={!models.length} onClick={() => setModels([])}>Mostrar todos</button>
      </fieldset>
      <div className="map-toolbar"><label htmlFor="market-filter">Mercado</label>
        <select id="market-filter" value={market} onChange={event => setMarket(event.target.value)}>
          <option value="">Todos os mercados</option><option value="PT">Portugal</option><option value="EU">União Europeia</option><option value="US">Estados Unidos</option>
        </select><span className="muted">Ofertas internacionais com entrega confirmada para Portugal</span>
      </div>
      <div className="map-toolbar">
        {navigator.geolocation && isSecureContext && <button onClick={locate} disabled={locating}>{locating ? "A obter localização…" :
          location ? "Atualizar localização" : "Usar a minha localização"}</button>}
        <label htmlFor="stock-radius">Distância</label>
        <select id="stock-radius" disabled={!location} value={activeRadius} onChange={event => setRadius(event.target.value)}>
          <option value="">Qualquer distância</option>
          {[10, 25, 50, 100].map(km => <option key={km} value={km}>Até {km} km</option>)}
        </select>
        {location && <button disabled={locating} onClick={() => { setLocation(null); setRadius(""); setCoordinateDraft(["", ""]); }}>Limpar localização</button>}
        <span role="status" className="muted">{locationMessage || (location ? "Distâncias em linha reta. Localização guardada neste browser." : "")}</span>
      </div>
      <details className="mb-3"><summary>Indicar coordenadas</summary>
        <form className="map-toolbar mt-2" onSubmit={manualLocation}>
          <label>Latitude <input type="number" min="-90" max="90" step="any" required value={coordinateDraft[0]}
            onChange={event => setCoordinateDraft([event.target.value, coordinateDraft[1]])} /></label>
          <label>Longitude <input type="number" min="-180" max="180" step="any" required value={coordinateDraft[1]}
            onChange={event => setCoordinateDraft([coordinateDraft[0], event.target.value])} /></label>
          <button>Usar coordenadas</button>
        </form>
      </details>
      <div className="map-toolbar"><label htmlFor="stock-map-product">Produto no mapa</label>
        <select id="stock-map-product" value={options.has(mapSelection) ? mapSelection : ""} onChange={event => setMapSelection(event.target.value)}>
          <option value="">Todos os produtos</option>{[...options].sort((a, b) => a[1].localeCompare(b[1], "pt")).map(([id, title]) =>
            <option key={id} value={id}>{title}</option>)}
        </select>
      </div>
    </Modal>}
    {state && modal === "settings" && <Modal title="Definições" close={close}><Settings state={state} connected={connected} /></Modal>}
    {modal === "map" && <Modal title="Mapa de stock físico" close={close}>
      <StockMap key={onMap.map(({ item, branch }) => item.id + ":" + branch.id + ":" + branch.status).join(",")} offers={onMap} focus={focus} />
    </Modal>}
    {state && modal === "history" && history && <Modal title={productName(state, history) + " · " + history.store} close={close}>
      <History item={history} currency={state.markets[history.storeId]?.currency} />
    </Modal>}
  </>;
}

const root = document.getElementById("root");
if (!root) throw new Error("Dashboard root missing");
createRoot(root).render(<App />);
