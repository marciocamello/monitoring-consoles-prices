import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { bundles, models, priceCurrency, stores } from "./catalog.js";
import { log, root } from "./config.js";
import type { Channel, Repository } from "./db.js";

const execute = promisify(execFile);
export async function toast(title: string, text: string, url: string, tag: string): Promise<void> {
  const args = Buffer.from(JSON.stringify({ title, text, url, tag }), "utf8").toString("base64");
  try {
    await execute("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", join(root, "scripts", "toast.ps1"), args],
      { windowsHide: true, timeout: 10000 });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(stderr || "Windows PowerShell toast process failed");
  }
}

export class Notifications {
  private delivering: Promise<void> | undefined;
  constructor(private readonly db: Repository, private readonly telegram: { token: string; chatId: string } | null) {}
  channels(): Channel[] {
    const settings = this.db.preferences();
    const channels: Channel[] = [];
    if (settings.notifications && settings.windows && process.platform === "win32") channels.push("windows");
    if (settings.notifications && settings.telegram && this.telegram) channels.push("telegram");
    return channels;
  }
  get telegramConfigured(): boolean { return this.telegram !== null; }
  flush(): Promise<void> {
    this.delivering ??= this.sendPending().finally(() => { this.delivering = undefined; });
    return this.delivering;
  }
  private async sendPending(): Promise<void> {
    for (;;) {
      const alert = this.db.pending()[0];
      if (!alert) return;
      const product = this.db.productInfo(alert.productId);
      const store = stores.find(item => item.id === product?.storeId);
      if (!product || !store || !this.channels().includes(alert.channel)) {
        this.db.delivery(alert, "disabled");
        continue;
      }
      this.db.delivery(alert, "sending");
      const title = [product.name ?? (product.model === "general" ? product.identity?.family : models[product.model]),
        product.bundle && bundles[product.bundle], store.name].filter(Boolean).join(" · ");
      const price = alert.cents === null ? "" : new Intl.NumberFormat("pt-PT", { style: "currency", currency: priceCurrency(product.market) }).format(alert.cents / 100) + " online · ";
      const text = price + alert.reasons;
      try {
        if (alert.channel === "windows") await toast(title, text, product.url, String(alert.id));
        else await this.sendTelegram(title + "\n" + text + "\n" + product.url);
        this.db.delivery(alert, "sent");
        log("info", "alert.sent", { id: alert.id, channel: alert.channel, product: product.id });
      } catch {
        const issue = alert.channel === "windows" ? "Windows toast failed. Run bun run test:toast." : "Telegram delivery failed. Check bot and chat configuration.";
        this.db.delivery(alert, "failed", issue);
        log("error", "alert.failed", { id: alert.id, channel: alert.channel, issue });
      }
    }
  }
  private async sendTelegram(message: string): Promise<void> {
    if (!this.telegram) throw new Error("Telegram is disabled");
    const response = await fetch("https://api.telegram.org/bot" + this.telegram.token + "/sendMessage", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: this.telegram.chatId, text: message, link_preview_options: { is_disabled: true } }),
    });
    const json = await response.json() as { ok?: boolean };
    if (!response.ok || json.ok !== true) throw new Error("Telegram refused delivery");
  }
}
