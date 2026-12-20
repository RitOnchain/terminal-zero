#!/usr/bin/env node
// Terminal Zero snapshot job: `node pipeline/snapshot.mjs <data-dir> [--force]`.
//
// Some free public data can't be fetched by a browser (the source sends no CORS header),
// so this job fetches it on GitHub Actions and publishes small JSON and CSV files next to
// the page. It only republishes public, openly licensed data: SEC EDGAR filings, the US
// Treasury, FRED and BLS series, the IMF, official release calendars and central bank
// press releases. Node 22 or later, no packages. Each dataset runs when its file is older
// than its refresh interval, and a failed dataset keeps its last good file.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DIR = process.argv[2] || 'data';
const FORCE = process.argv.includes('--force');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const UA = 'Terminal Zero/1.0 (https://github.com/RitOnchain/terminal-zero; RitOnchain@users.noreply.github.com)';
const now = new Date(), iso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- fetching ----------
// SEC fair access asks for under 10 requests a second: SEC requests take turns, 130 ms apart.
let secChain = Promise.resolve();
const secSlot = () => (secChain = secChain.then(() => sleep(130)));
async function get(url, { as = 'text', headers = {}, timeout = 30000, retries = 2 } = {}) {
  const sec = /(^|\.)sec\.gov\//.test(url.replace(/^https?:\/\//, ''));
  for (let attempt = 0; ; attempt++) {
    if (sec) await secSlot();
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip, deflate', ...headers }, signal: ctl.signal, redirect: 'follow' });
      if (res.status === 404) { const e = new Error('HTTP 404'); e.status = 404; throw e; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return as === 'json' ? await res.json() : await res.text();
    } catch (e) {
      if (e.status === 404 || attempt >= retries) throw new Error(`${url}: ${e.message}`);
      await sleep(1500 * (attempt + 1));
    } finally { clearTimeout(timer); }
  }
}
const getJson = (url, o) => get(url, { ...o, as: 'json' });
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = null; log('  skip', String(e.message).slice(0, 160)); } } }));
  return out;
}

