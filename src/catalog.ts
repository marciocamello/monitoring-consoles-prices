export const models = {
  digital: "PS5 Slim Digital", disc: "PS5 Slim com leitor", pro: "PS5 Pro",
  xboxSeriesS: "Xbox Series S", xboxSeriesX: "Xbox Series X com leitor", xboxSeriesXDigital: "Xbox Series X Digital",
} as const;
export type Model = keyof typeof models;
export type Market = "PT" | "EU" | "US";
export type Currency = "EUR" | "USD";
export const bundles = {
  "two-controllers": "2 comandos DualSense",
} as const;
export type Bundle = keyof typeof bundles;
export interface CatalogIdentity {
  category: string;
  family: string;
  brand: string;
  reference: string;
  title: string;
}
export interface Product {
  id: string;
  model: Model | "general";
  storage: number;
  url: string;
  market?: Market;
  bundle?: Bundle;
  name?: string;
  identity?: CatalogIdentity;
  threshold?: number | null;
}
export interface Store {
  id: string;
  name: string;
  host: string;
  marketplace: boolean;
  products: Product[];
  market?: Market;
}
type CatalogProduct = [Model, number, string, { bundle?: Bundle; sku?: string; name?: string }?];
type CatalogRow = [string, string, string, boolean, CatalogProduct[], Market?];
const catalog: CatalogRow[] = [
  ["worten","Worten","www.worten.pt",true,[
    ["digital",1000,"/produtos/consola-ps5-slim-digital-1-tb-7918505"],
    ["digital",825,"/produtos/consola-ps5-edicao-digital-825-gb-8591856"],
    ["disc",1000,"/produtos/consola-ps5-slim-1-tb-7918498"],
    ["disc",1000,"/produtos/consola-ps5-standard-1-tb-branco-8591788",{ sku: "8591788", name: "PS5 Standard" }],
    ["disc",1000,"/produtos/consola-ps5-standard-2-comandos-dualsense-branco-8113194",{ bundle: "two-controllers" }],
    ["pro",2000,"/produtos/consola-ps5-pro-2-tb-branco-8155679"],
    ["xboxSeriesS",1000,"/produtos/consola-xbox-series-s-carbon-black-1-tb-7804634"],
    ["xboxSeriesX",1000,"/produtos/consola-xbox-series-x-1-tb-7240976"],
    ["xboxSeriesS",512,"/produtos/consola-xbox-series-s-512-gb-7253966"],
  ]],
  ["fnac","Fnac","www.fnac.pt",true,[
    ["digital",825,"/Consola-PlayStation-5-Slim-Digital-825GB-2025-Consola-Consola/a13298833"],
    ["digital",825,"/Consola-PlayStation-5-Slim-Digital-825GB-2025-2-Comandos-DualSense-Consola-Consola/a13523374",{ bundle: "two-controllers" }],
    ["disc",1000,"/Consola-PlayStation-5-Slim-Standard-1TB-2025-Consola-Consola/a13298832"],
    ["pro",2000,"/Consola-Playstation-PS5-Pro-Consola-Consola/a12062719"],
    ["xboxSeriesS",512,"/Xbox-Series-S-512GB-Consola-Consola/a8088865"],
    ["xboxSeriesS",1000,"/Consola-Xbox-Series-S-1TB-Carbon-Black-Consola-Consola/a11135148"],
  ]],
  ["darty","Darty Portugal","darty.pt",false,[
    ["digital",825,"/products/consola-playstation%c2%ae5-slim-digital-825gb-2025"],
    ["digital",1000,"/products/consola-playstation-5-slim-edicao-digital"],
    ["disc",1000,"/products/consola-playstation%c2%ae5-slim-standard-1tb-2025"],
    ["pro",2000,"/products/consola-playstation-5-pro-2-tb-0711719024040"],
  ]],
  ["eci","El Corte Inglés","www.elcorteingles.pt",false,[["digital",825,"/gaming/A200069099-consola-playstation-5-edicao-digital/"],["disc",1000,"/gaming/A200069098-consola-playstation-5-1tb/"],["pro",2000,"/gaming/A200071568-consola-playstation-5-pro-2tb/"]]],
  ["radio","Rádio Popular","www.radiopopular.pt",false,[["digital",825,"/produto/consola-ps5-slim-e-digital-825gb/"],["disc",1000,"/produto/consola-ps5-slim-e-1tb/"],["pro",2000,"/produto/consola-sony-ps5-pro"]]],
  ["pcc","PcComponentes","www.pccomponentes.pt",true,[
    ["digital",825,"/sony-playstation-5-slim-digital-chassi-e"],["disc",1000,"/sony-playstation-5-slim-chassi-e"],
    ["pro",2000,"/sony-playstation-5-pro-2tb-preta-branca"],["xboxSeriesS",512,"/microsoft-xbox-series-s-512gb-branca"],
    ["xboxSeriesS",1000,"/xbox-series-s-1tb-branco-robot"],["xboxSeriesX",1000,"/microsoft-xbox-series-x-1tb-preta"],
    ["xboxSeriesXDigital",1000,"/xbox-series-x-digital-edition-1tb-branca"],
  ]],
  ["continente","Continente","www.continente.pt",false,[["digital",825,"/produto/consola-ps5-edicao-digital-825-gb-playstation-8591856.html"],["digital",1000,"/produto/consola-ps5-slim-edicao-digital-1-tb-playstation-7918498.html"],["disc",1000,"/produto/consola-ps5-1-tb-playstation-8591788.html"]]],
  ["auchan","Auchan","www.auchan.pt",false,[
    ["digital",825,"/pt/tecnologia/gaming/consolas-e-jogos/playstation/consolas-playstation/consola-ps5-digital-slim-sony-chassis-e/3942054.html"],
  ]],
  ["meo","MEO","loja.meo.pt",false,[
    ["digital",825,"/comprar/consolas-de-jogos/sony/ps5-slim-edicao-digital-825gb"],
    ["disc",1000,"/comprar/consolas-de-jogos/sony/ps5-slim-1tb"],
    ["pro",2000,"/comprar/consolas-de-jogos/sony/playstation-5-pro"],
  ]],
  ["castro","Castro Electrónica","www.castroelectronica.pt",false,[
    ["disc",1000,"/pt/product/consola-playstation-ps5-slim-1tb-edicao-standard--sony"],
  ]],
  ["gamingreplay","GamingReplay","www.gamingreplay.com",false,[
    ["digital",825,"/pt/consolas-ps5/32126-consola-playstation-5-edicao-digital-slim-711719020837.html"],
    ["disc",1000,"/pt/consolas-ps5/32125-consola-playstation-5-slim-711719021247.html"],
    ["pro",2000,"/pt/consolas-ps5/32177-consola-playstation-5-pro-711719024040.html"],
  ]],
  ["tek4life","Tek4life","www.tek4life.pt",false,[
    ["digital",825,"/products/consola-sony-playstation-5-slim-digital-edition-825gb-ssd"],
  ]],
  ["youget","You Get","youget.pt",false,[
    ["disc",1000,"/pt/consola-sony-playstation-5-slim-standard-edition-2025-1tb"],
  ]],
  ["sony","PlayStation Direct","www.playstation.com",false,[["digital",825,"/pt-pt/ps5/digital-edition-825-gb/"],["disc",1000,"/pt-pt/ps5/1-tb-disc/"],["pro",2000,"/pt-pt/ps5/playstation-5-pro-console/"]]],
  ["amazon-es","Amazon Espanha","www.amazon.es",true,[
    ["pro",2000,"/dp/B0FRYBZR91"],["disc",1000,"/dp/B0CLT54ZNZ"],["xboxSeriesX",1000,"/dp/B08H93ZRLL"],
  ],"EU"],
  ["amazon-de","Amazon Alemanha","www.amazon.de",true,[["pro",2000,"/dp/B0FRYBZR91"]],"EU"],
  ["amazon-fr","Amazon França","www.amazon.fr",true,[["pro",2000,"/dp/B0DJH2NS6R"]],"EU"],
  ["amazon-us","Amazon EUA","www.amazon.com",true,[
    ["pro",2000,"/dp/B0FTMY4YZ2"],["digital",825,"/dp/B0FRGMYJMG"],["xboxSeriesX",1000,"/dp/B08H75RTZ8"],
    ["xboxSeriesS",512,"/dp/B08G9J44ZN"],
  ],"US"],
  ["techinn","Techinn Espanha","www.tradeinn.com",true,[
    ["xboxSeriesS",512,"/techinn/pt/xbox-console-xbox-series-s-512gb/137776928/p"],
    ["xboxSeriesX",1000,"/techinn/pt/xbox-console-xbox-series-x-1tb/137776929/p"],
    ["xboxSeriesXDigital",1000,"/techinn/pt/xbox-console-series-x-digital-1tb/141898755/p"],
  ],"EU"],
];
export const stores: Store[] = catalog.map(([id, name, host, marketplace, products, market = "PT"]) => ({
  id, name, host, marketplace, market,
  products: products.map(([model, storage, path, { bundle, sku, name } = {}]) => ({
    id: [id, model, storage, bundle ?? sku].filter(part => part !== undefined).join("-"),
    model, storage, url: "https://" + host + path, market, bundle, name,
  })),
}));
export const allProducts = stores.flatMap(store => store.products.map(product => ({ ...product, storeId: store.id })));
export const supportsPickup = (storeId: string) => ["worten", "fnac", "darty", "castro"].includes(storeId);
export const isAmazon = (store: Store) => store.id.startsWith("amazon-");
export const international = (market?: Market) => market === "EU" || market === "US";
export const priceCurrency = (market?: Market): Currency => market === "US" ? "USD" : "EUR";
const amazonAsin = (path: string) => /\/(?:dp|gp\/product)\/([a-z0-9]{10})(?:\/|$)/i.exec(path)?.[1]?.toUpperCase();
export function sameProductUrl(value: string, expected: string): boolean {
  try {
    const url = new URL(value);
    const target = new URL(expected);
    if (url.origin !== target.origin || url.username || url.password) return false;
    if (/^www\.amazon\.(?:com|es|de|fr)$/.test(target.hostname)) {
      const asin = amazonAsin(target.pathname);
      return !!asin && amazonAsin(url.pathname) === asin;
    }
    const path = (value: URL) => value.pathname.replace(/\/$/, "").replace(/%[a-f\d]{2}/gi, encoded => encoded.toUpperCase());
    return path(url) === path(target);
  } catch {
    return false;
  }
}
