import { load, type CheerioAPI } from "cheerio";
import { isAmazon, sameProductUrl, type Product, type Store } from "./catalog.js";
import { failure, fold, interpret, priceCents, variant, type Result, type Snapshot } from "./extract.js";
import { chromium, type Browser, type BrowserContext, type Page, type Response as PageResponse } from "playwright";
import { config, errorText } from "./config.js";
import { setTimeout as delay } from "node:timers/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { wortenOffer } from "./worten.js";
import { dartyPickup } from "./darty.js";
import { castroAvailability } from "./castro.js";
import { isWortenPickup, parseWortenBranches, type BrowserPickupResult, type PhysicalResult } from "./physical.js";
import { amazonSnapshot } from "./amazon.js";
import { networkCode, retryAfterAt, temporaryHttpFailure, temporaryNetworkFailure } from "./access.js";
import { radioCatalogEvidence, radioCatalogLinks, radioCatalogUrl } from "./radio.js";

interface Selectors {
  scope: string;
  button?: string;
  current?: string;
  previous?: string;
  seller?: string;
  unavailable?: string;
  delivery?: string;
}
const profiles: Record<string, Selectors> = {
  techinn: { scope: "#form_detalle", button: "#js-button_compra", current: "#js-precio",
    unavailable: "#info_stock_detalle", delivery: "#f_envio" },
  fnac: { scope: "[itemtype$='/Product'], .f-productBuyBox, .f-product__buyBox",
    button: "button[data-automation-id='add-to-cart'], button[itemprop='potentialAction']",
    current: "[itemprop='price']", seller: "[itemprop='seller'] [itemprop='name']" },
  worten: { scope: ".product-heading__buy-boxes .buy-box", button: ".add-to-cart--buy-box button",
    current: ".product-price-info .price__numbers", previous: ".product-price-info .price__scratched-numbers",
    seller: ".product-price-info__seller__name" },
  eci: { scope: "section.product_detail-aside", button: "#add_to_cart_main_button",
    current: "[data-testid='pdp-price'] [itemprop='price'], .product_detail-aside--price .price__current",
    delivery: ".product-fulfillment__list .delivery-item" },
  radio: { scope: "[itemtype$='/Product'], .product-detail, .product-detail-content, #product-detail",
    button: "[itemprop='potentialAction'] button, button.add-to-cart, button[data-action='add-to-cart'], button[id*='addCart']",
    current: "[itemprop='price']", previous: "del[itemprop='price']",
    delivery: "[itemprop='shippingDetails'], .delivery-estimate" },
  pcc: { scope: "#product-main, #product-main-info, [data-testid='product-main-info'], [itemtype$='/Product']",
    button: "#add-cart, [data-testid='add-to-cart'], [data-testid='add-to-cart-button']",
    current: "#pdp-price-current-integer, [itemprop='price'], [data-testid='current-price']",
    seller: "[data-testid='seller-name'], [itemprop='seller'] [itemprop='name']",
    unavailable: "[data-testid='product-availability']" },
  continente: { scope: ".product-name-details", button: "button.js-add-to-cart-button",
    current: ".price .sales .value, .pwc-tile--price-primary", previous: ".price .strike-through .value" },
  darty: { scope: "section[id^='ProductInfo-']", button: "button[name='add'].product-form__submit" },
  meo: { scope: "article.pp-main", button: ".pp-main-top button, .pp-main-top [role='button']",
    unavailable: "#stamp-esgotado" },
  castro: { scope: ".detail-info", current: ".product-opportunity-new-price" },
  gamingreplay: { scope: ".gr-product-detail__header", current: ".gr-label-new-price",
    previous: ".gr-label-old-price", unavailable: ".gr-product-availability-wrap .store_stock_feature",
    button: "#add_to_cart button[name='Submit']" },
  sony: { scope: "section[data-testid]", button: "[data-qa='mfeCtaMain'] button, [data-qa='mfeCtaMain#cta'] [role='button']",
    unavailable: "[data-qa='mfeCtaMain#offer0#finalPrice']", current: "[data-qa='mfeCtaMain#offer0#finalPrice']" },
};
const unavailable = /^(?:temporariamente indisponivel|indisponivel|nao disponivel(?: para compra)?|atualmente indisponivel|esgotad[oa]|sem stock|avisa?-me quando estiver disponivel)[.!]?$/;
const basket = /^(?:adicionar (?:ao carrinho|ao cesto|a cesta)|juntar ao carrinho|comprar(?: agora)?|adicionar)$/;
const hide = "[hidden], [style*='display:none'], [style*='display: none'], [data-monitor-hidden], .-novisibility";
const recommendations = "[data-testid*='recommend'], [class*='recommend'], [class*='similar-products'], [class*='related-products']";
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

