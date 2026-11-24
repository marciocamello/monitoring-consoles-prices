import { useEffect, useRef, useState } from "react";
import { money, time, useLocal, type Snapshot } from "./data.js";
import { ProductLink } from "./dashboard.js";
import { Icon } from "./ui/form.js";

const alertState: Record<string, string> = { pending: "Pendente", sending: "A enviar", sent: "Enviado", failed: "Falhou",
  uncertain: "Envio por confirmar", disabled: "Desativado" };
const alertKind = (reasons: string) => /f[ií]sica|loja f/i.test(reasons) ? "physical" : /pre[çc]o|limite|desc/i.test(reasons) ? "price" : "restock";
const dayFormat = new Intl.DateTimeFormat("pt-PT", { weekday: "long", day: "2-digit", month: "2-digit" });
function dayLabel(at: number) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
  return days === 0 ? "Hoje" : days === 1 ? "Ontem" : dayFormat.format(at);
}

/** Header bell: badge with alerts newer than the last time the list was opened, dropdown with a scrollable feed. */
export function AlertsMenu({ state }: { state: Snapshot }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useLocal("alerts-seen", 0);
  const [since, setSince] = useState(seen);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const unread = state.alerts.filter(alert => alert.at > seen).length;
  const latest = Math.max(0, ...state.alerts.map(alert => alert.at));
  useEffect(() => {
    if (!open) return;
    if (latest > seen) setSeen(latest);
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open, latest]);

  return <div className="pm-menu" ref={root}>
    <button ref={button} type="button" className="pm-btn pm-btn--icon pm-bell" aria-expanded={open} aria-controls="alerts-panel"
      aria-label={"Alertas" + (unread ? ", " + unread + " novos" : "")} title="Alertas" onClick={() => { if (!open) setSince(seen); setOpen(!open); }}>
      <Icon name="bell" />{unread > 0 && <span className="pm-bell__count" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
    </button>
    {open && <div id="alerts-panel" className="pm-menu__panel" role="region" aria-label="Histórico de alertas">
      <div className="pm-menu__head"><strong>Alertas</strong>
        <small>Windows{state.telegramConfigured ? " e Telegram" : ""} · últimos {state.alerts.length}</small></div>
      {state.alerts.length ? <ul className="pm-feed">{state.alerts.map((alert, index) => {
        const item = state.products.find(product => product.id === alert.productId);
        const kind = alertKind(alert.reasons);
        const day = dayLabel(alert.at);
        const failed = alert.state === "failed" || alert.state === "uncertain";
        return <li key={alert.id + ":" + alert.channel} className="contents">
          {(index === 0 || dayLabel(state.alerts[index - 1]!.at) !== day) && <div className="feed-day">{day}</div>}
          <article className={"pm-alert pm-alert--" + kind + (alert.at > since ? " pm-alert--new" : "")}>
            <span className="pm-alert__icon"><Icon name={kind === "price" ? "down" : kind === "physical" ? "pin" : "box"} /></span>
            <div><p className="pm-alert__title">{item ? <><ProductLink state={state} item={item} /> · {item.store}</> : alert.productId}</p>
              <p>{alert.reasons}{alert.cents !== null && " · " + money(alert.cents, item ? state.markets[item.storeId]?.currency : undefined)}</p>
              <p className="pm-alert__meta">{alert.channel === "windows" ? "Windows" : "Telegram"} · <span className={failed ? "failed" : undefined}>
                {alertState[alert.state] ?? alert.state}</span>{alert.error && " · " + alert.error}</p></div>
            <time className="pm-alert__time" dateTime={new Date(alert.at).toISOString()}>{time(alert.at)}</time>
          </article>
        </li>;
      })}</ul> : <p className="empty borderless">Ainda não há alertas.</p>}
    </div>}
  </div>;
}
