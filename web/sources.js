/*
 * Terminal Zero data sources. Every source here is free and needs no signup or API key.
 * Your browser fetches them directly; nothing passes through a server of ours. Public
 * data that browsers can't fetch directly comes from snapshots that a GitHub Actions job
 * publishes next to this page (see pipeline/snapshot.mjs).
 */
(function (root) {
  'use strict';
  const Z = root.TZ;
  const TZNAME = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { return ''; } })();
  const IN_INDIA = /Asia\/(Kolkata|Calcutta)/.test(TZNAME);
  const onPages = typeof location !== 'undefined' && /github\.io$/.test(location.hostname);
  const SNAP = onPages ? new URL('data/', location.href).href : 'https://ritonchain.github.io/terminal-zero/data/';

  // ---------- source registry: what each source is, and how it's doing ----------
  const GEO = {
    polymarket: 'Polymarket blocks visitors from some countries, so its odds can’t load on this network. Kalshi and Manifold are shown where they load.',
    kalshi: 'Kalshi blocks visitors from some countries, so its odds can’t load on this network.',
    gdelt: 'GDELT news search can’t be reached from some networks. The other news feeds still work.',
    bnfut: 'Binance futures data is blocked in some countries. Funding rates from Hyperliquid and Bybit are shown instead.',
  };
  const SOURCES = {
    hl: ['Hyperliquid', 'Stock, index, commodity, FX and crypto perps: prices, candles, funding, open interest', 'https://hyperliquid.xyz'],
    kraken: ['Kraken', 'FX majors and xStocks (tokenized US stocks and ETFs)', 'https://www.kraken.com'],
    binance: ['Binance (spot)', 'Crypto prices and candles', 'https://www.binance.com'],
    bnfut: ['Binance (futures)', 'Crypto funding rates', 'https://www.binance.com'],
    bybit: ['Bybit', 'Crypto funding and open interest', 'https://www.bybit.com'],
    coinbase: ['Coinbase', 'Crypto spot prices', 'https://www.coinbase.com'],
    deribit: ['Deribit', 'BTC, ETH, SOL and XRP options; DVOL for BTC and ETH', 'https://www.deribit.com'],
    coingecko: ['CoinGecko', 'Crypto market caps, dominance (data by CoinGecko)', 'https://www.coingecko.com'],
    llama: ['DefiLlama', 'DeFi TVL, stablecoins, DEX volume', 'https://defillama.com'],
    mempool: ['mempool.space', 'Bitcoin fees, blocks, hashrate', 'https://mempool.space'],
    fng: ['alternative.me', 'Crypto Fear & Greed Index', 'https://alternative.me/crypto/fear-and-greed-index/'],
    gold: ['gold-api.com', 'Gold, silver, platinum, palladium, copper spot', 'https://gold-api.com'],
    erapi: ['ExchangeRate-API (open)', '166 currencies, daily', 'https://www.exchangerate-api.com'],
    frank: ['Frankfurter (ECB rates)', 'FX history', 'https://frankfurter.dev'],
    ecb: ['European Central Bank', 'Euro area yield curve', 'https://data.ecb.europa.eu'],
    boc: ['Bank of Canada', 'Canada yields and policy rate', 'https://www.bankofcanada.ca/valet/'],
    norges: ['Norges Bank', 'Norway policy rate', 'https://www.norges-bank.no'],
    bcb: ['Banco Central do Brasil', 'Selic, IPCA, USD/BRL', 'https://www.bcb.gov.br'],
    nyfed: ['Federal Reserve Bank of New York', 'SOFR, EFFR, OBFR, TGCR, BGCR', 'https://markets.newyorkfed.org'],
    fiscal: ['US Treasury Fiscal Data', 'Auction results, debt to the penny', 'https://fiscaldata.treasury.gov'],
    bis: ['Bank for International Settlements', 'Central bank policy rates, 40+ economies', 'https://data.bis.org'],
    wb: ['World Bank', 'GDP, inflation, jobs, debt for 190+ countries', 'https://data.worldbank.org'],
    oecd: ['OECD', 'Composite leading indicators', 'https://data-explorer.oecd.org'],
    eurostat: ['Eurostat', 'EU inflation (HICP)', 'https://ec.europa.eu/eurostat'],
    manifold: ['Manifold', 'Prediction markets (play money)', 'https://manifold.markets'],
    polymarket: ['Polymarket', 'Prediction markets', 'https://polymarket.com'],
    kalshi: ['Kalshi', 'Prediction markets (Fed decisions)', 'https://kalshi.com'],
    hn: ['Hacker News (Algolia)', 'Tech and markets stories', 'https://news.ycombinator.com'],
    gdelt: ['GDELT', 'Global news search', 'https://www.gdeltproject.org'],
    fedreg: ['Federal Register', 'US rules and notices', 'https://www.federalregister.gov'],
    sec: ['SEC EDGAR', 'Company filings and profiles', 'https://www.sec.gov/edgar'],
    finra: ['FINRA', 'Daily short sale volume', 'https://www.finra.org'],
    wiki: ['Wikipedia', 'Company summaries (CC BY-SA)', 'https://www.wikipedia.org'],
    meteo: ['Open-Meteo', 'Weather forecasts', 'https://open-meteo.com'],
    nager: ['Nager.Date', 'Public holidays, 100+ countries', 'https://date.nager.at'],
    snap: ['Terminal Zero snapshots', 'US Treasury yield curve and auctions, BLS and FRED series, IMF outlook, release calendar, central bank press releases, SEC ticker map', 'https://github.com/RitOnchain/terminal-zero/tree/main/pipeline'],
  };
  const status = {};
  for (const id of Object.keys(SOURCES)) status[id] = { state: 'idle', at: 0, error: '' };
  const listeners = new Set();
  function mark(id, ok, error) {
    const s = status[id]; if (!s) return;
    s.state = ok ? 'ok' : 'error'; s.at = Date.now(); s.error = ok ? '' : error || 'failed';
    for (const l of listeners) { try { l(id); } catch (_) { /* a listener's problem */ } }
  }
  // Shown only when that source actually failed on this network.
  const geoNote = (id) => (GEO[id] && status[id].state === 'error' ? GEO[id] : '');

  // ---------- fetching with a timeout, a cache and one request in flight per URL ----------
  const cache = new Map(), inflight = new Map();
  async function fetchRaw(id, url, { ttl = 60000, timeout = 12000, init, as = 'json' } = {}) {
    const key = (init && init.body ? init.body + '@' : '') + url, hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.v;
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
      try {
        const res = await fetch(url, { ...(init || {}), signal: ctl ? ctl.signal : undefined });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const v = as === 'text' ? await res.text() : await res.json();
        cache.set(key, { v, at: Date.now(), ttl }); mark(id, true);
        if (cache.size > 400) { const now = Date.now(); for (const [k, e] of cache) if (now - e.at > e.ttl) cache.delete(k); while (cache.size > 400) cache.delete(cache.keys().next().value); }
        return v;
      } catch (e) {
        mark(id, false, e.name === 'AbortError' ? 'timed out' : e.message === 'Failed to fetch' ? 'blocked or unreachable from this network' : e.message);
        if (hit) return hit.v;
        throw e;
      } finally { if (timer) clearTimeout(timer); inflight.delete(key); }
    })();
    inflight.set(key, p);
    return p;
  }
  const getJson = (id, url, o) => fetchRaw(id, url, o);
  const getText = (id, url, o) => fetchRaw(id, url, { ...(o || {}), as: 'text' });
  const postJson = (id, url, body, o) => fetchRaw(id, url, { ...(o || {}), init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } });
  const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : NaN; };
  const pct = (a, b) => (a > 0 && b > 0 ? (a / b - 1) * 100 : NaN);

  // ---------- markets: Hyperliquid (HIP-3 trade[XYZ] and crypto perps) ----------
  const HL = 'https://api.hyperliquid.xyz/info';
  // How trade[XYZ] markets are grouped. Everything not listed is a stock.
  const XYZ_KIND = {
    index: ['SP500', 'XYZ100', 'JP225', 'KR200', 'NIFTY', 'IBOV', 'DXY', 'VIX', 'VOL'],
    fx: ['EUR', 'JPY', 'GBP', 'KRW'],
    commodity: ['GOLD', 'SILVER', 'CL', 'BRENTOIL', 'NATGAS', 'COPPER', 'URANIUM', 'ALUMINIUM', 'PLATINUM', 'PALLADIUM', 'CORN', 'WHEAT', 'TTF', 'HO'],
    etf: ['MAGS', 'BOT', 'H100', 'EWY', 'EWJ', 'EWZ', 'EWT', 'XLE', 'SMH', 'TLT', 'URNM', 'KRE', 'XBI', 'SOXL', 'SOXS', 'TQQQ', 'KORU', 'MUU', 'SNXX'],
    // Contracts that began before an IPO. Anthropic (ANT), SpaceX (SPCX) and Cerebras (CBRS) have since listed on Nasdaq, so they count as stocks.
    preipo: ['OPENAI', 'DEEPSEEK', 'MINIMAX', 'ZHIPU', 'UNITREE', 'SHEIN', 'CXMT', 'YMTC', 'KSTR', 'NCLD'],
  };
  const NAMES = {
    SP500: 'S&P 500', XYZ100: 'Nasdaq-100 (XYZ100)', JP225: 'Nikkei 225', KR200: 'KOSPI 200', NIFTY: 'Nifty 50', IBOV: 'Bovespa', DXY: 'US Dollar Index', VIX: 'VIX volatility',
    EUR: 'EUR/USD', JPY: 'USD/JPY', GBP: 'GBP/USD', KRW: 'USD/KRW', GOLD: 'Gold', SILVER: 'Silver', CL: 'WTI crude oil', BRENTOIL: 'Brent crude oil', NATGAS: 'Natural gas',
    COPPER: 'Copper', URANIUM: 'Uranium', ALUMINIUM: 'Aluminium', PLATINUM: 'Platinum', PALLADIUM: 'Palladium', CORN: 'Corn', WHEAT: 'Wheat', TTF: 'EU natural gas (TTF)', HO: 'Heating oil',
    OPENAI: 'OpenAI (pre-IPO)', ANT: 'Anthropic', SPCX: 'SpaceX', DEEPSEEK: 'DeepSeek (pre-IPO)', RELIANCE: 'Reliance Industries', JIO: 'Jio Platforms', TLT: '20+ year Treasury ETF',
  };
  const kindOf = (s) => { for (const [k, list] of Object.entries(XYZ_KIND)) if (list.includes(s)) return k; return 'stock'; };
  function hlRows(res, prefix) {
    const [meta, ctx] = res, out = [];
    meta.universe.forEach((u, i) => {
      const c = ctx[i]; if (!c || u.isDelisted) return;
      const sym = u.name.replace(/^[a-z]+:/, ''), last = num(c.markPx), prev = num(c.prevDayPx);
      out.push({ id: u.name, sym, src: 'hl', kind: prefix ? kindOf(sym) : 'crypto', name: NAMES[sym] || sym, last, prev, chg: pct(last, prev), oracle: num(c.oraclePx), vol: num(c.dayNtlVlm), oi: num(c.openInterest) * last, funding: num(c.funding) });
    });
    return out;
  }
  const hlXyz = async () => hlRows(await postJson('hl', HL, { type: 'metaAndAssetCtxs', dex: 'xyz' }, { ttl: 10000 }), 'xyz');
  const hlCore = async () => hlRows(await postJson('hl', HL, { type: 'metaAndAssetCtxs' }, { ttl: 10000 }), '');
  const HL_IV = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1w': 604800 };
  async function hlCandles(coin, iv, n = 400) {
    const end = Math.floor(Date.now() / 30000) * 30000, start = end - HL_IV[iv] * 1000 * n; // rounded, so the cache key repeats
    const rows = await postJson('hl', HL, { type: 'candleSnapshot', req: { coin, interval: iv, startTime: start, endTime: end } }, { ttl: 30000 });
    return rows.map((k) => ({ t: Math.floor(k.t / 1000), o: num(k.o), h: num(k.h), l: num(k.l), c: num(k.c), v: num(k.v) * num(k.c) }));
  }

  // ---------- markets: Kraken FX and xStocks ----------
  const KR = 'https://api.kraken.com/0/public/';
  const FX_PAIRS = ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'EURGBP', 'EURJPY', 'EURCHF'];
  const krKey = (k) => (k.length === 8 && /^[XZ]/.test(k) && /^[XZ]/.test(k[4]) ? k.slice(1, 4) + k.slice(5) : k);
  async function krakenFx() {
    const j = await getJson('kraken', KR + 'Ticker?pair=' + FX_PAIRS.join(','), { ttl: 10000 });
    return Object.entries(j.result || {}).map(([k, t]) => { const sym = krKey(k), last = num(t.c[0]), open = num(t.o); return { id: 'fx:' + sym, sym, src: 'kraken', kind: 'fx', name: sym.slice(0, 3) + '/' + sym.slice(3), last, prev: open, chg: pct(last, open), bid: num(t.b[0]), ask: num(t.a[0]) }; });
  }
  async function krakenXstocks() {
    const j = await getJson('kraken', KR + 'Ticker?asset_class=tokenized_asset', { ttl: 30000 });
    const out = [];
    for (const [k, t] of Object.entries(j.result || {})) {
      const m = /^([A-Z.]+)xUSD$/.exec(k); if (!m) continue;
      const last = num(t.c[0]), open = num(t.o);
      if (!(last > 0)) continue;
      out.push({ id: 'kx:' + m[1], sym: m[1], src: 'kraken', kind: 'stock', name: NAMES[m[1]] || m[1], last, prev: open, chg: pct(last, open), vol: num(t.v[1]) * num(t.p[1]), pair: k });
    }
    return out;
  }
  async function krakenOhlc(pair, iv, xstock) {
    const mins = { '15m': 15, '1h': 60, '4h': 240, '1d': 1440, '1w': 10080 }[iv];
    const j = await getJson('kraken', `${KR}OHLC?pair=${pair}&interval=${mins}${xstock ? '&asset_class=tokenized_asset' : ''}`, { ttl: 30000 });
    const rows = Object.entries(j.result || {}).find(([k]) => k !== 'last');
    return (rows ? rows[1] : []).map((r) => ({ t: r[0], o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]), v: num(r[6]) * num(r[5]) }));
  }

  // ---------- markets: crypto venues ----------
  const BN = 'https://data-api.binance.vision/api/v3/';
  const BN_IV = { '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '1w' };
  async function binanceCandles(sym, iv, n = 500) {
    const rows = await getJson('binance', `${BN}klines?symbol=${sym}&interval=${BN_IV[iv]}&limit=${Math.min(1000, n)}`, { ttl: 30000 });
    return rows.map((k) => ({ t: Math.floor(k[0] / 1000), o: num(k[1]), h: num(k[2]), l: num(k[3]), c: num(k[4]), v: num(k[7]) }));
  }
  const binanceTickers = async (syms) => (await getJson('binance', `${BN}ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`, { ttl: 15000 }))
    .map((t) => ({ sym: t.symbol, last: num(t.lastPrice), chg: num(t.priceChangePercent), vol: num(t.quoteVolume) }));
  // Funding is per settlement; shown per hour using each contract's own interval (8 hours unless the exchange says otherwise).
  async function binanceFunding() {
    const [rows, info] = await Promise.all([getJson('bnfut', 'https://fapi.binance.com/fapi/v1/premiumIndex', { ttl: 60000, timeout: 8000 }),
      getJson('bnfut', 'https://fapi.binance.com/fapi/v1/fundingInfo', { ttl: 3600000, timeout: 8000 }).catch(() => [])]);
    const hours = new Map((Array.isArray(info) ? info : []).map((x) => [x.symbol, num(x.fundingIntervalHours)]));
    return rows.map((r) => ({ sym: r.symbol.replace(/USDT$/, ''), funding: num(r.lastFundingRate) / (hours.get(r.symbol) > 0 ? hours.get(r.symbol) : 8), mark: num(r.markPrice) }));
  }
  const bybitLinear = async () => ((await getJson('bybit', 'https://api.bybit.com/v5/market/tickers?category=linear', { ttl: 30000 })).result.list || [])
    .filter((r) => /USDT$/.test(r.symbol)).map((r) => ({ sym: r.symbol.replace(/USDT$/, ''), last: num(r.lastPrice), funding: num(r.fundingRate) / (num(r.fundingIntervalHour) > 0 ? num(r.fundingIntervalHour) : 8), oi: num(r.openInterestValue), vol: num(r.turnover24h), chg: num(r.price24hPcnt) * 100 }));
  const coinbaseSpot = async (p) => num((await getJson('coinbase', `https://api.exchange.coinbase.com/products/${p}/ticker`, { ttl: 15000 })).price);
  const krakenSpot = async (p) => { const j = await getJson('kraken', KR + 'Ticker?pair=' + p, { ttl: 15000 }); const v = Object.values(j.result || {})[0]; return v ? num(v.c[0]) : NaN; };
  const cgGlobal = async () => (await getJson('coingecko', 'https://api.coingecko.com/api/v3/global', { ttl: 300000 })).data;
  const cgMarkets = async () => getJson('coingecko', 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h,7d', { ttl: 300000 });
  const llamaChains = async () => (await getJson('llama', 'https://api.llama.fi/v2/chains', { ttl: 600000 })).filter((c) => c.tvl > 0).sort((a, b) => b.tvl - a.tvl);
  const llamaStables = async () => (await getJson('llama', 'https://stablecoins.llama.fi/stablecoins?includePrices=false', { ttl: 600000 })).peggedAssets
    .filter((s) => s.pegType === 'peggedUSD')
    .map((s) => ({ name: s.name, sym: s.symbol, peg: s.pegType, cap: num((s.circulating && s.circulating.peggedUSD) || 0), prev: num((s.circulatingPrevWeek && s.circulatingPrevWeek.peggedUSD) || 0) })).sort((a, b) => b.cap - a.cap);
  const llamaDexs = async () => getJson('llama', 'https://api.llama.fi/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true', { ttl: 600000 });
  async function mempoolStats() {
    const [fees, hr, h] = await Promise.all([
      getJson('mempool', 'https://mempool.space/api/v1/fees/recommended', { ttl: 60000 }),
      getJson('mempool', 'https://mempool.space/api/v1/mining/hashrate/1m', { ttl: 3600000 }),
      getText('mempool', 'https://mempool.space/api/blocks/tip/height', { ttl: 60000 }),
    ]);
    const last = hr.hashrates && hr.hashrates.length ? hr.hashrates[hr.hashrates.length - 1].avgHashrate : NaN;
    return { fees, hashrate: last, difficulty: hr.currentDifficulty, height: parseInt(h, 10) };
  }
  const fearGreed = async () => (await getJson('fng', 'https://api.alternative.me/fng/?limit=30', { ttl: 3600000 })).data;
  async function deribitChain(cur) {
    const [book, idx] = await Promise.all([
      getJson('deribit', `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${cur}&kind=option`, { ttl: 30000 }),
      getJson('deribit', `https://www.deribit.com/api/v2/public/get_index_price?index_name=${cur.toLowerCase()}_usd`, { ttl: 15000 }),
    ]);
    return { spot: num(idx.result.index_price), rows: book.result };
  }
  async function deribitDvol(cur) {
    const end = Math.floor(Date.now() / 600000) * 600000, start = end - 30 * 86400000;
    const j = await getJson('deribit', `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${cur}&start_timestamp=${start}&end_timestamp=${end}&resolution=43200`, { ttl: 600000 });
    return (j.result.data || []).map((r) => [Math.floor(r[0] / 1000), r[4]]);
  }

  // ---------- commodities and FX ----------
  const METALS = [['XAU', 'Gold'], ['XAG', 'Silver'], ['XPT', 'Platinum'], ['XPD', 'Palladium'], ['HG', 'Copper']];
  const metals = async () => Promise.all(METALS.map(async ([s, n]) => { try { const j = await getJson('gold', `https://api.gold-api.com/price/${s}`, { ttl: 60000 }); return { sym: s, name: n, last: num(j.price), at: j.updatedAt }; } catch (_) { return { sym: s, name: n, last: NaN }; } }));
  const fxDaily = async () => { const j = await getJson('erapi', 'https://open.er-api.com/v6/latest/USD', { ttl: 3600000 }); return { rates: j.rates, at: j.time_last_update_unix }; };
  async function fxHistory(base, quote, days = 365) {
    const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const j = await getJson('frank', `https://api.frankfurter.dev/v1/${from}..?base=${base}&symbols=${quote}`, { ttl: 3600000 });
    return Object.entries(j.rates || {}).map(([d, r]) => [Date.parse(d + 'T00:00:00Z') / 1000, num(r[quote])]).filter((x) => x[1] > 0);
  }

  // ---------- rates ----------
  const nyfedLatest = async () => (await getJson('nyfed', 'https://markets.newyorkfed.org/api/rates/all/latest.json', { ttl: 600000 })).refRates;
  const sofrHistory = async () => (await getJson('nyfed', 'https://markets.newyorkfed.org/api/rates/secured/sofr/last/250.json', { ttl: 3600000 })).refRates
    .map((r) => [Date.parse(r.effectiveDate + 'T00:00:00Z') / 1000, num(r.percentRate)]).reverse();
  const auctions = async () => (await getJson('fiscal', 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query?sort=-auction_date&page[size]=40&filter=auction_date:lte:' + new Date().toISOString().slice(0, 10), { ttl: 3600000 })).data;
  const debtToPenny = async () => (await getJson('fiscal', 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page[size]=1', { ttl: 3600000 })).data[0];
  async function policyRates() {
    const j = await getJson('bis', 'https://stats.bis.org/api/v1/data/WS_CBPOL/D./all?lastNObservations=1&format=sdmx-json', { ttl: 3600000 });
    return Z.parseSdmx(j).map((s) => ({ cc: s.key.REF_AREA, name: s.label.REF_AREA, rate: s.obs.length ? s.obs[s.obs.length - 1][1] : NaN, date: s.obs.length ? s.obs[s.obs.length - 1][0] : '' })).filter((r) => Number.isFinite(r.rate)).sort((a, b) => b.rate - a.rate);
  }
  const ECB_TENORS = [['3M', 0.25], ['6M', 0.5], ['1Y', 1], ['2Y', 2], ['3Y', 3], ['5Y', 5], ['7Y', 7], ['10Y', 10], ['15Y', 15], ['20Y', 20], ['30Y', 30]];
  async function ecbCurve() {
    const keys = ECB_TENORS.map(([k]) => 'SR_' + k).join('+');
    const j = await getJson('ecb', `https://data-api.ecb.europa.eu/service/data/YC/B.U2.EUR.4F.G_N_A.SV_C_YM.${keys}?lastNObservations=1&format=jsondata`, { ttl: 3600000 });
    const by = {}; let date = '';
    for (const s of Z.parseSdmx(j)) { const o = s.obs[s.obs.length - 1]; if (o) { by[s.key.DATA_TYPE_FM.replace('SR_', '')] = o[1]; date = o[0]; } }
    return { date, points: ECB_TENORS.filter(([k]) => by[k] != null).map(([k, x]) => ({ tenor: k, x, y: by[k] })) };
  }
  async function canada() {
    const ids = ['BD.CDN.2YR.DQ.YLD', 'BD.CDN.5YR.DQ.YLD', 'BD.CDN.10YR.DQ.YLD', 'BD.CDN.LONG.DQ.YLD', 'V39079'];
    const j = await getJson('boc', `https://www.bankofcanada.ca/valet/observations/${ids.join(',')}/json?recent=1`, { ttl: 3600000 });
    const o = (j.observations || [])[0] || {}, v = (k) => (o[k] ? num(o[k].v) : NaN);
    return { date: o.d, y2: v(ids[0]), y5: v(ids[1]), y10: v(ids[2]), long: v(ids[3]), policy: v(ids[4]) };
  }
  async function norway() { const j = await getJson('norges', 'https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R?format=sdmx-json&lastNObservations=1', { ttl: 3600000 }); const s = Z.parseSdmx(j)[0]; return s && s.obs.length ? { date: s.obs[0][0], rate: s.obs[0][1] } : null; }
  async function brazil() {
    const one = async (n) => { const j = await getJson('bcb', `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${n}/dados/ultimos/1?formato=json`, { ttl: 3600000 }); return j[0] ? { date: j[0].data, v: num(j[0].valor) } : null; };
    const [selic, ipca, usd] = await Promise.all([one(432), one(13522), one(1)]);
    return { selic, ipca, usd };
  }

  // ---------- economy ----------
  const WB_IND = { gdp: 'NY.GDP.MKTP.KD.ZG', cpi: 'FP.CPI.TOTL.ZG', unemp: 'SL.UEM.TOTL.ZS', debt: 'GC.DOD.TOTL.GD.ZS', size: 'NY.GDP.MKTP.CD', pc: 'NY.GDP.PCAP.CD', ca: 'BN.CAB.XOKA.GD.ZS' };
  async function wbCountries() {
    const j = await getJson('wb', 'https://api.worldbank.org/v2/country?format=json&per_page=400', { ttl: 86400000 });
    return (j[1] || []).filter((c) => c.region && c.region.value !== 'Aggregates').map((c) => ({ iso3: c.id, iso2: c.iso2Code, name: c.name, region: c.region.value, income: c.incomeLevel.value }));
  }
  async function wbLatest(key) {
    const j = await getJson('wb', `https://api.worldbank.org/v2/country/all/indicator/${WB_IND[key]}?format=json&per_page=400&mrv=1`, { ttl: 86400000 });
    const m = {}; for (const r of j[1] || []) if (r.value != null) m[r.countryiso3code] = { v: r.value, y: r.date };
    return m;
  }
  async function wbSeries(iso3, key) {
    const j = await getJson('wb', `https://api.worldbank.org/v2/country/${iso3}/indicator/${WB_IND[key]}?format=json&per_page=70`, { ttl: 86400000 });
    return (j[1] || []).filter((r) => r.value != null).map((r) => [Date.parse(r.date + '-07-01T00:00:00Z') / 1000, r.value]).reverse();
  }
  const OECD_AREAS = 'USA+GBR+DEU+FRA+ITA+ESP+JPN+KOR+CHN+IND+BRA+MEX+CAN+AUS+TUR+ZAF+IDN+G20';
  async function oecdCli() {
    const from = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 7);
    const j = await getJson('oecd', `https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_CLI,4.1/${OECD_AREAS}.M.LI...AA...H?startPeriod=${from}&format=jsondata`, { ttl: 86400000 });
    return Z.parseSdmx(j).map((s) => ({ area: s.key.REF_AREA, name: s.label.REF_AREA, obs: s.obs }));
  }
  async function euInflation() {
    const j = await getJson('eurostat', 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_manr?coicop=CP00&lastTimePeriod=1', { ttl: 86400000 });
    const geo = j.dimension.geo.category, t = Object.keys(j.dimension.time.category.index)[0];
    return Object.entries(geo.index).map(([code, i]) => ({ code, name: geo.label[code], v: j.value[i] })).filter((r) => r.v != null).map((r) => ({ ...r, period: t })).sort((a, b) => b.v - a.v);
  }

  // ---------- event odds ----------
  const FED_RE = /\bfed\b|fomc|federal reserve|interest rate|rate cut|rate hike|powell/i;
  // Polymarket events by tag (fed-rates, economy, ...), one row per outcome market.
  async function polymarket(tag, limit = 10) {
    const rows = await getJson('polymarket', `https://gamma-api.polymarket.com/events?closed=false&tag_slug=${tag}&order=volume24hr&ascending=false&limit=${limit}`, { ttl: 120000, timeout: 8000 });
    const out = [];
    for (const e of rows) for (const m of e.markets || []) {
      if (m.closed) continue;
      let p = []; try { p = JSON.parse(m.outcomePrices || '[]').map(num); } catch (_) { /* leave empty */ }
      out.push({ q: `${e.title}${m.groupItemTitle ? ' · ' + m.groupItemTitle : ''}`, prices: [p[0]], outcomes: ['Yes'], vol24: num(m.volume24hr), end: m.endDate, url: `https://polymarket.com/event/${e.slug}`, src: 'Polymarket' });
    }
    return out;
  }
  // Kalshi's Fed decision markets for the next two meetings.
  async function kalshiFed() {
    const j = await getJson('kalshi', 'https://api.elections.kalshi.com/trade-api/v2/markets?status=open&series_ticker=KXFEDDECISION&limit=200', { ttl: 120000, timeout: 8000 });
    const ms = (j.markets || []).slice().sort((a, b) => Date.parse(a.close_time) - Date.parse(b.close_time));
    const next = [...new Set(ms.map((m) => m.event_ticker))].slice(0, 2);
    return ms.filter((m) => next.includes(m.event_ticker)).map((m) => {
      const bid = num(m.yes_bid_dollars), ask = num(m.yes_ask_dollars), last = num(m.last_price_dollars);
      const yes = bid > 0 && ask > 0 ? (bid + ask) / 2 : last;
      return { q: m.title || m.yes_sub_title, prices: [yes], outcomes: ['Yes'], vol24: num(m.volume_24h_fp), end: m.close_time, url: `https://kalshi.com/markets/kxfeddecision`, src: 'Kalshi' };
    });
  }
  async function manifold(term) {
    const rows = await getJson('manifold', `https://api.manifold.markets/v0/search-markets?term=${encodeURIComponent(term)}&limit=12&filter=open&sort=liquidity`, { ttl: 300000 });
    return rows.filter((m) => m.outcomeType === 'BINARY').map((m) => ({ q: m.question, prices: [num(m.probability)], outcomes: ['Yes'], vol24: num(m.volume24Hours), end: m.closeTime, url: m.url, src: 'Manifold (play money)' }));
  }

  // ---------- news ----------
  async function hn(query, days = 3) {
    const since = Math.floor(Date.now() / 300000) * 300 - days * 86400;
    const j = await getJson('hn', `https://hn.algolia.com/api/v1/search?tags=story&query=${encodeURIComponent(query)}&numericFilters=created_at_i>${since}&hitsPerPage=25`, { ttl: 300000 });
    return j.hits.map((h) => ({ title: h.title, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, at: h.created_at_i, src: 'Hacker News', score: h.points, comments: `https://news.ycombinator.com/item?id=${h.objectID}` }));
  }
  async function gdelt(query) {
    const j = await getJson('gdelt', `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}%20sourcelang:english&mode=artlist&format=json&maxrecords=30&sort=datedesc&timespan=2d`, { ttl: 300000, timeout: 9000 });
    return (j.articles || []).map((a) => ({ title: a.title, url: a.url, at: Date.parse(a.seendate.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')) / 1000, src: a.domain }));
  }
  async function fedRegister() {
    const j = await getJson('fedreg', 'https://www.federalregister.gov/api/v1/documents.json?per_page=25&order=newest&conditions[significant]=1', { ttl: 1800000 });
    return j.results.map((d) => ({ title: d.title, url: d.html_url, at: Date.parse(d.publication_date + 'T12:00:00Z') / 1000, src: 'Federal Register · ' + (d.agencies && d.agencies[0] ? d.agencies[0].name : d.type) }));
  }

  // ---------- companies ----------
  const pad10 = (cik) => String(cik).padStart(10, '0');
  const secSubmissions = async (cik) => getJson('sec', `https://data.sec.gov/submissions/CIK${pad10(cik)}.json`, { ttl: 600000 });
  function filingsOf(sub) {
    const r = sub.filings.recent, out = [], cik = String(+sub.cik);
    for (let i = 0; i < r.accessionNumber.length; i++) {
      const acc = r.accessionNumber[i].replace(/-/g, '');
      out.push({ form: r.form[i], date: r.filingDate[i], report: r.reportDate[i], desc: r.primaryDocDescription[i] || r.form[i], items: r.items[i], url: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}/${r.primaryDocument[i]}`, index: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}/` });
    }
    return out;
  }
  async function wikiSummary(name) {
    const clean = name.replace(/,?\s+(inc|corp|corporation|co|ltd|plc|n\.v\.|s\.a\.|holdings?|group|class [a-z])\.?$/gi, '').replace(/\/[A-Z]{2}\/?$/, '').trim();
    const s = await getJson('wiki', `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(clean + ' company')}&format=json&origin=*&srlimit=1`, { ttl: 86400000 });
    const hit = s.query && s.query.search && s.query.search[0]; if (!hit) return null;
    return getJson('wiki', `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`, { ttl: 86400000 });
  }
  // FINRA's consolidated short sale volume for the latest weekday that has a file.
  async function finraShort() {
    for (let back = 0; back < 7; back++) {
      const d = new Date(Date.now() - back * 86400000), wd = d.getUTCDay();
      if (wd === 0 || wd === 6) continue;
      const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
      try {
        const txt = await getText('finra', `https://cdn.finra.org/equity/regsho/daily/CNMSshvol${ymd}.txt`, { ttl: 3600000, timeout: 15000 });
        const m = new Map();
        for (const line of txt.split('\n').slice(1)) { const f = line.split('|'); if (f.length >= 5 && f[1]) m.set(f[1], { short: num(f[2]), exempt: num(f[3]), total: num(f[4]) }); }
        if (m.size) return { date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`, bySym: m };
      } catch (_) { /* try the day before */ }
    }
    throw new Error('No FINRA file in the last week');
  }

  // ---------- weather and holidays ----------
  async function weather(lat, lon, days = 14) {
    const j = await getJson('meteo', `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum&forecast_days=${days}&temperature_unit=fahrenheit&timezone=UTC`, { ttl: 3600000 });
    return j.daily;
  }
  async function holidays(cc, year) {
    const key = `tz.hol.${cc}.${year}`;
    try { const c = localStorage.getItem(key); if (c) return JSON.parse(c); } catch (_) { /* storage off */ }
    const rows = await getJson('nager', `https://date.nager.at/api/v3/PublicHolidays/${year}/${cc}`, { ttl: 86400000 });
    const out = rows.filter((h) => h.global !== false && (h.types || ['Public']).includes('Public')).map((h) => [h.date, h.name]);
    try { localStorage.setItem(key, JSON.stringify(out)); } catch (_) { /* storage off */ }
    return out;
  }

  // ---------- snapshots published next to the page ----------
  const snap = (name, ttl = 300000) => getJson('snap', SNAP + name, { ttl });

  // ---------- one symbol, wherever it trades ----------
  const CRYPTO_BN = { BTC: 'BTCUSDT', ETH: 'ETHUSDT', SOL: 'SOLUSDT', XRP: 'XRPUSDT', BNB: 'BNBUSDT', DOGE: 'DOGEUSDT', ADA: 'ADAUSDT', TRX: 'TRXUSDT', AVAX: 'AVAXUSDT', LINK: 'LINKUSDT', DOT: 'DOTUSDT', LTC: 'LTCUSDT', SUI: 'SUIUSDT', TON: 'TONUSDT', HYPE: null };
  let universe = { xyz: [], core: [], kx: [], fx: [], at: 0 };
  async function refreshUniverse() {
    const [xyz, core, kx, fx] = await Promise.allSettled([hlXyz(), hlCore(), krakenXstocks(), krakenFx()]);
    universe = { xyz: xyz.value || universe.xyz, core: core.value || universe.core, kx: kx.value || universe.kx, fx: fx.value || universe.fx, at: Date.now() };
    return universe;
  }
  function resolve(input) {
    const s = String(input || '').toUpperCase().replace(/^XYZ:/, '');
    const fx = s.replace('/', '');
    if (/^[A-Z]{6}$/.test(fx) && FX_PAIRS.includes(fx)) {
      const f = universe.fx.find((r) => r.sym === fx);
      return { id: 'fx:' + fx, sym: fx, kind: 'fx', src: 'kraken', pair: fx, name: fx.slice(0, 3) + '/' + fx.slice(3), ...(f ? { last: f.last, prev: f.prev, chg: f.chg, bid: f.bid, ask: f.ask } : {}) };
    }
    const x = universe.xyz.find((r) => r.sym === s);
    if (x) return { ...x, coin: x.id };
    const c = universe.core.find((r) => r.sym === s.replace(/USDT?$|-USD$/, ''));
    if (c) return { ...c, coin: c.id, bn: CRYPTO_BN[c.sym] || null };
    const k = universe.kx.find((r) => r.sym === s || r.sym === s.replace(/X$/, ''));
    if (k) return { ...k };
    if (CRYPTO_BN[s]) return { id: s, sym: s, kind: 'crypto', src: 'binance', bn: CRYPTO_BN[s], name: s };
    return null;
  }
  async function candles(r, iv) {
    if (!r) throw new Error('Unknown symbol');
    if (r.src === 'hl') return hlCandles(r.coin || r.id, iv);
    if (r.src === 'kraken' && r.kind === 'fx') return krakenOhlc(r.pair, iv, false);
    if (r.src === 'kraken') return krakenOhlc(r.pair || r.sym + 'xUSD', iv, true);
    if (r.src === 'binance') return binanceCandles(r.bn, iv);
    throw new Error('No candles for this symbol');
  }
  const daily = async (r) => (await candles(r, '1d')).map((b) => [b.t, b.c]);
  // Latest price for a symbol from the cached universe (no extra request).
  function lastPrice(sym) { const r = resolve(sym); return r && r.last > 0 ? r.last : NaN; }

  root.ZS = {
    IN_INDIA, TZNAME, SNAP, SOURCES, status, listeners, geoNote, GEO, getJson, getText, postJson, num, pct,
    hlXyz, hlCore, hlCandles, krakenFx, krakenXstocks, krakenOhlc, binanceCandles, binanceTickers, binanceFunding, bybitLinear, coinbaseSpot, krakenSpot,
    cgGlobal, cgMarkets, llamaChains, llamaStables, llamaDexs, mempoolStats, fearGreed, deribitChain, deribitDvol, metals, fxDaily, fxHistory,
    nyfedLatest, sofrHistory, auctions, debtToPenny, policyRates, ecbCurve, canada, norway, brazil, wbCountries, wbLatest, wbSeries, oecdCli, euInflation,
    polymarket, kalshiFed, manifold, FED_RE, hn, gdelt, fedRegister, secSubmissions, filingsOf, wikiSummary, finraShort, weather, holidays, snap,
    refreshUniverse, resolve, candles, daily, lastPrice, get universe() { return universe; }, XYZ_KIND, FX_PAIRS, CRYPTO_BN, NAMES,
  };
})(typeof window !== 'undefined' ? window : globalThis);