function readSnapshot($: CheerioAPI, store: Store): Snapshot {
  const profile = profiles[store.id];
  const heading = $("h1").filter((_, element) => !$(element).closest(recommendations + ", " + hide).length).first();
  let scope = profile ? heading.closest(profile.scope) : $();
  if (store.id === "worten") {
    const box = heading.closest(".product-heading__main-container").parent().find(profile?.scope ?? "").first();
    scope = box;
  }
  if (profile && !scope.length && store.id === "pcc" && heading.length) {
    const primary = $("#product-main, #product-main-info, [data-testid='product-main-info']");
    if (primary.length === 1) scope = primary;
  }
  if (store.id === "techinn" && heading.is("#js-titulo_nombre_producto")) scope = $("#form_detalle").first();
  const find = (selector: string | undefined) => selector && scope.length ? scope.find(selector)
    .filter((_, element) => !$(element).closest(recommendations + ", " + hide).length) : $();
  const text = (selector: string | undefined) => {
    const element = find(selector).first();
    return clean(element.attr("content") ?? element.text()) || null;
  };
  const availabilityLabel = fold(text(profile?.unavailable) ?? "");
  let soldOut = unavailable.test(availabilityLabel) ||
    (store.id === "gamingreplay" && availabilityLabel === "indisponivel para encomenda");
  let purchase: Snapshot["purchase"] = null;
  for (const entry of find(profile?.button).toArray()) {
    const element = $(entry);
    const label = fold(clean(element.text() || element.attr("aria-label") || ""));
    const disabled = element.is("[disabled], [aria-disabled='true'], .disabled");
    if (unavailable.test(label)) soldOut = true;
    if (basket.test(label)) {
      if (!disabled && (store.id !== "gamingreplay" || /^(?:disponivel para encomenda|em stock)$/.test(availabilityLabel))) purchase = "enabled";
      else if (purchase === null && soldOut) purchase = "disabled";
    }
  }
  const deliveryText = fold(text(profile?.delivery) ?? "");
  let delivery = /(?:apenas|so) (?:em loja|levantamento)|sem entrega/.test(deliveryText) ? false
    : /\b(?:entrega|envio)\b/.test(deliveryText) ? true : null;
  if (store.id === "techinn") {
    const flag = $("#js-bandera_pais");
    const destination = clean(flag.attr("title") ?? flag.find("img").first().attr("alt") ?? flag.text());
    const countrySelected = /^(?:portugal|pt)$/i.test(destination);
    const confirmedQuote = /\b(?:entrega|envio)\b/.test(deliveryText) &&
      /\b(?:\d{1,2}\s+(?:dias?|de)\b|estimad[oa]s?\b.*\d)|€/.test(deliveryText);
    delivery = countrySelected && confirmedQuote ? true : null;
  }
  const marketSeller = store.id === "worten" ? /^(?:Vendido e enviado por|Vendido por)\s*:\s*(.+)$/i
    .exec(text(".product-price-info__seller") ?? "")?.[1] :
    store.id === "techinn" && scope.length ? clean($("#js-capa_nombre_seller").first().text()) || undefined : undefined;
  const fullPrice = store.id === "meo" ? clean(find(".product-buy-option").filter((_, option) =>
    fold(clean($(option).find(".buy-option-description .description-title").text())) === "pronto pagamento")
    .first().find(".buy-option-price .price").text()) : null;
  return {
    title: $("title").first().text(), heading: clean(heading.text()) || null,
    canonical: $("link[rel='canonical']").first().attr("href") ?? null,
    jsonLd: $("script[type='application/ld+json']").map((_, element) => $(element).text()).get(),
    purchase, soldOut, seller: text(profile?.seller) ?? marketSeller ?? null, current: fullPrice ?? text(profile?.current), previous: text(profile?.previous),
    delivery, scope: scope.length ? profile?.scope ?? null : null,
  };
}

