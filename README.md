# TAPE

A self-contained financial dashboard with a US core and a global lens: five quiet, fast
pages with world index quotes, currencies, crypto, futures and commodities, plus a company news wire,
macro sentiment and a global briefing.

The frontend is plain HTML/CSS/JS in `public/`. A zero-dependency Node.js backend serves
it and scans public RSS/news sources server-side, so the browser never hits CORS walls.
It needs **no API keys** and **no npm packages** — only Node.js 20 or newer. The interface
is in English.

```
GET /api/market    global indexes, FX, crypto, futures and commodities
GET /api/news      companies | sentiment | world news, or a company query
GET /api/search    US ticker / company autocomplete
GET /api/health    liveness probe
GET /*             static files from public/ with clean page routes
```

---

## Quick start

```bash
# Node 20+ required
node --version

# run with real network data
PORT=3000 npm start

# run entirely on realistic sample data (works offline)
DEMO=1 PORT=3000 npm start
```

Open <http://localhost:3000>. Pages: `/`, `/companies`, `/sentiment`, `/world`, `/options`.

No install step is required (there are no dependencies). `npm start` simply runs
`node server.mjs`.

> **Dutch, zero-jargon walkthrough:** see
> [HOSTING-STAP-VOOR-STAP.md](HOSTING-STAP-VOOR-STAP.md) for a complete click-by-click
> guide to GitHub + Render.

> **Hosting note:** this is a Node app, not a folder of static HTML. Uploading only
> `public/` to a static host (GitHub Pages, plain S3, etc.) will render the layout but the
> APIs will 404 and browsers cannot call the upstream feeds directly because of CORS. Use
> a Node host, Docker, or run `node server.mjs` on a VPS. A Render blueprint is included
> in `render.yaml`.

---

## The dashboard

| Page | Route | What it does |
| --- | --- | --- |
| Markets | `/` | 19 global indexes — US benchmarks (including VIX), MSCI World and MSCI ACWI, AEX, Europe, Asia-Pacific and the Americas — plus currencies, crypto, futures and key commodities. US, UK, Japanese, French, German and Australian bond yields, SOFR, and three US corporate investment-grade SEC-yield lines (1-5, 5-10 and 10+ years) are shown in a dedicated rates section. Index cards have 1D/1M/6M/1Y/5Y/10Y selectors (assets keep 1D/1Y/5Y/10Y), matching sparklines and explicit return-basis labels. Index cards also show the distance from the 200-day simple moving average and the 14-day RSI with its 52-week high/low. A 1D global read, a separate 1Y global read and a Wall Street clock sit above the US indexes; both reads also include the US 10-year Treasury yield and its move. A sticky quick-jump bar under the header stays available while scrolling and moves straight to the rates, currency, crypto, futures and commodities panels. Refreshes every minute. |
| Companies | `/companies` | A newest-first feed of company and market headlines: equities plus currencies, commodities, rates and crypto, with asset-class and sector filters. A “Three things to know” brief ranks stories by source authority, market keywords and recency (and follows search results and filters). Search any US ticker or company name. Short summary, publisher, aggregator and outbound source link for each story. Refreshes every 5 minutes. |
| Sentiment | `/sentiment` | The bigger financial picture: Fed/rates, banks, inflation, government/fiscal policy, labor, energy, currencies and commodities. Same brief and notification layout, filterable by theme, asset class and sector. Refreshes every 5 minutes. |
| World | `/world` | Globally important news with a market-impact lens: geopolitics, trade, energy, elections, conflict, currencies and commodities. Same brief, layout, asset-class/sector filters and timing. |
| Options | `/options` | The 1,000 largest optionable companies, initially ranked descending by 52-week IV percentile. Columns: IV percentile, Put/Call OI, P/E, 30-day IV, market cap, symbol, company, country and 52-week IV rank. All are sortable. P/E starts lowest-first; values over 100, negative or missing stay at the bottom. P/E and the other OptionCharts fields are refreshed once daily after the US close, not on page load. |
| Valuation | `/valuation` | The attached Top 101 reverse-valuation screener, restyled into TAPE. Search, sort, filter, compare, inspect the valuation sheet, stress-test earnings and adjust assumptions. Fundamentals are the audited Dec 1, 2026 snapshot; prices, share counts, splits and the 10Y risk-free rate refresh daily after the US close. |

