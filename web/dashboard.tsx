import { useEffect, useState } from "react";
import { branchesOf, branchLabels, distanceText, getHistory, money, parseJson, productName, stateLabels,
  time, visibleBranch, type HistoryRow, type Product, type Snapshot, type Store } from "./data.js";
import { osmLink, type BranchOffer, type MapFocus } from "./map.js";

export function ProductLink({ state, item }: { state: Snapshot; item: Product }) {
  return <a href={item.url} target="_blank" rel="noopener noreferrer">{productName(state, item)}</a>;
}
function Evidence({ value }: { value: string | null }) {
  const evidence = parseJson(value);
  if (!Array.isArray(evidence) || !evidence.length) return <>—</>;
  return <details><summary>Ver evidências</summary><ul>{evidence.filter(line => typeof line === "string").map((line, i) =>
    <li key={i}>{line}</li>)}</ul></details>;
}
function Badge({ status }: { status: string | null }) {
  return <span className={"badge " + (status ?? "")}>{status ? stateLabels[status] : "Por verificar"}</span>;
}
export function Offers({ state, items, models }: { state: Snapshot; items: Product[]; models: string[] }) {
  return <div id="offers" className="cards">
    {Object.entries(state.models).filter(([model]) => !models.length || models.includes(model)).map(([model, title]) => {
      const available = items.filter(item => item.model === model && item.enabled && item.status === "IN_STOCK" &&
        item.cents !== null && (state.markets[item.storeId]?.code === "PT" || item.deliveryPortugal === 1))
        .sort((a, b) => (a.cents ?? 0) - (b.cents ?? 0));
      return <article key={model} className="card"><h3>{title}</h3>
        {available.length ? ["EUR", "USD"].map(currency => {
          const group = available.filter(item => state.markets[item.storeId]?.currency === currency);
          const best = group[0];
          return best && <div key={currency}><strong>{money(best.cents, currency)}</strong>
            <a href={best.url} target="_blank" rel="noopener noreferrer">{[best.store, state.productNames[best.id], state.productBundles[best.id],
              group.length === 1 ? "1 oferta" : group.length + " ofertas"].filter(Boolean).join(" · ")}</a></div>;
        }) : <strong>Sem oferta confirmada</strong>}
      </article>;
    })}
  </div>;
}