// ---------- output ----------
let manifest = { updated: '', files: {} };
const file = (name) => path.join(DIR, name);
async function readOld(name) { try { return JSON.parse(await readFile(file(name), 'utf8')); } catch (_) { return null; } }
async function writeJson(name, obj, rows) {
  await mkdir(path.dirname(file(name)), { recursive: true });
  await writeFile(file(name), JSON.stringify(obj));
  if (rows != null) manifest.files[name] = { updated: obj.updated || iso(), ok: true, rows };
}
const csvCell = (v) => { const s = v == null || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
async function writeCsv(name, header, rows) {
  await mkdir(file('csv'), { recursive: true });
  await writeFile(file(`csv/${name}.csv`), [header.map(csvCell).join(',')].concat(rows.map((r) => r.map(csvCell).join(','))).join('\n') + '\n');
}
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const ymd = (d) => d.toISOString().slice(0, 10);
const decode = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();

// ---------- SEC tickers ----------
async function tickers() {
  const j = await getJson('https://www.sec.gov/files/company_tickers_exchange.json');
  const f = j.fields, rows = j.data.map((r) => { const o = {}; f.forEach((k, i) => { o[k] = r[i]; }); return [String(o.ticker).toUpperCase(), o.cik, o.name, o.exchange || '']; });
  await writeJson('sec-tickers.json', { updated: iso(), source: 'SEC EDGAR company_tickers_exchange.json', rows }, rows.length);
  return rows;
}

// ---------- US Treasury par yield curve ----------
const TENORS = [['1 Mo', 1 / 12], ['1.5 Month', 1.5 / 12], ['2 Mo', 2 / 12], ['3 Mo', 0.25], ['4 Mo', 4 / 12], ['6 Mo', 0.5], ['1 Yr', 1], ['2 Yr', 2], ['3 Yr', 3], ['5 Yr', 5], ['7 Yr', 7], ['10 Yr', 10], ['20 Yr', 20], ['30 Yr', 30]];
async function treasury() {
  const y = now.getUTCFullYear(), rows = new Map();
  for (const yr of [y - 1, y]) {
    const csv = await get(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${yr}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${yr}&page&_format=csv`);
    const lines = csv.trim().split(/\r?\n/), head = lines[0].split(',').map((h) => h.replace(/"/g, '').trim());
    for (const line of lines.slice(1)) {
      const c = line.split(','), [m, d, yy] = c[0].replace(/"/g, '').split('/');
      if (!yy) continue;
      const date = `${yy}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
      rows.set(date, [date].concat(TENORS.map(([t]) => { const i = head.indexOf(t); return i >= 0 ? num(c[i]) : null; })));
    }
  }
  const list = [...rows.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-520);
  if (!list.length) throw new Error('no curve rows');
  await writeJson('treasury-curve.json', { updated: iso(), source: 'U.S. Department of the Treasury, daily par yield curve rates', tenors: TENORS.map((t) => t[0]), years: TENORS.map((t) => t[1]), rows: list }, list.length);
  await writeCsv('treasury-curve', ['date'].concat(TENORS.map((t) => t[0])), list);
}

// ---------- Treasury auctions ahead ----------
async function auctions() {
  const j = await getJson('https://www.treasurydirect.gov/TA_WS/securities/upcoming?format=json');
  const rows = j.map((a) => ({ date: String(a.auctionDate).slice(0, 10), issue: String(a.issueDate).slice(0, 10), type: a.securityType, term: a.securityTerm, cusip: a.cusip, amount: num(a.offeringAmount) })).sort((a, b) => (a.date < b.date ? -1 : 1));
  await writeJson('auctions-upcoming.json', { updated: iso(), source: 'TreasuryDirect', rows }, rows.length);
  return rows;
}

// ---------- press releases ----------
const FEEDS = [
  ['Federal Reserve', 'https://www.federalreserve.gov/feeds/press_all.xml'], ['ECB', 'https://www.ecb.europa.eu/rss/press.html'], ['Bank of England', 'https://www.bankofengland.co.uk/rss/news'],
  ['Reserve Bank of India', 'https://www.rbi.org.in/pressreleases_rss.xml'], ['Bank of Japan', 'https://www.boj.or.jp/en/rss/whatsnew.xml'], ['SEC', 'https://www.sec.gov/news/pressreleases.rss'],
  ['CFTC', 'https://www.cftc.gov/RSS/RSSGP/rssgp.xml'], ['IMF', 'https://www.imf.org/en/News/rss?language=eng'], ['BIS', 'https://www.bis.org/doclist/all_pressrels.rss'], ['US Treasury', 'https://home.treasury.gov/news/press-releases/feed'],
];
function parseFeed(xml, src) {
  const out = [], items = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const it of items.slice(0, 15)) {
    const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(it) || [])[1]);
    const link = decode((/<link[^>]*>([\s\S]*?)<\/link>/i.exec(it) || [])[1]) || ((/<link[^>]*href="([^"]+)"/i.exec(it) || [])[1] || '');
    const date = decode((/<(pubDate|dc:date|updated|published)[^>]*>([\s\S]*?)<\/\1>/i.exec(it) || [])[2]);
    const at = Math.floor(Date.parse(date) / 1000);
    if (title && link && Number.isFinite(at)) out.push({ src, title, url: link.trim(), at });
  }
  return out;
}
async function press() {
  const got = await pool(FEEDS, 4, async ([src, url]) => parseFeed(await get(url, { timeout: 20000, retries: 1 }), src));
  const rows = got.flat().filter(Boolean).sort((a, b) => b.at - a.at);
  const okFeeds = FEEDS.filter((_, i) => got[i] && got[i].length).map((f) => f[0]);
  if (!rows.length) throw new Error('no feed loaded');
  await writeJson('press.json', { updated: iso(), sources: okFeeds, rows }, rows.length);
  await writeCsv('press', ['published_utc', 'source', 'title', 'url'], rows.map((r) => [new Date(r.at * 1000).toISOString(), r.src, r.title, r.url]));
}

