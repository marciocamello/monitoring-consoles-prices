import { useEffect, useState } from "react";
import { branchesOf, branchLabels, distanceText, getHistory, money, parseJson, productName, stateLabels,
  time, visibleBranch, type HistoryRow, type Product, type Snapshot, type Store } from "./data.js";
import { osmLink, type BranchOffer, type MapFocus } from "./map.js";
import { Button, Icon } from "./ui/form.js";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

export function ProductLink({ state, item }: { state: Snapshot; item: Product }) {
  return <a href={item.url} {...external}>{productName(state, item)}</a>;
}
function Evidence({ value, label = "Evidências" }: { value: string | null; label?: string }) {
  const evidence = parseJson(value);
  if (!Array.isArray(evidence) || !evidence.length) return null;
  return <details className="evidence"><summary>{label}</summary><ul>{evidence.filter(line => typeof line === "string").map((line, i) =>
    <li key={i}>{line}</li>)}</ul></details>;
}
export function Badge({ status, label }: { status: string | null; label?: string }) {
  return <span className={"pm-badge pm-badge--" + (status ?? "UNKNOWN")}>{label ?? (status ? stateLabels[status] ?? status : "Por verificar")}</span>;
}

function isDeliverable(state: Snapshot, item: Product) {
  return state.markets[item.storeId]?.code === "PT" || item.deliveryPortugal === 1;
}
function dealLabel(state: Snapshot, item: Product): string | null {
  if (item.cents === null) return null;
  const limit = state.preferences.thresholds[item.model];
  const currency = state.markets[item.storeId]?.currency;
  if (state.campaign.active && item.campaignMinimum !== null && item.cents < item.campaignMinimum) return "Abaixo do mínimo de 30 dias";
  if (item.previousCents !== null && item.previousCents > item.cents) return "−" + money(item.previousCents - item.cents, currency);
  if (limit != null && currency === "EUR" && item.cents <= limit) return "Abaixo do limite";
  return null;
}

