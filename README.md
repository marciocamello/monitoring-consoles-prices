# Product Monitor Portugal

The monitor now supports a general product catalog, optional Black Friday campaigns and local AI for candidate ranking and evidence-checked extraction rules. See [docs/](docs/README.md) for setup, architecture and roadmap, and [features/](features/README.md) for acceptance criteria.

Darty Portugal is monitored for online and immediate in-store PS5 availability, including Alfragide. Store inventory is read from the official product page. A console may be unavailable at a branch even when the retailer offers delivery to that branch.

The monitor also tracks MEO's standalone cash prices, Auchan's verified PS5 Digital listing, and Castro Electrónica's PS5 Slim with disc drive. Castro's immediate shop stock is tracked separately from availability by order. Continente remains in the monitor with three verified PS5 variants.

Open **Catálogo → Pesquisar** to look for products by name, reference or capacity. The dashboard shows candidates from supported public store searches in the same list as known listings. Use **Validar** on a result, or paste an official product URL into **Adicionar**, to verify the offer before tracking it. If one source is unavailable, candidates from other sources remain visible.

Save a product by name or import an optional retailer listing. The monitor searches the name and brand on the enabled retailers' normal schedules, even for products without a URL or EAN. The catalog shows candidates and the latest attempt by retailer. Strong matches can be added automatically. Compare ambiguous variants before linking them manually. Product settings and offer history remain separate. General-search adapters cover Worten, FNAC, Darty, Rádio Popular, Continente, Auchan, GamingReplay, Tek4life and You Get. Other retailers show that search is unavailable and continue checking their known listings. External access restrictions can affect individual queries.

