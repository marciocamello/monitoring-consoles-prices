# Live validation

The monitor recorded outcomes for 18 catalog entries across six shops on 23 November 2026. The recorded round started at 10:37 Lisbon time. After an access block, the remaining URLs for that shop were skipped and logged individually. Prices below are historical observations, in EUR. The 825 GB and 1 TB Digital offers are separate catalog entries wherever both were identified.

| Store | Product observations | Evidence |
| --- | --- | --- |
| Worten | Slim Digital 1 TB €499.99, Slim with disc 1 TB €522.47 (previously €549.97), Pro 2 TB €899.99. All out of stock. | HTTP 200. Exact SKU, selected offer ID and retailer seller were linked in the store's Nuxt data. The store's online stock flag was false while JSON-LD said in stock. [Worten product](https://www.worten.pt/produtos/consola-ps5-slim-1-tb-7918498) |
| El Corte Inglés | The live round was blocked. | The headless product request returned HTTP 403, so the remaining products were skipped for the round. A separate earlier HTTP diagnostic resolved the three product identities. The disc console was €649.99 and sold out. The Digital and Pro pages returned HTTP 410 with their primary button labelled sold out and no confirmed price. [El Corte Inglés product](https://www.elcorteingles.pt/gaming/A200069098-consola-playstation-5-1tb/) |
| Rádio Popular | Digital, disc and Pro returned errors. | All three product URLs redirected to the retailer's home page with HTTP 302. The home page cannot confirm the products' current stock or prices. [Rádio Popular category](https://www.radiopopular.pt/categoria/consola-ps5-1) |
| PcComponentes | Blocked. | HTTP 403 on the first official product URL. The diagnostic also received 403 on the disc and Pro URLs. [PcComponentes product](https://www.pccomponentes.pt/sony-playstation-5-slim-digital-chassi-e) |
| Continente | Slim Digital 825 GB and 1 TB €599.99 each, Slim with disc 1 TB €649.99. All out of stock. | HTTP 200. The primary purchase controls and matching JSON-LD agreed. An official standalone PS5 Pro product page could not be verified for the catalog. [Continente product](https://www.continente.pt/produto/consola-ps5-1-tb-playstation-8591788.html) |
| PlayStation Direct | Digital 825 GB €599.99 and disc 1 TB €649.99 had unknown stock. Pro 2 TB €899.99 was out of stock. | The Digital and disc purchase areas said unavailable even though JSON-LD said in stock. The rendered check reproduced the conflict. Both sources agreed on the Pro. Sony's Portuguese store ships to mainland Portugal. [Sony Pro product](https://www.playstation.com/pt-pt/ps5/playstation-5-pro-console/) · [Shipping terms](https://www.playstation.com/pt-pt/support/store/shipping-details//) |

## Executed checks

- **Build and unit tests.** All 10 tests passed on Node.js v26.13.0. The tests cover EUR formats, product identities, aggregate offers, marketplace exclusion, JSON-LD, primary purchase controls, SQLite recovery, scheduling, deduplication, retry and block handling.
- **Dashboard and API.** A Chromium smoke test opened the real history, saved and restored a price limit, changed and restored a store's settings, and submitted a manual scan accepted for six stores. It verified 18 product rows, a 390 px mobile viewport and rejection of unauthorized mutations.
- **Windows toast.** The native test command completed with `windows.toast.accepted` in the signed-in Windows environment. This verifies submission to the Windows notification API. The visual popup and click through were outside this check.
- **Process lifecycle.** The monitor was stopped cleanly through the local API, then restarted against the same SQLite database. History remained visible.
- **Remaining integration coverage.** No real in-stock event qualified for a Windows alert in the validation rounds. Telegram needs the user's bot credentials. The Task Scheduler scripts passed PowerShell parsing, with login registration left optional.

## Local evidence

- [Structured live scan](data/final-live.ndjson)
- [Earlier El Corte Inglés diagnostic](data/eci-diagnostic.ndjson)
- [Dashboard screenshot](data/dashboard.png)
- SQLite history is available from the running dashboard under **Consultar** for each product.

## Physical stock and Xbox extension

The updated dashboard tracks 31 product entries across seven retailers. On 23 November 2026, the manual Worten round around 11:05 Lisbon time obtained 194 distinct shop records per direct product across mainland Portugal, Madeira and the Azores.

| Product or retailer | Result |
| --- | --- |
| Worten PS5 Slim Digital 825 GB | €599.99 and unavailable for online delivery. Three branches reported available and six reported low stock. [Official product](https://www.worten.pt/produtos/consola-ps5-edicao-digital-825-gb-8591856) |
| Worten PS5 Pro | €899.99 and unavailable for online delivery. Lamego reported low stock. [Official product](https://www.worten.pt/produtos/consola-ps5-pro-2-tb-branco-8155679) |
| Worten Xbox Series S 1 TB and Series X 1 TB with disc drive | €349.99 and €599.99 respectively. Both were unavailable online and all 194 branch responses reported no stock. [Series S](https://www.worten.pt/produtos/consola-xbox-series-s-carbon-black-1-tb-7804634) · [Series X](https://www.worten.pt/produtos/consola-xbox-series-x-1-tb-7240976) |
| Worten Xbox Series S 512 GB | The selected offer belonged to a marketplace seller. Direct availability remained unknown. [Official product](https://www.worten.pt/produtos/consola-xbox-series-s-512-gb-7253966) |
| Fnac and PcComponentes | Both returned HTTP 403 on the live scan. The direct Fnac physical-selector diagnostic also returned 403. No physical branch stock was established for Fnac. |

All 14 automated tests passed, including Xbox variants, physical status parsing, marketplace exclusion and deduplicated physical restock alerts. Chromium verified the real manual scan, physical stock cards, blocked state, history and mobile width.

[Structured live scan](data/physical-xbox-live.ndjson) · [Updated dashboard screenshot](data/dashboard-physical-xbox.png)

## Branch locations map

On 23 November 2026, a fresh Worten lookup supplied branch addresses and coordinates. Chromium rendered eight real PS5 Slim Digital 825 GB branches on the map. The check verified the product filter, the location and popup for Angra do Heroísmo, the direct OpenStreetMap link, and the dialog at 390 px. Live map tiles returned HTTP 200 and were first requested after opening the map. The 14 automated tests passed with the additional address and coordinate assertions.

[OpenStreetMap dashboard screenshot](data/dashboard-stock-map.png)

## EU and US delivery to Portugal

The international catalog adds 12 product entries across Amazon Spain, Germany, France and the US, plus Techinn Spain. Individual public HTTP checks on 23 November 2026 returned CAPTCHA forms on the four Amazon storefronts, including challenges delivered with HTTP 200. In the full monitor round, the US shop remained blocked, while the EU Amazon pages supplied product identities without a verified seller-and-delivery combination. The Techinn Xbox Series S 512 GB page returned a direct listing in EUR, with no offer-specific delivery quote for Portugal in the response. No international offer in those checks qualified as available for delivery to Portugal.

The test suite covers an Amazon direct offer with a Portuguese delivery quote, wrong destination, marketplace seller, challenge page, currency mismatch, and deduplicated international alerts. It also verifies that an EU seller's active cart cannot establish delivery to a Portuguese destination on its own. All 17 tests passed. A temporary instance migrated a copy of the existing SQLite database and verified the EU and US filters in Chromium. That instance was stopped after validation.

[Structured international scan](data/international-live.ndjson) · [AmazonGlobal destination list](https://digprjsurvey.amazon.com/csad/help/node/GCBBSZMUXA6U2P8R)

## Source recovery and retailer pauses

On 23 November 2026, Rádio Popular returned HTTP 302 to its home page for the three monitored console links. Its official PS5 category returned HTTP 200 and did not contain replacement product cards for those variants. The monitor recorded **Ficha indisponível**, preserving the difference between a withdrawn or misrouted page and an out-of-stock offer.

El Corte Inglés and PcComponentes produced access restrictions in the monitored scan. Each store was paused for an hour and remaining product requests were skipped. The live API declined a manual PcComponentes check while its pause was active. All 20 automated tests passed, including Retry-After handling, catalog parsing, and persistence of the retailer pause.

[Structured source-recovery scan](data/source-recovery-live.ndjson)

The local monitor now limits transient retries to one per retailer scan and visits Amazon storefronts sequentially. A failed Chromium restart is paused locally for one minute. If rendering fails after the retailer has returned HTTP data, the existing result keeps its evidence and adds the render diagnostic. All 23 tests passed, including checks for transient HTTP and transport errors, the per-store retry budget, and the Amazon queue.
## Bun and WebSocket migration

On 23 November 2026, Bun 1.4.5 passed all 24 monitor tests on Windows. Installation from the frozen Bun lockfile, TypeScript checking and the Tailwind dashboard build also passed.

An isolated Chromium run exercised the React dashboard at 390 pixels, persisted its model selection after reloading, saved a price threshold to SQLite, and kept the check button disabled through a real Rádio Popular scan. The browser received six WebSocket snapshots and issued no state polls. The three Rádio Popular product URLs redirected to the store home page. The monitor reported the listings as unavailable after consulting the official catalogue.

The test server responded through a private IPv4 address. It rejected a POST from a foreign origin and rejected an invalid store interval. Stopping the monitor also stopped the Bun watcher. A separate physical phone was unavailable for the test.
## General products, Black Friday and local AI

On 23 November 2026, `bun run build` and `bun test ./test` passed on Windows with Bun 1.4.5, including 30 tests across two files. The tests cover migration of an older SQLite database, campaign boundaries in Lisbon, listing activation and history, marketplace and wrong-reference rejection, both local provider formats, and promotion and withdrawal of a selector.

- The Worten page for the Kingston NV1 1 TB (listing 7410048) returned HTTP 200. The retailer-linked offer had Worten as seller, an observed online price of €130.99, and explicit online unavailability in its data. Chromium at 390 px verified preview, adding the listing to isolated SQLite, filtering by category and saving a test campaign. The isolated instance delivered five WebSocket snapshots. [Official Worten listing](https://www.worten.pt/produtos/disco-ssd-interno-kingston-nv1-1-tb-m-2-2100-mb-s-7410048)
- 23 November 2026 at 22:22 Lisbon time. A direct request to the [Rádio Popular SSD catalog](https://www.radiopopular.pt/categoria/discos-ssd/) returned HTTP 307 with the retailer's `/indisponivel/index.html` as its destination. No inventory conclusion was drawn. The [official PcComponentes listing](https://www.pccomponentes.pt/kingston-nv1-disco-ssd-1tb-pcie-nvme) identifies the Kingston NV1 1 TB as SNVS/1000G. Its current price and availability were not validated in the monitor.
- 23 November 2026 at approximately 22:40 Lisbon time. Discovery in isolated SQLite returned 20 live candidates for [Continente search for cafe](https://www.continente.pt/pesquisa/?q=cafe). For `HDD 4tb`, the [Worten HDD category](https://www.worten.pt/informatica-e-acessorios/armazenamento-de-dados/discos-externos/hdd) returned HTTP 200 without product cards. Discovery still returned two known official pages, [Verbatim](https://www.worten.pt/produtos/disco-hdd-externo-verbatim-3-5-4tb-usb-3-0-preto-4-tb-usb-3-0-6811570) and [Seagate](https://www.worten.pt/produtos/disco-hdd-externo-seagate-expansion-desktop-4tb-preto-4-tb-usb-3-0-6259050). No live price or availability was inferred from these search results.
- 24 November 2026 around 09:30 Lisbon time. The [PS5 Slim Digital 825 GB](https://www.worten.pt/produtos/consola-ps5-edicao-digital-825-gb-8591856) and [1 TB](https://www.worten.pt/produtos/consola-ps5-slim-digital-1-tb-7918505) pages returned HTTP 200 to the direct HTML check. The live Chromium pickup attempt did not yield a verified response from the button. A Chromium test with isolated responses verified an actual click, rejection of a different offer's response, stock parsing and HTTP 429 with `Retry-After`.
- PcComponentes and El Corte Inglés limited direct access during the SSD previews. The monitor paused the relevant stores. The Rádio Popular SSD catalogue returned HTTP 307 from the runtime. No stock was inferred from those responses.
- Local inference endpoints were unavailable during verification. Ollama and LM Studio formats were exercised with controlled HTTP responses. A model benchmark and another physical LAN device remain unverified. The release licence and the desktop installer are pending.
