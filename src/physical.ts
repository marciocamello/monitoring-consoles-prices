import { load } from "cheerio";
import { setTimeout as delay } from "node:timers/promises";
import { errorText } from "./config.js";
import { fold, type Result } from "./extract.js";
import { retryAfterAt } from "./access.js";

export type BranchStatus = "AVAILABLE" | "LOW" | "DISPLAY" | "NONE" | "UNKNOWN";
export interface Branch {
  id: string;
  name: string;
  status: BranchStatus;
  city?: string;
  address?: string;
  coordinates?: [latitude: number, longitude: number];
  telephone?: string;
}
export interface PhysicalResult {
  status: "OK" | "PARTIAL" | "UNKNOWN" | "BLOCKED" | "ERROR";
  branches: Branch[];
  evidence: string[];
  retryAt?: number;
}

export const isBuyable = (state: BranchStatus) => state === "AVAILABLE" || state === "LOW";
const worthStates = new Set<string>(["AVAILABLE", "LOW", "DISPLAY", "NONE"]);
const isKnown = (value: string): value is BranchStatus => worthStates.has(value);

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function valueOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function coordinatesOf(latitude: unknown, longitude: unknown): Branch["coordinates"] {
  const parse = (value: unknown) => typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value) : NaN;
  const lat = parse(latitude);
  const lng = parse(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return;
  return [lat, lng];
}

export function parseWortenBranches(body: string): Branch[] {
  const payload = record(JSON.parse(body) as unknown);
  if (payload?.code !== "FOUND" || !Array.isArray(payload.entries)) throw new Error("Unexpected Worten branch payload");
  const branches: Branch[] = [];
  for (const raw of payload.entries as unknown[]) {
    const entry = record(raw);
    const store = record(entry?.store);
    const id = valueOf(store?.id);
    const name = valueOf(store?.name);
    const status = valueOf(entry?.status);
    if (!id || !name) continue;
    const location = record(store?.address);
    const city = valueOf(location?.city);
    const postalCity = [valueOf(location?.postalCode), city].filter(Boolean).join(" ");
    const address = [valueOf(location?.address), postalCity].filter(Boolean).join(", ");
    const coordinates = coordinatesOf(store?.latitude, store?.longitude);
    const telephone = valueOf(store?.phoneNumber).split("(")[0]?.trim();
    branches.push({ id, name, status: isKnown(status) ? status : "UNKNOWN", city, address, coordinates, telephone });
  }
  return branches;
}

export function parseFnacBranches(body: string): Branch[] {
  const $ = load(body);
  return $(".liStore").toArray().flatMap(element => {
    const row = $(element);
    const name = row.find(".storeName").first().text().replace(/\s+/g, " ").trim();
    if (!name) return [];
    const copy = row.clone();
    copy.find(".storeName, script, style, [hidden], [aria-hidden='true']").remove();
    const statusText = fold(copy.text().replace(/\s+/g, " ").split(/\bMorada\b/i)[0] ?? "");
    let status: BranchStatus = "UNKNOWN";
    if (/\b(?:indisponivel|nao disponivel|esgotad[oa]|sem stock)\b/.test(statusText)) status = "NONE";
    else if (/\bexposicao\b/.test(statusText)) status = "DISPLAY";
    else if (/\bultim[ao]s? (?:unidades?|exemplares?)\b/.test(statusText)) status = "LOW";
    else if (/\bdisponivel\b|\b30\s*min\b/.test(statusText)) status = "AVAILABLE";
    const address = row.find(".storeAddress, [itemprop='address']").first().text().replace(/\s+/g, " ").trim();
    const geo = "[data-latitude][data-longitude]";
    const point = row.is(geo) ? row : row.find(geo).first();
    const coordinates = coordinatesOf(point.attr("data-latitude"), point.attr("data-longitude"));
    return [{ id: fold(name), name, status, address, coordinates }];
  });
}

