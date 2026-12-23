<div align="center">

<img src="assets/logo.svg" width="72" height="72" alt="Terminal Zero logo">

# Terminal Zero

**A free, open-source Bloomberg Terminal alternative, written in Anthropic's [Rattle](https://github.com/anthropics/rattle).**

Stocks, world indices, FX, commodities, rates, macro, crypto, SEC filings and news from **190+ countries**, in one page of **about 200 KB**.<br>
**30 Bloomberg-style commands · 46 free data sources · 0 API keys · 0 signups · $0.**

[![License: MIT](https://img.shields.io/badge/license-MIT-16c784)](LICENSE)
[![Written in Rattle](https://img.shields.io/badge/written%20in-Rattle-d97757)](https://github.com/anthropics/rattle)
[![CI](https://github.com/RitOnchain/terminal-zero/actions/workflows/ci.yml/badge.svg)](https://github.com/RitOnchain/terminal-zero/actions/workflows/ci.yml)
[![Data](https://github.com/RitOnchain/terminal-zero/actions/workflows/site.yml/badge.svg)](https://github.com/RitOnchain/terminal-zero/actions/workflows/site.yml)
[![Follow @RitOnchain on X](https://img.shields.io/badge/Follow-%40RitOnchain-000000?logo=x&logoColor=white)](https://x.com/intent/follow?screen_name=RitOnchain)

**[▶ Open Terminal Zero](https://ritonchain.github.io/terminal-zero/)** · [Commands](#every-command) · [Data sources](#data-sources) · [Run it natively](#run-it-natively) · **[Follow the creator](https://x.com/intent/follow?screen_name=RitOnchain)**

<img src="docs/screenshot.png" alt="Terminal Zero: world indices in points, a watchlist, an S&P 500 chart, a stock heat map, currencies, commodities with units and yield curves on one screen" width="100%">

<br/><a href="https://quants.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/quants-explore-dark.png"><img alt="AI Trader Library, supported by quants.md. Explore now" src="assets/quants-explore-light.png" width="100%"></picture></a>

</div>

## Terminal Zero in numbers

| | |
|---|---|
| Price of a Bloomberg Terminal | about **$27,000** a year per seat |
| Price of Terminal Zero | **$0**, no account, no card, no API key |
| Bloomberg-style commands | **30**, from `WEI` and `ECO` to `DES`, `EQS`, `COMP` and `OMON` |
| Free data sources | **46**: 34 your browser reads live, 12 more in snapshots refreshed every 30 minutes to once a week |
| Markets with a live price | **130+** stock, index, commodity, FX and pre-IPO markets on Hyperliquid, **100+** tokenized US stocks and ETFs on Kraken, **170+** crypto perpetuals |
| Coverage | **190+** countries' economies, **166** currencies, **38** stock exchanges' hours, **40+** central bank policy rates |
| The whole terminal | **one HTML page of about 200 KB** (about 70 KB compressed), no framework, no CDN, no trackers |
| RAM to self-host | **under 2 MB**: serving the page took 1.5 MB with `busybox httpd` and started in 8 ms ([measured](#self-host-it)) |
| Rattle source | **about 2,600 lines** in 9 crates and their tests |

## Why Terminal Zero

- **Free means free.** No trial, no "free tier" with a key to paste, no login wall. Open the page and it works.
- **Global.** Nifty 50, Reliance and Jio sit next to the S&P 500, the Nasdaq-100, the Nikkei and the KOSPI. Dollar prices can be shown in your own currency: rupees, euros, yen, won, reais and 12 more. Index levels stay in points and exchange rates stay as rates.
- **Your browser does the fetching.** There is no Terminal Zero server in the middle: your tab talks to each free source directly, with your own rate limits. Nothing about you is sent anywhere.
- **Honest data.** Every panel names its sources. Where a free source is a *tracking* price rather than an official exchange quote, the market panels say so. Index levels are shown in points and FX as exchange rates, never as dollars.
- **Made to be shared.** Every screen is a link: arrange the panels you want, press *Share this screen*, and anyone who opens the link sees the same setup.
- **Ask Claude.** Every panel has an *Ask Claude* button that copies its data as a ready-made prompt, so Claude can explain what you're looking at. No AI key needed.
- **Checked by a machine.** The native version is written in Rattle, Anthropic's language, which proves the code memory-safe down to the x86-64 executable.

## Every command

Type a command in the bar at the top (press `/` to jump there), like `NVDA DES`, `ECO`, `BTC OMON` or `NIFTY GP`, then Enter. Each command opens a panel. Panels can be resized, made full screen, exported to CSV, and sent to Claude.

| Command | What it shows | Free sources |
|---|---|---|
| `WEI` | World equity indices in points: S&P 500, Nasdaq-100, Nikkei 225, KOSPI 200 and Nifty 50, plus Japan, Korea, Brazil and Taiwan ETFs, with each exchange's open/closed status | Hyperliquid (trade[XYZ]) |
| `MON` | Your watchlist of any symbols | Hyperliquid, Kraken |
| `GP` | Price chart with candles, volume, SMA, EMA, Bollinger Bands, RSI and MACD, from 15-minute to weekly; zoom and pan | Hyperliquid, Kraken, Binance |
| `HP` | Daily historical prices with daily change, exportable | Hyperliquid, Kraken, Binance |
| `IMAP` | Market heat map of stocks, everything, or crypto, sized by 24-hour volume | Hyperliquid, Kraken |
| `MOST` | Most active, top gainers, top losers | Hyperliquid, Kraken |
| `FXC` | Live FX majors with bid and ask, a cross-rate grid, all 166 currencies, and a converter with a one-year chart of the pair | Kraken, ExchangeRate-API, Frankfurter (ECB) |
| `CMDTY` | WTI and Brent oil, natural gas, heating oil, gold, silver, copper, platinum and palladium, each with its unit (per barrel, per ounce…); metals spot per ounce and per gram | Hyperliquid, gold-api.com |
| `BTMM` | SOFR, EFFR and repo rates with a one-year SOFR chart; policy rates for 40+ central banks; Bank of Canada, Norges Bank and Brazil's Selic straight from the source; Treasury auction results and upcoming auctions; US debt to the penny | NY Fed, BIS, Bank of Canada, Norges Bank, Banco Central do Brasil, US Treasury Fiscal Data, TreasuryDirect |
| `YCRV` | US Treasury curve today, a month ago and a year ago; euro-area AAA curve; Canada; 2s10s and 3m10y spreads | US Treasury, ECB, Bank of Canada |
| `WIRP` | Odds of each Fed decision and of economy events | Kalshi, Polymarket, Manifold, NY Fed |
| `ECST` | Any country's economy (GDP growth, inflation, unemployment, debt, current account, GDP per person, policy rate) with IMF forecasts; a sortable table of every country; up to 16 US series (CPI, core CPI, payrolls, wages, unemployment, core PCE, claims, GDP, Fed balance sheet…); EU inflation by country; OECD leading indicators | World Bank, IMF, BLS, FRED, Eurostat, OECD, BIS |
| `ECO` | Economic calendar: FOMC, ECB and Bank of England decisions, BLS releases (CPI, jobs, PPI…) and BEA releases (GDP, PCE…), Treasury auctions; public holidays worldwide this week | Federal Reserve, ECB, Bank of England, BLS, BEA, TreasuryDirect, Nager.Date |
| `DES` | Company profile: tracking price, industry, headquarters, fiscal year, former names, Wikipedia summary, and links to the latest 10-K and 10-Q | SEC EDGAR, Wikipedia, Hyperliquid, Kraken |
| `EQS` | Market screener with a filter language, like `chg > 3% and vol > 5e6`, over price, 24-hour change, volume, open interest and funding, for stocks, ETFs, indices, commodities, FX, IPO and pre-IPO markets, and crypto | Hyperliquid, Kraken |
| `CF` | A company's SEC filings, filterable by form (10-K, 10-Q, 8-K, Form 4, S-1, proxy, 13D/13G…), with 8-K items in plain words | SEC EDGAR |
| `SI` | A stock's short-sale volume ratio for the latest trading day, and the day's highest ratios | FINRA |
| `ECDR` | IPO and pre-IPO markets: per-share prices for companies just before and after they list, with volume and open interest. Recent IPOs such as Anthropic (`ANT`) and SpaceX (`SPCX`) trade as stocks | Hyperliquid |
| `OMON` | BTC, ETH, SOL and XRP option chains with bid, ask, implied volatility, Black-Scholes delta and the volatility smile, in US dollars; DVOL for BTC and ETH | Deribit |
| `CRYPTO` | Market cap and dominance, Fear & Greed, Bitcoin fees and hashrate, top 100 coins, funding rates and open interest across exchanges, prices across exchanges, DeFi TVL, stablecoins, DEX volume | CoinGecko, alternative.me, mempool.space, Hyperliquid, Bybit, Binance, Coinbase, Kraken, DefiLlama |
| `N` | News: markets stories, central bank and regulator press releases, world news, US rules | Hacker News, Fed, ECB, Bank of England, RBI, Bank of Japan, SEC, CFTC, BIS, GDELT, Federal Register |
| `CN` | A company's 8-K filings and the stories that mention it | SEC EDGAR, Hacker News, GDELT |
| `COMP` | Compare up to 8 markets: rebased chart, return, volatility, Sharpe ratio, max drawdown, 1-day VaR, beta, and a correlation matrix | Hyperliquid, Kraken, Binance |
| `PORT` | Paper portfolio of dollar-priced markets: buys and sells, average cost, value, profit and loss, weights | Hyperliquid, Kraken (prices); kept on your device |
| `ALRT` | Alerts on price levels, % moves and funding rates, with browser notifications | Hyperliquid, Kraken (prices); kept on your device |
| `BBXL` | Spreadsheet links: pull the snapshot datasets into Google Sheets with `IMPORTDATA` or into Excel | Snapshots |
| `WETR` | Heating and cooling degree days for six US cities; weather in key crop regions | Open-Meteo |
| `HOURS` | Open, closed, lunch, weekend or holiday for 38 exchanges, with local time and when that changes | Built in, Nager.Date |
| `SRC` | Every data source, whether it loaded, and when each snapshot was last refreshed | All |
| `HELP` | Commands, symbols and keyboard shortcuts | |

Aliases work too: `GIP`, `TOP`, `NEWS`, `BETA`, `CORR`, `FX`, `CAL`, `OPT`, `W`, `WATCH` and `?`. Typing only a symbol, like `NVDA`, opens its chart.

**Screens.** Six ready-made screens sit above the panels: *Markets*, *Company*, *Macro*, *Crypto*, *My desk* and *Explore*. Your own arrangement is saved on your device and in the page link.

## Data sources

Every source is free and needs no account or key.

**Read live by your browser (34):** [Hyperliquid](https://hyperliquid.xyz) (trade[XYZ] stock, index, commodity, FX and pre-IPO markets, and crypto perps) · [Kraken](https://www.kraken.com) (FX majors and xStocks) · [Binance](https://www.binance.com) spot and futures · [Bybit](https://www.bybit.com) · [Coinbase](https://www.coinbase.com) · [Deribit](https://www.deribit.com) · [CoinGecko](https://www.coingecko.com) · [DefiLlama](https://defillama.com) · [mempool.space](https://mempool.space) · [alternative.me](https://alternative.me/crypto/fear-and-greed-index/) · [gold-api.com](https://gold-api.com) · [ExchangeRate-API](https://www.exchangerate-api.com) · [Frankfurter](https://frankfurter.dev) · [European Central Bank](https://data.ecb.europa.eu) · [Bank of Canada](https://www.bankofcanada.ca/valet/) · [Norges Bank](https://www.norges-bank.no) · [Banco Central do Brasil](https://www.bcb.gov.br) · [Federal Reserve Bank of New York](https://markets.newyorkfed.org) · [US Treasury Fiscal Data](https://fiscaldata.treasury.gov) · [Bank for International Settlements](https://data.bis.org) · [World Bank](https://data.worldbank.org) · [OECD](https://data-explorer.oecd.org) · [Eurostat](https://ec.europa.eu/eurostat) · [Manifold](https://manifold.markets) · [Polymarket](https://polymarket.com) · [Kalshi](https://kalshi.com) · [Hacker News](https://news.ycombinator.com) · [GDELT](https://www.gdeltproject.org) · [Federal Register](https://www.federalregister.gov) · [SEC EDGAR](https://www.sec.gov/edgar) · [FINRA](https://www.finra.org) · [Wikipedia](https://www.wikipedia.org) · [Open-Meteo](https://open-meteo.com) · [Nager.Date](https://date.nager.at)

**In the snapshots (12 more):** some public data can't be read by a browser, because the source doesn't allow it. A [GitHub Actions job](.github/workflows/site.yml) fetches it and publishes small JSON and CSV files next to the page: the [US Treasury](https://home.treasury.gov/resource-center/data-chart-center/interest-rates) yield curve and [TreasuryDirect](https://www.treasurydirect.gov) auctions; [BLS](https://www.bls.gov/developers/) series from its public API; [FRED](https://fred.stlouisfed.org) series from the BEA, Census, Labor Department and the Fed; the [IMF](https://www.imf.org/external/datamapper) World Economic Outlook; release calendars from the [Federal Reserve](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), [BLS](https://www.bls.gov/schedule/), [BEA](https://www.bea.gov/news/schedule), [ECB](https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html) and [Bank of England](https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates); press release headlines from the Fed, ECB, Bank of England, [Reserve Bank of India](https://www.rbi.org.in), [Bank of Japan](https://www.boj.or.jp/en/), SEC, [CFTC](https://www.cftc.gov) and BIS; and a ticker-to-CIK map for SEC EDGAR, built from the SEC's ticker list and [Wikidata](https://www.wikidata.org). The job republishes public data only (press releases as headline, date and link), and it runs with no secrets.

**Where GitHub's servers are refused.** The SEC, the BLS website and, on most runs so far, FRED refuse requests from GitHub-hosted servers. Terminal Zero works around this without hiding it:
- The SEC tickers of the stocks Terminal Zero has prices for, and the BLS release schedule, start from copies saved in [`pipeline/static/`](pipeline/static) on 20 December 2026. The BLS copy covers releases through December 2027; check [bls.gov/schedule](https://www.bls.gov/schedule/) for changes. Company pages always confirm the ticker against the company's own SEC record, which your browser loads live.
- BLS series come from the BLS public API, which does answer.
- When FRED refuses a run, its series keep their last good values, the panel says so, and the job tries again 30 minutes later.

**About the prices.** Stocks, indices, FX and commodities come from markets that *track* the real asset: Hyperliquid perpetuals and Kraken xStocks (tokenized stocks backed one-for-one). During exchange hours they stay close to the official price; when the exchange is closed they keep trading on their own. They are not official exchange quotes, and every panel that shows them says so.

## Visiting from India?

Almost everything works in India, including Nifty 50, Reliance and Jio prices and showing dollar prices in rupees. A few sources are not reachable from Indian networks:

- **Polymarket and Kalshi** block visitors from India, so their odds won't load in `WIRP`. Manifold's markets are shown instead.
- **GDELT** news search often can't be reached from Indian networks. The `N` panel's other tabs (markets stories, central banks and regulators, US rules) still work.
- **Binance futures** is blocked in India. Funding rates in `CRYPTO` come from Hyperliquid and Bybit instead.

When a source can't be reached, its panel says so in a short note, and the `SRC` panel lists every source's status.

## What isn't here, and why

Terminal Zero only includes what is free with no key and no signup, and works today. Left out rather than half-done:

- **Need a paid plan or an account:** official real-time exchange quotes, stock option chains, analyst estimates and price targets, earnings call transcripts, forward earnings dates, consensus forecasts for economic releases, CME FedWatch, and newswires such as Reuters or Dow Jones. NSE and BSE don't offer free public access either.
- **Free, but out of reach:** company financial statements and dividends (SEC XBRL), insider trades (Form 4 details), 5% holders by name (13D/13G) and lists of new IPO filings. The SEC publishes all of it for free, but its XBRL and filing archives can't be read by a browser, and the SEC refuses GitHub's servers, so there's no free way to deliver them on a hosted page. You can still open every one of those filings from `CF`.

## Spreadsheets

The snapshot datasets refresh on their own, so you can pull them straight into a spreadsheet. In Google Sheets:

```
=IMPORTDATA("https://ritonchain.github.io/terminal-zero/data/csv/treasury-curve.csv")
```

Also available: `us-macro.csv`, `calendar.csv` and `press.csv`. The `BBXL` panel lists them all with copy buttons. In Excel use *Data → From Web*.

## Self-host it

Terminal Zero is one HTML file, so any static web server can host it, and your visitors' browsers fetch the data. On a VPS, a Raspberry Pi or your laptop:

```sh
git clone https://github.com/RitOnchain/terminal-zero.git && cd terminal-zero
busybox httpd -f -p 8080 -h docs          # or: python3 -m http.server 8080 -d docs
```

Measured on a 2-core Linux machine with 400 page loads, 20 at a time:

| Server | Starts in | RAM idle | RAM at peak |
|---|---|---|---|
| `busybox httpd` | 0.01 s | 1.5 MB | 1.5 MB |
| `python3 -m http.server` | 0.08 s | 20 MB | 21 MB |
| `node tools/dev-server.mjs` (page plus the calculation API) | 0.06 s | 51 MB | 62 MB |

A visitor's tab used about 10 MB of JavaScript memory with the Markets screen open (Chrome). Snapshot data still comes from the hosted site unless you also run the snapshot job. The native Rattle binary below hasn't been measured yet: building Rattle takes a 32 GB machine.

## Run it natively

The hosted page needs nothing but a browser. You can also run Terminal Zero as one native program. Rattle builds on **x86-64 Linux** only: you need a CPU with AVX2, gcc, [Bazelisk](https://bazel.build/install/bazelisk) installed as `bazel`, and [rustup](https://rustup.rs). Bootstrapping the Rattle compiler is a one-time step that takes 4 to 6 hours and 32 GiB of RAM. After that, builds need 16 GiB.

```sh
# 1. Rattle, next to this repository (Terminal Zero finds it at ../rattle/rattle)
git clone https://github.com/anthropics/rattle.git
(cd rattle/antt && rustup target add x86_64-unknown-linux-musl)
(cd rattle/rattle && ./bootstrap.sh)          # once: 4-6 hours, 32 GiB

# 2. Terminal Zero
git clone https://github.com/RitOnchain/terminal-zero.git
cd terminal-zero
bazel run //crates/server:terminal_zero      # builds, checks the proofs, and starts the server
```

Open **http://127.0.0.1:8080**. The badge at the top says `NATIVE · RATTLE SERVER`.

**What the binary does.** Rattle's standard library has no TLS, so the binary doesn't download HTTPS data itself: your tab still fetches from the free sources, exactly as on the hosted page. The binary does the calculations in Rattle (statistics, beta and correlation, Black-Scholes prices and Greeks, implied volatility, yield curves, the portfolio, the screener, market hours and alerts) and keeps your watchlist, portfolio, alerts and screens in a file on your machine instead of in the browser.

| Setting | Default | |
|---|---|---|
| `TERMINAL_ZERO_HOST` | `127.0.0.1` | Set `0.0.0.0` to reach it from other devices on your network |
| `TERMINAL_ZERO_PORT` | `8080` | |
| `TERMINAL_ZERO_STATE` | `~/.terminal-zero/state.json` | Where your watchlist, portfolio, alerts and screens are saved |
| `TERMINAL_ZERO_TOKEN` | not set | When set, every API call except the health check needs this token. Open the page as `http://host:port/?token=YOUR_TOKEN`. Use letters and digits only |

**Share the binary.** The build is one static executable with no libc, so it runs as it is on any x86-64 Linux machine with AVX2:

```sh
bazel build //crates/server:terminal_zero
cp -L bazel-bin/crates/server/terminal_zero ~/terminal-zero && ~/terminal-zero
```

**Docker.** The image is built `FROM scratch` and holds the binary and nothing else:

```sh
bazel build //crates/server:terminal_zero
mkdir -p build && cp -L bazel-bin/crates/server/terminal_zero build/terminal-zero
docker build -t terminal-zero .
docker run --rm -p 127.0.0.1:8080:8080 -v tz-data:/data terminal-zero
```

**Work on the page without Rattle.** `node tools/dev-server.mjs` serves the page from `web/` and answers the native API from the browser engine, so you can change the UI without building Rattle. It labels itself `DEV SERVER · NATIVE API`.

## Security and privacy

- **No keys, no accounts, nothing to leak.** Terminal Zero never asks for a key or a password.
- **No trackers.** No analytics, no cookies, no third-party scripts. The page's Content Security Policy lists the exact data hosts it may talk to and allows only its own two scripts, by hash: it can't load or run any other code, or send data anywhere else.
- **Your data stays with you.** On the hosted page your watchlist, portfolio and alerts live in your browser's storage. Natively they live in one file on your machine.
- **The native server is local by default.** It listens on `127.0.0.1` and, unless you set a token, only answers requests addressed to `localhost` or an IP address, so a website can't point its domain at your machine to reach it.
- **No cross-site requests.** Every `POST` must carry the `X-Terminal-Zero` header, and its `Origin` (when the browser sends one) must be the server itself. A page on another site can't send that header without the server's permission, which it never gives.
- **Token for shared networks.** If you listen on `0.0.0.0`, set `TERMINAL_ZERO_TOKEN`; the server warns you if you don't.
- **Bounded and strict.** At most 64 connections at once; requests must arrive within 15 seconds with headers under 16 KB and bodies under 2 MB; the JSON reader refuses deep nesting and non-finite numbers; the main lists the API accepts (series, rows, transactions) have their own size limits.
- **A data job with no secrets.** The snapshot workflow can only read this repository and publish its Pages site. Its actions are pinned to exact commits, and every request it makes names Terminal Zero and a contact address.
- **Outside data is treated as text.** Headlines, filings, odds and every other value from a source are escaped before they reach the page, and only `http` or `https` links become links. CSV exports neutralize cells that a spreadsheet would run as formulas, and saved settings are checked before use.

## Tests

```sh
bazel test //tests:conformance_test     # Rattle: statistics, options, curves, hours, portfolio, alerts, commands, screener, JSON
node web/engine.test.mjs                # the browser engine, held to the same numbers
```

CI runs the browser engine tests, checks every script, and checks that the built page matches its sources on every push.

## How it's built

```
crates/
├── types/       Shared types (asset kinds, sessions, alerts). Plain Rattle with AnTT contracts
├── json/        A strict, bounded JSON reader and writer
├── analytics/   Returns, volatility, Sharpe, drawdown, VaR, beta, correlation, Black-Scholes,
│                Greeks, implied volatility, monotone yield-curve interpolation, FX crosses
├── time/        Civil dates, daylight-saving rules, and the sessions of 38 exchanges
├── portfolio/   Average-cost paper portfolio in fixed-point money (i128 products)
├── alerts/      Price, percent-move and funding alerts
├── commands/    The command line: 30 functions and their aliases
├── screener/    The screener's filter language
└── server/      HTTP/1.1 server, the calculation and storage API, the embedded page
tests/           Conformance tests (rattle_test)
web/             The page: terminal.src.html, engine.js (a port of the crates), sources.js, ui-core.js, ui-panels.js
pipeline/        snapshot.mjs: the snapshot job (Node, no packages)
tools/           build_html.py (builds the page), dev-server.mjs (UI work without Rattle)
docs/            The hosted page; the published site adds data/ from the snapshot job
```

**How Rattle checks it.** Rattle proves every crate free of undefined behaviour, down to the x86-64 executable. The `types` crate is plain Rattle: its functions are `#[total]`, and their `ensures` clauses (for example, that the number of trading periods in a year is never zero, so annualizing never divides by zero) are proved by AnTT on every build. The other crates use Rattle's Rust dialect, where integer overflow and out-of-bounds indexing stop the program instead of corrupting memory, and the proofs cover memory safety. Portfolio money is integers in micro-units, with `i128` for products, so totals never drift.

**The page.** [`web/terminal.src.html`](web/terminal.src.html) is plain HTML, CSS and canvas charts. `python3 tools/build_html.py` inlines the scripts and writes the page to `crates/server/src/assets/terminal.1.html` to `terminal.4.html`, which the binary embeds with `include_str!`, and to `docs/index.html`, the hosted page.

## Disclaimer

Terminal Zero is for information and learning. It is not financial advice, and it is not affiliated with Bloomberg L.P. or with any data source. Market data belongs to its sources and may be delayed, incomplete or wrong; check anything important against an official source. Prediction-market odds are prices set by traders, not forecasts.

## Creator

<a href="https://x.com/intent/follow?screen_name=RitOnchain"><img src="docs/creator.png" width="88" align="left" alt="RitOnchain" style="border-radius:50%;margin-right:16px"></a>

Terminal Zero is built by **[@RitOnchain](https://x.com/RitOnchain)**: open-source AI and trading tools, written up so anyone can follow along. Also by RitOnchain: [OpenTick](https://github.com/RitOnchain/opentick), an open-source TradingView alternative in Rattle.

**[Follow @RitOnchain on X →](https://x.com/intent/follow?screen_name=RitOnchain)**

If Terminal Zero is useful to you, a ⭐ on this repo helps others find it.

<br clear="left">

## License

[MIT](LICENSE) © RitOnchain