**Automatic scan:** every page load asks the backend for a snapshot. News pages first use the short server cache; the Refresh/Retry controls and the background cycle can force a fresh scan. The server fetches the relevant feeds, deduplicates, categorises, summarises and sorts the stories, then returns them. The Markets page uses the 45 s quote cache. Background refresh runs every 5 minutes on news pages and every minute on Markets. Static assets use ETag/Last-Modified revalidation.

**Search:** the Companies page accepts a ticker (`NVDA`), a company name (`Nvidia`), or a
partial name. The full exchange-listed US directory comes from the NASDAQ Trader symbol
files (cached 12 h, with SEC and embedded fallbacks), so any US-listed ticker can be
queried even if it is not in the default news feed's company dictionary.

**No AI service is required.** The “Three things to know” brief uses a transparent
rule score (source, market keywords, recency) to pick three items from the current feed,
search or filter; summaries are extractive snippets from the RSS description. The Node
server does the fetching and parsing, so there are no AI keys, prompts or per-request
model costs. News is English-only and uses asset-class, sector, source, date and watchlist
filters; watchlist entries live in browser `localStorage`. The header has a share button
(native share where available, otherwise copy link) and display settings for a light/dark
surface and three text sizes, saved per browser. News pages also have a local **Block words**
panel: a one-click Jim Cramer toggle plus custom phrases (headline, summary, source and
company are checked). Each news story has a **Listen** button that reads its headline and
available first paragraph using the browser's Web Speech API; the display panel lets the
reader choose an English voice, with natural/neural voices preferred automatically. Voice
quality depends on the voices installed by the browser/operating system; there is no cloud
TTS service or API key. Market cards and rows carry an “as of”
tooltip and a regional weekday-session strip. Rate rows add 1Y/5Y/10Y changes from FRED
history.

### Static preview (one file)

`public/preview.html` is a **single self-contained preview** of the market/news interface. It
contains the main market snapshot, the visual system, sample quotes/headlines, a working demo
company search, sentiment filters and page navigation. CSS and sample data are embedded,
so it works when opened directly or uploaded alone to any static host. The live-only
watchlist stars and source/date/sector/watchlist news filters are included in the
preview. The live header share/display controls, light theme, text-size controls and
asset-class news filtering are not part of this static snapshot. The live-only regional
session strip and the live Options page are also not part of it. A separate self-contained Options snapshot is available at
`public/preview-options.html` and is linked from the preview navigation. A newer one-page design overview of all current pages and controls is available at `/preview-all` (`public/preview-all.html`). A self-contained preview of the Valuation page is available at `/preview-valuation` (`public/preview-valuation.html`).

It is deliberately sample-only: no live feeds are connected, article links are disabled,
and scan labels say “Static preview”. Open it locally, or run the server and visit
`/preview.html`.

To create the live version, deploy the Node app as described below — do not use this
static file as the production site.

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. Most hosts (Render, Railway, Fly) set this automatically. |
| `DEMO` | unset | `1`, `true`, `yes` or `on` enables demo mode: realistic sample quotes/headlines, `demo: true`, no outbound requests. |

The server listens on all interfaces (`::` / `0.0.0.0`) so it works behind a container
or platform proxy. There is no configuration file, database, or build step.

---

## API

All API responses are `application/json; charset=utf-8` and send
`Access-Control-Allow-Origin: *`, `X-Content-Type-Options: nosniff` and
`Referrer-Policy: strict-origin-when-cross-origin`. Errors have the shape
`{ "error": "...", "detail": "...", "demo": false }` (`detail` is optional).
`GET`, `HEAD` and `OPTIONS` are supported; `OPTIONS` returns `204` for preflight.

### `GET /api/market`

```json
{
  "generatedAt": "2026-12-08T09:00:00.000Z",
  "asOf": "2026-12-08T08:59:58.000Z",
  "indices": [
    {
      "symbol": "^AEX",
      "name": "AEX",
      "code": "AEX",
      "region": "Netherlands",
      "group": "netherlands",
      "kind": "index",
      "decimals": 2,
      "price": 915.42,
      "previousClose": 908.97,
      "change": 6.45,
      "changePercent": 0.71,
      "spark": [909.64, 909.77, 911.43]
    }
  ],
  "groups": [
    { "id": "us", "label": "United States", "items": [] },
    { "id": "netherlands", "label": "Netherlands", "items": [] },
    { "id": "europe", "label": "Europe", "items": [] },
    { "id": "asia", "label": "Asia-Pacific", "items": [] },
    { "id": "americas", "label": "Americas", "items": [] }
  ],
  "crossAsset": [
    { "id": "currencies", "label": "Currencies", "items": [] },
    { "id": "crypto", "label": "Crypto", "items": [] },
    { "id": "futures", "label": "Futures", "items": [] },
    { "id": "commodities", "label": "Commodities", "items": [] }
  ],
  "rates": [
    { "id": "us", "label": "US Treasury & overnight", "items": [] },
    { "id": "sovereign", "label": "Global 10-year", "items": [] }
  ],
  "warnings": [],
  "stale": false,
  "demo": false
}
```

