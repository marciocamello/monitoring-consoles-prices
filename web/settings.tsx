import { useState, type FormEvent } from "react";
import { readLocal, request, writeLocal, type Snapshot } from "./data.js";

type PreferenceDraft = { notifications: boolean; windows: boolean; telegram: boolean; thresholds: Record<string, string> };
type StoreDraft = { enabled: boolean; minutes: string };

export function Settings({ state, connected }: { state: Snapshot; connected: boolean }) {
  const savedPreferences = {
    ...state.preferences, telegram: state.telegramConfigured && state.preferences.telegram,
    thresholds: Object.fromEntries(Object.keys(state.models).map(model => [model,
      state.preferences.thresholds[model] == null ? "" : String(state.preferences.thresholds[model] / 100)])),
  };
  const [preferences, setPreferences] = useState(() => readLocal<PreferenceDraft>("preferences", savedPreferences));
  const [edits, setEdits] = useState(() => Object.fromEntries(state.stores.map(shop => [shop.id,
    readLocal<StoreDraft>("store:" + shop.id, { enabled: Boolean(shop.enabled), minutes: String(shop.minutes) })])));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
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
      if (JSON.stringify(preferences) !== JSON.stringify(savedPreferences)) {
        changes.push({ label: "Preferências", key: "preferences", action: request("/api/preferences", state.csrf, {
          ...preferences, telegram: state.telegramConfigured ? preferences.telegram : state.preferences.telegram,
          thresholds: Object.fromEntries(Object.keys(state.models).map(model => [model,
            preferences.thresholds[model] ? Math.round(Number(preferences.thresholds[model]) * 100) : null])),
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
  return <form onSubmit={save}>
    <p className="muted mb-3">Os rascunhos ficam neste browser até aplicares as alterações.</p>
    <fieldset disabled={saving} className="min-w-0 border-0 p-0">
      <legend className="font-semibold mb-2">Notificações e limites de preço</legend>
      <div id="preferences">
        {(["notifications", "windows", "telegram"] as const).map((key, index) => <label key={key}>
          <input type="checkbox" checked={preferences[key]} disabled={key === "telegram" && !state.telegramConfigured}
            onChange={event => changePreferences({ ...preferences, [key]: event.target.checked })} />{" "}
          {["Notificações", "Notificações do Windows", state.telegramConfigured ? "Telegram" : "Telegram (configure em .env)"][index]}
        </label>)}
        {Object.entries(state.models).map(([model, title]) => <label key={model} className="settings-row">
          {title} · máximo (€)
          <input type="number" min="0.01" max="10000" step="0.01" value={preferences.thresholds[model] ?? ""}
            onChange={event => changePreferences({ ...preferences, thresholds: { ...preferences.thresholds, [model]: event.target.value } })} />
        </label>)}
      </div>
      <h3 className="mt-4 mb-2">Lojas e intervalos</h3>
      <div id="store-settings">{state.stores.map(shop => {
        const values = edits[shop.id] ?? { enabled: Boolean(shop.enabled), minutes: String(shop.minutes) };
        return <div key={shop.id} className="store-setting" data-store={shop.id}><strong>{shop.name}</strong>
          <label><input type="checkbox" checked={values.enabled}
            onChange={event => changeStore(shop.id, { ...values, enabled: event.target.checked })} /> Ativa</label>
          <label>Intervalo <input type="number" min="10" max="1440" required value={values.minutes}
            onChange={event => changeStore(shop.id, { ...values, minutes: event.target.value })} /> min</label>
        </div>;
      })}</div>
    </fieldset>
    <div className="sticky bottom-0 mt-3 flex items-center gap-3 border-t border-slate-200 bg-white py-2">
      <button className="primary" disabled={saving || !connected}>{saving ? "A guardar…" : "Guardar"}</button>
      <span role="status">{message}</span>
    </div>
  </form>;
}
