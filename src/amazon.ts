import type { CheerioAPI } from "cheerio";
import { priceCurrency, type Store } from "./catalog.js";
import { fold, type Snapshot } from "./extract.js";

const compact = (value: string) => value.replace(/\s+/g, " ").trim();
const hidden = "[hidden], [aria-hidden='true'], [style*='display:none'], [style*='display: none'], [data-monitor-hidden], .aok-hidden";
const stockUnavailable = /\b(?:currently unavailable|out of stock|agotado|no disponible|nicht (?:auf lager|verfugbar)|indisponible|epuise)\b/;
const cannotShip = /(?:cannot|can.t|does not|doesnot|can not).{0,35}(?:ship|deliver)|(?:no se puede|no es posible).{0,40}(?:enviar|entregar)|(?:nicht).{0,35}(?:geliefert|versendet)|(?:ne peut pas|impossible).{0,30}(?:livr|expedi)|(?:nao (?:pode|e possivel)).{0,35}(?:enviar|entregar)/;
const isPortugal = /\b(?:portugal|portogallo)\b/;
const explicitShipping = /^(?:(?:this (?:item|product) )?ships? to portugal|(?:this (?:item|product) )?delivers? to portugal|se puede enviar a portugal|livrable au portugal|lieferbar nach portugal|pode ser enviado para portugal)[.!]?$/;
const quotedPortugal = /\b(?:delivery to|envio a|entrega (?:a|para)|livraison au|lieferung nach)\s+portugal\b/;
const quote = /\b(?:today|tomorrow|hoje|amanha|hoy|manana|heute|morgen|aujourd.hui|demain|segunda|terca|quarta|quinta|sexta|sabado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lunes|martes|miercoles|jueves|viernes|(?:\d{1,2}\s+(?:de\s+)?(?:jan\w*|feb\w*|mar\w*|apr\w*|abr\w*|ma[ijy]\w*|jun\w*|jul\w*|aug\w*|ago\w*|sep\w*|oct\w*|out\w*|nov\w*|dec\w*|dez\w*)))\b/;

export function amazonDelivery(destination: string, offerText: string, dateQuote: string): boolean | null {
  const location = fold(destination);
  const text = fold(offerText);
  const shipsNowhere = cannotShip.test(text) || /\b(?:not available|indisponivel|nicht verfugbar|indisponible)\b/.test(text);
  if (shipsNowhere && (isPortugal.test(text) || isPortugal.test(location))) return false;
  if (shipsNowhere) return null;
  const portugalSelected = isPortugal.test(location) || quotedPortugal.test(text);
  if (explicitShipping.test(text) || (portugalSelected && quote.test(fold(dateQuote + " " + text)))) return true;
  return null;
}

export function amazonSnapshot($: CheerioAPI, store: Store): Snapshot {
  const heading = compact($("#productTitle").first().text()) || null;
  const primary = $("#desktop_buybox").first();
  const offer = (primary.length ? primary : $("#buybox").first()).clone();
  offer.find(hidden + ", #usedBuyBox, #usedBuySection, #aod-container, #olp_feature_div").remove();
  const info = (selector: string) => compact(offer.find(selector).first().text());
  const button = offer.find("#add-to-cart-button").filter((_, element) => !$(element).is(":disabled, [aria-disabled='true']"));
  const sellerField = offer.find("[tabular-attribute-name]").filter((_, element) =>
    /^(?:sold by|vendido por|verkaufer|verkauf durch|vendu par|venditore)$/i.test(fold($(element).attr("tabular-attribute-name") ?? "")));
  const merchant = info("#merchant-info");
  const seller = info("#sellerProfileTrigger") || compact(sellerField.first().text()) ||
    (/^(?:ships from and sold by|sold by|vendido por|vendu par|verkauf durch)\s+([^.\n]+(?:\.(?:com|es|fr|de))?)[.]?(?:\s+and fulfilled by Amazon[.]?)?$/i.exec(merchant)?.[1] ?? "");
  const delivery = amazonDelivery(compact($("#glow-ingress-line2").text()),
    info("#deliveryBlockMessage, #mir-layout-DELIVERY_BLOCK, #delivery-message") ||
      compact($("#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE").first().text()),
    offer.find("[data-csa-c-delivery-time]").first().attr("data-csa-c-delivery-time") ?? "");
  const offerPrice = info(".a-price:not(.a-text-price) .a-offscreen");
  const corePrice = compact($("#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen, #corePrice_feature_div .priceToPay .a-offscreen").first().text());
  const rawPrice = offerPrice || corePrice;
  const money = priceCurrency(store.market) === "USD"
    ? (/^(?:USD\s*|US\$\s*|\$\s*)([\d.,\u00a0\u202f ]+)$/i.exec(rawPrice)?.[1]?.trim() ?? null)
    : (/€|\bEUR\b/i.test(rawPrice) ? rawPrice : null);
  const availability = info("#availability, #unqualifiedBuyBox #availability");
  return {
    title: $("title").first().text(), heading, canonical: $("link[rel=canonical]").first().attr("href") ?? null,
    jsonLd: $("script[type='application/ld+json']").map((_, element) => $(element).text()).get(),
    seller: seller || null, purchase: button.length === 1 ? "enabled" : null,
    soldOut: stockUnavailable.test(fold(availability)), current: money, previous: null, delivery, scope: "Amazon primary buy box",
  };
}