* Indexes (19): S&P 500, Nasdaq Composite, Dow Jones Industrial Average, Russell 2000,
  VIX, MSCI World, MSCI ACWI, AEX, FTSE 100, DAX, CAC 40, Euro Stoxx 50, Nikkei 225, Hang Seng, Shanghai Composite,
  S&P/ASX 200, S&P BSE Sensex, S&P/TSX Composite and Bovespa (VIX is excluded from
  the breadth/leader read).
* Cross-asset (32): eight currency rates (including USD/CNY), seven crypto assets,
  seven futures (US equity-index futures, 10- and 30-year Treasuries, VIX futures) and ten
  commodities (WTI, Brent, natural gas, gold, silver, copper, corn, iron ore, soybeans
  and coffee).
* Rates: US 2-year, 10-year and 30-year Treasury yields, the SOFR overnight rate, and
  10-year yields for the UK, Japan, France, Germany and Australia. Bond yields come from
  CNBC's public quote feed (Tradeweb data); SOFR comes from the Federal Reserve Bank of
  New York's public rates API.
* Source: Yahoo Finance for market quotes. The server first tries a batched spark request
  (`/v7/finance/spark`, 12 symbols per call) and falls back to individual
  `/v8/finance/chart/<symbol>?range=1mo&interval=1d` requests with a concurrency limit of
  6. Each request has an 8 s timeout.
* `change` is computed from the **last two valid closes** (null/NaN closes skipped);
  `spark` is the last ~24 daily closes; `asOf` is the latest quote timestamp.
* Each item also carries `periods` with `1D`, `1Y`, `5Y` and `10Y` entries and a monthly
  `history` (`{t:[unix seconds], c:[closes]}`). 1D is the change since the previous close (labelled 24-hour change for crypto);
  1Y/5Y/10Y are cumulative price returns from a monthly 10-year history. Periods with
  insufficient history are `null` and the frontend disables that option. Long histories
  are cached for **6 hours** (the daily quotes still refresh every 45 s).
* Rates are current yields, not price-return series; the Rates panel is therefore not
  part of the 1D/1Y/5Y/10Y switch.
* `groups` is the display grouping (US, Netherlands, Europe, Asia-Pacific, Americas) and
  `crossAsset` holds the four cross-asset panels. `indices` is a flat list for clients
  that only need the index quotes. Items include `code`, `decimals` and `pricePrefix`
  so prices can be formatted consistently (four decimals for FX, `$` for crypto, energy and
  metals, and `¢` for corn).
* Successful responses are cached for **45 s**. `?fresh=1` bypasses the fresh cache.
  The Markets page no longer forces a fresh upstream scan on every reload; its 30 s poll
  uses the short cache, while the Retry button requests a fresh snapshot.
* If every index fails, the server serves the last good payload (up to **6 h** old) with
  `stale: true` and an explanatory warning. If there is no usable cache it returns
  `502` with `{"error":"Market data is temporarily unavailable","detail":"..."}`.
* If only some symbols fail, the route still returns `200` with the successful quotes,
  a `partial` status label in the UI and one warning per failed symbol.

### `GET /api/news`

Query parameters:

| Parameter | Values | Default | Notes |
| --- | --- | --- | --- |
| `category` | `companies`, `sentiment`, `world` | `companies` | Invalid values return `400`. |
| `q` | text | — | Company/ticker search on `companies`; a keyword filter on the other categories. Trimmed to 80 characters, control characters removed. |
| `limit` | `1`–`30` | `18` | Values above 30 are clamped. |
| `fresh` | `1` | — | Bypass the fresh cache; the result still refreshes the cache. |

