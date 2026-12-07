import { useState, type FormEvent } from "react";
import { money, parseJson, request, stateLabels, time, useLocal, type Snapshot } from "./data.js";
import { Button, Input, Switch, TabsContent, TabsList, TabsRoot, TabsTrigger } from "./ui/form.js";

type Candidate = { url: string; title: string; store: string; tracked: boolean; source?: "store" | "google" };
type SearchLink = { name: string; url: string };
type Preview = { token: string; title: string; store: string; currency: string;
  family: string; reference: string; referenceVerified: boolean;
  observation: { cents: number; seller: string; status: string } };
const empty = { url: "", category: "", family: "", brand: "", reference: "", threshold: "" };
const fields = [
  { key: "url", label: "Ficha de uma loja (opcional)", placeholder: "https://loja.pt/produto/...", type: "url" },
  { key: "category", label: "Categoria", placeholder: "Armazenamento" },
  { key: "family", label: "Produto", placeholder: "SSD NV1" },
  { key: "brand", label: "Marca", placeholder: "Kingston" },
  { key: "reference", label: "Referência do fabricante ou EAN", placeholder: "Detetada na ficha quando disponível" },
  { key: "threshold", label: "Preço máximo (opcional)", placeholder: "Na moeda da loja", type: "number" },
] as const;