Existing Google Custom Search JSON API users can set `PS5_GOOGLE_SEARCH_KEY` and `PS5_GOOGLE_SEARCH_ENGINE` in `.env`. Configure the search engine for the retailers you want to search, then select **Incluir resultados do Google na lista** in the Catalog. Only a manually submitted search with this option enabled sends its query to Google. The server retains the key locally and accepts only URLs for supported retailers. Check your Google quota before enabling this option. Google has closed the API to new customers and asks existing users to migrate by January 1, 2027. Store searches work without this integration. [Google API availability](https://developers.google.com/custom-search/v1/overview)

Development guidance lives in [AGENTS.md](AGENTS.md). The [project memory](.ai/MEMORY.md), [SDD workflow](.ai/WORKFLOW.md), [Black Friday runbook](.ai/BLACK-FRIDAY.md) and [product-monitor specification](.ai/specs/001-monitor-produtos-ia.md) record the current system and planned work.

A Windows monitor for PlayStation 5 and Xbox consoles sold directly by retailers in Portugal and selected stores in the EU and US. Bun runs the monitor, SQLite keeps its history, and the React dashboard receives updates over WebSocket. The dashboard tracks online offers and shows branch-level stock for Worten and Fnac.

The catalog covers PS5 Slim Digital (825 GB or 1 TB), PS5 Slim with disc drive (1 TB), PS5 Pro (2 TB), Xbox Series S (512 GB or 1 TB), and Xbox Series X (1 TB with disc drive or Digital Edition), according to the verified product pages available at each retailer.

Use **Mercado** in the dashboard to view Portugal, the EU, or the US. The international catalog includes Amazon Spain, Germany, France and the US, plus Techinn in Spain. The monitor requires offer-specific evidence of delivery to Portugal and verifies the direct seller. Unconfirmed destinations, seller mismatches and access blocks appear in the retailer table without qualifying for the best-price cards or alerts. AmazonGlobal country coverage alone does not establish delivery for an individual console. [AmazonGlobal destination list](https://digprjsurvey.amazon.com/csad/help/node/GCBBSZMUXA6U2P8R)

## Installation and operation

Use Windows 10 or 11 and [Bun 1.4.5 or later](https://bun.com/docs/installation). Run `bun upgrade` if Windows already has an older Bun installation. From this folder in PowerShell, run the following commands.

```powershell
.\scripts\install.ps1
bun start
```

Open [the local dashboard](http://127.0.0.1:4177). A new database queues all enabled shops immediately. The tool uses its own Playwright Chromium headless shell and continues after the dashboard closes. The computer must be awake. [Playwright browser documentation](https://playwright.dev/docs/browsers)

| Command | Purpose |
| --- | --- |
| `bun start` or `bun run dev` | Run continuously with automatic reload |
| `bun run check` | Check all enabled shops once and exit. Stop a running instance first |
| `bun run stop` | Stop gracefully from another terminal. Ctrl+C also works in the foreground |
| `bun run test:toast` | Submit a Windows test toast with an official product link |
| `bun test` | Run automated tests |
| `bun run build` | Check TypeScript and build the React dashboard |

## Configuration

The dashboard persists each shop's enabled state, its scan interval, alert preferences and price limits. The default interval is 60 minutes and the supported range is 10 to 1,440 minutes. Use **Verificar agora** to queue all enabled shops or **Verificar loja** to queue one shop. Requests for work already running or queued are coalesced.

Leave `bun start` or `bun run dev` open while editing. Changes in `web/` and `public/` rebuild the dashboard and reload open tabs. Changes in `src/`, `.env` or `tsconfig.json` trigger a build and a graceful monitor restart. A failed build leaves the running monitor in place. The dashboard receives scan results over WebSocket, including individual product observations, and reconnects after temporary loss of the connection. [Bun WebSockets](https://bun.com/docs/runtime/http/websockets)

### Home network

Local access uses `http://127.0.0.1:4177`. To use the dashboard on another device, set `PS5_LAN=true` in `.env` and restart the monitor. Run `ipconfig` on the Windows host and open `http://<private-ip>:4177` on a device connected to the same network. If Windows Firewall prompts, allow Bun on private networks. The dashboard requires no account, so everyone on the trusted network who can reach it can view stock and change its settings. Keep the port on the home network and avoid router port forwarding.

Filters and drafts are stored separately in each browser and address. The browser requires a secure context for automatic geolocation. On a phone using the dashboard over plain HTTP, use **Filtros → Escolher no mapa** or **Indicar coordenadas** to set the centre of the distance filter. [W3C Geolocation](https://www.w3.org/TR/geolocation/)

Online price limits apply to all storage variants of the chosen model. Restock alerts require a previous confirmed out-of-stock observation. Price-drop alerts compare with the last confirmed online price. The price-limit alert requires confirmed online stock when the offer first qualifies or crosses the threshold. A changing in-stock observation needs a second independent check. Simultaneous reasons are combined in one alert per channel.

Each currency has its own best-price result. US storefront prices use USD, with first-availability, restock and price-drop alerts for confirmed delivery to Portugal. EUR price limits apply to EUR item prices. Shipping, VAT and applicable import fees are part of the retailer's final checkout quote. [Amazon customs, duties and taxes](https://digprjsurvey.amazon.com/csad/help/node/G26L6NHEDGERVR8W)

The **Stock em loja física** section lists each reported branch with available stock, low stock or a display unit. It obtains data from the retailers' public product pickup selectors. Worten's lookup covers mainland Portugal, Madeira, and the Azores. Fnac's lookup uses the Fnac-owned offer. A restock alert requires an explicit transition from unavailable to available or low stock at the same branch in complete scans. Display units and incomplete or blocked scans do not trigger physical alerts. Physical availability and online prices are independent, so physical-only alerts omit price.

An access restriction stops making requests to the affected source during the current scan. The dashboard records the reason and the last confirmed result. Scheduled and manual checks respect an explicit `Retry-After` from the retailer. A stock pickup source or regional deadline applies only to the affected physical checks. Catalog preview can render a successful but incomplete product page with Playwright.

A scan gets at most one extra request per retailer for a transient network or upstream error. Amazon's regional storefronts run sequentially. If Chromium fails to launch, a short local pause prevents repeated launches. A failed browser check keeps the original HTTP observation and records the diagnostic in its evidence.

**Ficha indisponível** identifies a removed product page or a link that sends visitors back to a storefront or category. For Rádio Popular, the monitor checks the public category's product cards when the original page is unavailable. Category links are diagnostic evidence because a separate product page must confirm the offer and availability. Use **Consultar catálogo oficial** in the store card to inspect the listings directly.

**Abrir mapa de stock** shows the mapped branches and lets you filter by console. Each branch card shows the retailer's address when provided. **Ver no mapa** zooms to that branch and opens its stock details. Branches with no reported coordinates offer an OpenStreetMap search link. The map loads its background only when opened. The stock data and branch addresses come from the retailer. [OpenStreetMap](https://www.openstreetmap.org/copyright)

To override the defaults, copy `.env.example` to `.env` and restart the monitor.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PS5_PORT` | `4177` | HTTP port |
| `PS5_LAN` | `false` | Allow direct connections from private IPv4 addresses |
| `PS5_DATA_DIR` | `data` | Folder containing the SQLite database |
| `PS5_CONCURRENCY` | `2` | Concurrent shops, from 1 to 3 |
| `PS5_TIMEOUT_MS` | `25000` | Deadline for an individual product attempt |
| `PS5_STORE_TIMEOUT_MS` | `120000` | Time budget for a shop scan |
| `PS5_WORTEN_STORE_TIMEOUT_MS` | Inherited | Shop override. Use the uppercase shop ID and replace hyphens with underscores, as in `PS5_AMAZON_ES_STORE_TIMEOUT_MS` |
| `PS5_BROWSER_CHANNEL` | Bundled Chromium | Optional Playwright channel, such as `msedge` |
| `PLAYWRIGHT_BROWSERS_PATH` | `.browser` | Directory containing Playwright browser binaries |
| `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` | Unset | Optional bot credentials and numeric chat ID |

For Telegram, supply both values and start a conversation with the bot or grant it permission to post in the selected chat. The bot receives the alert details and official product link. The token stays in the local environment. [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)

## Start automatically on Windows login

Register the optional task from your regular Windows account. It uses the interactive login token and limited privileges so Windows toasts can reach your session. Stop any foreground instance before starting the task.

```powershell
.\scripts\autostart.ps1 Install
.\scripts\autostart.ps1 Run
.\scripts\autostart.ps1 Status
.\scripts\autostart.ps1 Stop
.\scripts\autostart.ps1 Remove
```

Use `Run` to start immediately. Use `Stop` to stop gracefully and `Remove` to unregister a stopped task. Later logins start it automatically while it remains registered. It runs hidden, retries process failures and writes to `data/monitor.ndjson`. The previous run is kept in `data/monitor.ndjson.1`. Register the task again after moving the folder or switching the Node executable.

## Availability and storage

- The catalog binds each official product URL to a model and capacity. Parsers use the canonical path and primary heading, offer-specific Schema.org data, and the retailer's purchase area. They exclude third-party offers, preorders, backorders, bundles and used or refurbished consoles.
- HTTP HTML is read first. Playwright renders pages when an offer needs dynamic verification. The Worten adapter also resolves the store's serialized buy-box SKU, selected offer, seller, price and stock. Prices are saved as whole euro cents with former prices recorded separately when published.
- `IN_STOCK` requires an eligible seller, a EUR price and evidence of online ordering or Portuguese delivery. `OUT_OF_STOCK` requires a primary-offer signal. Conflicting or incomplete evidence gives `UNKNOWN`. Access challenges, denials and rate limits give `BLOCKED` and end further requests to that shop for the scan. Misrouted pages, timeouts and unexpected failures give `ERROR`. Delivery for a specific address can depend on its postcode.
- SQLite retains product identity, settings, observation and change history, and alert deliveries. The dashboard shows the last attempt and keeps the last confirmed result visible after an inconclusive check. It uses current in-stock observations for the best-price cards.
- Observations and their notification outbox entries commit together. A crash during delivery leaves an uncertain result in alert history to avoid a duplicate send. Stop the monitor before backing up `data/monitor.sqlite`. [Node SQLite documentation](https://nodejs.org/api/sqlite.html)
- The API uses loopback by default. LAN mode accepts connections from private IPv4 addresses. WebSockets require an exact origin, API mutations also require a per-process token, and process shutdown is restricted to loopback. The store browser restricts navigation and resource requests to approved HTTPS hosts with read-only methods. The monitor never signs in to shops, adds products to a cart, places orders or submits personal details.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Dashboard cannot connect | Use `127.0.0.1` with the configured port and keep the process running. Check its terminal or task log |
| Port already in use | Stop the existing monitor with `bun run stop` or set an unused port in `.env` |
| Chromium executable missing | Run `.\scripts\install.ps1` again and check for an incorrect `PLAYWRIGHT_BROWSERS_PATH` override |
| `BLOCKED` | Check the HTTP evidence. Leave the shop at its normal interval or disable it if restrictions persist |
| `UNKNOWN` | Open the evidence and the official page. Conflicting purchase controls and offer data suppress stock alerts |
| Product redirects | Confirm the official replacement, model and capacity. Update `src/catalog.ts`, rebuild and restart |
| Test toast is absent | Run `bun run test:toast` in your signed-in Windows session. Check the notification settings for Windows PowerShell and Do Not Disturb. The toast opens its official HTTPS link using Windows protocol activation |
| PowerShell blocks scripts | Run trusted local scripts under your organization's execution policy. `Unblock-File` can clear the remote file marker on files you trust |
| Telegram delivery fails | Check the bot token, numeric chat ID and bot permissions. Delivery errors appear in the dashboard |

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/catalog.ts` | Storefronts and product URL identity |
| `src/retail.ts`, `src/extract.ts`, `src/worten.ts` | HTTP, Playwright, retailer scopes and offer decisions |
| `src/monitor.ts` | Scheduling, confirmation, rate controls and retries |
| `src/physical.ts` | Worten and Fnac branch lookup and availability parsing |
| `src/db.ts`, `src/notify.ts` | SQLite, online and physical history, and Windows and Telegram delivery |
| `src/main.ts`, `src/api.ts`, `src/api-schemas.ts` | Lifecycle, HTTP API, WebSockets and request validation |
| `web/`, `public/app.css` | React dashboard, Tailwind CSS, mapping and local browser preferences |
| `scripts/`, `test/` | Windows tooling and automated tests |
| `VALIDATION.md` | Live results and remaining coverage gaps |