```json
{
  "generatedAt": "2026-12-01T12:00:00.000Z",
  "category": "companies",
  "query": null,
  "items": [
    {
      "id": "3f2a9c1d8e4b7a60",
      "title": "Nvidia shares rise as data-center demand tops forecasts",
      "summary": "The chipmaker reported quarterly revenue ahead of Wall Street estimates and said demand for its AI accelerators remains supply constrained.",
      "source": "Reuters",
      "via": "Bing News",
      "url": "https://www.reuters.com/technology/...",
      "publishedAt": "2026-12-01T11:42:00.000Z",
      "ticker": "NVDA",
      "company": "NVIDIA Corporation",
      "tags": ["NVDA"]
    }
  ],
  "warnings": [],
  "stale": false,
  "demo": false
}
```

`query` is `null` for a plain category feed, otherwise
`{"q":"nvda","ticker":"NVDA","name":"NVIDIA Corporation"}` (fields may be `null` when a
free-text query cannot be resolved to a US listing).

**Categories**

* `companies` — stories directly about US-listed public companies, newest first.
  Sources: a Bing News RSS query (preferred, because it includes snippets), a Google
  News RSS query with `when:2d`, Yahoo Finance top stories, CNBC top news, MarketWatch
  top stories and PR Newswire. Headlines are filtered through the company dictionary in
  `lib/companies.mjs`, so only items that mention a known company/ticker are kept.
* `sentiment` — macro and policy news: Fed/rates, inflation, Treasury yields, banks,
  government/fiscal policy, labor and energy. Sources: Fed press releases, ECB press
  releases, Bing/Google queries, CNBC and MarketWatch. Items are macro-keyword scored and
  tagged with up to three of: `Fed & rates`, `Banks`, `Inflation`, `Government`, `Labor`,
  `Energy`.
* `world` — globally important news (geopolitics, trade, energy, elections, conflict)
  from BBC World, NPR World, Al Jazeera, plus Bing/Google queries. Items are tagged
  `Geopolitics`, `Trade`, `Energy`, `Elections`, `Conflict`, or `World` when the story is
  global but matches none of those themes.

**Company queries (`category=companies&q=...`)**

* `q` is resolved against the NASDAQ Trader symbol directory (`nasdaqlisted.txt` +
  `otherlisted.txt`), cached for 12 h. Fallbacks: SEC `company_tickers.json`, then the
  embedded `TOP_COMPANIES` list.
* Matching order: exact ticker, ticker prefix/company name, then embedded list. Anything
  that looks like a 1–6 character ticker (e.g. `ZZZZ`) is queried even when unknown.
* Sources: Bing News, Google News (`when:30d`) and the Yahoo Finance search API
  (`/v1/finance/search?...&newsCount=8&quotesCount=0`).
* Results are filtered for relevance to the ticker/company and limited to roughly the
  last 30 days, newest first.
* On the first plain `companies` response the server starts prefetching the symbol
  directory in the background (it never blocks that response).

**Processing**

* RSS 2.0 and Atom are parsed with regular expressions (CDATA, entities, `<link href>`,
  `<source>` / `<News:Source>`), with no XML library.
* Titles have a trailing `" - Publisher"` removed when it duplicates the feed's source.
* `summary` is a genuinely short extractive snippet (1–2 sentences, max ~240 chars):
  HTML/entities stripped, boilerplate such as “read more”, “continue reading”,
  “subscribe”, “watch” removed, source suffix removed, and text that just repeats the
  title dropped. Google-only items without a snippet get `""` rather than invented copy.
* Duplicate stories are removed by normalized title and URL, then sorted newest first and
  capped at 30 items internally; `limit` slices the response.
* Each `category+q` response is cached for **3 minutes** (fresh cache) with a last-good
  copy kept for **6 hours**. On total source failure the stale copy is served with
  `stale: true` and a cache-age warning. If every source fails and there is no cache the
  route returns `502` with `{"error":"News is temporarily unavailable","detail":"..."}`.
* A single dead feed never fails the route: it adds a short warning and the remaining
  sources are used.

### `GET /api/search?q=app`

```json
{
  "query": "app",
  "results": [
    { "ticker": "AAPL", "name": "Apple Inc.", "exchange": "NASDAQ" }
  ],
  "demo": false
}
```

* Uses the same 12 h symbol directory cache, matching ticker exact/prefix and company
  name; returns at most 8 results.