export function Catalog({ state, connected }: { state: Snapshot; connected: boolean }) {
  const [query, setQuery] = useLocal("catalog-query", "");
  const [external, setExternal] = useLocal("catalog-search-stores", true);
  const [google, setGoogle] = useLocal("catalog-search-google", false);
  const [draft, setDraft] = useLocal("catalog-draft", empty);
  const [editing, setEditing] = useLocal<string | null>("catalog-editing-watch", null);
  const [attaching, setAttaching] = useLocal<string | null>("catalog-attaching", null);
  const [results, setResults] = useState<Candidate[]>([]);
  const [searchLinks, setSearchLinks] = useState<SearchLink[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState(editing || attaching ? "add" : "search");
  async function run(action: () => Promise<void>) {
    if (busy || !connected) return;
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Pedido falhou."); }
    finally { setBusy(false); }
  }
  function selectUrl(url: string) {
    setDraft({ ...(editing ? empty : draft), url });
    setEditing(null);
    setAttaching(null);
    setPreview(undefined);
    setMessage("");
    setTab("add");
  }
  function edit(item: Snapshot["watches"][number]) {
    setDraft({ ...empty, category: item.category, family: item.family, brand: item.brand, reference: item.reference });
    setEditing(item.id);
    setAttaching(null);
    setPreview(undefined);
    setMessage("");
    setTab("add");
  }
  function finishEditing() {
    setEditing(null);
    setAttaching(null);
    setDraft(empty);
    setTab("manage");
  }
  function search(event: FormEvent) {
    event.preventDefault();
    const term = query.trim();
    if (/^https:\/\//i.test(term)) return selectUrl(term);
    if (!term || term.length > 100) {
      setMessage("Introduz um nome ou referência com até 100 caracteres.");
      return;
    }
    void run(async () => {
      setResults([]);
      setSearchLinks([]);
      const result = await request<{ candidates: Candidate[]; notice?: string; searchLinks: SearchLink[] }>(
        "/api/catalog/search", state.csrf, { query: term, external, google: external && state.googleSearchConfigured && google });
      setResults(result.candidates);
      setSearchLinks(result.searchLinks);
      setMessage([result.candidates.length ? "" : "Nenhum anúncio encontrado.", result.notice].filter(Boolean).join(" "));
    });
  }
  function inspect(event: FormEvent) {
    event.preventDefault();
    setPreview(undefined);
    void run(async () => {
      const { url, family, brand, reference } = draft;
      const category = draft.category || "Geral";
      if (editing || !url) {
        await request("/api/catalog/watch", state.csrf, { id: editing ?? undefined, category, family, brand, reference,
          threshold: draft.threshold ? Math.round(Number(draft.threshold) * 100) : null });
        finishEditing();
        setMessage(editing ? "Alterações guardadas." : "Produto guardado. Pesquisa agendada nas lojas ativas.");
        return;
      }
      const imported = await request<Preview>("/api/catalog/preview", state.csrf, { url, category, family, brand, reference });
      setDraft({ ...draft, category, family: imported.family, reference: imported.referenceVerified ? imported.reference : reference });
      setPreview(imported);
    });
  }
  return <TabsRoot value={tab} onValueChange={setTab} className="stack g-5">
    <TabsList aria-label="Opções do catálogo">
      <TabsTrigger value="search">Pesquisar</TabsTrigger>
      <TabsTrigger value="add">{editing ? "Editar produto" : "Adicionar"}</TabsTrigger>
      <TabsTrigger value="manage">Produtos guardados{state.watches.length > 0 && " · " + state.watches.length}</TabsTrigger>
    </TabsList>
    <TabsContent value="search" className="stack g-4">
      <form onSubmit={search} className="stack">
        <label htmlFor="catalog-query" className="pm-field__label">Nome, referência ou URL</label>
        <div className="map-toolbar nowrap">
          <Input id="catalog-query" type="search" placeholder="Ex. Kingston NV1 1 TB" required maxLength={350}
            value={query} onChange={event => setQuery(event.target.value)} />
          <Button disabled={busy || !connected}>Pesquisar</Button>
        </div>
        <label className="pm-check muted">
          <input type="checkbox" checked={external} onChange={event => setExternal(event.target.checked)} />
          Pesquisar também nos sites das lojas
        </label>
        {state.googleSearchConfigured && <label className="pm-check muted">
          <input type="checkbox" checked={external && google} disabled={!external} onChange={event => setGoogle(event.target.checked)} />
          Incluir resultados do Google na lista (envia a pesquisa ao Google)
        </label>}
      </form>
      {results.length > 0 && <ul className="stack g-2 bare">{results.map((item, index) =>
        <li key={item.url} className={"pm-result" + (item.tracked ? " pm-result--tracked" : "")}>
          <span className="pm-result__rank">{index + 1}</span>
          <div className="pm-result__body"><a className="pm-result__title" href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
            <span className="pm-result__meta"><span>{state.stores.find(shop => shop.id === item.store)?.name ?? item.store}</span>
              {item.source && <span>{item.source === "google" ? "Encontrado no Google · por validar" : "Pesquisa da loja · por validar"}</span>}
              {item.tracked && <span className="pm-badge pm-badge--IN_STOCK">Já monitorizado</span>}</span></div>
          {!item.tracked && <Button type="button" size="sm" variant={index === 0 ? "primary" : "outline"} onClick={() => selectUrl(item.url)}>Validar</Button>}
        </li>)}</ul>}
      {searchLinks.length > 0 && <div className="stack g-2 muted">
        <p>{results.length ? "Ver mais resultados" : "Pesquisa fora da app e cola o URL da ficha em Adicionar."}</p>
        <ul className="chips bare">{searchLinks.map(link => <li key={link.url}>
          <a className="chip" href={link.url} target="_blank" rel="noopener noreferrer">{link.name}</a>
        </li>)}</ul>
      </div>}
    </TabsContent>
    <TabsContent value="add" className="stack g-4">
      <form onSubmit={inspect} className="form-grid">
        {fields.filter(field => (!editing || field.key !== "threshold" && field.key !== "url") && (!attaching || field.key !== "threshold")).map(field => {
          const type = "type" in field ? field.type : "text";
          return <div key={field.key} className={"pm-field" + (field.key === "url" ? " span-2" : "")}>
            <label className="pm-field__label" htmlFor={"listing-" + field.key}>{field.label}</label>
            <Input id={"listing-" + field.key} type={type} className={field.key === "url" || field.key === "reference" ? "mono" : ""} required={field.key === "family" && !draft.url} readOnly={Boolean(attaching && field.key === "url")} placeholder={field.placeholder}
              maxLength={type === "url" ? 350 : 100} min={type === "number" ? "0.01" : undefined}
              step={type === "number" ? "0.01" : undefined} value={draft[field.key]} onChange={event => {
                setDraft({ ...draft, [field.key]: event.target.value });
                if (field.key !== "threshold") setPreview(undefined);
              }} />
          </div>;
        })}
        <div className="span-2 form-actions">
          {(editing || attaching) && <Button type="button" variant="outline" disabled={busy} onClick={finishEditing}>Cancelar</Button>}
          <Button disabled={busy || !connected}>{editing ? "Guardar alterações" : draft.url ? "Consultar ficha" : "Guardar produto"}</Button>
        </div>
      </form>
      {preview && <div className="preview-box">
        <div><strong>{preview.title}</strong>
          <p className="muted">{preview.store} · vendido por {preview.observation.seller}</p>
          <p className="muted">{preview.referenceVerified ? "Referência confirmada " + preview.reference : "Ficha da loja verificada"}</p></div>
        <div className="map-toolbar"><span className="pm-price__value preview-price">{money(preview.observation.cents, preview.currency)}</span>
          <span className={"pm-badge pm-badge--" + preview.observation.status}>{stateLabels[preview.observation.status] ?? preview.observation.status}</span></div>
        <Button disabled={busy || !connected} onClick={() => void run(async () => {
          const limit = draft.threshold ? Math.round(Number(draft.threshold) * 100) : null;
          await request("/api/catalog/add", state.csrf, { token: preview.token, threshold: limit, watchId: attaching ?? undefined });
          setPreview(undefined); finishEditing(); setMessage(attaching ? "Oferta associada ao produto." : "Produto guardado. Pesquisa agendada nas lojas ativas.");
        })}>{attaching ? "Associar oferta" : "Guardar produto e monitorizar"}</Button>
      </div>}
    </TabsContent>
    <TabsContent value="manage" className="stack">
      {state.watches.length ? state.watches.map(item => {
        const builtin = item.id in state.models;
        return <div key={item.id} className="stack g-2">
          <Listing item={item} stores={state.listings.filter(row => row.watchId === item.id).map(row => row.storeId)} state={state} connected={connected && !busy}
            edit={builtin ? undefined : () => edit(item)} save={action => void run(async () => {
              await action();
              setMessage("Definições do produto guardadas.");
            })} />
          {!builtin && <WatchSearches state={state} id={item.id} add={connected && !busy ? (url, done) => void run(async () => {
            await request("/api/catalog/watch/candidate", state.csrf, { watchId: item.id, url });
            done();
            setMessage("Alternativa guardada para comparação.");
          }) : undefined} attach={url => {
            selectUrl(url);
            setDraft({ ...empty, url, category: item.category, family: item.family, brand: item.brand, reference: item.reference });
            setAttaching(item.id);
          }} />}
        </div>;
      }) : <p className="empty">Ainda não guardaste produtos. Em Adicionar, guarda um produto pelo nome.</p>}
    </TabsContent>
    {(busy || message) && <div role="status" className="pm-notice"><span className="pm-notice__body">{busy ? "A consultar…" : message}</span></div>}
  </TabsRoot>;
}

function Listing({ item, stores, state, connected, save, edit }: { item: Snapshot["watches"][number]; stores: string[]; state: Snapshot;
  connected: boolean; save: (action: () => Promise<void>) => void; edit?: () => void }) {
  const [limit, setLimit] = useLocal("listing-limit:" + item.id, item.threshold === null ? "" : String(item.threshold / 100));
  const [active, setActive] = useLocal("listing-active:" + item.id, Boolean(item.active));
  return <form className="pm-result" onSubmit={event => {
    event.preventDefault();
    save(async () => {
      await request("/api/catalog/settings", state.csrf, { id: item.id, active, threshold: limit ? Math.round(Number(limit) * 100) : null });
    });
  }}>
    <div className="pm-result__body"><span className="pm-result__title">{item.family}</span>
      <span className="pm-result__meta"><span>{[...new Set(stores)].map(id => state.stores.find(shop => shop.id === id)?.name ?? id).join(", ")}</span>
        <span>{item.category}</span>{item.reference && <span className="mono">{item.reference}</span>}</span>
    </div>
    <span className="pm-affix affix-md"><input type="number" min="0.01" max="1000000" step="0.01" placeholder="Sem limite"
      aria-label={"Preço máximo de " + item.family} value={limit} onChange={event => setLimit(event.target.value)} /><span>máx.</span></span>
    <Switch label={item.family + " ativo"} checked={active} onChange={event => setActive(event.target.checked)} />
    <div className="form-actions">
      {edit && <Button type="button" variant="outline" size="sm" disabled={!connected} onClick={edit}>Editar</Button>}
      <Button variant="outline" size="sm" disabled={!connected}>Guardar</Button>
    </div>
  </form>;
}

export function watchAlternatives(state: Snapshot, id: string) {
  const linked = new Set(state.listings.filter(row => row.watchId === id).map(row => row.url));
  const items = new Map<string, { url: string; title: string; storeId: string; saved: boolean }>();
  for (const row of state.watchSearches.filter(result => result.watchId === id)) {
    const candidates = parseJson(row.candidates);
    if (!Array.isArray(candidates)) continue;
    for (const candidate of candidates) {
      if (typeof candidate?.title === "string" && typeof candidate.url === "string" && /^https:\/\//i.test(candidate.url)) {
        items.set(candidate.url, { url: candidate.url, title: candidate.title, storeId: row.storeId, saved: false });
      }
    }
  }
  for (const row of state.watchCandidates.filter(item => item.watchId === id)) items.set(row.url, { ...row, saved: true });
  return [...items.values()].filter(item => !linked.has(item.url));
}

export function WatchSearches({ state, id, attach, add }: { state: Snapshot; id: string; attach?: (url: string) => void;
  add?: (url: string, done: () => void) => void }) {
  const [url, setUrl] = useState("");
  const alternatives = watchAlternatives(state, id);
  const searches = new Map(state.watchSearches.filter(row => row.watchId === id).map(row => [row.storeId, row]));
  const labels: Record<string, string> = { FOUND: "Resultados encontrados", EMPTY: "Sem resultados nesta consulta", ERROR: "Consulta incompleta",
    UNSUPPORTED: "Pesquisa indisponível" };
  return <div className="stack g-2">
    {alternatives.length > 0 && <section className="stack g-2" aria-label="Alternativas para comparar">
      <strong>Alternativas para comparar · {alternatives.length}</strong>
      <ul className="stack g-2 bare">{alternatives.map(item => <li key={item.url} className="pm-result">
        <div className="pm-result__body"><a className="pm-result__title" href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
          <span className="pm-result__meta">{state.stores.find(shop => shop.id === item.storeId)?.name ?? item.storeId} · {item.saved ? "Ficha guardada" : "Encontrada na pesquisa"}</span></div>
        {attach && <Button type="button" variant="outline" size="sm" onClick={() => attach(item.url)}>Validar e associar</Button>}
      </li>)}</ul>
    </section>}
    {add && <details className="evidence"><summary>Adicionar link para comparar</summary><form className="map-toolbar" onSubmit={event => {
      event.preventDefault();
      add(url, () => setUrl(""));
    }}><Input type="url" required maxLength={350} value={url} onChange={event => setUrl(event.target.value)}
      aria-label="URL oficial da alternativa" placeholder="https://loja.pt/produto/..." /><Button size="sm">Guardar link</Button></form></details>}
    <details className="evidence"><summary>Pesquisa por loja · {searches.size} de {state.stores.length}</summary>
    <ul className="stack g-2">{state.stores.map(shop => {
      const result = searches.get(shop.id);
      return <li key={shop.id}><strong>{shop.name}</strong> · {shop.enabled ? result ? labels[result.state] ?? result.state : "À espera de pesquisa" : "Desativada"}
        {result && <span className="muted"> · {time(result.checkedAt)}{result.detail && " · " + result.detail}</span>}
      </li>;
    })}</ul></details>
  </div>;
}
