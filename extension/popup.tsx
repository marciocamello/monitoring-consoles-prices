import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";

type Config = { baseUrl: string; token: string };
type ProductRow = {
  id: string; storeId: string; store: string; model: string; url: string;
  enabled: number; status: string | null; cents: number | null;
  deliveryPortugal: number | null; lastPrice: number | null;
};
type WatchRow = { id: string; family: string; category: string; active: number; threshold: number | null };
type ListingRow = { id: string; storeId: string; family: string; title: string; watchId?: string | null; url: string };
type AlertRow = { id: number; productId: string; at: number; reasons: string; cents: number | null; channel: string };
type ExtensionState = {
  monitor: { busy: string[]; queued: string[]; stopping: boolean };
  products: ProductRow[];
  watches: WatchRow[];
  listings: ListingRow[];
  alerts: AlertRow[];
  models: Record<string, string>;
  markets: Record<string, { code: string; currency: string }>;
};
type PreviewResult = {
  token: string; title: string; url: string; store: string; currency: string;
  family: string; reference: string; referenceVerified: boolean;
  observation: { status: string; cents: number | null; seller: string | null };
};

const defaultConfig: Config = { baseUrl: "http://127.0.0.1:4177", token: "" };
const statusLabels: Record<string, string> = {
  IN_STOCK: "Em stock", OUT_OF_STOCK: "Sem stock", UNKNOWN: "Por confirmar",
  BLOCKED: "Bloqueado", LISTING_UNAVAILABLE: "Indisponível", ERROR: "Erro",
};

function money(cents: number | null, currency = "EUR") {
  if (cents === null) return "—";
  return new Intl.NumberFormat("pt-PT", { style: "currency", currency }).format(cents / 100);
}

function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return u.origin + u.pathname.replace(/\/$/, "");
  } catch {
    return raw;
  }
}

async function api<T>(config: Config, path: string, body?: unknown): Promise<T> {
  const base = config.baseUrl.replace(/\/+$/, "");
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "x-extension-token": config.token.trim(),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Pedido falhou (HTTP " + response.status + ")");
  return data;
}