* If `q` looks like a 1–6 character ticker and nothing matched, a synthetic result is
  returned with `name` ending in `(unresolved ticker)` and exchange `US Listed`.
* `q` is required (otherwise `400`) and is limited to 80 characters.

### `GET /api/health`

```json
{ "ok": true, "demo": false }
```

Use this as the platform health check (Render, Fly, Docker `HEALTHCHECK`, etc.).

---

## Static frontend

`public/` is served as-is with clean page routes:

| Route | File |
| --- | --- |
| `/` | `public/index.html` |
| `/companies` | `public/companies.html` |
| `/sentiment` | `public/sentiment.html` |
| `/world` | `public/world.html` |
| `/options` | `public/options.html` |

Any other file in `public/` is served directly (`/styles.css`, `/app.js`,
`/favicon.svg`, `/robots.txt`, fonts, images, …).

* HTML, CSS and JavaScript are sent with `Cache-Control: no-cache` so a new
  deploy is picked up on a normal reload. The shared app assets also carry a
  `?v=20261216b` query to bust older caches once. Images/fonts keep a 1-hour cache.
* Content types are mapped explicitly (HTML, CSS, JS, JSON, SVG, images, fonts, …).
* `HEAD` is supported. Unknown routes return a small `404` HTML page.
* Requests are resolved inside `public/`; encoded traversal (`..`, `%2e%2e`, encoded
  slashes), NUL bytes, hidden path segments and symlinks are rejected. The backend never
  writes to `public/`.

---

## Data sources

| Source | Endpoint | Feed / `via` |
| --- | --- | --- |
| Yahoo Finance | `query1.finance.yahoo.com` (`query2` fallback) | indexes, FX, crypto, futures and commodities / `Yahoo Finance` |
| CNBC / Tradeweb | `quote.cnbc.com` public quote feed | US and international bond yields, plus daily Valuation prices and 10Y risk-free rate / `CNBC / Tradeweb` |
| New York Fed | `markets.newyorkfed.org` | SOFR overnight rate / `Federal Reserve Bank of New York` |
| FRED | `fred.stlouisfed.org/graph/fredgraph.csv` | 1Y/5Y/10Y rate history / `FRED` |
| OptionCharts | `optioncharts.io` public option pages | IV rank, 30-day IV, IV percentile, Put/Call open-interest ratio and P/E / `OptionCharts` |
| Vanguard | `investor.vanguard.com` corporate bond ETF pages | SEC yield for 1-5 / 5-10 / 10+ year US corporate investment-grade bonds / `Vanguard` |
| CompaniesMarketCap | `companiesmarketcap.com` daily CSV | market caps and country / `CompaniesMarketCap` |
| Bing News | `bing.com/news/search?...&format=RSS` | snippets / `Bing News` |
| Google News | `news.google.com/rss/search?...` | headlines / `Google News` |
| Yahoo Finance top stories | `finance.yahoo.com/news/rssindex` | `Yahoo Finance` |
| CNBC | `cnbc.com/id/.../device/rss/rss.html` | `CNBC` |
| MarketWatch | `feeds.content.dowjones.io/public/rss/mw_topstories` | `MarketWatch` |
| PR Newswire | `prnewswire.com/rss/news-releases-list.rss` | `PR Newswire` |
| Federal Reserve | `federalreserve.gov/feeds/press_all.xml` | `Federal Reserve` |
| ECB | `ecb.europa.eu/rss/press.html` | `ECB` |
| BBC World | `feeds.bbci.co.uk/news/world/rss.xml` | `BBC World` |
| NPR World | `feeds.npr.org/1004/rss.xml` | `NPR` |
| Al Jazeera | `aljazeera.com/xml/rss/all.xml` | `Al Jazeera` |
| NASDAQ Trader | `nasdaqtrader.com/dynamic/SymDir/*.txt` | ticker directory |
| SEC | `sec.gov/files/company_tickers.json` | directory fallback |

All outbound URLs are fixed constants; the only user-controlled part is the URL-encoded
`q` query string. The server never fetches a user-supplied URL (SSRF-safe).

---

## Deployment

The app is a single stateless Node process. Any host that runs `node server.mjs` with a
`PORT` environment variable works.

### Render

* New **Web Service** from the repository, runtime **Node**.
* Build command: `npm install` (a no-op) or leave empty.
* Start command: `npm start`.
* Health check path: `/api/health`.
* No environment variables are required; set `DEMO=1` only for a demo deployment.