export function Retailers({ state, items, connected, scan, history }: {
  state: Snapshot; items: Product[]; connected: boolean; scan: (id: string) => void; history: (item: Product) => void;
}) {
  function status(shop: Store) {
    if (state.monitor.busy.includes(shop.id)) return "A verificar";
    if (state.monitor.queued.includes(shop.id)) return "Na fila";
    if (!shop.enabled) return "Desativada";
    if (shop.retryAt && shop.retryAt > Date.now()) return "Pausa até " + time(shop.retryAt);
    return "Verificação automática";
  }
  return <div id="stores" className="stores">
    {state.stores.map(shop => {
      const products = items.filter(item => item.storeId === shop.id);
      if (!products.length) return null;
      const currency = state.markets[shop.id]?.currency;
      return <article className="store" data-store={shop.id} key={shop.id}>
        <div className="store-top">
          <div><h3>{shop.name}</h3><small>{status(shop)}{shop.lastFinished && " · Última verificação " + time(shop.lastFinished)}</small>
            {state.catalogLinks[shop.id] && <> · <a href={state.catalogLinks[shop.id]} target="_blank" rel="noopener noreferrer">Consultar catálogo oficial</a></>}</div>
          <button disabled={!connected || state.monitor.stopping || !shop.enabled || state.monitor.busy.includes(shop.id) ||
            state.monitor.queued.includes(shop.id) || (shop.retryAt ?? 0) > Date.now()} onClick={() => scan(shop.id)}>Verificar loja</button>
        </div>
        <div className="table-scroll"><table><thead><tr>{["Produto", "Preço", "Estado", "Última verificação", "Evidências", "Histórico"]
          .map(value => <th key={value}>{value}</th>)}</tr></thead>
          <tbody>{products.map(item => <tr key={item.id} data-model={item.model}>
            <td><ProductLink state={state} item={item} /></td>
            <td>{money(item.cents, currency)} {item.cents !== null && item.previousCents !== null && item.previousCents > item.cents &&
              <del>{money(item.previousCents, currency)}</del>}
              {item.cents === null && item.lastPrice !== null && <small className="block">Último preço {money(item.lastPrice, currency)}</small>}</td>
            <td><Badge status={item.status} />
              {state.markets[shop.id]?.code !== "PT" && item.status && <small className="block">{item.deliveryPortugal === 1
                ? "Entrega para Portugal confirmada" : item.deliveryPortugal === 0 ? "Sem entrega para Portugal" : "Entrega para Portugal por confirmar"}</small>}
              {item.lastConfirmed && item.lastConfirmed !== item.status && <small className="block">Último estado confirmado · {stateLabels[item.lastConfirmed]}</small>}</td>
            <td>{time(item.at)}</td><td><Evidence value={item.evidence} /></td>
            <td><button onClick={() => history(item)}>Consultar</button></td>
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
  return branches.length ? available + " de " + branches.length + " lojas com stock" + (display ? " · " + display + " em exposição" : "")
    : item.physicalStatus ? stateLabels[item.physicalStatus] ?? "Consulta " + item.physicalStatus : "Por verificar";
}
export function PhysicalStock({ state, items, offers, radius, showMap }: {
  state: Snapshot; items: Product[]; offers: BranchOffer[]; radius: string; showMap: (focus: MapFocus) => void;
}) {
  const reports = new Map<string, BranchOffer[]>();
  for (const offer of offers) reports.set(offer.item.id, [...reports.get(offer.item.id) ?? [], offer]);
  const remaining = items.filter(item => !branchesOf(item.physicalBranches).some(visibleBranch));
  function card(item: Product, list: BranchOffer[]) {
    return <article key={item.id} className="pickup-card">
      <div className="section-heading"><div>{item.store} · <ProductLink state={state} item={item} /></div>
        <small>{item.cents !== null && "Preço online " + money(item.cents) + " · "}{time(item.physicalAt)}</small></div>
      <small>{pickupSummary(item)}{radius && list.length > 0 && " · " + list.length + " dentro do raio"}</small>
      <ul className="branch-list">{list.map(({ branch, km }) => <li key={branch.id} className={"branch " + branch.status}>
        <strong>{branch.name} · {branchLabels[branch.status]}{km !== null && " · " + distanceText.format(km) + " km"}</strong>
        <span className="branch-address">{branch.address ?? branch.city}</span>
        <div className="branch-actions">
          {branch.coordinates && <button onClick={() => showMap({ storeId: item.storeId, branchId: branch.id, product: item.id })}>Ver no mapa</button>}
          <a href={osmLink(branch)} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
          {branch.telephone && /^\+?\d{7,15}$/.test(branch.telephone.replace(/\s/g, "")) && <a href={"tel:" + branch.telephone.replace(/\s/g, "")}>{branch.telephone}</a>}
        </div>
      </li>)}</ul>
      <Evidence value={item.physicalEvidence} />
    </article>;
  }
  return <div className="pickup-results">
    {reports.size ? [...reports.values()].map(list => card(list[0]!.item, list)) :
      <p className="muted">{radius ? "Sem stock físico com localização conhecida a até " + radius + " km." : "Sem stock físico confirmado nas lojas consultadas."}</p>}
    {remaining.length > 0 && <details><summary>Outros resultados da consulta física ({remaining.length})</summary>
      <div className="pickup-results mt-2">{remaining.map(item => card(item, []))}</div></details>}
  </div>;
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
  const points = records.filter(row => row.cents !== null && (row.status === "IN_STOCK" || row.status === "OUT_OF_STOCK")).reverse();
  const prices = points.map(row => row.cents!);
  const floor = Math.min(...prices);
  const ceiling = Math.max(...prices);
  const firstAt = points[0]?.at ?? 0;
  const duration = Math.max(1, (points.at(-1)?.at ?? firstAt) - firstAt);
  return <>
    <p role="status">{message}</p>
    {points.length > 1 && <svg viewBox="0 0 600 125" className="mb-3 h-auto w-full" role="img" aria-label="Evolução do preço confirmado">
      <polyline stroke="#2848b8" strokeWidth="2" fill="none" points={prices.map((cents, index) =>
        [5 + 590 * ((points[index]?.at ?? firstAt) - firstAt) / duration,
          105 - 85 * (cents - floor) / Math.max(1, ceiling - floor)].join(",")).join(" ")} />
      <text x="8" y="120" fontSize="11">{money(floor, currency)}</text><text x="8" y="14" fontSize="11">{money(ceiling, currency)}</text>
    </svg>}
    <div className="table-scroll"><table><thead><tr>{["Data", "Preço online", "Estado online", "Stock físico", "Evidências"].map(value => <th key={value}>{value}</th>)}</tr></thead>
      <tbody>{records.map(row => <tr key={row.id}><td>{time(row.at)}</td><td>{money(row.cents, currency)}</td><td><Badge status={row.status} /></td>
        <td>{row.physicalStatus ? pickupSummary(row) : "—"}</td><td><Evidence value={row.evidence} /></td></tr>)}</tbody></table></div>
    {more && <button onClick={() => void load(records.at(-1)?.id)}>Carregar mais</button>}
  </>;
}