export function accessChallenge($: CheerioAPI): boolean {
  return /^(?:just a moment|um momento|access denied|acesso negado|attention required|request blocked|pedido bloqueado|robot check|captcha)\b/i.test($("title,h1").first().text().trim())
    || Boolean($("#challenge-form, #cf-challenge-running, iframe[src*='captcha'], #px-captcha, form[action*='validateCaptcha']").length);
}

function withRetryAfter(result: Result, header?: string | null): Result {
  const retryAt = retryAfterAt(header);
  if (retryAt) {
    result.retryAt = retryAt;
    result.evidence.push("Retry-After: " + new Date(retryAt).toISOString());
  }
  return result;
}

type Inspect = (store: Store, product: Product, snapshot: Snapshot, html: string, original: Result) => Result;
export function fromHtml(store: Store, product: Product, html: string, status: number, inspect?: Inspect): Result {
  const $ = load(html);
  const response = "HTTP " + status;
  if ([401, 403, 429].includes(status) || accessChallenge($) ||
      (store.id === "meo" && status === 410 && /^access denied!?$/i.test($("body").text().trim()))) {
    return failure("BLOCKED", response, "Access denied, challenged or rate limited");
  }
  if (store.id === "auchan" && $("#maincontent .auc-404error").length) {
    return failure("LISTING_UNAVAILABLE", response, "Auchan devolveu a página de erro no lugar da ficha");
  }
  if (status === 404 || (status === 410 && store.id !== "eci")) return failure("LISTING_UNAVAILABLE", response, "Product listing is unavailable");
  if (status !== 200 && !(status === 410 && store.id === "eci")) return failure("ERROR", response, "Unexpected product response");
  const snapshot = isAmazon(store) ? amazonSnapshot($, store) : readSnapshot($, store);
  if (store.id === "meo" && priceCents(snapshot.current) === null) {
    return failure("UNKNOWN", response, "MEO · preço a pronto pagamento por confirmar");
  }
  const castro = store.id === "castro" ? castroAvailability($, $("h1").first().closest(".detail-info")) : undefined;
  if (castro?.online !== undefined && snapshot.current) {
    snapshot.storeOffer = { source: "Castro Electrónica · linha Online", seller: store.name,
      stock: castro.online, current: snapshot.current, previous: null, delivery: castro.online };
  }
  if (store.id === "worten") snapshot.storeOffer = wortenOffer($("#__NUXT_DATA__[type='application/json']").text(), product.url);
  // El Corte Inglés returns 410 for some still-rendered PDPs. Require the explicit primary sold-out action.
  if (status === 410 && !snapshot.soldOut) return failure("LISTING_UNAVAILABLE", response, "Retired product without confirmed offer state");
  if (status === 410) snapshot.current = null;
  const result = interpret(store, product, snapshot);
  if (isAmazon(store) && result.status === "IN_STOCK" && snapshot.purchase !== "enabled") {
    result.status = "UNKNOWN";
    result.evidence.push("Amazon direct new offer purchase button unconfirmed");
  }
  const identity = snapshot.heading ? variant(snapshot.heading, product) : null;
  const matches = (product.identity ? result.title !== null && result.seller !== null :
    identity?.model === product.model && identity.storage === product.storage) &&
    (!snapshot.canonical || sameProductUrl(snapshot.canonical, product.url));
  if (matches && store.id === "worten" && fold(result.seller ?? "") === "worten" &&
      snapshot.storeOffer?.offerId && fold(snapshot.storeOffer.seller) === "worten") {
    result.pickupKey = snapshot.storeOffer.offerId;
  }
  if (matches && store.id === "fnac") result.pickupKey = /\/a(\d+)$/.exec(new URL(product.url).pathname)?.[1];
  if (matches && store.id === "darty" && result.seller) result.storePickup = dartyPickup($);
  if (matches && castro && result.seller) result.storePickup = castro.physical;
  result.evidence.unshift(response);
  return status === 200 && inspect && !isAmazon(store) ? inspect(store, product, snapshot, html, result) : result;
}