### Railway

* Deploy the repo; Railway detects `package.json` and runs `npm start`.
* Set `PORT` only if you want a fixed port (Railway injects one automatically).
* Health check: `/api/health`.

### Fly.io

```bash
fly launch --no-deploy   # or use the included Dockerfile
fly deploy
```

The container listens on `PORT` (default `3000`); set
`[http_service] internal_port = 3000` and a health check on `/api/health`.

### Docker

```bash
docker build -t tape .
docker run --rm -p 3000:3000 -e DEMO=1 tape
```

The `Dockerfile` uses `node:22-alpine`, runs as the unprivileged `node` user and includes a
`HEALTHCHECK` against `/api/health`.

### VPS (systemd example)

```ini
[Unit]
Description=TAPE backend
After=network.target

[Service]
WorkingDirectory=/opt/tape
ExecStart=/usr/bin/node server.mjs
Environment=PORT=3000
Environment=NODE_ENV=production
Restart=always
User=tape

[Install]
WantedBy=multi-user.target
```

Put Nginx/Caddy in front for TLS; proxy `/` to `127.0.0.1:3000`.

---

## Valuation page data

The Valuation page is static and reads `public/watchlist-data.js`. The original
101-row audited dataset (fundamentals, forward estimates and source notes) is kept
separately from the daily market overlay. A GitHub Actions workflow
(`.github/workflows/watchlist-daily.yml`) runs at 21:30 UTC on weekdays and refreshes:

- current prices and market caps;
- share counts and split adjustments where the share count has changed materially;
- the 10Y US risk-free rate used by the model.

The workflow can also be started manually with **Run workflow**. Its script is
`scripts/refresh-watchlist.mjs`. Fundamental inputs — TTM/forward EPS, four-year
estimates, book value, margins and source notes — remain the audited Dec 1, 2026
snapshot until they are replaced from the primary filings or the upstream audited
dataset. The page labels the two dates separately.

## Options page data

The Options page is static and reads `public/options-data.json`. A GitHub Actions workflow
(`.github/workflows/options-daily.yml`) refreshes the existing 1,000 rows in place every
weekday shortly after the US close (about 21:15 UTC); it can also be started manually with **Run workflow**. This is lighter
than rebuilding the whole market-cap universe every day and avoids tripping OptionCharts'
rate limits. To rebuild the universe from scratch, run
`node scripts/refresh-options.mjs` without `--update`.

Universe and sources:

- **Universe:** the 1,000 largest companies by market cap from CompaniesMarketCap, keeping
  names whose calls and puts are covered by OptionCharts. If fewer than 1,000 qualify,
  the largest US-listed optionable companies are appended.
- **IV rank / 30-day IV / IV percentile:** OptionCharts public option pages. IV rank is the
  current 30-day IV relative to its one-year high/low range; IV percentile is the share of
  the past year with lower IV.
- **P/E (TTM):** OptionCharts' price-to-earnings ratio; left blank where the source reports no positive ratio (for example negative earnings).
- **Market cap / country:** CompaniesMarketCap.

The refresh is intentionally conservative: it uses public pages without an API key,
throttles requests, retries and leaves the previous file in place when it cannot build a
full list. OptionCharts coverage is US-listed options, so local-only listings are not
included. The page labels the list and its sources and is research information, not a
recommendation.

The page uses the same navigation, clock and typography as the rest of TAPE. Its table is
sorted by 52-week IV rank descending, so the most volatile names appear first.

## Project structure

```
.
├── server.mjs          HTTP server, API routes, RSS/market logic, caches
├── lib/
│   └── companies.mjs   ~140 US-listed companies, detection + query helpers
├── public/             frontend (five pages + standalone preview.html, served as-is)
│   ├── options.html    Options radar page
│   ├── watchlist.html  Top 101 reverse-valuation screener
│   ├── watchlist.css   Watchlist-specific TAPE styling
│   ├── watchlist.js    Screener logic
│   ├── watchlist-data.js  Audited snapshot + daily price overlay
│   └── options-data.json  daily 1,000-row options snapshot
├── scripts/
│   └── refresh-options.mjs  OptionCharts + market-cap refresh
├── .github/workflows/options-daily.yml  daily GitHub Actions refresh
├── .github/workflows/watchlist-daily.yml  daily valuation price refresh
├── package.json        type: module, Node >= 20, npm start
├── render.yaml         optional Render blueprint
├── Dockerfile          node:22-alpine production image
├── .dockerignore
└── README.md
```

