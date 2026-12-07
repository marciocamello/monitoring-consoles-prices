const DEFAULT_BASE_URL = "http://127.0.0.1:4177";

async function updateBadge() {
  try {
    const stored = await chrome.storage.local.get<{ baseUrl?: string; token?: string; seenAlerts?: number }>(["baseUrl", "token", "seenAlerts"]);
    if (!stored.token) {
      await chrome.action.setBadgeText({ text: "" });
      return;
    }
    const base = (stored.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
    const response = await fetch(base + "/api/extension/state", {
      headers: { "x-extension-token": stored.token },
    });
    if (!response.ok) {
      await chrome.action.setBadgeText({ text: "!" });
      await chrome.action.setBadgeBackgroundColor({ color: "#b01f17" });
      return;
    }
    const data = await response.json() as { alerts?: { id: number }[] };
    const seen = stored.seenAlerts ?? 0;
    const unread = (data.alerts ?? []).filter(item => item.id > seen).length;
    await chrome.action.setBadgeText({ text: unread > 0 ? String(Math.min(unread, 99)) : "" });
    await chrome.action.setBadgeBackgroundColor({ color: "#2d4fe0" });
  } catch {
    await chrome.action.setBadgeText({ text: "" });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("monitor-badge", { periodInMinutes: 2 });
  void updateBadge();
});

chrome.runtime.onStartup.addListener(() => {
  void updateBadge();
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "monitor-badge") void updateBadge();
});

chrome.runtime.onMessage.addListener(message => {
  if (typeof message === "object" && message !== null && (message as { type?: string }).type === "refresh-badge") {
    void updateBadge();
  }
});