export function Offers({ state, items, models }: { state: Snapshot; items: Product[]; models: string[] }) {
  const families = new Map(state.listings.filter(listing => items.some(item => item.id === listing.id)).map(listing => [listing.id, listing]));
  const groups = new Map<string, { title: string; items: Product[] }>();
  for (const item of items) {
    const listing = families.get(item.id);
    if (item.model !== "general" && models.length && !models.includes(item.model)) continue;
    const key = item.model === "general" ? listing?.referenceVerified ? "variant-" + listing.variantId : item.id : item.model;
    const group = groups.get(key) ?? { title: item.model === "general"
      ? [listing?.family, listing?.reference].filter(Boolean).join(" · ") : state.models[item.model] ?? item.model, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  if (!groups.size) return <p className="empty">Sem produtos para estes filtros.</p>;
  return <div id="offers" className="cards">
    {[...groups].map(([key, group]) => {
      const variants = [...new Set(group.items.map(item => state.productNames[item.id]).filter(Boolean))];
      const shops = new Set(group.items.map(item => item.storeId)).size;
      const available = group.items.filter(item => item.enabled && item.status === "IN_STOCK" && item.cents !== null && isDeliverable(state, item))
        .sort((a, b) => (a.cents ?? 0) - (b.cents ?? 0));
      const byCurrency = ["EUR", "USD"].map(currency => available.filter(item => state.markets[item.storeId]?.currency === currency))
        .filter(list => list.length);
      const primary = byCurrency[0]?.[0];
      const deal = primary ? dealLabel(state, primary) : null;
      const head = <div className="pm-price__head">
        <div><h3 className="pm-price__model">{group.title}</h3>{variants.length > 0 && <p className="pm-price__variant">{variants.join(" · ")}</p>}</div>
        {deal && <Badge status="DEAL" label={deal} />}
      </div>;
      if (!primary) {
        const seen = group.items.filter(item => item.lastPrice !== null).sort((a, b) => (a.lastPrice ?? 0) - (b.lastPrice ?? 0))[0];
        return <article key={key} className="pm-price pm-price--empty">{head}
          <div className="pm-price__value">Sem oferta confirmada</div>
          {seen && <p className="pm-price__meta"><span>Último preço visto {money(seen.lastPrice, state.markets[seen.storeId]?.currency)}</span><span>{seen.store}</span></p>}
          <div className="pm-price__foot"><span>{shops === 1 ? "1 loja consultada" : shops + " lojas consultadas"}</span>
            <Badge status="OUT_OF_STOCK" label="Sem stock confirmado" /></div>
        </article>;
      }
      const currency = state.markets[primary.storeId]?.currency;
      const offers = byCurrency[0]!.length;
      return <article key={key} className={"pm-price" + (deal ? " pm-price--deal" : "")}>{head}
        <div className="pm-price__value">{money(primary.cents, currency)}
          {primary.previousCents !== null && primary.previousCents > (primary.cents ?? 0) && <del>{money(primary.previousCents, currency)}</del>}</div>
        <p className="pm-price__meta"><a href={primary.url} {...external}>{primary.store}</a>
          {state.productBundles[primary.id] && <span>{state.productBundles[primary.id]}</span>}
          <span>{offers === 1 ? "1 oferta" : offers + " ofertas"}</span>
          {state.markets[primary.storeId]?.code !== "PT" && <span>Entrega PT confirmada</span>}</p>
        {byCurrency.slice(1).map(list => <p key={list[0]!.id} className="pm-price__alt"><span>Melhor em {state.markets[list[0]!.storeId]?.currency} · {list[0]!.store}</span>
          <strong>{money(list[0]!.cents, state.markets[list[0]!.storeId]?.currency)}</strong></p>)}
        <div className="pm-price__foot">
          <span>{state.campaign.active ? primary.campaignMinimum === null ? "Histórico insuficiente"
            : "Mínimo 30 dias · " + money(primary.campaignMinimum, currency) : "Verificado " + time(primary.at)}</span>
          <Badge status="IN_STOCK" />
        </div>
      </article>;
    })}
  </div>;
}

function storeState(state: Snapshot, shop: Store): { status: string; label: string } | null {
  if (state.monitor.busy.includes(shop.id)) return { status: "BUSY", label: "A verificar" };
  if (state.monitor.queued.includes(shop.id)) return { status: "UNKNOWN", label: "Na fila" };
  if (!shop.enabled) return { status: "OUT_OF_STOCK", label: "Desativada" };
  if (shop.retryAt && shop.retryAt > Date.now()) return { status: "PAUSED", label: "Pausa até " + time(shop.retryAt) };
  return null;
}

export function Retailers({ state, items, connected, scan, history }: {
  state: Snapshot; items: Product[]; connected: boolean; scan: (id: string) => void; history: (item: Product) => void;
}) {
  const rank = (shop: Store) => {
    const products = items.filter(item => item.storeId === shop.id);
    if (products.some(item => item.status === "IN_STOCK")) return 0;
    return storeState(state, shop)?.status === "PAUSED" || !shop.enabled ? 2 : 1;
  };
  const shops = state.stores.filter(shop => items.some(item => item.storeId === shop.id))
    .map((shop, index) => ({ shop, index, rank: rank(shop) })).sort((a, b) => a.rank - b.rank || a.index - b.index);
  if (!shops.length) return <p className="empty">Sem lojas para estes filtros.</p>;
  return <div id="stores" className="stores">
    {shops.map(({ shop }) => {
      const products = items.filter(item => item.storeId === shop.id);
      const currency = state.markets[shop.id]?.currency;
      const badge = storeState(state, shop);
      return <article className="pm-store" data-store={shop.id} key={shop.id}>
        <div className="pm-store__head">
          <div className="pm-store__title">
            <h3 className="pm-store__name">{shop.name}{badge && <Badge status={badge.status} label={badge.label} />}</h3>
            <p className="pm-store__meta">{shop.lastFinished ? "Última verificação " + time(shop.lastFinished) : "Ainda não verificada"} · Intervalo {shop.minutes} min
              {state.catalogLinks[shop.id] && <> · <a href={state.catalogLinks[shop.id]} {...external}>Catálogo oficial</a></>}</p>
          </div>
          <Button variant="outline" size="sm" disabled={!connected || state.monitor.stopping || !shop.enabled || state.monitor.busy.includes(shop.id) ||
            state.monitor.queued.includes(shop.id) || (shop.retryAt ?? 0) > Date.now()} onClick={() => scan(shop.id)}><Icon name="refresh" />Verificar loja</Button>
        </div>
        <div className="table-scroll"><table><thead><tr>{["Produto", "Preço", "Estado", "Verificado", ""]
          .map((value, index) => <th key={index} className={index === 4 ? "actions" : undefined}>{value}</th>)}</tr></thead>
          <tbody>{products.map(item => <tr key={item.id} data-model={item.model}>
            <td className="product"><ProductLink state={state} item={item} />
              {state.productBundles[item.id] && <small>{state.productBundles[item.id]}</small>}</td>
            <td className="price">{money(item.cents, currency)}{" "}
              {item.cents !== null && item.previousCents !== null && item.previousCents > item.cents && <del>{money(item.previousCents, currency)}</del>}
              {item.cents === null && item.lastPrice !== null && <span className="sub">Último {money(item.lastPrice, currency)}</span>}</td>
            <td><Badge status={item.status} />
              {state.markets[shop.id]?.code !== "PT" && item.status && <span className="sub">{item.deliveryPortugal === 1
                ? "Entrega para Portugal confirmada" : item.deliveryPortugal === 0 ? "Sem entrega para Portugal" : "Entrega para Portugal por confirmar"}</span>}
              {item.lastConfirmed && item.lastConfirmed !== item.status && <span className="sub">Último confirmado · {stateLabels[item.lastConfirmed]}</span>}</td>
            <td className="dim" title={item.at ? new Date(item.at).toLocaleString("pt-PT") : undefined}>{time(item.at)}</td>
            <td className="actions"><div className="row-actions"><Evidence value={item.evidence} />
              <Button variant="outline" size="sm" onClick={() => history(item)}>Histórico</Button></div></td>
          </tr>)}</tbody>
        </table></div>
      </article>;
    })}
  </div>;
}

function pickupSummary(item: { physicalStatus: string | null; physicalBranches: string | null }) {
  const branches = branchesOf(item.physicalBranches);
  const available = branches.filter(branch => branch.status === "AVAILABLE" || branch.status === "LOW").length;
  const display = branches.filter(branch => branch.status === "DISPLAY").length;
  return branches.length ? available + " de " + branches.length + " lojas com stock" +
    (display ? " · " + display + " em exposição" : "") + (item.physicalStatus === "PARTIAL" ? " · Consulta parcial" : "")
    : item.physicalStatus ? stateLabels[item.physicalStatus] ?? "Consulta " + item.physicalStatus : "Por verificar";
}
export function PhysicalStock({ state, items, offers, radius, showMap, history }: {
  state: Snapshot; items: Product[]; offers: BranchOffer[]; radius: string; showMap: (focus: MapFocus) => void;
  history: (item: Product) => void;
}) {
  const reports = new Map<string, BranchOffer[]>();
  for (const offer of offers) reports.set(offer.item.id, [...reports.get(offer.item.id) ?? [], offer]);
  const remaining = items.filter(item => !branchesOf(item.physicalBranches).some(visibleBranch));
  const incompleteIds = new Set(items.filter(item => item.physicalStatus && item.physicalStatus !== "OK").map(item => item.storeId));
  const incomplete = state.stores.filter(shop => incompleteIds.has(shop.id));
  function card(item: Product, list: BranchOffer[]) {
    return <article key={item.id} className="pickup-card">
      <div className="pickup-card__head"><div><h3><ProductLink state={state} item={item} /></h3>
        <small>{item.store} · {pickupSummary(item)}{radius && list.length > 0 && " · " + list.length + " dentro do raio"}</small></div>
        <small className="num">{item.cents !== null && "Online " + money(item.cents) + " · "}{time(item.physicalAt)}</small></div>
      {list.length > 0 && <ul className="branch-list">{list.map(({ branch, km }) => <li key={branch.id} className="pm-branch">
        <div className="pm-branch__top"><span className="pm-branch__name">{branch.name}</span><Badge status={branch.status} label={branchLabels[branch.status]} /></div>
        <span className="pm-branch__addr">{branch.address ?? branch.city}</span>
        <div className="pm-branch__actions">
          {km !== null && <span className="pm-branch__dist">{distanceText.format(km)} km</span>}
          {branch.coordinates ? <Button variant="outline" size="sm" onClick={() => showMap({ storeId: item.storeId, branchId: branch.id, product: item.id })}>
            <Icon name="pin" />Ver no mapa</Button> : <a href={osmLink(branch)} {...external}>Procurar no OpenStreetMap</a>}
          {branch.telephone && /^\+?\d{7,15}$/.test(branch.telephone.replace(/\s/g, "")) && <a href={"tel:" + branch.telephone.replace(/\s/g, "")}>{branch.telephone}</a>}
        </div>
      </li>)}</ul>}
      {(item.physicalAt !== null || item.physicalEvidence) && <div className="pickup-card__foot">
        {item.physicalAt !== null && <Button variant="ghost" size="sm" onClick={() => history(item)}>Histórico de stock</Button>}
        <Evidence value={item.physicalEvidence} />
      </div>}
    </article>;
  }
  return <div className="pickup-results">
    {incomplete.length > 0 && <div className="pm-notice pm-notice--warning" role="status"><span className="pm-notice__icon" aria-hidden="true">!</span>
      <div className="pm-notice__body"><strong className="pm-notice__title">Consultas de stock físico incompletas</strong>
        <ul className="pm-notice__list">{incomplete.map(shop => <li key={shop.id}>
          {shop.name}{(shop.retryAt ?? 0) > Date.now() && " · Pausa até " + time(shop.retryAt)}
        </li>)}</ul></div>
    </div>}
    {reports.size ? [...reports.values()].map(list => card(list[0]!.item, list)) :
      <p className="empty">{!items.length ? "Sem produtos para estes filtros." : radius ?
        "Sem stock físico com localização conhecida a até " + radius + " km. Aumenta o raio em Filtros." : incomplete.length ?
          "A última consulta não permitiu confirmar stock físico." :
          items.some(item => item.physicalStatus === "OK") ? "Sem stock físico confirmado nas lojas consultadas." :
            "Ainda não há consultas de stock físico."}</p>}
    {remaining.length > 0 && <details className="more-results"><summary>Outros resultados e histórico de stock ({remaining.length})</summary>
      <div className="pickup-results more-results__list">{remaining.map(item => card(item, []))}</div></details>}
  </div>;
}

function PriceChart({ rows, currency }: { rows: HistoryRow[]; currency?: string }) {
  const points = rows.filter(row => row.cents !== null && row.at !== null && (row.status === "IN_STOCK" || row.status === "OUT_OF_STOCK")).reverse();
  if (points.length < 2) return null;
  const prices = points.map(row => row.cents!);
  const floor = Math.min(...prices), ceiling = Math.max(...prices);
  const first = points[0]!.at!, last = points.at(-1)!.at!;
  const span = Math.max(1, last - first), range = Math.max(1, ceiling - floor);
  const x = (at: number) => 64 + 568 * (at - first) / span;
  const y = (cents: number) => 132 - 108 * (cents - floor) / range;
  const step = points.flatMap((row, index) => {
    const next = points[index + 1];
    return [[x(row.at!), y(row.cents!)], ...(next ? [[x(next.at!), y(row.cents!)]] : [])];
  }).map(point => point.join(",")).join(" ");
  const days = span > 2 * 86400000;
  const tick = new Intl.DateTimeFormat("pt-PT", days ? { day: "2-digit", month: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
  const lastPoint = points.at(-1)!;
  return <svg viewBox="0 0 640 160" className="pm-chart" role="img"
    aria-label={"Preço confirmado de " + money(prices[0]!, currency) + " para " + money(lastPoint.cents, currency)}>
    {[24, 78, 132].map(line => <line key={line} className="grid" x1="64" x2="632" y1={line} y2={line} />)}
    <text className="axis" x="0" y="28">{money(ceiling, currency)}</text>
    <text className="axis" x="0" y="136">{money(floor, currency)}</text>
    <polygon className="area" points={"64,132 " + step + " 632,132"} />
    <polyline className="line" points={step} />
    <circle className="dot" cx={x(lastPoint.at!)} cy={y(lastPoint.cents!)} r="4" />
    <text className="axis" x="64" y="154">{tick.format(first)}</text>
    <text className="axis" x="632" y="154" textAnchor="end">{tick.format(last)}</text>
  </svg>;
}

export function History({ item, currency }: { item: Product; currency?: string }) {
  const [records, setRecords] = useState<HistoryRow[]>([]);
  const [message, setMessage] = useState("A carregar…");
  const [more, setMore] = useState(false);
  useEffect(() => { void load(); }, []);
  async function load(before?: number) {
    setMore(false);
    try {
      const next = await getHistory(item.id, before);
      setRecords(previous => before ? [...previous, ...next] : next);
      setMore(next.length === 100);
      setMessage(next.length || before ? "" : "Ainda não houve verificações.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Histórico indisponível."); }
  }
  return <>
    {message && <p role="status" className="muted">{message}</p>}
    <PriceChart rows={records} currency={currency} />
    {records.length > 0 && <div className="pm-panel clip"><div className="table-scroll"><table>
      <thead><tr>{["Data", "Preço online", "Estado online", "Stock físico", ""].map((value, index) => <th key={index}>{value}</th>)}</tr></thead>
      <tbody>{records.map(row => {
        const reported = branchesOf(row.physicalBranches).filter(visibleBranch);
        return <tr key={row.id}><td className="dim">{time(row.at)}</td><td className="price">{money(row.cents, currency)}</td><td><Badge status={row.status} /></td>
          <td>{row.physicalStatus ? pickupSummary(row) : "—"}
            {reported.length > 0 && <details><summary>Lojas nesta data</summary>
              <ul className="muted branch-history">{reported.map(branch =>
                <li key={branch.id}>{branch.name} · {branchLabels[branch.status]}</li>)}</ul>
            </details>}</td><td className="actions"><Evidence value={row.evidence} /></td></tr>;
      })}</tbody></table></div></div>}
    {more && <Button variant="outline" className="history-more" onClick={() => void load(records.at(-1)?.id)}>Carregar mais</Button>}
  </>;
}