export const browserUserAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const browserHeaders = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "pt-PT,pt;q=0.9,en;q=0.8",
  "user-agent": browserUserAgent,
} as const;

export function matchesExpectedPage(target: string, expectedUrl: string): boolean {
  if (!sameProductUrl(target, expectedUrl)) return false;
  const expected = new URL(expectedUrl);
  if (!expected.search) return true;
  const actual = new URL(target).searchParams;
  for (const [key, value] of expected.searchParams) {
    if (!actual.getAll(key).includes(value)) return false;
  }
  return true;
}

const dependencies: Record<string, string[]> = {
  techinn: ["cache.tradeinn.com"],
  worten: ["api.worten.pt", "static.worten.pt", "assets.worten.pt", "cdn.worten.pt"],
  darty: ["cdn.shopify.com"],
  tek4life: ["cdn.shopify.com"],
  eci: ["www.elcorteingles.pt", "cdn.grupoelcorteingles.es"],
  radio: ["lojae-s3-prd-files.radiopopular.pt"],
  pcc: ["cdn.pccomponentes.com", "api.pccomponentes.com"],
  continente: ["www.continente.pt"],
  meo: ["loja.meo.pt", "cdn.meo.pt"],
  auchan: ["www.auchan.pt"],
  castro: ["www.castroelectronica.pt"],
  gamingreplay: ["www.gamingreplay.com"],
  youget: ["youget.pt"],
  fnac: ["www.fnac.pt", "static.fnac-static.com"],
  sony: ["web.np.playstation.com", "static.playstation.com", "gmedia.playstation.com", "direct.playstation.com"],
};

