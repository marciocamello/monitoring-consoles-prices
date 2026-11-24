import { useState, type FormEvent } from "react";
import { money, request, stateLabels, useLocal, type Snapshot } from "./data.js";
import { Button, Input, Switch, TabsContent, TabsList, TabsRoot, TabsTrigger } from "./ui/form.js";

type Candidate = { url: string; title: string; store: string; tracked: boolean };
type SearchLink = { name: string; url: string };
type Preview = { token: string; title: string; store: string; currency: string;
  observation: { cents: number; seller: string; status: string } };
const empty = { url: "", category: "", family: "", brand: "", reference: "", threshold: "" };
const fields = [
  { key: "url", label: "URL da ficha", placeholder: "https://loja.pt/produto/...", type: "url" },
  { key: "category", label: "Categoria", placeholder: "Armazenamento" },
  { key: "family", label: "Produto", placeholder: "SSD NV1" },
  { key: "brand", label: "Marca", placeholder: "Kingston" },
  { key: "reference", label: "Referência do fabricante", placeholder: "SNVS/1000G" },
  { key: "threshold", label: "Preço máximo (opcional)", placeholder: "Na moeda da loja", type: "number" },
] as const;

export function Catalog({ state, connected }: { state: Snapshot; connected: boolean }) {
  const [query, setQuery] = useLocal("catalog-query", "");
  const [external, setExternal] = useLocal("catalog-search-stores", true);
  const [draft, setDraft] = useLocal("catalog-draft", empty);
  const [results, setResults] = useState<Candidate[]>([]);
  const [searchLinks, setSearchLinks] = useState<SearchLink[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState("search");
  const managed = state.listings.filter(item => item.model === "general");
  async function run(action: () => Promise<void>) {
    if (busy || !connected) return;
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Pedido falhou."); }
    finally { setBusy(false); }
  }
  function selectUrl(url: string) {
    setDraft({ ...draft, url });
    setPreview(undefined);
    setMessage("");
    setTab("add");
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
        "/api/catalog/search", state.csrf, { query: term, external });
      setResults(result.candidates);
      setSearchLinks(result.searchLinks);
      setMessage([result.candidates.length ? "" : "Nenhum anúncio encontrado.", result.notice].filter(Boolean).join(" "));
    });
  }
  function inspect(event: FormEvent) {
    event.preventDefault();
    setPreview(undefined);
    void run(async () => {
      const { url, category, family, brand, reference } = draft;
      setPreview(await request<Preview>("/api/catalog/preview", state.csrf, { url, category, family, brand, reference }));
    });
  }
  return <TabsRoot value={tab} onValueChange={setTab} className="stack g-5">
    <TabsList aria-label="Opções do catálogo">
      <TabsTrigger value="search">Pesquisar</TabsTrigger>
      <TabsTrigger value="add">Adicionar</TabsTrigger>
      <TabsTrigger value="manage">Gerir anúncios{managed.length > 0 && " · " + managed.length}</TabsTrigger>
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
      </form>
      {results.length > 0 && <ul className="stack g-2 bare">{results.map((item, index) =>
        <li key={item.url} className={"pm-result" + (item.tracked ? " pm-result--tracked" : "")}>
          <span className="pm-result__rank">{index + 1}</span>
          <div className="pm-result__body"><a className="pm-result__title" href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
            <span className="pm-result__meta"><span>{state.stores.find(shop => shop.id === item.store)?.name ?? item.store}</span>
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
        {fields.map(field => {
          const type = "type" in field ? field.type : "text";
          return <div key={field.key} className={"pm-field" + (field.key === "url" ? " span-2" : "")}>
            <label className="pm-field__label" htmlFor={"listing-" + field.key}>{field.label}</label>
            <Input id={"listing-" + field.key} type={type} className={field.key === "url" || field.key === "reference" ? "mono" : ""} required={type !== "number"} placeholder={field.placeholder}
              maxLength={type === "url" ? 350 : 100} min={type === "number" ? "0.01" : undefined}
              step={type === "number" ? "0.01" : undefined} value={draft[field.key]} onChange={event => {
                setDraft({ ...draft, [field.key]: event.target.value });
                if (field.key !== "threshold") setPreview(undefined);
              }} />
          </div>;
        })}
        <div className="span-2 form-actions">
          <Button disabled={busy || !connected}>Validar anúncio</Button>
        </div>
      </form>
      {preview && <div className="preview-box">
        <div><strong>{preview.title}</strong>
          <p className="muted">{preview.store} · vendido por {preview.observation.seller}</p></div>
        <div className="map-toolbar"><span className="pm-price__value preview-price">{money(preview.observation.cents, preview.currency)}</span>
          <span className={"pm-badge pm-badge--" + preview.observation.status}>{stateLabels[preview.observation.status] ?? preview.observation.status}</span></div>
        <Button disabled={busy || !connected} onClick={() => void run(async () => {
          const limit = draft.threshold ? Math.round(Number(draft.threshold) * 100) : null;
          await request("/api/catalog/add", state.csrf, { token: preview.token, threshold: limit });
          setPreview(undefined); setDraft(empty); setMessage("Anúncio adicionado ao monitor."); setTab("manage");
        })}>Confirmar e monitorizar</Button>
      </div>}
    </TabsContent>
    <TabsContent value="manage" className="stack">
      {managed.length ? managed.map(item => <Listing key={item.id} item={item} state={state} connected={connected && !busy}
        save={action => void run(action)} />) : <p className="empty">Ainda não adicionaste anúncios. Pesquisa um produto ou cola o URL oficial em Adicionar.</p>}
    </TabsContent>
    {(busy || message) && <div role="status" className="pm-notice"><span className="pm-notice__body">{busy ? "A consultar…" : message}</span></div>}
  </TabsRoot>;
}

function Listing({ item, state, connected, save }: { item: Snapshot["listings"][number]; state: Snapshot;
  connected: boolean; save: (action: () => Promise<void>) => void }) {
  const [limit, setLimit] = useLocal("listing-limit:" + item.id, item.threshold === null ? "" : String(item.threshold / 100));
  const [active, setActive] = useLocal("listing-active:" + item.id, Boolean(item.active));
  return <form className="pm-result" onSubmit={event => {
    event.preventDefault();
    save(async () => {
      await request("/api/catalog/settings", state.csrf, { id: item.id, active, threshold: limit ? Math.round(Number(limit) * 100) : null });
    });
  }}>
    <div className="pm-result__body"><span className="pm-result__title">{item.title}</span>
      <span className="pm-result__meta"><span>{state.stores.find(shop => shop.id === item.storeId)?.name ?? item.storeId}</span>
        <span>{item.category}</span>{item.reference && <span className="mono">{item.reference}</span>}</span></div>
    <span className="pm-affix affix-md"><input type="number" min="0.01" max="1000000" step="0.01" placeholder="Sem limite"
      aria-label={"Preço máximo de " + item.title} value={limit} onChange={event => setLimit(event.target.value)} /><span>máx.</span></span>
    <Switch label={item.title + " ativo"} checked={active} onChange={event => setActive(event.target.checked)} />
    <Button variant="outline" size="sm" disabled={!connected}>Guardar</Button>
  </form>;
}