`lib/companies.mjs` exports the company list, `TOP_COMPANIES` (offline search fallback),
`detectCompanies(text)` and `findCompany(query)`. Companies whose short name is a generic
English word (Visa, Target, Ford, Block, Delta, Carnival, Citigroup) are flagged
`ambiguous`: they are only detected by ticker or by a legal/formal name, which prevents
false positives such as “the visa application” or “the target price”. All-caps aliases
(UPS, IBM, AT&T) are matched case-sensitively for the same reason.

---

## Caching

| Data | Fresh TTL | Last-good / stale | Key |
| --- | --- | --- | --- |
| Market snapshot (49 quotes + rates) | 45 s | 6 h | single snapshot |
| 10-year monthly price history | 6 h | 6 h | single snapshot |
| Rate history (FRED) | 6 h | 6 h | single snapshot |
| Options data | daily workflow | previous file | `options-data.json` |
| Valuation prices | daily workflow | previous file | `watchlist-data.js` |
| News | 3 min | 6 h | `category + q` |
| US symbol directory | 12 h | retries after 5 min on failure | single directory |

Caches are in-process memory. They reset on restart and are **not shared between
instances**, so a multi-instance deployment will make a few more upstream requests than a
single instance. No data is persisted.

---

## Limitations

* **Unofficial endpoints.** Yahoo Finance chart/search, CNBC's quote feed, the New York
  Fed rates API and the RSS feeds are public but undocumented. They can rate-limit,
  return bot challenges, change shape or block hosting IP ranges without notice.
  Failures are handled gracefully (warnings, stale cache, partial panels, 502) but cannot
  be eliminated. If CNBC is blocked, bond yields become empty/partial; if Yahoo blocks a
  contract symbol, that single card disappears. There is no AI fallback that invents data.
* **No live streaming.** Quotes refresh on request from a 45 s cache; this is a polling
  dashboard, not a market-data terminal. Values can be delayed and are not suitable for
  trading decisions.
* **Extractive summaries only.** Summaries come from feed snippets. Some feeds (notably
  Google News) provide no snippet, in which case `summary` is `""` — the backend never
  fabricates facts.
* **Default company feed is curated; search is broad.** The default Companies page filters
  headlines through ~140 major US-listed names and their aliases for reliable detection.
  The search box resolves against the full NASDAQ Trader US symbol directory, so any
  exchange-listed US ticker can be queried directly.
* **Ambiguous names are intentionally conservative.** “Target”, “Visa” or “Ford” alone do
  not count as company mentions; legal names or tickers do.
* **English/US focus.** Queries use `hl=en-US`, `gl=US`, `ceid=US:en`; sources may apply
  their own regional availability.
* **In-memory state.** Caches and last-good copies disappear on restart; horizontal
  scaling duplicates cache work.
* **No API keys / no database.** That is deliberate, but it also means no historical
  series, watchlists, auth, or alerting.
* `q` is capped at 80 characters and `limit` at 30 by design.

---

## Security notes

* Every response sets `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: strict-origin-when-cross-origin`.
* `public/` cannot be escaped: traversal, encoded traversal, NUL bytes, hidden segments
  and symlinks are rejected before any file is opened.
* `/api/*` is read-only CORS-open (`Access-Control-Allow-Origin: *`) because it only
  exposes public data. There are no credentials or cookies.
* Upstream requests use fixed hosts and timeouts (`AbortSignal.timeout`); feed bodies are
  capped at 2 MB and user input is never used as a URL.
* Error responses do not expose stack traces; internal failures are logged server-side.

---

## Testing manually

```bash
PORT=3001 DEMO=1 node server.mjs &

curl -s localhost:3001/api/health
curl -s localhost:3001/api/market | head -c 400
curl -s "localhost:3001/api/news?category=companies&limit=5" | head -c 800
curl -s "localhost:3001/api/news?category=sentiment&limit=5" | head -c 800
curl -s "localhost:3001/api/news?category=world&limit=5" | head -c 800
curl -s "localhost:3001/api/news?category=companies&q=NVDA&limit=5" | head -c 800
curl -s "localhost:3001/api/search?q=app"
curl -sI localhost:3001/companies
```

`npm run check` validates the server, the company module and the frontend bundle.

---

## License

MIT