const regions = [
  { name: "Continente", latitude: "39.4", longitude: "-8.2" },
  { name: "Madeira", latitude: "32.7", longitude: "-16.9" },
  { name: "Açores", latitude: "37.8", longitude: "-25.6" },
];
function pickupQueries(store: string, key: string) {
  if (store === "worten" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) {
    return regions.map(({ name, latitude, longitude }) => ({
      name, parse: parseWortenBranches, contentType: "json",
      url: "https://www.worten.pt/worten-api/offers/get-offer-stock?" +
        new URLSearchParams({ offerId: key, latitude, longitude, radius: "600" }),
    }));
  }
  if (store === "fnac" && /^\d{4,12}$/.test(key)) {
    return [3, 2, 9, 12, 37, 34].map(storeId => ({
      name: "Fnac " + storeId, parse: parseFnacBranches, contentType: "html",
      url: "https://www.fnac.pt/nav/api/storepickup/storepickuppopin?" + new URLSearchParams({
        prid: key, storeid: String(storeId), offerref: "00000000-0000-0000-0000-000000000000", catalog: "1",
      }),
    }));
  }
  return [];
}

export async function checkPhysical(store: string, online: Result, signal: AbortSignal): Promise<PhysicalResult> {
  const queries = pickupQueries(store, online.pickupKey ?? "");
  const evidence: string[] = [];
  const branches = new Map<string, Branch>();
  let failed = false;
  let blocked = false;
  let retryAt: number | undefined;
  if (online.status === "BLOCKED") return { status: "BLOCKED", branches: [], evidence: ["Página do produto bloqueada", ...online.evidence] };
  if (online.status === "ERROR") return { status: "ERROR", branches: [], evidence: ["Página do produto inacessível", ...online.evidence] };
  if (!queries.length) return { status: "UNKNOWN", branches: [], evidence: ["Oferta própria ou variante sem identificação para consulta em loja"] };
  for (const query of queries) {
    try {
      signal.throwIfAborted();
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
      const response = await fetch(query.url, { redirect: "manual", signal: requestSignal });
      const label = query.name + " · HTTP " + response.status;
      retryAt = response.ok ? undefined : retryAfterAt(response.headers.get("retry-after"));
      if ([401, 403, 429].includes(response.status) || retryAt) {
        evidence.push(label + " · acesso restringido");
        await response.body?.cancel();
        blocked = true;
        break;
      }
      if (!response.ok || !response.headers.get("content-type")?.includes(query.contentType)) {
        evidence.push(label + " · resposta inesperada");
        failed = true;
        await response.body?.cancel();
        continue;
      }
      const contents = await response.text();
      if (contents.length > 2 * 1024 * 1024) throw new Error("Resposta de lojas demasiado grande");
      if (/<title[^>]*>\s*(?:access denied|just a moment|request blocked)|id=["'](?:challenge-form|cf-challenge-running)/i.test(contents)) {
        evidence.push(label + " · desafio de acesso");
        blocked = true;
        break;
      }
      const rows = query.parse(contents);
      evidence.push(label + " · " + rows.length + " lojas");
      if (!rows.length) failed = true;
      for (const branch of rows) {
        const previous = branches.get(branch.id);
        if (previous && previous.status !== branch.status) {
          branches.set(branch.id, { ...branch, status: "UNKNOWN" });
          failed = true;
        } else branches.set(branch.id, branch);
      }
      if (query !== queries.at(-1)) await delay(250, undefined, { signal });
    } catch (error) {
      evidence.push(query.name + " · " + errorText(error));
      failed = true;
      if (signal.aborted) break;
    }
  }
  const list = [...branches.values()].sort((a, b) => a.name.localeCompare(b.name, "pt"));
  const status = list.length ? (blocked || failed || list.some(branch => branch.status === "UNKNOWN") ? "PARTIAL" : "OK")
    : blocked ? "BLOCKED" : failed ? "ERROR" : "UNKNOWN";
  return { status, branches: list, evidence, retryAt };
}
