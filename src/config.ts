import { resolve } from "node:path";
import { existsSync, mkdirSync } from "node:fs";

export const root = resolve(import.meta.dirname, "..");
const envFile = resolve(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
function integer(name: string, fallback: number, minimum: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw new Error("Invalid " + name);
  return value;
}
export const config = {
  port: integer("PS5_PORT", 4177, 1024, 65535),
  lan: process.env.PS5_LAN === "true",
  dataDir: resolve(root, process.env.PS5_DATA_DIR || "data"),
  concurrency: integer("PS5_CONCURRENCY", 2, 1, 3),
  timeout: integer("PS5_TIMEOUT_MS", 25000, 5000, 90000),
  storeTimeout: (storeId: string) => {
    const legacy = "PS5_" + storeId.toUpperCase() + "_STORE_TIMEOUT_MS";
    const current = legacy.replaceAll("-", "_");
    const key = process.env[current] !== undefined || process.env[legacy] === undefined ? current : legacy;
    return integer(key, integer("PS5_STORE_TIMEOUT_MS", 120000, 10000, 600000), 10000, 600000);
  },
  channel: process.env.PS5_BROWSER_CHANNEL || undefined,
};
export const log = (level: "info" | "warn" | "error", event: string, details: object = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), level, event, ...details }));
export function prepareData(): void {
  mkdirSync(config.dataDir, { recursive: true });
}
export function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split(/\r?\n/)[0]?.slice(0, 400) ?? "Unknown error";
}
export function telegramConfig(): { token: string; chatId: string } | null {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token && !chatId) return null;
  if (!token || !/^\d+:[\w-]+$/.test(token) || !chatId || !/^-?\d+$/.test(chatId)) {
    throw new Error("Set both TELEGRAM_BOT_TOKEN and numeric TELEGRAM_CHAT_ID, or leave both empty");
  }
  return { token, chatId };
}