function Popup() {
  const [config, setConfig] = useState<Config>(defaultConfig);
  const [draft, setDraft] = useState<Config>(defaultConfig);
  const [showConfig, setShowConfig] = useState(false);
  const [state, setState] = useState<ExtensionState | null>(null);
  const [tab, setTab] = useState<"products" | "alerts">("products");
  const [activeTab, setActiveTab] = useState<{ id?: number; windowId?: number; url?: string; title?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [category, setCategory] = useState("Geral");
  const [threshold, setThreshold] = useState("");

  async function refresh(current: Config) {
    if (!current.token.trim()) {
      setState(null);
      setShowConfig(true);
      return;
    }
    try {
      const next = await api<ExtensionState>(current, "/api/extension/state");
      setState(next);
      setNotice(prev => prev?.error ? null : prev);
      void chrome.runtime.sendMessage({ type: "refresh-badge" }).catch(() => undefined);
    } catch (error) {
      setState(null);
      setNotice({ text: error instanceof Error ? error.message : "Sem ligação ao monitor local.", error: true });
    }
  }

  useEffect(() => {
    void chrome.storage.local.get<{ baseUrl?: string; token?: string }>(["baseUrl", "token"]).then(stored => {
      const loaded: Config = { baseUrl: stored.baseUrl || defaultConfig.baseUrl, token: stored.token || "" };
      setConfig(loaded);
      setDraft(loaded);
      if (!loaded.token) setShowConfig(true);
      void refresh(loaded);
    });
    const syncActiveTab = () => {
      void chrome.tabs.query({ active: true, currentWindow: true }).then(tabs => {
        const next = tabs[0] ?? null;
        setActiveTab(prev => {
          if (prev?.url !== next?.url) {
            setPreview(null);
            setNotice(null);
          }
          return next;
        });
      });
    };
    syncActiveTab();
    const onActivated = () => syncActiveTab();
    const onUpdated = (_tabId: number, changeInfo: { url?: string; title?: string; status?: string }, tabInfo: chrome.tabs.Tab) => {
      if (changeInfo.url || changeInfo.title || changeInfo.status === "complete") {
        setActiveTab(prev => {
          if (prev && prev.id !== tabInfo.id) return prev;
          if (prev?.url !== tabInfo.url) {
            setPreview(null);
            setNotice(null);
          }
          return tabInfo;
        });
      }
    };
    chrome.tabs.onActivated?.addListener(onActivated);
    chrome.tabs.onUpdated?.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated?.removeListener(onActivated);
      chrome.tabs.onUpdated?.removeListener(onUpdated);
    };
  }, []);

  async function saveConfig(event: FormEvent) {
    event.preventDefault();
    const cleaned: Config = { baseUrl: draft.baseUrl.trim() || defaultConfig.baseUrl, token: draft.token.trim() };
    await chrome.storage.local.set(cleaned);
    setConfig(cleaned);
    setShowConfig(false);
    setNotice({ text: "Configuração guardada." });
    await refresh(cleaned);
  }

  async function captureActiveHtml(): Promise<{ url: string; html: string }> {
    if (!activeTab?.id || !activeTab.url || !/^https:\/\//i.test(activeTab.url)) {
      throw new Error("Abre primeiro a ficha HTTPS de um produto numa loja suportada.");
    }
    const injected = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: () => document.documentElement.outerHTML,
    });
    const html = injected[0]?.result;
    if (typeof html !== "string" || !html.length) throw new Error("Não foi possível ler o HTML da aba atual.");
    return { url: activeTab.url, html };
  }

  async function observeCurrentTab() {
    setBusy(true);
    setNotice(null);
    try {
      const captured = await captureActiveHtml();
      const result = await api<{
        matched: boolean;
        results?: { store: string; status: string; cents: number | null; currency: string }[];
      }>(config, "/api/extension/observe", captured);
      if (!result.matched || !result.results?.length) {
        setNotice({ text: "Esta ficha ainda não está monitorizada. Usa 'Ler ficha desta aba' para a adicionar.", error: true });
      } else {
        const first = result.results[0]!;
        setNotice({ text: `${first.store}: ${statusLabels[first.status] ?? first.status} (${money(first.cents, first.currency)}) atualizado no monitor.` });
        await refresh(config);
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Falha ao atualizar observação.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function previewCurrentTab() {
    setBusy(true);
    setNotice(null);
    setPreview(null);
    try {
      const captured = await captureActiveHtml();
      const result = await api<PreviewResult>(config, "/api/extension/preview", {
        ...captured,
        category: category.trim() || "Geral",
      });
      setPreview(result);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Não foi possível validar esta ficha.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function addPreview() {
    if (!preview) return;
    setBusy(true);
    setNotice(null);
    try {
      const limit = threshold.trim() ? Math.round(Number(threshold) * 100) : null;
      await api(config, "/api/extension/add", { token: preview.token, threshold: limit });
      setPreview(null);
      setThreshold("");
      setNotice({ text: "Produto adicionado ao catálogo e verificação agendada." });
      await refresh(config);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Falha ao adicionar produto.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function triggerCheck() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api<{ accepted: number }>(config, "/api/extension/check", {});
      setNotice({ text: res.accepted ? `Verificação agendada (${res.accepted} lojas).` : "Nenhuma nova loja agendada agora." });
      await refresh(config);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Falha ao agendar verificação.", error: true });
    } finally {
      setBusy(false);
    }
  }

  const currentUrlKey = activeTab?.url ? normalizeUrl(activeTab.url) : "";
  const matchedProduct = state?.products.find(item => normalizeUrl(item.url) === currentUrlKey);
  const canInspectTab = Boolean(activeTab?.url && /^https:\/\//i.test(activeTab.url));
  const monitorBusy = Boolean(state && (state.monitor.busy.length || state.monitor.queued.length));

  const groups = (() => {
    if (!state) return [];
    const byKey = new Map<string, { key: string; title: string; best?: ProductRow; count: number }>();
    const listingMap = new Map(state.listings.map(item => [item.id, item]));
    const watchMap = new Map(state.watches.map(item => [item.id, item]));
    for (const item of state.products) {
      if (!item.enabled) continue;
      const listing = listingMap.get(item.id);
      const key = item.model === "general" ? listing?.watchId ?? item.id : item.model;
      const title = item.model === "general" ? watchMap.get(key)?.family ?? listing?.family ?? item.id : state.models[item.model] ?? item.model;
      const entry = byKey.get(key) ?? { key, title, count: 0 };
      const deliverable = state.markets[item.storeId]?.code === "PT" || item.deliveryPortugal === 1;
      if (item.status === "IN_STOCK" && item.cents !== null && deliverable) {
        entry.count += 1;
        if (!entry.best || (entry.best.cents ?? Infinity) > item.cents) entry.best = item;
      }
      byKey.set(key, entry);
    }
    return [...byKey.values()];
  })();

  return <div className="ext-shell">
    <header className="ext-header">
      <div className="ext-brand">
        <strong>Monitor de Produtos</strong>
        <span className="ext-status">
          <span className={"ext-dot" + (state ? monitorBusy ? " ext-dot--busy" : " ext-dot--on" : "")} />
          {state ? monitorBusy ? `A verificar (${state.monitor.busy.length})` : "Monitor ligado" : "Sem ligação"}
        </span>
      </div>
      <div className="ext-actions">
        <button type="button" className="btn btn--ghost" onClick={() => void chrome.tabs.create({ url: config.baseUrl })}>Painel</button>
        {activeTab?.windowId !== undefined && typeof chrome.sidePanel?.open === "function" && (
          <button type="button" className="btn btn--ghost" title="Abrir no painel lateral"
            onClick={() => void chrome.sidePanel.open({ windowId: activeTab.windowId! }).catch(() => undefined)}>Lateral</button>
        )}
        <button type="button" className="btn btn--ghost" onClick={() => setShowConfig(!showConfig)}>Config</button>
      </div>
    </header>

    <main className="ext-main">
      {showConfig && <form className="card" onSubmit={event => void saveConfig(event)}>
        <div className="card__title">Ligação ao monitor local</div>
        <div className="field">
          <label htmlFor="ext-url">Endereço local</label>
          <input id="ext-url" className="input mono" value={draft.baseUrl}
            onChange={event => setDraft({ ...draft, baseUrl: event.target.value })} placeholder="http://127.0.0.1:4177" required />
        </div>
        <div className="field">
          <label htmlFor="ext-token">Token da extensão (copia em Definições no painel)</label>
          <input id="ext-token" className="input mono" type="password" value={draft.token}
            onChange={event => setDraft({ ...draft, token: event.target.value })} placeholder="64 caracteres hex" required />
        </div>
        <div className="row">
          <button type="submit" className="btn btn--primary">Guardar e ligar</button>
          <button type="button" className="btn" onClick={() => setShowConfig(false)}>Fechar</button>
        </div>
      </form>}

      {notice && <div className={"notice" + (notice.error ? " notice--error" : "")} role="status">{notice.text}</div>}

      {state && <section className="card">
        <div className="card__head">
          <span className="card__title">Aba atual</span>
          {matchedProduct && <span className={"badge badge--" + (matchedProduct.status ?? "UNKNOWN")}>
            {statusLabels[matchedProduct.status ?? ""] ?? "Por verificar"}
          </span>}
        </div>
        {canInspectTab ? <>
          <span className="muted">{activeTab?.title || activeTab?.url}</span>
          {matchedProduct ? <div className="row">
            <span className="muted">Já monitorizado em <strong>{matchedProduct.store}</strong> · {money(matchedProduct.cents ?? matchedProduct.lastPrice, state.markets[matchedProduct.storeId]?.currency)}</span>
            <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void observeCurrentTab()}>
              {busy ? "A enviar…" : "Atualizar desta aba"}
            </button>
          </div> : <div className="row">
            <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void previewCurrentTab()}>
              {busy ? "A ler ficha…" : "Ler ficha desta aba"}
            </button>
          </div>}
          {preview && <div className="preview">
            <div className="card__title">{preview.title}</div>
            <div className="muted">{preview.store} · vendedor: <strong>{preview.observation.seller}</strong> · {money(preview.observation.cents, preview.currency)} ({statusLabels[preview.observation.status] ?? preview.observation.status})</div>
            <div className="row">
              <div className="field">
                <label htmlFor="ext-cat">Categoria</label>
                <input id="ext-cat" className="input" value={category} onChange={event => setCategory(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="ext-limit">Preço máx. (opcional)</label>
                <input id="ext-limit" className="input" type="number" min="0.01" step="0.01" placeholder="EUR"
                  value={threshold} onChange={event => setThreshold(event.target.value)} />
              </div>
            </div>
            <div className="row">
              <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void addPreview()}>Guardar e monitorizar</button>
              <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>Cancelar</button>
            </div>
          </div>}
        </> : <span className="muted">Abre uma página HTTPS de produto numa loja suportada (Worten, FNAC, Darty, PcComponentes, etc.) para ler ou atualizar diretamente do browser.</span>}
      </section>}

      {state && <>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="tabs" style={{ flex: 1 }}>
            <button type="button" className={"tab" + (tab === "products" ? " tab--active" : "")} onClick={() => setTab("products")}>
              Produtos ({groups.length})
            </button>
            <button type="button" className={"tab" + (tab === "alerts" ? " tab--active" : "")} onClick={() => setTab("alerts")}>
              Alertas ({state.alerts.length})
            </button>
          </div>
          <button type="button" className="btn" disabled={busy || monitorBusy} onClick={() => void triggerCheck()}>
            Verificar
          </button>
        </div>

        {tab === "products" ? <ul className="list">
          {groups.map(group => <li key={group.key} className="item">
            <div className="item__body">
              <span className="item__name">{group.title}</span>
              <span className="muted">
                {group.best ? <>
                  <a href={group.best.url} target="_blank" rel="noopener noreferrer">{group.best.store}</a> · {group.count} {group.count === 1 ? "oferta" : "ofertas"}
                </> : "Sem oferta confirmada"}
              </span>
            </div>
            <span className={"item__price" + (group.best ? "" : " muted")}>
              {group.best ? money(group.best.cents, state.markets[group.best.storeId]?.currency) : "—"}
            </span>
          </li>)}
        </ul> : <ul className="list">
          {state.alerts.length ? state.alerts.slice(0, 20).map(alert => <li key={alert.id + ":" + alert.channel} className="item">
            <div className="item__body">
              <span className="item__name">{alert.reasons}</span>
              <span className="muted">{new Date(alert.at).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })} · {alert.channel}</span>
            </div>
            <span className="item__price">{money(alert.cents)}</span>
          </li>) : <li className="card muted">Ainda sem alertas registados.</li>}
        </ul>}
      </>}
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<Popup />);
