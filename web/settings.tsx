import { useState, type FormEvent } from "react";
import { readLocal, request, writeLocal, type Snapshot } from "./data.js";
import { Button, Input, Switch } from "./ui/form.js";

type PreferenceDraft = { notifications: boolean; windows: boolean; telegram: boolean };
type StoreDraft = { enabled: boolean; minutes: string };

export function Settings({ state, connected }: { state: Snapshot; connected: boolean }) {
  const savedPreferences = {
    notifications: state.preferences.notifications,
    windows: state.preferences.windows,
    telegram: state.telegramConfigured && state.preferences.telegram,
  };
  const [preferences, setPreferences] = useState(() => readLocal<PreferenceDraft>("preferences", savedPreferences));
  const [edits, setEdits] = useState(() => Object.fromEntries(state.stores.map(shop => [shop.id,
    readLocal<StoreDraft>("store:" + shop.id, { enabled: Boolean(shop.enabled), minutes: String(shop.minutes) })])));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [testing, setTesting] = useState(false);
  const savedCampaign = { enabled: state.campaign.enabled, from: state.campaign.from, through: state.campaign.through };
  const savedAi = { provider: state.ai.provider, model: state.ai.model, autoApply: state.ai.autoApply };
  const [campaign, setCampaign] = useState(() => readLocal("campaign-draft", savedCampaign));
  const [ai, setAi] = useState(() => readLocal("ai-draft", savedAi));
  function changeCampaign(value: typeof campaign) { setCampaign(value); writeLocal("campaign-draft", value); }
  function changeAi(value: typeof ai) { setAi(value); writeLocal("ai-draft", value); }
  async function testAi() {
    setTesting(true);
    try {
      await request("/api/ai/test", state.csrf, {});
      setMessage("O modelo local respondeu com a estrutura esperada.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha na ligação ao modelo local."); }
    finally { setTesting(false); }
  }
  async function copyExtensionToken() {
    if (!state.extensionToken) return;
    try {
      await navigator.clipboard.writeText(state.extensionToken);
      setMessage("Token da extensão copiado.");
    } catch { setMessage("Não foi possível copiar automaticamente. Seleciona o campo manualmente."); }
  }
  async function rotateExtensionToken() {
    setTesting(true);
    try {
      await request("/api/extension/token/rotate", state.csrf, {});
      setMessage("Novo token gerado. Atualiza o token nas definições da extensão.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Falha ao gerar novo token."); }
    finally { setTesting(false); }
  }
  function changePreferences(value: PreferenceDraft) { setPreferences(value); writeLocal("preferences", value); }
  function changeStore(id: string, value: StoreDraft) {
    setEdits({ ...edits, [id]: value });
    writeLocal("store:" + id, value);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !connected) return;
    setSaving(true);
    try {
      const changes: { label: string; key: string; action: Promise<unknown> }[] = [];
      if (JSON.stringify(campaign) !== JSON.stringify(savedCampaign)) changes.push({ label: "Campanha",
        key: "campaign-draft", action: request("/api/campaign", state.csrf, campaign) });
      if (JSON.stringify(ai) !== JSON.stringify(savedAi)) changes.push({ label: "IA local",
        key: "ai-draft", action: request("/api/ai", state.csrf, ai) });
      if (JSON.stringify(preferences) !== JSON.stringify(savedPreferences)) {
        changes.push({ label: "Preferências", key: "preferences", action: request("/api/preferences", state.csrf, {
          ...preferences, telegram: state.telegramConfigured ? preferences.telegram : state.preferences.telegram,
          thresholds: state.preferences.thresholds,
        }) });
      } else writeLocal("preferences", null);
      for (const shop of state.stores) {
        const draft = edits[shop.id];
        if (!draft) continue;
        const key = "store:" + shop.id;
        if (draft.enabled === Boolean(shop.enabled) && Number(draft.minutes) === shop.minutes) writeLocal(key, null);
        else changes.push({ label: shop.name, key, action: request("/api/store", state.csrf, {
          id: shop.id, enabled: draft.enabled, minutes: Number(draft.minutes),
        }) });
      }
      const results = await Promise.allSettled(changes.map(change => change.action));
      const failures = results.flatMap((result, index) => {
        const change = changes[index]!;
        if (result.status === "rejected") return [change.label];
        writeLocal(change.key, null);
        return [];
      });
      setMessage(failures.length ? "Falhou a gravação de " + failures.join(", ") + ". Os rascunhos foram mantidos."
        : changes.length ? "Definições guardadas." : "Não há alterações para guardar.");
    } finally { setSaving(false); }
  }
  const ruleStatus: Record<string, [string, string]> = { active: ["IN_STOCK", "Ativa"], candidate: ["AI", "A corroborar"],
    disabled: ["BLOCKED", "Desativada"], rejected: ["ERROR", "Rejeitada"] };
  return <form onSubmit={save}>
    <fieldset disabled={saving}>
      <div className="settings-group">
        <h3>Notificações</h3>
        {(["notifications", "windows", "telegram"] as const).map((key, index) => {
          const label = ["Notificações", "Notificações do Windows", "Telegram"][index]!;
          return <div key={key} className="pm-setting"><div className="pm-setting__label"><strong>{label}</strong>
            <small>{["Liga ou desliga todos os alertas.", "Toast no Windows com o link oficial.",
              state.telegramConfigured ? "Envia para o chat configurado." : "Configura TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID em .env."][index]}</small></div>
            <Switch label={label} checked={preferences[key]} disabled={key === "telegram" && !state.telegramConfigured}
              onChange={event => changePreferences({ ...preferences, [key]: event.target.checked })} />
          </div>;
        })}
      </div>
      <div className="settings-group">
        <h3>Black Friday</h3>
        <div className="pm-setting"><div className="pm-setting__label"><strong>Ativar campanha</strong>
          <small>Datas vazias usam o calendário automático, de sexta a segunda.</small></div>
          <Switch label="Ativar campanha" checked={campaign.enabled} onChange={event => changeCampaign({ ...campaign, enabled: event.target.checked })} /></div>
        <div className="form-grid">
          <label className="pm-field"><span className="pm-field__label">Início</span><Input type="date" value={campaign.from ?? ""}
            onChange={event => changeCampaign({ ...campaign, from: event.target.value || null })} /></label>
          <label className="pm-field"><span className="pm-field__label">Fim</span><Input type="date" value={campaign.through ?? ""}
            onChange={event => changeCampaign({ ...campaign, through: event.target.value || null })} /></label>
        </div>
      </div>
      <div className="settings-group">
        <h3>IA local</h3>
        <small>O monitor funciona sem IA. Com ela, ordena candidatos do catálogo e propõe seletores quando o layout de uma loja muda.</small>
        <div className="form-grid">
          <label className="pm-field"><span className="pm-field__label">Fornecedor</span><select value={ai.provider} onChange={event => {
            const provider = event.target.value;
            if (provider === "off" || provider === "ollama" || provider === "lmstudio") changeAi({ ...ai, provider });
          }}>
            <option value="off">Desligada</option><option value="ollama">Ollama</option><option value="lmstudio">LM Studio</option>
          </select></label>
          <label className="pm-field"><span className="pm-field__label">Modelo</span><Input className="mono" required maxLength={120} value={ai.model}
            onChange={event => changeAi({ ...ai, model: event.target.value })} /></label>
        </div>
        <div className="pm-setting"><div className="pm-setting__label"><strong>Aplicar regras corroboradas automaticamente</strong>
          <small>Uma regra só fica ativa depois de coincidir com a oferta estruturada em duas consultas.</small></div>
          <Switch label="Aplicar regras corroboradas automaticamente" disabled={ai.provider === "off"} checked={ai.autoApply}
            onChange={event => changeAi({ ...ai, autoApply: event.target.checked })} /></div>
        <div><Button type="button" variant="outline" disabled={testing || !connected || state.ai.provider === "off" || JSON.stringify(ai) !== JSON.stringify(savedAi)}
          aria-busy={testing} onClick={() => void testAi()}>{testing ? "A testar…" : "Testar IA guardada"}</Button></div>
        {state.rules.length > 0 && <details><summary>Histórico de regras de extração ({state.rules.length})</summary>
          <ul className="rule-list">{state.rules.map(rule => <li key={rule.id}>
            <span className={"pm-badge pm-badge--" + (ruleStatus[rule.status]?.[0] ?? "AI")}>{ruleStatus[rule.status]?.[1] ?? rule.status}</span>
            <strong>{state.listings.find(item => item.id === rule.productId)?.title ?? rule.productId}</strong>
            <span className="muted">{rule.note}</span>
          </li>)}</ul>
        </details>}
      </div>
      {state.extensionToken && <div className="settings-group">
        <h3>Extensão do navegador (Chrome / Edge)</h3>
        <small>Carrega a pasta <code className="mono">dist/extension</code> em <code className="mono">chrome://extensions</code> ou <code className="mono">edge://extensions</code> (Modo de programador) e cola este token na extensão.</small>
        <div className="map-toolbar nowrap">
          <Input className="mono" readOnly aria-label="Token local da extensão" value={state.extensionToken} onFocus={event => event.currentTarget.select()} />
          <Button type="button" variant="outline" onClick={() => void copyExtensionToken()}>Copiar</Button>
          <Button type="button" variant="outline" disabled={testing || !connected} onClick={() => void rotateExtensionToken()}>Novo token</Button>
        </div>
      </div>}
      <div className="settings-group">
        <h3>Lojas e intervalos</h3>
        <div id="store-settings">{state.stores.map(shop => {
          const values = edits[shop.id] ?? { enabled: Boolean(shop.enabled), minutes: String(shop.minutes) };
          return <div key={shop.id} className="pm-setting" data-store={shop.id}>
            <div className="pm-setting__label"><strong>{shop.name}</strong>
              <small>{shop.retryAt && shop.retryAt > Date.now() ? "Loja pediu nova consulta após " + new Date(shop.retryAt).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })
                : state.markets[shop.id]?.code === "PT" ? "Portugal" : "Só com entrega para Portugal confirmada"}</small></div>
            <span className="pm-affix affix-sm"><input type="number" min="10" max="1440" required aria-label={"Intervalo de " + shop.name}
              value={values.minutes} onChange={event => changeStore(shop.id, { ...values, minutes: event.target.value })} /><span>min</span></span>
            <Switch label={shop.name + " ativa"} checked={values.enabled}
              onChange={event => changeStore(shop.id, { ...values, enabled: event.target.checked })} />
          </div>;
        })}</div>
      </div>
    </fieldset>
    <div className="pm-dialog__foot">
      <span role="status">{message || "Os rascunhos ficam neste browser até guardares."}</span>
      <Button disabled={saving || !connected} aria-busy={saving}>{saving ? "A guardar…" : "Guardar"}</Button>
    </div>
  </form>;
}