// ---------- economic calendar from official schedules ----------
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const mIndex = (s) => MONTHS.indexOf(String(s).toLowerCase().trim()) + 1;
function parseIcs(text, src, cc, url) {
  const t = text.replace(/\r?\n[ \t]/g, ''), out = [];
  for (const ev of t.split('BEGIN:VEVENT').slice(1)) {
    const sum = decode((/^SUMMARY[^:]*:(.*)$/m.exec(ev) || [])[1]).replace(/\\,/g, ',').replace(/\\;/g, ';');
    const ds = (/^DTSTART[^:]*:(\d{8})(?:T(\d{2})(\d{2}))?/m.exec(ev) || []);
    if (!sum || !ds[1]) continue;
    out.push({ date: `${ds[1].slice(0, 4)}-${ds[1].slice(4, 6)}-${ds[1].slice(6, 8)}`, time: ds[2] ? `${ds[2]}:${ds[3]} ET` : '', cc, title: sum, src, url });
  }
  return out;
}
async function calendar() {
  const out = [], notes = [];
  const tryAdd = async (name, fn) => { try { const r = await fn(); out.push(...r); notes.push(`${name}: ${r.length}`); } catch (e) { notes.push(`${name}: failed (${String(e.message).slice(0, 80)})`); } };
  await tryAdd('FOMC', async () => {
    const h = await get('https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'), r = [];
    const parts = h.split(/FOMC Meetings<\/a>/);
    for (let i = 1; i < parts.length; i++) {
      const year = +((/(\d{4})\s*$/.exec(parts[i - 1].replace(/<[^>]*$/, '')) || [])[1]); if (!year) continue;
      const re = /fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>\s*<\/div>\s*<div[^>]*fomc-meeting__date[^>]*>([^<]+)</g; let m;
      while ((m = re.exec(parts[i]))) {
        const mon = m[1].split('/').pop(), days = m[2].replace(/[^\d-]/g, ''), last = +days.split('-').pop(), mi = mIndex(mon);
        if (!mi || !last) continue;
        r.push({ date: `${year}-${String(mi).padStart(2, '0')}-${String(last).padStart(2, '0')}`, time: '14:00 ET', cc: 'US', title: 'FOMC rate decision' + (m[2].includes('*') ? ' and economic projections' : ''), src: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' });
      }
    }
    return r;
  });
  await tryAdd('BLS', async () => parseIcs(await get('https://www.bls.gov/schedule/news_release/bls.ics', { headers: { Accept: 'text/calendar,*/*' } }), 'BLS', 'US', 'https://www.bls.gov/schedule/'));
  await tryAdd('BEA', async () => parseIcs(await get('https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics'), 'BEA', 'US', 'https://www.bea.gov/news/schedule'));
  await tryAdd('ECB', async () => {
    const t = decode(await get('https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html')), r = [];
    const re = /(\d{2})\/(\d{2})\/(\d{4})\s+Governing Council of the ECB: monetary policy meeting[^0-9]{0,60}?Day 2/gi; let m;
    while ((m = re.exec(t))) r.push({ date: `${m[3]}-${m[2]}-${m[1]}`, time: '14:15 CET', cc: 'EA', title: 'ECB monetary policy decision', src: 'ECB', url: 'https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html' });
    return r;
  });
  await tryAdd('BoE', async () => {
    const t = decode(await get('https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates')), r = [];
    const blocks = t.split(/(20\d\d) (?:confirmed|provisional) dates/i);
    for (let i = 1; i < blocks.length; i += 2) {
      const year = +blocks[i], re = /(?:Monday|Tuesday|Wednesday|Thursday|Friday) (\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December)/g; let m;
      while ((m = re.exec(blocks[i + 1]))) r.push({ date: `${year}-${String(mIndex(m[2])).padStart(2, '0')}-${m[1].padStart(2, '0')}`, time: '12:00 UK', cc: 'GB', title: 'Bank of England rate decision', src: 'Bank of England', url: 'https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates' });
    }
    return r;
  });
  await tryAdd('Treasury auctions', async () => (await auctions()).map((a) => ({ date: a.date, time: '', cc: 'US', title: `Treasury auction: ${a.term} ${a.type}`, src: 'US Treasury', url: 'https://www.treasurydirect.gov/auctions/upcoming/' })));
  const from = ymd(new Date(Date.now() - 30 * 86400000)), to = ymd(new Date(Date.now() + 150 * 86400000)), seen = new Set();
  const rows = out.filter((r) => r.date >= from && r.date <= to).filter((r) => { const k = r.date + r.title; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
  log('  calendar', notes.join(' · '));
  if (!rows.length) throw new Error('no calendar source loaded: ' + notes.join('; '));
  await writeJson('calendar.json', { updated: iso(), sources: notes, rows }, rows.length);
  await writeCsv('calendar', ['date', 'time', 'area', 'event', 'source', 'url'], rows.map((r) => [r.date, r.time, r.cc, r.title, r.src, r.url]));
}

// ---------- IMF World Economic Outlook ----------
const IMF = [['NGDP_RPCH', 'Real GDP growth %'], ['PCPIPCH', 'Inflation %'], ['LUR', 'Unemployment %'], ['GGXWDG_NGDP', 'Government debt % of GDP'], ['BCA_NGDPD', 'Current account % of GDP'], ['NGDPD', 'GDP, US$ billions']];
async function imf() {
  const y = now.getUTCFullYear(), years = []; for (let k = y - 3; k <= y + 5; k++) years.push(k);
  const c = await getJson('https://www.imf.org/external/datamapper/api/v1/countries'), countries = {};
  for (const [k, v] of Object.entries(c.countries || {})) countries[k] = v.label;
  const indicators = {};
  for (const [code, label] of IMF) {
    const j = await getJson(`https://www.imf.org/external/datamapper/api/v1/${code}`), vals = {};
    for (const [iso3, byYear] of Object.entries((j.values || {})[code] || {})) { const o = {}; for (const yr of years) if (byYear[yr] != null) o[yr] = byYear[yr]; vals[iso3] = o; }
    indicators[code] = { label, values: vals };
  }
  await writeJson('imf-weo.json', { updated: iso(), source: 'IMF DataMapper (World Economic Outlook)', years, countries, indicators }, Object.keys(countries).length);
}

// ---------- US macro (FRED graph CSV, no key) ----------
const FRED = [
  ['CPIAUCSL', 'yoy', 'CPI inflation, year over year', '%', 'BLS via FRED'], ['CPILFESL', 'yoy', 'Core CPI, year over year', '%', 'BLS via FRED'], ['PCEPILFE', 'yoy', 'Core PCE prices, year over year', '%', 'BEA via FRED'],
  ['UNRATE', 'lvl', 'Unemployment rate', '%', 'BLS via FRED'], ['PAYEMS', 'diff', 'Payrolls, monthly change', 'thousand jobs', 'BLS via FRED'], ['CES0500000003', 'yoy', 'Average hourly earnings, year over year', '%', 'BLS via FRED'],
  ['ICSA', 'k', 'Initial jobless claims (weekly)', 'thousand', 'US Dept. of Labor via FRED'], ['GDPC1', 'qoq', 'Real GDP growth, annualized', '%', 'BEA via FRED'], ['INDPRO', 'yoy', 'Industrial production, year over year', '%', 'Federal Reserve via FRED'],
  ['RSAFS', 'yoy', 'Retail sales, year over year', '%', 'Census via FRED'], ['HOUST', 'lvl', 'Housing starts', 'thousand, annual rate', 'Census via FRED'], ['FEDFUNDS', 'lvl', 'Fed funds rate (monthly average)', '%', 'Federal Reserve via FRED'],
  ['T10Y2Y', 'lvl', '10-year minus 2-year Treasury spread', '%', 'Federal Reserve via FRED'], ['T10YIE', 'lvl', '10-year breakeven inflation', '%', 'Federal Reserve via FRED'], ['WALCL', 'bn', 'Fed balance sheet', '$ billion', 'Federal Reserve via FRED'], ['M2SL', 'yoy', 'M2 money supply, year over year', '%', 'Federal Reserve via FRED'],
];
async function usMacro() {
  const since = `${now.getUTCFullYear() - 11}-01-01`;
  const series = (await pool(FRED, 3, async ([id, tr, label, unit, src]) => {
    const csv = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${since}`);
    let obs = csv.trim().split(/\r?\n/).slice(1).map((l) => l.split(',')).map(([d, v]) => [d, num(v)]).filter((x) => x[1] != null);
    const lagN = (n) => obs.slice(n).map((x, i) => [x[0], x[1], obs[i][1]]);
    const per = id === 'GDPC1' ? 4 : id === 'ICSA' || id === 'WALCL' ? 52 : 12;
    if (tr === 'yoy') obs = lagN(per).map(([d, v, p]) => [d, +((v / p - 1) * 100).toFixed(2)]);
    else if (tr === 'diff') obs = lagN(1).map(([d, v, p]) => [d, +(v - p).toFixed(1)]);
    else if (tr === 'qoq') obs = lagN(1).map(([d, v, p]) => [d, +((Math.pow(v / p, 4) - 1) * 100).toFixed(2)]);
    else if (tr === 'k') obs = obs.map(([d, v]) => [d, +(v / 1000).toFixed(1)]);
    else if (tr === 'bn') obs = obs.map(([d, v]) => [d, +(v / 1000).toFixed(1)]);
    if (id === 'T10Y2Y' || id === 'T10YIE') { const byMonth = new Map(); for (const [d, v] of obs) byMonth.set(d.slice(0, 7), [d.slice(0, 7) + '-01', v]); obs = [...byMonth.values()]; }
    return { id: tr === 'yoy' ? id + '_PC1' : id, label, unit, src, obs: obs.slice(-130) };
  })).filter(Boolean);
  if (!series.length) throw new Error('no FRED series loaded');
  await writeJson('us-macro.json', { updated: iso(), source: 'FRED (Federal Reserve Bank of St. Louis), public-domain government series', series }, series.length);
  await writeCsv('us-macro', ['series', 'label', 'date', 'value', 'unit', 'source'], series.flatMap((s) => s.obs.map(([d, v]) => [s.id, s.label, d, v, s.unit, s.src])));
}

// ---------- universe of companies ----------
async function universe() {
  const tick = (await readOld('sec-tickers.json')) || { rows: await tickers() };
  const byT = new Map(tick.rows.map((r) => [r[0], r]));
  const want = new Set(tick.rows.filter((r) => /^(NYSE|Nasdaq|CBOE)$/i.test(r[3])).slice(0, 300).map((r) => r[0]));
  try {
    const hl = await (await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"type":"meta","dex":"xyz"}' })).json();
    for (const u of hl.universe || []) want.add(u.name.replace(/^xyz:/, ''));
  } catch (e) { log('  hyperliquid list failed', e.message); }
  try {
    const kr = await getJson('https://api.kraken.com/0/public/AssetPairs?aclass_base=tokenized_asset');
    for (const k of Object.keys(kr.result || {})) { const m = /^([A-Z.]+)xUSD$/.exec(k); if (m) want.add(m[1]); }
  } catch (e) { log('  kraken list failed', e.message); }
  const list = [...want].map((t) => byT.get(t) || byT.get(t.replace('.', '-'))).filter(Boolean);
  const uniq = [...new Map(list.map((r) => [r[1], r])).values()];
  await writeJson('universe.json', { updated: iso(), rows: uniq.map((r) => [r[0], r[1], r[2], r[3]]) });
  return uniq;
}

// ---------- fundamentals, holders and short volume per company ----------
const CONCEPTS = {
  rev: ['us-gaap:Revenues', 'us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax', 'us-gaap:SalesRevenueNet', 'us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax', 'ifrs-full:Revenue'],
  gp: ['us-gaap:GrossProfit', 'ifrs-full:GrossProfit'], op: ['us-gaap:OperatingIncomeLoss', 'ifrs-full:ProfitLossFromOperatingActivities'],
  ni: ['us-gaap:NetIncomeLoss', 'us-gaap:ProfitLoss', 'ifrs-full:ProfitLossAttributableToOwnersOfParent', 'ifrs-full:ProfitLoss'],
  eps: ['us-gaap:EarningsPerShareDiluted', 'us-gaap:EarningsPerShareBasic', 'ifrs-full:DilutedEarningsLossPerShare', 'ifrs-full:BasicEarningsLossPerShare'],
  rnd: ['us-gaap:ResearchAndDevelopmentExpense', 'ifrs-full:ResearchAndDevelopmentExpense'],
  cfo: ['us-gaap:NetCashProvidedByUsedInOperatingActivities', 'ifrs-full:CashFlowsFromUsedInOperatingActivities'],
  capex: ['us-gaap:PaymentsToAcquirePropertyPlantAndEquipment', 'ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
  divps: ['us-gaap:CommonStockDividendsPerShareDeclared', 'us-gaap:CommonStockDividendsPerShareCashPaid'],
  shares: ['us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding', 'us-gaap:WeightedAverageNumberOfSharesOutstandingBasic'],
  assets: ['us-gaap:Assets', 'ifrs-full:Assets'], liab: ['us-gaap:Liabilities', 'ifrs-full:Liabilities'],
  equity: ['us-gaap:StockholdersEquity', 'us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'ifrs-full:EquityAttributableToOwnersOfParent', 'ifrs-full:Equity'],
  cash: ['us-gaap:CashAndCashEquivalentsAtCarryingValue', 'us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'ifrs-full:CashAndCashEquivalents'],
  debt: ['us-gaap:LongTermDebtNoncurrent', 'us-gaap:LongTermDebt', 'ifrs-full:NoncurrentPortionOfNoncurrentBorrowings', 'ifrs-full:LongtermBorrowings'],
};
const INSTANT = new Set(['assets', 'liab', 'equity', 'cash', 'debt']);
// Facts of one metric: the first concept that reports the latest period wins.
function factsOf(facts, key) {
  let best = null;
  for (const c of CONCEPTS[key]) {
    const [tax, name] = c.split(':'), node = facts[tax] && facts[tax][name]; if (!node) continue;
    const units = node.units || {}, unit = key === 'eps' || key === 'divps' ? Object.keys(units).find((u) => u.includes('/shares')) : key === 'shares' ? 'shares' : Object.keys(units).find((u) => !u.includes('shares') && u !== 'pure');
    const list = unit ? units[unit] : null; if (!list || !list.length) continue;
    const latest = list.reduce((m, f) => (f.end > m ? f.end : m), '');
    if (!best || latest > best.latest) best = { list, unit, latest };
  }
  return best;
}
function fundamentals(cf) {
  const facts = cf.facts || {}, F = {}; let currency = 'USD';
  for (const k of Object.keys(CONCEPTS)) { F[k] = factsOf(facts, k); if (k === 'rev' && F[k] && !F[k].unit.includes('/')) currency = F[k].unit; }
  const anchor = F.rev || F.ni; if (!anchor) return null;
  const dur = (f) => (f.start ? (Date.parse(f.end) - Date.parse(f.start)) / 86400000 : 0);
  const periods = (quarter) => {
    const re = quarter ? /^CY\d{4}Q[1-4]$/ : /^CY\d{4}$/, out = new Map();
    for (const f of anchor.list) if (f.frame && re.test(f.frame)) out.set(f.end, { end: f.end, frame: f.frame });
    return [...out.values()].sort((a, b) => (a.end < b.end ? -1 : 1)).slice(quarter ? -12 : -10);
  };
  const pick = (key, p, quarter) => {
    const x = F[key]; if (!x) return null;
    let cands = INSTANT.has(key) ? x.list.filter((f) => f.end === p.end) : x.list.filter((f) => f.frame === p.frame || (f.end === p.end && (quarter ? dur(f) > 80 && dur(f) < 100 : dur(f) > 340 && dur(f) < 380)));
    if (!cands.length && INSTANT.has(key)) return null;
    cands.sort((a, b) => (a.filed < b.filed ? 1 : -1));
    return cands.length ? cands[0].val : null;
  };
  const build = (quarter) => periods(quarter).map((p) => {
    const row = { end: p.end, fy: +p.end.slice(0, 4) };
    if (quarter) { row.fp = 'Q' + p.frame.slice(-1); row.fy = +p.frame.slice(2, 6); }
    for (const k of Object.keys(CONCEPTS)) row[k] = pick(k, p, quarter);
    return row;
  });
  const so = facts.dei && facts.dei.EntityCommonStockSharesOutstanding && facts.dei.EntityCommonStockSharesOutstanding.units.shares;
  const lastSo = so && so.length ? so.reduce((m, f) => (f.end > m.end ? f : m)) : null;
  return { currency, annual: build(false), quarterly: build(true), sharesOut: lastSo ? lastSo.val : null, sharesOutDate: lastSo ? lastSo.end : null };
}
const HOLDER_FORMS = /^(SC 13[DG]|SCHEDULE 13[DG])(\/A)?$/;
async function holdersOf(cik, sub) {
  const r = sub.filings.recent, out = [], seenAcc = new Set();
  for (let i = 0; i < r.form.length && out.length < 6; i++) {
    if (!HOLDER_FORMS.test(r.form[i]) || seenAcc.has(r.accessionNumber[i])) continue;
    seenAcc.add(r.accessionNumber[i]);
    const acc = r.accessionNumber[i], dir = `https://www.sec.gov/Archives/edgar/data/${+cik}/${acc.replace(/-/g, '')}/`;
    try {
      const h = await get(`${dir}${acc}-index.htm`, { retries: 1 });
      const names = [...h.matchAll(/<span class="companyName">([^<(]+?)\s*\(Filed by\)/g)].map((m) => decode(m[1]));
      for (const n of names) out.push({ name: n.replace(/\s+/g, ' '), form: r.form[i].replace('SC ', 'Schedule '), date: r.filingDate[i], url: dir });
    } catch (_) { /* skip this filing */ }
  }
  const byName = new Map(); for (const h of out) if (!byName.has(h.name)) byName.set(h.name, h);
  return [...byName.values()];
}
async function finraHistory(days = 40) {
  const files = [], bySym = new Map();
  for (let back = 0; files.length < days && back < days * 2; back++) {
    const d = new Date(Date.now() - back * 86400000), wd = d.getUTCDay(); if (wd === 0 || wd === 6) continue;
    files.push(ymd(d).replace(/-/g, ''));
  }
  const texts = await pool(files, 4, (f) => get(`https://cdn.finra.org/equity/regsho/daily/CNMSshvol${f}.txt`, { retries: 1 }));
  texts.forEach((txt, i) => {
    if (!txt) return; const date = `${files[i].slice(0, 4)}-${files[i].slice(4, 6)}-${files[i].slice(6)}`;
    for (const line of txt.split('\n').slice(1)) { const c = line.split('|'); if (c.length < 5 || !c[1]) continue; if (!bySym.has(c[1])) bySym.set(c[1], []); bySym.get(c[1]).push([date, Math.round(num(c[2])), Math.round(num(c[4]))]); }
  });
  for (const v of bySym.values()) v.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return bySym;
}
async function companies() {
  const uni = await universe(), sv = await finraHistory().catch((e) => { log('  finra failed', e.message); return new Map(); });
  log(`  ${uni.length} companies`);
  const screener = [];
  await pool(uni, 2, async ([t, cik, name, ex]) => {
    const pad = String(cik).padStart(10, '0');
    let cf = null, sub = null;
    try { cf = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad}.json`, { timeout: 60000 }); } catch (e) { if (!/404/.test(e.message)) throw e; }
    try { sub = await getJson(`https://data.sec.gov/submissions/CIK${pad}.json`); } catch (_) { /* optional */ }
    const fa = cf ? fundamentals(cf) : null;
    const holders = sub ? await holdersOf(cik, sub) : [];
    const doc = { t, cik, name, exchange: ex, updated: iso(), currency: fa ? fa.currency : 'USD', annual: fa ? fa.annual : [], quarterly: fa ? fa.quarterly : [], sharesOut: fa ? fa.sharesOut : null, sharesOutDate: fa ? fa.sharesOutDate : null, holders, shortvol: sv.get(t.replace(/-/g, '.')) || sv.get(t) || [] };
    await writeJson(`company/${t}.json`, doc);
    const a = doc.annual, last = a[a.length - 1], prev = a[a.length - 2];
    if (last) screener.push({ t, name, ex, currency: doc.currency, fy: last.fy, rev: last.rev, revPrev: prev ? prev.rev : null, ni: last.ni, eps: last.eps, equity: last.equity, assets: last.assets, debt: last.debt, cash: last.cash, cfo: last.cfo, capex: last.capex, divps: last.divps, shares: doc.sharesOut || last.shares });
  });
  screener.sort((x, y) => (y.rev || 0) - (x.rev || 0));
  await writeJson('screener.json', { updated: iso(), source: 'SEC EDGAR XBRL company facts', rows: screener }, screener.length);
  const cols = ['t', 'name', 'ex', 'currency', 'fy', 'rev', 'revPrev', 'ni', 'eps', 'equity', 'assets', 'debt', 'cash', 'cfo', 'capex', 'divps', 'shares'];
  await writeCsv('screener', cols, screener.map((r) => cols.map((c) => r[c])));
  manifest.files['company/*.json'] = { updated: iso(), ok: true, rows: uni.length };
}

// ---------- insider trades and IPO filings from EDGAR's daily index ----------
function parseIndex(text) {
  const out = []; let body = false;
  for (const line of text.split('\n')) {
    if (!body) { if (/^-{20,}/.test(line)) body = true; continue; }
    const m = /^(\S.*?)\s{2,}(.*?)\s{2,}(\d+)\s+(\d{8})\s+(edgar\/\S+)\s*$/.exec(line);
    if (m) out.push({ form: m[1].trim(), name: m[2].trim(), cik: +m[3], date: `${m[4].slice(0, 4)}-${m[4].slice(4, 6)}-${m[4].slice(6)}`, file: m[5] });
  }
  return out;
}
const xv = (x, name) => { const m = new RegExp(`<${name}>\\s*(?:<value>)?\\s*([^<]*)`, 'i').exec(x); return m ? m[1].trim() : ''; };
function parseForm4(txt, url) {
  const xml = (/<ownershipDocument>[\s\S]*?<\/ownershipDocument>/i.exec(txt) || [])[0]; if (!xml) return [];
  const t = xv(xml, 'issuerTradingSymbol').toUpperCase(), owner = decode(xv(xml, 'rptOwnerName'));
  const dir = /^(1|true)$/i.test(xv(xml, 'isDirector')), ten = /^(1|true)$/i.test(xv(xml, 'isTenPercentOwner')), title = decode(xv(xml, 'officerTitle'));
  const role = title || (dir ? 'Director' : ten ? '10% owner' : 'Insider');
  const out = [];
  for (const tx of xml.match(/<nonDerivativeTransaction>[\s\S]*?<\/nonDerivativeTransaction>/gi) || []) {
    const code = xv(tx, 'transactionCode'); if (code !== 'P' && code !== 'S') continue;
    const shares = num(xv(tx, 'transactionShares')), price = num(xv(tx, 'transactionPricePerShare'));
    out.push({ date: xv(tx, 'transactionDate').slice(0, 10), t, issuer: decode(xv(xml, 'issuerName')), owner, role, code, shares, price, value: shares && price ? Math.round(shares * price) : null, after: num(xv(tx, 'sharesOwnedFollowingTransaction')), url });
  }
  return out;
}
async function edgar() {
  const uniDoc = await readOld('universe.json'), uni = uniDoc ? uniDoc.rows : await universe(), ciks = new Set(uni.map((r) => +r[1]));
  const old = (await readOld('insiders.json')) || { rows: [], days: [] }, oldIpo = (await readOld('ipos.json')) || { rows: [] };
  const done = new Set(old.days || []), days = [];
  for (let back = 1; back <= 6; back++) { const d = new Date(Date.now() - back * 86400000), wd = d.getUTCDay(); if (wd !== 0 && wd !== 6 && !done.has(ymd(d))) days.push(ymd(d)); }
  let rows = old.rows.slice(), ipos = oldIpo.rows.slice(); const finished = [...done];
  for (const day of days) {
    const [y, m] = day.split('-'), q = Math.floor((+m - 1) / 3) + 1;
    let idx; try { idx = parseIndex(await get(`https://www.sec.gov/Archives/edgar/daily-index/${y}/QTR${q}/form.${day.replace(/-/g, '')}.idx`, { retries: 1 })); } catch (e) { log('  no index for', day); continue; }
    for (const f of idx) if (f.form === 'S-1' || f.form === 'F-1') { const acc = f.file.split('/').pop().replace('.txt', ''); ipos.push({ date: f.date, form: f.form, name: f.name, cik: f.cik, url: `https://www.sec.gov/Archives/edgar/data/${f.cik}/${acc.replace(/-/g, '')}/` }); }
    const f4 = [...new Map(idx.filter((f) => f.form === '4' && ciks.has(f.cik)).map((f) => [f.file, f])).values()];
    log(`  ${day}: ${f4.length} Form 4 filings for the universe, ${idx.filter((f) => f.form === 'S-1' || f.form === 'F-1').length} S-1/F-1`);
    const got = await pool(f4, 2, async (f) => { const acc = f.file.split('/').pop().replace('.txt', ''); return parseForm4(await get('https://www.sec.gov/Archives/' + f.file, { retries: 1 }), `https://www.sec.gov/Archives/edgar/data/${f.cik}/${acc.replace(/-/g, '')}/`); });
    rows.push(...got.flat().filter(Boolean)); finished.push(day);
  }
  const cut = ymd(new Date(Date.now() - 31 * 86400000)), seen = new Set();
  rows = rows.filter((r) => r.date >= cut && r.t).filter((r) => { const k = `${r.url}|${r.date}|${r.shares}|${r.code}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => (a.date < b.date ? 1 : -1));
  const ipoCut = ymd(new Date(Date.now() - 61 * 86400000)), seenIpo = new Set();
  ipos = ipos.filter((r) => r.date >= ipoCut).filter((r) => { if (seenIpo.has(r.url)) return false; seenIpo.add(r.url); return true; }).sort((a, b) => (a.date < b.date ? 1 : -1));
  await writeJson('insiders.json', { updated: iso(), source: 'SEC EDGAR Form 4 (open-market purchases P and sales S)', days: finished.filter((d) => d >= cut).sort(), rows }, rows.length);
  await writeJson('ipos.json', { updated: iso(), source: 'SEC EDGAR daily index (S-1 and F-1)', rows: ipos }, ipos.length);
  await writeCsv('insiders', ['trade_date', 'ticker', 'issuer', 'insider', 'role', 'type', 'shares', 'price', 'value', 'owned_after', 'filing'], rows.map((r) => [r.date, r.t, r.issuer, r.owner, r.role, r.code === 'P' ? 'buy' : 'sell', r.shares, r.price, r.value, r.after, r.url]));
  await writeCsv('ipos', ['filed', 'form', 'company', 'cik', 'filing'], ipos.map((r) => [r.date, r.form, r.name, r.cik, r.url]));
}

// ---------- run what is due ----------
const JOBS = [
  ['press', 'press.json', 30, press], ['treasury', 'treasury-curve.json', 120, treasury], ['auctions', 'auctions-upcoming.json', 360, auctions],
  ['tickers', 'sec-tickers.json', 1440, tickers], ['calendar', 'calendar.json', 720, calendar], ['usmacro', 'us-macro.json', 720, usMacro],
  ['imf', 'imf-weo.json', 10080, imf], ['companies', 'screener.json', 1380, companies], ['edgar', 'insiders.json', 720, edgar],
];
await mkdir(DIR, { recursive: true });
manifest = (await readOld('manifest.json')) || manifest;
let failures = 0;
for (const [name, out, maxAgeMin, fn] of JOBS) {
  if (ONLY.length && !ONLY.includes(name)) continue;
  const prev = manifest.files[out], age = prev && prev.ok ? (Date.now() - Date.parse(prev.updated)) / 60000 : Infinity;
  if (!FORCE && !ONLY.length && age < maxAgeMin) { log(`skip ${name} (${Math.round(age)} min old)`); continue; }
  log(`run ${name}`);
  const t0 = Date.now();
  try { await fn(); log(`  ok ${name} in ${((Date.now() - t0) / 1000).toFixed(0)}s`); }
  catch (e) { failures++; log(`  FAILED ${name}: ${e.message}`); manifest.files[out] = { ...(prev || {}), ok: !!(prev && prev.ok), error: String(e.message).slice(0, 200), tried: iso() }; }
}
manifest.updated = iso();
await writeFile(file('manifest.json'), JSON.stringify(manifest, null, 1));
log(`done, ${failures} failed`);
