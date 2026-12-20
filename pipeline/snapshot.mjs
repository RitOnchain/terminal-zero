#!/usr/bin/env node
// Terminal Zero snapshot job: `node pipeline/snapshot.mjs <data-dir> [--force] [--only=a,b]`.
//
// Some free public data can't be fetched by a browser (the source sends no CORS header),
// so this job fetches it on GitHub Actions and publishes small JSON and CSV files next to
// the page. It only republishes public data: the US Treasury yield curve and auctions,
// BLS and FRED series, the IMF World Economic Outlook, official release calendars, central
// bank press release headlines, and a ticker-to-CIK map for SEC EDGAR. Node 22 or later,
// no packages. Each dataset runs when its file is older than its refresh interval, and a
// failed dataset keeps its last good file.
//
// SEC, BLS and (often) FRED refuse GitHub-hosted runners. The SEC ticker map and the BLS
// release schedule therefore start from copies kept in pipeline/static/, and FRED series
// keep their last good values when FRED refuses a run.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STATIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'static');
const readStatic = async (name) => JSON.parse(await readFile(path.join(STATIC, name), 'utf8'));

const DIR = process.argv[2] || 'data';
const FORCE = process.argv.includes('--force');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const UA = 'Terminal Zero/1.0 (https://github.com/RitOnchain/terminal-zero; RitOnchain@users.noreply.github.com)';
const now = new Date(), iso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_BYTES = 40 * 1024 * 1024; // no upstream file we read is anywhere near this
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- fetching ----------
// SEC fair access asks for under 10 requests a second: SEC requests take turns, 130 ms apart.
let secChain = Promise.resolve();
const secSlot = () => (secChain = secChain.then(() => sleep(130)));
async function get(url, { as = 'text', headers = {}, timeout = 30000, retries = 2, method = 'GET', body } = {}) {
  const sec = /(^|\.)sec\.gov\//.test(url.replace(/^https?:\/\//, ''));
  for (let attempt = 0; ; attempt++) {
    if (sec) await secSlot();
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(url, { method, body, headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip, deflate', ...headers }, signal: ctl.signal, redirect: 'follow' });
      if (res.status === 404) { const e = new Error('HTTP 404'); e.status = 404; throw e; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const len = +res.headers.get('content-length');
      if (len > MAX_BYTES) throw new Error(`response too large (${len} bytes)`);
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new Error('response too large');
      return as === 'json' ? JSON.parse(text) : text;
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
// Text starting with = + - @ (or a tab/return) would run as a formula in a spreadsheet: prefix a quote.
const csvCell = (v) => { let s = v == null || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
async function writeCsv(name, header, rows) {
  await mkdir(file('csv'), { recursive: true });
  await writeFile(file(`csv/${name}.csv`), [header.map(csvCell).join(',')].concat(rows.map((r) => r.map(csvCell).join(','))).join('\n') + '\n');
}
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const ymd = (d) => d.toISOString().slice(0, 10);
// Dates from upstream files must be plain YYYY-MM-DD before they are published.
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const decode = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();

// ---------- ticker to SEC CIK map ----------
// Starts from the SEC copy in pipeline/static (SEC refuses GitHub-hosted runners) and adds
// NYSE and Nasdaq listings that Wikidata links to an SEC CIK. The page confirms every match
// against the company's own SEC record before showing it.
const WD_EXCHANGES = { Q13677: 'NYSE', Q82059: 'Nasdaq' };
async function tickers() {
  const base = await readStatic('sec-tickers.json'), rows = base.rows.map((r) => r.slice()), have = new Set(rows.map((r) => r[0]));
  let added = 0, wd = 'Wikidata: not loaded';
  try {
    const q = `SELECT ?cik ?ticker ?ex ?itemLabel WHERE { ?item wdt:P5531 ?cik; p:P414 ?st. ?st ps:P414 ?ex; pq:P249 ?ticker. VALUES ?ex { wd:Q13677 wd:Q82059 } FILTER NOT EXISTS { ?st pq:P582 ?end } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
    const j = await getJson('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' }, timeout: 60000, retries: 1 });
    for (const b of j.results.bindings) {
      const t = String(b.ticker.value || '').toUpperCase().trim(), cik = parseInt(b.cik.value, 10), ex = WD_EXCHANGES[b.ex.value.split('/').pop()];
      if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(t) || !(cik > 0) || !ex || have.has(t)) continue;
      have.add(t); rows.push([t, cik, String(b.itemLabel ? b.itemLabel.value : '').slice(0, 120), ex]); added++;
    }
    wd = `Wikidata: ${added} more`;
  } catch (e) { log('  wikidata failed', String(e.message).slice(0, 160)); }
  rows.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  await writeJson('sec-tickers.json', { updated: iso(), source: `SEC EDGAR ticker list (copy of ${base.copied}) and ${wd}`, rows }, rows.length);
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
      if (!isDay(date)) continue;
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
  const rows = j.map((a) => ({ date: String(a.auctionDate).slice(0, 10), issue: String(a.issueDate).slice(0, 10), type: String(a.securityType || '').slice(0, 40), term: String(a.securityTerm || '').slice(0, 40), cusip: String(a.cusip || '').slice(0, 12), amount: num(a.offeringAmount) })).filter((a) => isDay(a.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
  await writeJson('auctions-upcoming.json', { updated: iso(), source: 'TreasuryDirect', rows }, rows.length);
  return rows;
}

// ---------- press releases ----------
const FEEDS = [
  ['Federal Reserve', 'https://www.federalreserve.gov/feeds/press_all.xml'], ['ECB', 'https://www.ecb.europa.eu/rss/press.html'], ['Bank of England', 'https://www.bankofengland.co.uk/rss/news'],
  ['Reserve Bank of India', 'https://www.rbi.org.in/pressreleases_rss.xml'], ['Bank of Japan', 'https://www.boj.or.jp/en/rss/whatsnew.xml'], ['SEC', 'https://www.sec.gov/news/pressreleases.rss'],
  ['CFTC', 'https://www.cftc.gov/RSS/RSSGP/rssgp.xml'], ['BIS', 'https://www.bis.org/doclist/all_pressrels.rss'],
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
  // BLS refuses GitHub-hosted runners, so its published schedule comes from pipeline/static.
  await tryAdd('BLS (published schedule)', async () => (await readStatic('bls-schedule.json')).rows.map(([date, time, title]) => ({ date, time: time ? time + ' ET' : '', cc: 'US', title, src: 'BLS', url: 'https://www.bls.gov/schedule/' })));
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

// ---------- US macro: BLS API v1 (no key) and FRED graph CSV (no key) ----------
// [id, transform, label, unit, source]. BLS series come from the BLS public API; the rest from FRED.
const BLS = [
  ['CUSR0000SA0', 'yoy', 'CPI inflation, year over year', '%', 'BLS'], ['CUSR0000SA0L1E', 'yoy', 'Core CPI, year over year', '%', 'BLS'],
  ['LNS14000000', 'lvl', 'Unemployment rate', '%', 'BLS'], ['CES0000000001', 'diff', 'Payrolls, monthly change', 'thousand jobs', 'BLS'],
  ['CES0500000003', 'yoy', 'Average hourly earnings, year over year', '%', 'BLS'],
];
const FRED = [
  ['PCEPILFE', 'yoy', 'Core PCE prices, year over year', '%', 'BEA via FRED'], ['ICSA', 'k', 'Initial jobless claims (weekly)', 'thousand', 'US Dept. of Labor via FRED'],
  ['GDPC1', 'qoq', 'Real GDP growth, annualized', '%', 'BEA via FRED'], ['INDPRO', 'yoy', 'Industrial production, year over year', '%', 'Federal Reserve via FRED'],
  ['RSAFS', 'yoy', 'Retail sales, year over year', '%', 'Census via FRED'], ['HOUST', 'lvl', 'Housing starts', 'thousand, annual rate', 'Census via FRED'],
  ['FEDFUNDS', 'lvl', 'Fed funds rate (monthly average)', '%', 'Federal Reserve via FRED'], ['T10Y2Y', 'lvl', '10-year minus 2-year Treasury spread', '%', 'Federal Reserve via FRED'],
  ['T10YIE', 'lvl', '10-year breakeven inflation', '%', 'Federal Reserve via FRED'], ['WALCL', 'bn', 'Fed balance sheet', '$ billion', 'Federal Reserve via FRED'],
  ['M2SL', 'yoy', 'M2 money supply, year over year', '%', 'Federal Reserve via FRED'],
];
function transform(id, tr, obs) {
  obs = obs.filter(([d]) => isDay(d));
  // Compare with the observation dated exactly one period earlier; skip a point when that one is missing
  // (BLS published no October 2025 CPI, for example), so a gap never turns into a 13-month change.
  const byDate = new Map(obs), shift = (d, months, days) => { const t = new Date(d + 'T00:00:00Z'); if (months) t.setUTCMonth(t.getUTCMonth() - months); if (days) t.setUTCDate(t.getUTCDate() - days); return t.toISOString().slice(0, 10); };
  const back = (d, n) => (id === 'ICSA' || id === 'WALCL' ? shift(d, 0, 7 * n) : shift(d, id === 'GDPC1' ? 3 * n : n, 0));
  const per = id === 'GDPC1' ? 4 : id === 'ICSA' || id === 'WALCL' ? 52 : 12;
  const vs = (n, f) => obs.map(([d, v]) => { const p = byDate.get(back(d, n)); return p != null && p !== 0 ? [d, f(v, p)] : null; }).filter(Boolean);
  if (tr === 'yoy') obs = vs(per, (v, p) => +((v / p - 1) * 100).toFixed(2));
  else if (tr === 'diff') obs = vs(1, (v, p) => +(v - p).toFixed(1));
  else if (tr === 'qoq') obs = vs(1, (v, p) => +((Math.pow(v / p, 4) - 1) * 100).toFixed(2));
  else if (tr === 'k' || tr === 'bn') obs = obs.map(([d, v]) => [d, +(v / 1000).toFixed(1)]);
  if (id === 'T10Y2Y' || id === 'T10YIE') { const byMonth = new Map(); for (const [d, v] of obs) byMonth.set(d.slice(0, 7), [d.slice(0, 7) + '-01', v]); obs = [...byMonth.values()]; }
  return obs.slice(-130);
}
async function blsSeries() {
  const y = now.getUTCFullYear();
  const j = await getJson('https://api.bls.gov/publicAPI/v1/timeseries/data/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seriesid: BLS.map((b) => b[0]), startyear: String(y - 9), endyear: String(y) }) });
  if (j.status !== 'REQUEST_SUCCEEDED') throw new Error('BLS API: ' + String(j.message || j.status).slice(0, 120));
  const byId = new Map((j.Results.series || []).map((s) => [s.seriesID, s.data || []]));
  return BLS.map(([id, tr, label, unit, src]) => {
    const obs = (byId.get(id) || []).filter((d) => /^M(0[1-9]|1[0-2])$/.test(d.period) && num(d.value) != null).map((d) => [`${d.year}-${d.period.slice(1)}-01`, num(d.value)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return obs.length ? { id: tr === 'yoy' ? id + '_PC1' : id, label, unit, src, obs: transform(id, tr, obs) } : null;
  }).filter(Boolean);
}
async function usMacro() {
  const old = await readOld('us-macro.json'), oldById = new Map(((old && old.series) || []).map((s) => [s.id, s]));
  const keyOf = ([id, tr]) => (tr === 'yoy' ? id + '_PC1' : id);
  let bls = [];
  const blsFresh = old && old.blsAt && Date.now() - Date.parse(old.blsAt) < 11 * 3600000;
  if (blsFresh) bls = BLS.map((d) => oldById.get(keyOf(d))).filter((x) => x && !x.stale);
  else { try { bls = await blsSeries(); } catch (e) { log('  BLS API failed', String(e.message).slice(0, 160)); } }
  const blsAt = blsFresh ? old.blsAt : bls.length ? iso() : (old && old.blsAt) || null;
  // FRED often refuses GitHub-hosted runners: stop at the first refusal and keep the last good values.
  const since = `${now.getUTCFullYear() - 11}-01-01`, fred = [];
  let refused = false;
  for (const [id, tr, label, unit, src] of FRED) {
    if (refused) break;
    try {
      const csv = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${since}`, { retries: 0, timeout: 20000 });
      const obs = csv.trim().split(/\r?\n/).slice(1).map((l) => l.split(',')).map(([d, v]) => [d, num(v)]).filter((x) => x[1] != null);
      if (obs.length) fred.push({ id: keyOf([id, tr]), label, unit, src, obs: transform(id, tr, obs) });
    } catch (e) { if (/HTTP 403/.test(e.message)) refused = true; log('  FRED', id, String(e.message).slice(-60)); }
  }
  const fresh = new Map(bls.concat(fred).map((s) => [s.id, s]));
  const series = BLS.concat(FRED).map((d) => fresh.get(keyOf(d)) || (oldById.get(keyOf(d)) ? { ...oldById.get(keyOf(d)), stale: true } : null)).filter(Boolean);
  if (!fresh.size) throw new Error('neither BLS nor FRED answered' + (series.length ? ' (kept the last good file)' : ''));
  const stale = series.filter((s) => s.stale).length;
  await writeJson('us-macro.json', { updated: iso(), blsAt, source: 'BLS public API and FRED (Federal Reserve Bank of St. Louis); public-domain government series', series }, series.length);
  await writeCsv('us-macro', ['series', 'label', 'date', 'value', 'unit', 'source'], series.flatMap((s) => s.obs.map(([d, v]) => [s.id, s.label, d, v, s.unit, s.src])));
  if (refused || fresh.size < BLS.length + FRED.length) throw new Error(`${fresh.size} of ${BLS.length + FRED.length} series refreshed${stale ? `, ${stale} kept from the last run` : ''}; retrying next run`);
}

// ---------- run what is due ----------
const JOBS = [
  ['press', 'press.json', 30, press], ['treasury', 'treasury-curve.json', 120, treasury], ['auctions', 'auctions-upcoming.json', 360, auctions],
  ['tickers', 'sec-tickers.json', 1440, tickers], ['calendar', 'calendar.json', 720, calendar], ['usmacro', 'us-macro.json', 720, usMacro],
  ['imf', 'imf-weo.json', 10080, imf],
];
await mkdir(DIR, { recursive: true });
manifest = (await readOld('manifest.json')) || manifest;
// Forget datasets this job no longer makes.
for (const k of Object.keys(manifest.files)) if (!JOBS.some((j) => j[1] === k)) delete manifest.files[k];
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
