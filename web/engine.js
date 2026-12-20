/*
 * Terminal Zero, built by @RitOnchain (https://x.com/RitOnchain).
 *
 * The browser engine: a line-for-line JavaScript port of the Rattle crates in crates/
 * (analytics, time, portfolio, alerts, commands, screener). The hosted page runs it in
 * your tab; the native binary answers the same calls from Rattle. Both are held to the
 * same numbers by tests/src/lib.rt and web/engine.test.mjs.
 */
(function (root) {
  'use strict';

  const SCALE = 1000000;
  const big = BigInt;
  const toMicro = (v) => Math.round(v * SCALE);
  const fromMicro = (m) => Number(m) / SCALE;

  // ---------- indicators (same as OpenTick) ----------
  const P = (t, v) => ({ t, v });
  function sma(c, p) {
    const n = c.length, out = [];
    if (p <= 0 || n < p) return out;
    let s = 0, i = 0;
    for (; i < p; i++) s += c[i].c;
    out.push(P(c[p - 1].t, s / p));
    for (; i < n; i++) { s += c[i].c - c[i - p].c; out.push(P(c[i].t, s / p)); }
    return out;
  }
  function ema(c, p) {
    const n = c.length, out = [];
    if (p <= 0 || n < p) return out;
    let s = 0, i = 0;
    for (; i < p; i++) s += c[i].c;
    const k = 2 / (p + 1);
    let prev = s / p;
    out.push(P(c[p - 1].t, prev));
    for (; i < n; i++) { prev = (c[i].c - prev) * k + prev; out.push(P(c[i].t, prev)); }
    return out;
  }
  const rsiValue = (g, l) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  function rsi(c, p) {
    const n = c.length, out = [];
    if (p <= 0 || n <= p) return out;
    let gs = 0, ls = 0, i = 1;
    for (; i <= p; i++) { const d = c[i].c - c[i - 1].c; if (d > 0) gs += d; else ls -= d; }
    let ag = gs / p, al = ls / p;
    out.push(P(c[p].t, rsiValue(ag, al)));
    for (; i < n; i++) {
      const d = c[i].c - c[i - 1].c;
      ag = (ag * (p - 1) + (d > 0 ? d : 0)) / p;
      al = (al * (p - 1) + (d < 0 ? -d : 0)) / p;
      out.push(P(c[i].t, rsiValue(ag, al)));
    }
    return out;
  }
  function macd(c, f, s, sig) {
    const res = { macd: [], signal: [], hist: [] };
    if (f <= 0 || s <= f || sig <= 0) return res;
    const fast = ema(c, f), slow = ema(c, s), off = s - f;
    for (let i = 0; i < slow.length && i + off < fast.length; i++) res.macd.push(P(slow[i].t, fast[i + off].v - slow[i].v));
    const m = res.macd;
    if (m.length >= sig) {
      let sum = 0, j = 0;
      for (; j < sig; j++) sum += m[j].v;
      const k = 2 / (sig + 1);
      let prev = sum / sig;
      res.signal.push(P(m[sig - 1].t, prev)); res.hist.push(P(m[sig - 1].t, m[sig - 1].v - prev));
      for (; j < m.length; j++) { prev = (m[j].v - prev) * k + prev; res.signal.push(P(m[j].t, prev)); res.hist.push(P(m[j].t, m[j].v - prev)); }
    }
    return res;
  }
  function bollinger(c, p, k) {
    const n = c.length, r = { upper: [], middle: [], lower: [] };
    if (p <= 0 || n < p) return r;
    for (let i = p - 1; i < n; i++) {
      let s = 0;
      for (let j = 0; j < p; j++) s += c[i - j].c;
      const mean = s / p;
      let vs = 0;
      for (let j = 0; j < p; j++) { const d = c[i - j].c - mean; vs += d * d; }
      const sd = Math.sqrt(vs / p), t = c[i].t;
      r.middle.push(P(t, mean)); r.upper.push(P(t, mean + k * sd)); r.lower.push(P(t, mean - k * sd));
    }
    return r;
  }

  // ---------- analytics (crates/analytics) ----------
  // Sorts a copy ascending (insertion sort, as in the Rattle crate: inputs are a few
  // thousand values at most).
  function sorted(xs) {
    const a = xs.slice();
    for (let i = 1; i < a.length; i++) { const x = a[i]; let j = i - 1; while (j >= 0 && a[j] > x) { a[j + 1] = a[j]; j--; } a[j + 1] = x; }
    return a;
  }
  // Linear-interpolated quantile of sorted values, q in [0, 1].
  function quantile(s, q) {
    const n = s.length;
    if (n === 0) return NaN;
    const pos = q * (n - 1), lo = Math.floor(pos), frac = pos - lo;
    return lo + 1 < n ? s[lo] + (s[lo + 1] - s[lo]) * frac : s[lo];
  }
  // Simple returns of consecutive points of a [[t, v]] series.
  function returns(series) {
    const out = [];
    for (let i = 1; i < series.length; i++) { const a = series[i - 1][1], b = series[i][1]; if (a > 0 && b > 0) out.push(b / a - 1); }
    return out;
  }
  // Summary statistics of a price series: ppy is periods per year (252 for stocks, 365 for crypto).
  function stats(series, ppy) {
    const r = returns(series), n = r.length;
    const out = { points: series.length, returns: n, mean: NaN, stdev: NaN, annVol: NaN, annReturn: NaN, totalReturn: NaN, sharpe: NaN, maxDrawdown: NaN, var95: NaN, cvar95: NaN, best: NaN, worst: NaN };
    if (n < 2) return out;
    let s = 0; for (const x of r) s += x;
    const mean = s / n;
    let v = 0; for (const x of r) v += (x - mean) * (x - mean);
    const sd = Math.sqrt(v / (n - 1));
    const first = series[0][1], last = series[series.length - 1][1];
    let peak = series[0][1], mdd = 0;
    for (const [, p] of series) { if (p > peak) peak = p; const dd = peak > 0 ? p / peak - 1 : 0; if (dd < mdd) mdd = dd; }
    const so = sorted(r), q = quantile(so, 0.05);
    let tail = 0, tn = 0; for (const x of so) { if (x <= q) { tail += x; tn++; } }
    out.mean = mean; out.stdev = sd; out.annVol = sd * Math.sqrt(ppy);
    out.totalReturn = first > 0 ? last / first - 1 : NaN;
    out.annReturn = first > 0 && last > 0 ? Math.pow(last / first, ppy / n) - 1 : NaN;
    out.sharpe = sd > 0 ? (mean / sd) * Math.sqrt(ppy) : NaN;
    out.maxDrawdown = mdd; out.var95 = -q; out.cvar95 = tn > 0 ? -(tail / tn) : NaN;
    out.best = so[n - 1]; out.worst = so[0];
    return out;
  }
  // Keeps the days both series have, by UTC day, in order.
  function align(a, b) {
    const m = new Map();
    for (const [t, v] of b) m.set(Math.floor(t / 86400), v);
    const xa = [], xb = [];
    for (const [t, v] of a) { const d = Math.floor(t / 86400); if (m.has(d)) { xa.push([d * 86400, v]); xb.push([d * 86400, m.get(d)]); } }
    return [xa, xb];
  }
  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return NaN;
    let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
  }
  // Beta and correlation of an asset's returns against a benchmark's, on common days.
  function beta(asset, bench) {
    const [a, b] = align(asset, bench), ra = returns(a), rb = returns(b), n = Math.min(ra.length, rb.length);
    if (n < 3) return { beta: NaN, corr: NaN, n };
    let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += ra[i]; mb += rb[i]; }
    ma /= n; mb /= n;
    let cov = 0, vb = 0; for (let i = 0; i < n; i++) { cov += (ra[i] - ma) * (rb[i] - mb); vb += (rb[i] - mb) * (rb[i] - mb); }
    return { beta: vb > 0 ? cov / vb : NaN, corr: pearson(ra, rb), n };
  }
  function corrMatrix(list) {
    const k = list.length, m = [];
    for (let i = 0; i < k; i++) {
      m.push([]);
      for (let j = 0; j < k; j++) {
        if (i === j) { m[i].push(1); continue; }
        const [a, b] = align(list[i], list[j]);
        m[i].push(pearson(returns(a), returns(b)));
      }
    }
    return m;
  }
  // Rebases series to 100 at their first common day, for return comparisons.
  function rebase(series) { const f = series.length ? series[0][1] : 0; return series.map(([t, v]) => [t, f > 0 ? (v / f) * 100 : NaN]); }

  // Normal distribution: erfc by the Chebyshev fit from Numerical Recipes (error < 1.2e-7).
  function erfc(x) {
    const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  const normCdf = (x) => 0.5 * erfc(-x / Math.SQRT2);
  const normPdf = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  // Black-Scholes price and Greeks. t in years, r and v as decimals. Vega and rho are per
  // 1 percentage point, theta per calendar day.
  function blackScholes(s, k, t, r, v, call) {
    const bad = { price: NaN, delta: NaN, gamma: NaN, vega: NaN, theta: NaN, rho: NaN };
    if (!(s > 0 && k > 0 && t > 0 && v > 0)) return bad;
    const st = Math.sqrt(t), d1 = (Math.log(s / k) + (r + 0.5 * v * v) * t) / (v * st), d2 = d1 - v * st;
    const df = Math.exp(-r * t), pdf = normPdf(d1);
    const price = call ? s * normCdf(d1) - k * df * normCdf(d2) : k * df * normCdf(-d2) - s * normCdf(-d1);
    const theta = call ? (-(s * pdf * v) / (2 * st) - r * k * df * normCdf(d2)) / 365 : (-(s * pdf * v) / (2 * st) + r * k * df * normCdf(-d2)) / 365;
    return {
      price, delta: call ? normCdf(d1) : normCdf(d1) - 1, gamma: pdf / (s * v * st), vega: (s * pdf * st) / 100, theta,
      rho: call ? (k * t * df * normCdf(d2)) / 100 : (-k * t * df * normCdf(-d2)) / 100,
    };
  }
  // Implied volatility by bisection between 0.01% and 500%; NaN when the price is outside
  // what any volatility could give.
  function impliedVol(price, s, k, t, r, call) {
    if (!(price > 0 && s > 0 && k > 0 && t > 0)) return NaN;
    let lo = 0.0001, hi = 5;
    const plo = blackScholes(s, k, t, r, lo, call).price, phi = blackScholes(s, k, t, r, hi, call).price;
    if (price < plo || price > phi) return NaN;
    for (let i = 0; i < 100; i++) { const mid = 0.5 * (lo + hi); if (blackScholes(s, k, t, r, mid, call).price < price) lo = mid; else hi = mid; }
    return 0.5 * (lo + hi);
  }
  // Monotone cubic (Fritsch-Carlson) interpolation of a yield curve; xs ascending.
  function curveAt(xs, ys, at) {
    const n = xs.length;
    if (n === 0) return at.map(() => NaN);
    if (n === 1) return at.map(() => ys[0]);
    const d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
      if (h > 9) { const tau = 3 / Math.sqrt(h); m[i] = tau * a * d[i]; m[i + 1] = tau * b * d[i]; }
    }
    return at.map((x) => {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[n - 1]) return ys[n - 1];
      let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
      const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
    });
  }
  // Price of one unit of `a` in `b`, from rates quoted as units per USD.
  const crossRate = (perUsd, a, b) => (a === b ? 1 : perUsd[a] > 0 && perUsd[b] > 0 ? perUsd[b] / perUsd[a] : NaN);
  // Heating and cooling degree days from a daily mean temperature in °F (base 65 °F).
  const degreeDays = (tf) => ({ hdd: Math.max(0, 65 - tf), cdd: Math.max(0, tf - 65) });

  // ---------- time and market hours (crates/time) ----------
  function daysFromCivil(y, m, d) {
    y -= m <= 2 ? 1 : 0;
    const era = Math.floor(y / 400), yoe = y - era * 400;
    const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
    const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function civilFromDays(z) {
    z += 719468;
    const era = Math.floor(z / 146097), doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
    const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp + (mp < 10 ? 3 : -9);
    return [era * 400 + yoe + (m <= 2 ? 1 : 0), m, d];
  }
  const weekday = (days) => (((days + 4) % 7) + 7) % 7; // 0 = Sunday
  // Day number of the n-th (1-based) given weekday of a month; n = -1 means the last one.
  function nthWeekday(y, m, wd, n) {
    if (n > 0) { const first = daysFromCivil(y, m, 1); return first + ((wd - weekday(first) + 7) % 7) + (n - 1) * 7; }
    const last = daysFromCivil(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1;
    return last - ((weekday(last) - wd + 7) % 7);
  }
  // Whether daylight saving is on at utc seconds, for a rule and standard offset in minutes.
  function dstOn(rule, std, utc) {
    const y = civilFromDays(Math.floor(utc / 86400))[0];
    if (rule === 'US') {
      const s = nthWeekday(y, 3, 0, 2) * 86400 + 7200 - std * 60, e = nthWeekday(y, 11, 0, 1) * 86400 + 7200 - (std + 60) * 60;
      return utc >= s && utc < e;
    }
    if (rule === 'EU') { const s = nthWeekday(y, 3, 0, -1) * 86400 + 3600, e = nthWeekday(y, 10, 0, -1) * 86400 + 3600; return utc >= s && utc < e; }
    if (rule === 'AU') {
      const e = nthWeekday(y, 4, 0, 1) * 86400 + 10800 - (std + 60) * 60, s = nthWeekday(y, 10, 0, 1) * 86400 + 7200 - std * 60;
      return utc < e || utc >= s;
    }
    if (rule === 'NZ') {
      const e = nthWeekday(y, 4, 0, 1) * 86400 + 10800 - (std + 60) * 60, s = nthWeekday(y, 9, 0, -1) * 86400 + 7200 - std * 60;
      return utc < e || utc >= s;
    }
    return false;
  }
  const offsetMinutes = (ex, utc) => ex.std + (dstOn(ex.rule, ex.std, utc) ? 60 : 0);
  // id, name, city, country, DST rule, standard UTC offset (minutes), open, close, lunch
  // start, lunch end (minutes after local midnight; 0 = no lunch), weekend (two weekdays).
  const EX = [
    ['NYSE', 'New York Stock Exchange', 'New York', 'US', 'US', -300, 570, 960, 0, 0, 6, 0],
    ['NASDAQ', 'Nasdaq', 'New York', 'US', 'US', -300, 570, 960, 0, 0, 6, 0],
    ['TSX', 'Toronto Stock Exchange', 'Toronto', 'CA', 'US', -300, 570, 960, 0, 0, 6, 0],
    ['BMV', 'Bolsa Mexicana de Valores', 'Mexico City', 'MX', 'NONE', -360, 510, 900, 0, 0, 6, 0],
    ['B3', 'B3', 'São Paulo', 'BR', 'NONE', -180, 600, 1020, 0, 0, 6, 0],
    ['BYMA', 'Bolsas y Mercados Argentinos', 'Buenos Aires', 'AR', 'NONE', -180, 660, 1020, 0, 0, 6, 0],
    ['LSE', 'London Stock Exchange', 'London', 'GB', 'EU', 0, 480, 990, 0, 0, 6, 0],
    ['EPA', 'Euronext Paris', 'Paris', 'FR', 'EU', 60, 540, 1050, 0, 0, 6, 0],
    ['AMS', 'Euronext Amsterdam', 'Amsterdam', 'NL', 'EU', 60, 540, 1050, 0, 0, 6, 0],
    ['XETRA', 'Xetra (Deutsche Börse)', 'Frankfurt', 'DE', 'EU', 60, 540, 1050, 0, 0, 6, 0],
    ['SIX', 'SIX Swiss Exchange', 'Zurich', 'CH', 'EU', 60, 540, 1040, 0, 0, 6, 0],
    ['MIL', 'Borsa Italiana', 'Milan', 'IT', 'EU', 60, 540, 1050, 0, 0, 6, 0],
    ['BME', 'Bolsa de Madrid', 'Madrid', 'ES', 'EU', 60, 540, 1050, 0, 0, 6, 0],
    ['STO', 'Nasdaq Stockholm', 'Stockholm', 'SE', 'EU', 60, 540, 1050, 0, 0, 6, 0],
    ['OSL', 'Oslo Børs', 'Oslo', 'NO', 'EU', 60, 540, 980, 0, 0, 6, 0],
    ['CPH', 'Nasdaq Copenhagen', 'Copenhagen', 'DK', 'EU', 60, 540, 1020, 0, 0, 6, 0],
    ['HEL', 'Nasdaq Helsinki', 'Helsinki', 'FI', 'EU', 120, 600, 1110, 0, 0, 6, 0],
    ['WSE', 'Warsaw Stock Exchange', 'Warsaw', 'PL', 'EU', 60, 540, 1020, 0, 0, 6, 0],
    ['BIST', 'Borsa Istanbul', 'Istanbul', 'TR', 'NONE', 180, 600, 1080, 0, 0, 6, 0],
    ['JSE', 'Johannesburg Stock Exchange', 'Johannesburg', 'ZA', 'NONE', 120, 540, 1020, 0, 0, 6, 0],
    ['TADAWUL', 'Saudi Exchange', 'Riyadh', 'SA', 'NONE', 180, 600, 900, 0, 0, 5, 6],
    ['ADX', 'Abu Dhabi Securities Exchange', 'Abu Dhabi', 'AE', 'NONE', 240, 600, 900, 0, 0, 6, 0],
    ['NSE', 'National Stock Exchange of India', 'Mumbai', 'IN', 'NONE', 330, 555, 930, 0, 0, 6, 0],
    ['BSE', 'BSE (Bombay Stock Exchange)', 'Mumbai', 'IN', 'NONE', 330, 555, 930, 0, 0, 6, 0],
    ['TSE', 'Tokyo Stock Exchange', 'Tokyo', 'JP', 'NONE', 540, 540, 930, 690, 750, 6, 0],
    ['KRX', 'Korea Exchange', 'Seoul', 'KR', 'NONE', 540, 540, 930, 0, 0, 6, 0],
    ['SSE', 'Shanghai Stock Exchange', 'Shanghai', 'CN', 'NONE', 480, 570, 900, 690, 780, 6, 0],
    ['SZSE', 'Shenzhen Stock Exchange', 'Shenzhen', 'CN', 'NONE', 480, 570, 900, 690, 780, 6, 0],
    ['HKEX', 'Hong Kong Exchanges', 'Hong Kong', 'HK', 'NONE', 480, 570, 960, 720, 780, 6, 0],
    ['TWSE', 'Taiwan Stock Exchange', 'Taipei', 'TW', 'NONE', 480, 540, 810, 0, 0, 6, 0],
    ['SGX', 'Singapore Exchange', 'Singapore', 'SG', 'NONE', 480, 540, 1020, 720, 780, 6, 0],
    ['BURSA', 'Bursa Malaysia', 'Kuala Lumpur', 'MY', 'NONE', 480, 540, 1020, 750, 870, 6, 0],
    ['SET', 'Stock Exchange of Thailand', 'Bangkok', 'TH', 'NONE', 420, 600, 990, 750, 870, 6, 0],
    ['IDX', 'Indonesia Stock Exchange', 'Jakarta', 'ID', 'NONE', 420, 540, 950, 720, 810, 6, 0],
    ['PSE', 'Philippine Stock Exchange', 'Manila', 'PH', 'NONE', 480, 570, 900, 720, 780, 6, 0],
    ['HOSE', 'Ho Chi Minh Stock Exchange', 'Ho Chi Minh City', 'VN', 'NONE', 420, 540, 900, 690, 780, 6, 0],
    ['ASX', 'Australian Securities Exchange', 'Sydney', 'AU', 'AU', 600, 600, 960, 0, 0, 6, 0],
    ['NZX', 'New Zealand Exchange', 'Wellington', 'NZ', 'NZ', 720, 600, 1005, 0, 0, 6, 0],
  ].map(([id, name, city, cc, rule, std, open, close, l1, l2, w1, w2]) => ({ id, name, city, cc, rule, std, open, close, l1, l2, w1, w2 }));
  const dateKey = (days) => { const [y, m, d] = civilFromDays(days); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
  // Is the exchange trading on local day `days` (not a weekend or listed holiday)?
  const tradingDay = (ex, days, hol) => { const wd = weekday(days); return wd !== ex.w1 && wd !== ex.w2 && !(hol && hol.has(dateKey(days))); };
  // Session state at utc seconds. hol: Set of local 'YYYY-MM-DD' holidays (may be empty).
  function session(ex, utc, hol) {
    const local = utc + offsetMinutes(ex, utc) * 60, days = Math.floor(local / 86400), min = Math.floor((local - days * 86400) / 60);
    const hhmm = `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    const wd = weekday(days), isWeekend = wd === ex.w1 || wd === ex.w2, isHoliday = !isWeekend && !!(hol && hol.has(dateKey(days)));
    let state = 'closed', untilChange = 0;
    if (!isWeekend && !isHoliday && min >= ex.open && min < ex.close) {
      if (ex.l1 > 0 && min >= ex.l1 && min < ex.l2) { state = 'lunch'; untilChange = ex.l2 - min; }
      else { state = 'open'; untilChange = (ex.l1 > 0 && min < ex.l1 ? ex.l1 : ex.close) - min; }
    } else {
      // minutes until the next open
      let d = days, wait = 0;
      if (!isWeekend && !isHoliday && min < ex.open) wait = ex.open - min;
      else {
        wait = 1440 - min; d = days + 1;
        let guard = 0;
        while (!tradingDay(ex, d, hol) && guard < 15) { wait += 1440; d++; guard++; }
        wait += ex.open;
      }
      untilChange = wait;
    }
    return { id: ex.id, state: isWeekend && state === 'closed' ? 'weekend' : isHoliday ? 'holiday' : state, local: hhmm, offset: offsetMinutes(ex, utc), minutes: untilChange };
  }

  // ---------- portfolio (crates/portfolio) ----------
  // Transactions in time order: { sym, side: 'BUY' | 'SELL', qty, price }. Average-cost
  // accounting in micro-units with BigInt products, like the Rattle crate's i128.
  function portfolio(txns, prices) {
    const pos = new Map(); let realized = 0n;
    for (const tx of txns) {
      const q = big(toMicro(tx.qty)), p = big(toMicro(tx.price));
      if (q <= 0n || p <= 0n) throw new Error('Quantity and price must be positive');
      const cur = pos.get(tx.sym) || { qty: 0n, cost: 0n };
      if (tx.side === 'BUY') { cur.qty += q; cur.cost += (q * p) / big(SCALE); }
      else if (tx.side === 'SELL') {
        if (q > cur.qty) throw new Error(`Cannot sell more ${tx.sym} than you hold`);
        const costOut = cur.qty > 0n ? (cur.cost * q) / cur.qty : 0n;
        realized += (q * p) / big(SCALE) - costOut; cur.qty -= q; cur.cost -= costOut;
      } else throw new Error('Side must be BUY or SELL');
      pos.set(tx.sym, cur);
    }
    const rows = []; let value = 0n, cost = 0n;
    for (const [sym, c] of pos) {
      if (c.qty === 0n) continue;
      const px = prices[sym] > 0 ? big(toMicro(prices[sym])) : 0n, v = (c.qty * px) / big(SCALE);
      value += v; cost += c.cost;
      rows.push({ sym, qty: fromMicro(c.qty), avg: fromMicro(c.qty > 0n ? (c.cost * big(SCALE)) / c.qty : 0n), cost: fromMicro(c.cost), price: fromMicro(px), value: fromMicro(v), pnl: fromMicro(v - c.cost), priced: px > 0n });
    }
    for (const r of rows) { r.weight = value > 0n ? r.value / fromMicro(value) : 0; r.pnlPct = r.cost > 0 ? r.pnl / r.cost : 0; }
    rows.sort((a, b) => b.value - a.value);
    return { rows, value: fromMicro(value), cost: fromMicro(cost), pnl: fromMicro(value - cost), realized: fromMicro(realized), pnlPct: cost > 0n ? fromMicro(value - cost) / fromMicro(cost) : 0 };
  }

  // ---------- alerts (crates/alerts) ----------
  // Rule kinds: above / below (price crosses the level), up / down (percent move from the
  // price when the rule was set, in `base`), funding (absolute funding rate per hour, in %).
  function alertFires(rule, prev, last, funding) {
    if (!rule.armed || !(last > 0)) return false;
    switch (rule.kind) {
      case 'above': return prev > 0 && prev < rule.value && last >= rule.value;
      case 'below': return prev > 0 && prev > rule.value && last <= rule.value;
      case 'up': return rule.base > 0 && (last / rule.base - 1) * 100 >= rule.value;
      case 'down': return rule.base > 0 && (1 - last / rule.base) * 100 >= rule.value;
      case 'funding': return Number.isFinite(funding) && Math.abs(funding) * 100 >= rule.value;
      default: return false;
    }
  }

  // ---------- commands (crates/commands) ----------
  const FUNCTIONS = {
    WEI: 'World equity indices', MON: 'Watchlist monitor', GP: 'Price chart', HP: 'Historical prices', IMAP: 'Market heat map', MOST: 'Most active',
    FXC: 'Currencies', CMDTY: 'Commodities', BTMM: 'Money markets and policy rates', YCRV: 'Yield curves', WIRP: 'Fed and event odds',
    ECST: 'Economy by country', ECO: 'Economic calendar', DES: 'Company description', EQS: 'Market screener',
    CF: 'Company filings', SI: 'Short volume', ECDR: 'Pre-IPO markets',
    OMON: 'Crypto options', CRYPTO: 'Crypto overview', N: 'Top news', CN: 'Company news', COMP: 'Compare, beta and correlation',
    PORT: 'Portfolio', ALRT: 'Alerts', BBXL: 'Export and spreadsheet links', WETR: 'Weather and degree days', HOURS: 'Market hours and holidays',
    SRC: 'Data sources status', HELP: 'Help',
  };
  const ALIASES = { GIP: 'GP', TOP: 'N', NEWS: 'N', BETA: 'COMP', CORR: 'COMP', FX: 'FXC', CAL: 'ECO', OPT: 'OMON', W: 'MON', WATCH: 'MON', '?': 'HELP' };
  function parseCommand(input) {
    const toks = String(input || '').toUpperCase().replace(/<GO>/g, ' ').split(/\s+/).filter((t) => t && t !== 'GO');
    if (!toks.length) return null;
    const isSym = (t) => /^[A-Z0-9][A-Z0-9.:\-_/]{0,23}$/.test(t), fns = [], syms = [];
    for (const t of toks) {
      const f = Object.prototype.hasOwnProperty.call(FUNCTIONS, t) ? t : Object.prototype.hasOwnProperty.call(ALIASES, t) ? ALIASES[t] : null;
      if (f) fns.push([t, f]); else if (isSym(t)) syms.push(t);
    }
    let fn = null, sym = null;
    // Two command words and no other symbol: the first is a ticker, Bloomberg order (HP DES = Helmerich & Payne's description).
    if (fns.length >= 2 && !syms.length && isSym(fns[0][0])) { sym = fns[0][0]; fn = fns[fns.length - 1][1]; }
    else { fn = fns.length ? fns[0][1] : null; sym = syms.length ? syms[0] : null; }
    if (!fn) fn = sym ? 'GP' : null;
    return fn ? { fn, sym } : null;
  }

  // ---------- screener (crates/screener) ----------
  // Expressions like "pe < 25 and margin > 0.1 or (div > 0 and roe >= 0.15)".
  function lexScreen(s) {
    const out = []; let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '(' || c === ')') { out.push({ k: c }); i++; continue; }
      const two = s.slice(i, i + 2);
      if (['<=', '>=', '!=', '=='].includes(two)) { out.push({ k: 'op', v: two === '==' ? '=' : two }); i += 2; continue; }
      if ('<>='.includes(c)) { out.push({ k: 'op', v: c }); i++; continue; }
      const num = /^-?\d+(\.\d+)?(e-?\d+)?%?/i.exec(s.slice(i));
      if (num) { const t = num[0]; out.push({ k: 'num', v: t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t) }); i += t.length; continue; }
      const id = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i));
      if (id) { const w = id[0].toLowerCase(); out.push(w === 'and' || w === 'or' ? { k: w } : { k: 'id', v: w }); i += w.length; continue; }
      throw new Error(`Unexpected "${c}" in the filter`);
    }
    return out;
  }
  function compileScreen(src) {
    if (String(src || '').length > 2000) throw new Error('The filter is too long');
    const t = lexScreen(src); let p = 0;
    const peek = () => t[p], eat = (k) => { if (!t[p] || t[p].k !== k) throw new Error(`Expected ${k} in the filter`); return t[p++]; };
    function expr() { const terms = [term()]; while (peek() && peek().k === 'or') { p++; terms.push(term()); } return { or: terms }; }
    function term() { const xs = [atom()]; while (peek() && peek().k === 'and') { p++; xs.push(atom()); } return { and: xs }; }
    let depth = 0;
    function atom() {
      if (peek() && peek().k === '(') { if (++depth > 32) throw new Error('Too many brackets in the filter'); p++; const e = expr(); eat(')'); depth--; return e; }
      const f = eat('id').v, op = eat('op').v, n = eat('num').v;
      return { f, op, n };
    }
    if (!t.length) return { or: [] };
    const e = expr();
    if (p !== t.length) throw new Error('Unexpected text at the end of the filter');
    return e;
  }
  function screenMatch(node, row) {
    if (node.or) return node.or.length === 0 || node.or.some((x) => screenMatch(x, row));
    if (node.and) return node.and.every((x) => screenMatch(x, row));
    const v = row[node.f];
    if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    switch (node.op) { case '<': return v < node.n; case '<=': return v <= node.n; case '>': return v > node.n; case '>=': return v >= node.n; case '=': return v === node.n; case '!=': return v !== node.n; }
    return false;
  }
  const screen = (rows, src) => { const e = compileScreen(src || ''); return rows.filter((r) => screenMatch(e, r)); };

  // ---------- parsers for source formats ----------
  // SDMX-JSON (ECB, BIS v1, OECD): [{ key: { DIM: code }, label: { DIM: name }, obs: [[period, value]] }].
  function parseSdmx(j) {
    const rootObj = j.data || j, st = rootObj.structure || (rootObj.structures && rootObj.structures[0]);
    if (!st || !rootObj.dataSets) return [];
    const dims = st.dimensions.series, odim = st.dimensions.observation[0].values, out = [];
    for (const [k, s] of Object.entries(rootObj.dataSets[0].series || {})) {
      const key = {}, label = {};
      k.split(':').forEach((ix, i) => { const v = dims[i].values[+ix]; key[dims[i].id] = v ? v.id : ix; label[dims[i].id] = v ? v.name || v.id : ix; });
      const obs = Object.entries(s.observations || {}).map(([i, v]) => [odim[+i].id, v[0] == null ? NaN : +v[0]]).filter((x) => Number.isFinite(x[1]));
      obs.sort((a, b) => (a[0] < b[0] ? -1 : 1));
      out.push({ key, label, obs });
    }
    return out;
  }
  // CSV with quoted fields.
  function parseCsv(text, sep = ',') {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
      if (c === '"') q = true; else if (c === sep) { row.push(f); f = ''; }
      else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f.length || row.length) { row.push(f.replace(/\r$/, '')); rows.push(row); }
    return rows.filter((r) => r.length > 1 || r[0] !== '');
  }
  // Squarified treemap: items { w } in a rectangle; returns { x, y, w, h } per item, in order.
  function treemap(items, W, H) {
    const total = items.reduce((s, x) => s + Math.max(0, x.w), 0), out = new Array(items.length);
    if (!(total > 0)) return items.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
    const order = items.map((x, i) => i).sort((a, b) => items[b].w - items[a].w);
    let x = 0, y = 0, w = W, h = H, rest = order.slice();
    const scale = (W * H) / total;
    const worst = (row, side) => { const s = row.reduce((a, i) => a + items[i].w * scale, 0); let mx = 0; for (const i of row) { const a = items[i].w * scale, r = Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)); if (r > mx) mx = r; } return mx; };
    while (rest.length) {
      const side = Math.min(w, h); let row = [rest[0]], k = 1;
      while (k < rest.length && worst(row.concat(rest[k]), side) <= worst(row, side)) { row.push(rest[k]); k++; }
      const s = row.reduce((a, i) => a + items[i].w * scale, 0);
      if (w >= h) { const cw = s / h; let cy = y; for (const i of row) { const ch = (items[i].w * scale) / cw; out[i] = { x, y: cy, w: cw, h: ch }; cy += ch; } x += cw; w -= cw; }
      else { const ch = s / w; let cx = x; for (const i of row) { const cw = (items[i].w * scale) / ch; out[i] = { x: cx, y, w: cw, h: ch }; cx += cw; } y += ch; h -= ch; }
      rest = rest.slice(k);
    }
    return out;
  }

  const TZ = {
    SCALE, toMicro, fromMicro, sma, ema, rsi, macd, bollinger,
    sorted, quantile, returns, stats, align, pearson, beta, corrMatrix, rebase, erfc, normCdf, blackScholes, impliedVol, curveAt, crossRate, degreeDays,
    daysFromCivil, civilFromDays, weekday, nthWeekday, dstOn, offsetMinutes, EXCHANGES: EX, session, dateKey,
    portfolio, alertFires, FUNCTIONS, parseCommand, compileScreen, screen, parseSdmx, parseCsv, treemap,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = TZ;
  else root.TZ = TZ;
})(typeof window !== 'undefined' ? window : globalThis);