export async function htmlResponse(response: Response): Promise<string> {
  if (!response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
    await response.body?.cancel();
    throw new Error("Expected text/html");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty response");
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return html + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 8 * 1024 * 1024) throw new Error("Product response exceeds size limit");
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export interface ShopReader {
  check(store: Store, product: Product, signal: AbortSignal): Promise<Result>;
  pickupViaPage?(store: Store, product: Product, online: Result, signal: AbortSignal): Promise<BrowserPickupResult | undefined>;
}

export class RetailReader implements ShopReader {
  constructor(private readonly inspect?: Inspect) {}
  private browser: Promise<Browser> | undefined;
  private readonly contexts = new Set<BrowserContext>();
  private closing = false;
  private browserRetryAt = 0;
  private pickupPageInProgress = false;
  private radioCatalog?: {
    at: number;
    response: Promise<{ evidence: string[]; links: ReturnType<typeof radioCatalogLinks>; restriction?: Result }>;
  };

  private async missingListing(store: Store, product: Product, signal: AbortSignal, ...evidence: string[]): Promise<Result> {
    if (store.id !== "radio") return failure("LISTING_UNAVAILABLE", ...evidence);
    if (!this.radioCatalog || Date.now() - this.radioCatalog.at >= 300000) {
      const scan = async () => {
        try {
          const response = await fetch(radioCatalogUrl, {
            redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
            headers: browserHeaders,
          });
          const source = "Catálogo oficial Rádio Popular · HTTP " + response.status;
          if (!response.ok) {
            await response.body?.cancel();
            const restriction = [401, 403, 429].includes(response.status) || response.headers.has("retry-after") ?
              withRetryAfter(failure("BLOCKED", source, "Acesso ao catálogo limitado"), response.headers.get("retry-after")) : undefined;
            return { evidence: [source], links: [], restriction };
          }
          const html = await htmlResponse(response);
          if (accessChallenge(load(html))) return { evidence: [source], links: [],
            restriction: withRetryAfter(failure("BLOCKED", source, "Acesso ao catálogo limitado"), response.headers.get("retry-after")) };
          return { evidence: [source], links: radioCatalogLinks(html) };
        } catch (error) {
          return { evidence: ["Catálogo oficial Rádio Popular · consulta incompleta: " + errorText(error)], links: [] };
        }
      };
      this.radioCatalog = { at: Date.now(), response: scan() };
    }
    const lookup = await this.radioCatalog.response;
    if (lookup.restriction) {
      const result = lookup.restriction;
      return { ...result, evidence: [...evidence, ...result.evidence] };
    }
    return failure("LISTING_UNAVAILABLE", ...evidence, ...lookup.evidence,
      ...(lookup.links.length ? radioCatalogEvidence(lookup.links, product) : []));
  }

  private async launch(): Promise<Browser> {
    if (this.closing) throw new Error("Browser is shutting down");
    if (Date.now() < this.browserRetryAt) throw new Error("Chromium startup temporarily paused after a local error");
    const edgeInstalled = process.platform === "win32" && [process.env["ProgramFiles(x86)"], process.env.ProgramFiles]
      .some(directory => directory && existsSync(join(directory, "Microsoft", "Edge", "Application", "msedge.exe")));
    const channel = config.channel ?? (edgeInstalled && !existsSync(chromium.executablePath()) ? "msedge" : undefined);
    this.browser ??= chromium.launch({
      headless: true, channel, timeout: 22000, handleSIGINT: false, handleSIGTERM: false,
      args: ["--disable-blink-features=AutomationControlled"],
    }).then(browser => {
      browser.once("disconnected", () => { this.browser = undefined; });
      return browser;
    }).catch(error => {
      this.browser = undefined;
      this.browserRetryAt = Date.now() + 60000;
      throw error;
    });
    return this.browser;
  }

  async check(store: Store, product: Product, signal: AbortSignal): Promise<Result> {
    const url = new URL(product.url);
    if (url.protocol !== "https:" || url.hostname !== store.host || url.port || url.username || url.password ||
        !store.products.some(item => item.url === product.url)) return failure("ERROR", "Invalid catalog URL");
    try {
      if (store.id === "meo") return await this.render(store, product, signal);
      const request = (target: URL) => fetch(target, {
        redirect: "manual", signal, headers: browserHeaders,
      });
      let response = await request(url);
      let currentUrl = url;
      for (let redirects = 0; response.status >= 300 && response.status < 400; redirects++) {
        const status = response.status;
        const location = response.headers.get("location");
        await response.body?.cancel();
        const target = location ? new URL(location, currentUrl) : undefined;
        if (!target || !sameProductUrl(target.href, product.url)) {
          if (target && target.origin === url.origin && !target.username && !target.password &&
              (target.pathname === "/" || target.pathname.startsWith("/categoria/") || /^\/techinn\/pt\/?$/.test(target.pathname))) {
            return this.missingListing(store, product, signal, "HTTP " + status, "Product listing redirects to " + target.origin + target.pathname);
          }
          return failure("ERROR", "HTTP " + status, "Product redirected to " + (target ? target.origin + target.pathname : "(missing Location)"));
        }
        if (redirects >= 2) return failure("ERROR", "HTTP " + status, "Product redirected too many times");
        currentUrl = target;
        response = await request(currentUrl);
      }
      const status = response.status;
      if ([401, 403, 429].includes(status)) {
        await response.body?.cancel();
        return withRetryAfter(failure("BLOCKED", "HTTP " + status, "Access denied or rate limited"), response.headers.get("retry-after"));
      }
      if (status === 404 || (status === 410 && store.id !== "eci")) {
        await response.body?.cancel();
        return this.missingListing(store, product, signal, "HTTP " + status, "Product listing is unavailable");
      }
      if (status !== 200 && status !== 410) {
        await response.body?.cancel();
        const rejected = failure("ERROR", "HTTP " + status);
        rejected.retryable = temporaryHttpFailure(status);
        return withRetryAfter(rejected, response.headers.get("retry-after"));
      }
      const result = fromHtml(store, product, await htmlResponse(response), status, this.inspect);
      if (result.status === "BLOCKED") withRetryAfter(result, response.headers.get("retry-after"));
      result.evidence.unshift("Server-rendered HTML");
      if (isAmazon(store) || result.evidence.some(line => line.startsWith("Primary seller excluded:"))) return result;
      if (result.status === "UNKNOWN" && (store.id === "worten" || store.id === "sony" || store.id === "pcc" ||
          store.id === "radio" || (status === 200 && result.cents === null))) {
        const rendered = await this.render(store, product, signal, currentUrl.href)
          .catch(error => failure("ERROR", signal.aborted ? "Rendered check timed out or was cancelled" : errorText(error)));
        if (rendered.status === "ERROR" && !rendered.retryAt) {
          result.evidence.push(...rendered.evidence.map(line => "Rendered check incomplete: " + line));
          return result;
        }
        rendered.evidence.unshift(...result.evidence.map(value => "Initial: " + value));
        // Keep an identity- and seller-verified price even if the dynamic check was blocked.
        if (rendered.status === "BLOCKED" || rendered.status === "ERROR") {
          rendered.cents = result.cents;
          rendered.previousCents = result.previousCents;
          rendered.title = result.title;
          rendered.seller = result.seller;
        }
        if (!rendered.pickupKey && rendered.title && result.title === rendered.title && rendered.seller === result.seller) {
          rendered.pickupKey = result.pickupKey;
        }
        return rendered;
      }
      return result;
    } catch (error) {
      const code = networkCode(error);
      const result = failure("ERROR", signal.aborted ? "Check timed out or was cancelled" : errorText(error));
      if (code) result.evidence.push("Transport: " + code);
      result.retryable = signal.aborted ? signal.reason?.name === "TimeoutError" : temporaryNetworkFailure(code);
      return result;
    }
  }

  async pickupViaPage(store: Store, product: Product, online: Result, signal: AbortSignal): Promise<BrowserPickupResult | undefined> {
    const offer = online.pickupKey;
    if (store.id !== "worten" || this.pickupPageInProgress || (online.seller && fold(online.seller) !== "worten") ||
        !store.products.some(item => item.url === product.url)) return;
    this.pickupPageInProgress = true;
    return this.withProductPage<BrowserPickupResult>(store, product.url, signal, product.url, async (page, response) => {
      const source = "Playwright · Ver stock em loja";
      const html = await page.content();
      const retryAt = retryAfterAt(await response.headerValue("retry-after"));
      if ([401, 403, 429].includes(response.status()) || accessChallenge(load(html)) || (!response.ok() && retryAt)) {
        return { status: "BLOCKED", branches: [], evidence: [source + " · acesso restringido na ficha · HTTP " + response.status()], retryAt };
      }
      const identified = response.ok() ? fromHtml(store, product, html, response.status()).pickupKey : undefined;
      if (!identified || (offer && identified !== offer)) {
        return { status: "UNKNOWN", branches: [], evidence: [source + " · oferta própria por confirmar no navegador"] };
      }
      return { ...(await readWortenPickupButton(page, identified)), offer: identified };
    }).finally(() => { this.pickupPageInProgress = false; });
  }

  async renderedListing(store: Store, expectedUrl: string, signal: AbortSignal, url = expectedUrl) {
    return this.withProductPage(store, expectedUrl, signal, url, async (page, response) => {
      if (response.ok()) {
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
        await delay(400, undefined, { signal });
        await page.evaluate(() => {
          for (const node of document.querySelectorAll("button, [role='button'], h1")) {
            if (!node.getClientRects().length || getComputedStyle(node).visibility === "hidden") node.setAttribute("data-monitor-hidden", "");
          }
        });
      }
      return { html: await page.content(), status: response.status(), retryAfter: await response.headerValue("retry-after") };
    });
  }

  private async render(store: Store, product: Product, signal: AbortSignal, url = product.url): Promise<Result> {
    return this.renderedListing(store, product.url, signal, url).then(({ html, status, retryAfter }) => {
      const result = fromHtml(store, product, html, status);
      if (result.status === "BLOCKED" || status === 503) withRetryAfter(result, retryAfter);
      result.evidence.unshift("Playwright rendered HTML");
      return result;
    }).catch(error => {
      if (error instanceof Error && error.message === "Unexpected browser navigation") return failure("ERROR", error.message);
      throw error;
    });
  }

  private async withProductPage<T>(store: Store, expectedUrl: string, signal: AbortSignal, url: string,
    read: (page: Page, response: PageResponse) => Promise<T>): Promise<T> {
    const matchesPage = (target: string) => matchesExpectedPage(target, expectedUrl);
    signal.throwIfAborted();
    let abortLaunch: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      abortLaunch = () => reject(signal.reason);
      signal.addEventListener("abort", abortLaunch, { once: true });
    });
    const browser = await Promise.race([this.launch(), cancelled]).finally(() => signal.removeEventListener("abort", abortLaunch));
    signal.throwIfAborted();
    const context = await browser.newContext({
      locale: "pt-PT", timezoneId: "Europe/Lisbon", viewport: { width: 1366, height: 900 },
      userAgent: browserUserAgent, serviceWorkers: "block", acceptDownloads: false,
    });
    this.contexts.add(context);
    const abort = () => { void context.close().catch(() => undefined); };
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      const hosts = new Set([store.host, ...(dependencies[store.id] ?? [])]);
      await context.routeWebSocket("**/*", socket => socket.close());
      await context.route("**/*", async route => {
        const req = route.request();
        const target = new URL(req.url());
        const main = req.isNavigationRequest();
        const method = req.method();
        const allowPost = !main && method === "POST" && ["xhr", "fetch"].includes(req.resourceType());
        if (target.protocol !== "https:" || target.port || target.username || target.password ||
            !hosts.has(target.hostname) || (!["GET", "HEAD"].includes(method) && !allowPost) ||
            (main && !matchesPage(target.href)) ||
            ["image", "media", "font", "manifest"].includes(req.resourceType())) {
          await route.abort();
          return;
        }
        try {
          const upstream = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 10000 });
          try {
            if (upstream.status() >= 300 && upstream.status() < 400) {
              const location = upstream.headers()["location"];
              const redirectTarget = location ? URL.parse(location, target.href) : undefined;
              const safeRedirect = redirectTarget && redirectTarget.protocol === "https:" && !redirectTarget.port &&
                !redirectTarget.username && !redirectTarget.password && hosts.has(redirectTarget.hostname) &&
                (!main || matchesPage(redirectTarget.href));
              if (safeRedirect) await route.fulfill({ response: upstream });
              else await route.fulfill({ status: 502, headers: { "content-type": "text/html" }, body: "<title>Redirect blocked</title>" });
            } else await route.fulfill({ response: upstream });
          } finally { await upstream.dispose(); }
        } catch { await route.abort().catch(() => undefined); }
      });
      const page = await context.newPage();
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
      if (!response || !matchesPage(page.url())) throw new Error("Unexpected browser navigation");
      return await read(page, response);
    } finally {
      signal.removeEventListener("abort", abort);
      this.contexts.delete(context);
      await context.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([...this.contexts].map(context => context.close()));
    const browser = await this.browser?.catch(() => undefined);
    await browser?.close();
  }
}

export async function readWortenPickupButton(page: Page, offer: string): Promise<PhysicalResult> {
  const source = "Playwright · Ver stock em loja";
  const control = page.getByText(/^Ver stock em loja$/i).filter({ visible: true });
  try {
    await control.waitFor({ state: "visible", timeout: 1800 });
    const started = Date.now();
    const [response] = await Promise.all([
      page.waitForResponse(response => {
        const request = response.request();
        return request.method() === "GET" && ["xhr", "fetch"].includes(request.resourceType()) &&
          request.timing().startTime >= started && isWortenPickup(new URL(response.url()), offer);
      }, { timeout: 2200 }),
      control.click({ timeout: 1800 }),
    ]);
    const label = source + " · HTTP " + response.status();
    const retryAt = retryAfterAt(await response.headerValue("retry-after"));
    if ([401, 403, 429].includes(response.status()) || (!response.ok() && retryAt)) {
      return { status: "BLOCKED", branches: [], evidence: [label + " · acesso restringido"], retryAt };
    }
    const content = await response.text();
    if (content.length > 2 * 1024 * 1024) throw new Error("Resposta de lojas demasiado grande");
    if (accessChallenge(load(content))) return { status: "BLOCKED", branches: [], evidence: [label + " · desafio de acesso"] };
    if (!response.ok() || !(await response.headerValue("content-type"))?.includes("json")) {
      return { status: "UNKNOWN", branches: [], evidence: [label + " · resposta inesperada"] };
    }
    const branches = parseWortenBranches(content);
    return { status: "PARTIAL", branches, evidence: [label + " · " + branches.length + " lojas na consulta do navegador"] };
  } catch {
    const html = await page.content().catch(() => "");
    if (accessChallenge(load(html))) return { status: "BLOCKED", branches: [], evidence: [source + " · desafio de acesso"] };
    return { status: "UNKNOWN", branches: [], evidence: [source + " · botão ou resposta da oferta indisponível"] };
  }
}
