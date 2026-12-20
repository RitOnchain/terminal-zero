// Tests for the browser engine: `node web/engine.test.mjs`.
// They mirror tests/src/lib.rt, so the JavaScript and Rattle engines are held to the same numbers.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const Z = createRequire(import.meta.url)('./engine.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok  ', name); };
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b}`);

test('normal distribution', () => {
  near(Z.normCdf(0), 0.5, 1e-7);
  near(Z.normCdf(1.96), 0.9750021, 2e-7);
  near(Z.normCdf(-1), 0.1586553, 2e-7);
});

test('black-scholes and implied volatility', () => {
  const c = Z.blackScholes(100, 100, 1, 0.05, 0.2, true), p = Z.blackScholes(100, 100, 1, 0.05, 0.2, false);
  near(c.price, 10.4506, 1e-3, 'call');
  near(p.price, 5.5735, 1e-3, 'put');
  near(c.delta, 0.6368, 1e-3, 'delta');
  near(c.gamma, 0.018762, 1e-5, 'gamma');
  near(c.price - p.price, 100 - 100 * Math.exp(-0.05), 1e-6, 'put-call parity');
  near(Z.impliedVol(c.price, 100, 100, 1, 0.05, true), 0.2, 1e-6, 'iv');
  assert.ok(Number.isNaN(Z.impliedVol(200, 100, 100, 1, 0.05, true)), 'impossible price');
});

test('statistics, beta and correlation', () => {
  const s = [[0, 100], [86400, 110], [172800, 99], [259200, 108.9]];
  const st = Z.stats(s, 252);
  assert.equal(st.returns, 3);
  near(st.totalReturn, 0.089, 1e-12);
  near(st.maxDrawdown, -0.1, 1e-12);
  near(st.mean, (0.1 - 0.1 + 0.1) / 3, 1e-12);
  near(st.var95, 0.1 - 0.2 * 0.1, 1e-12, 'var95 interpolates between -0.1 and 0.1');
  const a = [[0, 100], [86400, 102], [172800, 101], [259200, 105], [345600, 104]];
  const b = a.map(([t, v]) => [t, 50 + (v - 100) / 2 * 1]);
  const r = Z.beta(a, a);
  near(r.beta, 1, 1e-12); near(r.corr, 1, 1e-12);
  const m = Z.corrMatrix([a, b]);
  assert.equal(m[0][0], 1); near(m[0][1], m[1][0], 1e-12);
});

test('yield curve interpolation is monotone between knots', () => {
  const xs = [0.25, 1, 2, 5, 10, 30], ys = [4.3, 4.1, 3.9, 3.95, 4.2, 4.6];
  const at = Z.curveAt(xs, ys, [0.25, 3, 7, 20, 30, 40]);
  near(at[0], 4.3, 1e-12); near(at[4], 4.6, 1e-12); near(at[5], 4.6, 1e-12);
  assert.ok(at[1] >= 3.9 && at[1] <= 3.95, 'between 2y and 5y');
  assert.ok(at[2] >= 3.95 && at[2] <= 4.2, 'between 5y and 10y');
});

test('daylight saving rules and market sessions', () => {
  const t = (y, m, d, h, mi = 0) => Z.daysFromCivil(y, m, d) * 86400 + h * 3600 + mi * 60;
  const ny = Z.EXCHANGES.find((e) => e.id === 'NYSE'), lse = Z.EXCHANGES.find((e) => e.id === 'LSE'), asx = Z.EXCHANGES.find((e) => e.id === 'ASX');
  assert.equal(Z.dstOn('US', -300, t(2026, 3, 8, 6, 59)), false);
  assert.equal(Z.dstOn('US', -300, t(2026, 3, 8, 7, 0)), true);
  assert.equal(Z.dstOn('US', -300, t(2026, 11, 1, 6, 0)), false);
  assert.equal(Z.dstOn('EU', 0, t(2026, 3, 29, 1, 0)), true);
  assert.equal(Z.dstOn('EU', 0, t(2026, 10, 25, 1, 0)), false);
  assert.equal(Z.dstOn('AU', 600, t(2026, 4, 4, 15, 59)), true);
  assert.equal(Z.dstOn('AU', 600, t(2026, 4, 4, 16, 0)), false);
  assert.equal(Z.dstOn('AU', 600, t(2026, 10, 3, 16, 0)), true);
  assert.deepEqual(Z.civilFromDays(Z.daysFromCivil(2024, 2, 29)), [2024, 2, 29]);
  assert.equal(Z.weekday(Z.daysFromCivil(2026, 12, 21)), 1);
  const open = Z.session(ny, t(2026, 12, 21, 15, 0), new Set());
  assert.equal(open.state, 'open'); assert.equal(open.local, '10:00'); assert.equal(open.minutes, 360);
  assert.equal(Z.session(ny, t(2026, 12, 25, 15, 0), new Set(['2026-12-25'])).state, 'holiday');
  assert.equal(Z.session(ny, t(2026, 12, 19, 15, 0), new Set()).state, 'weekend');
  assert.equal(Z.session(lse, t(2026, 7, 1, 7, 30), new Set()).state, 'open');
  const tse = Z.EXCHANGES.find((e) => e.id === 'TSE');
  assert.equal(Z.session(tse, t(2026, 12, 21, 3, 0), new Set()).state, 'lunch');
  assert.equal(Z.session(asx, t(2026, 12, 21, 0, 0), new Set()).local, '11:00');
});

test('portfolio with average cost', () => {
  const p = Z.portfolio([
    { sym: 'NVDA', side: 'BUY', qty: 10, price: 100 },
    { sym: 'NVDA', side: 'BUY', qty: 10, price: 120 },
    { sym: 'NVDA', side: 'SELL', qty: 5, price: 130 },
    { sym: 'BTC', side: 'BUY', qty: 0.5, price: 40000 },
  ], { NVDA: 125, BTC: 50000 });
  near(p.realized, 100, 1e-9);
  const n = p.rows.find((r) => r.sym === 'NVDA');
  near(n.qty, 15, 1e-9); near(n.avg, 110, 1e-9); near(n.value, 1875, 1e-9); near(n.pnl, 225, 1e-9);
  near(p.value, 1875 + 25000, 1e-9);
  assert.throws(() => Z.portfolio([{ sym: 'X', side: 'SELL', qty: 1, price: 1 }], {}), /more X than you hold/);
});

test('alerts', () => {
  assert.equal(Z.alertFires({ kind: 'above', value: 100, armed: true }, 99, 101), true);
  assert.equal(Z.alertFires({ kind: 'above', value: 100, armed: true }, 101, 102), false);
  assert.equal(Z.alertFires({ kind: 'below', value: 100, armed: true }, 101, 100), true);
  assert.equal(Z.alertFires({ kind: 'up', value: 5, base: 100, armed: true }, 104, 105), true);
  assert.equal(Z.alertFires({ kind: 'down', value: 5, base: 100, armed: true }, 96, 96), false);
  assert.equal(Z.alertFires({ kind: 'funding', value: 0.01, armed: true }, 1, 1, -0.0002), true);
  assert.equal(Z.alertFires({ kind: 'above', value: 100, armed: false }, 99, 101), false);
});

test('commands', () => {
  assert.deepEqual(Z.parseCommand('nvda des'), { fn: 'DES', sym: 'NVDA' });
  assert.deepEqual(Z.parseCommand('DES NVDA <GO>'), { fn: 'DES', sym: 'NVDA' });
  assert.deepEqual(Z.parseCommand('eco'), { fn: 'ECO', sym: null });
  assert.deepEqual(Z.parseCommand('AAPL'), { fn: 'GP', sym: 'AAPL' });
  assert.deepEqual(Z.parseCommand('btc corr'), { fn: 'COMP', sym: 'BTC' });
  assert.deepEqual(Z.parseCommand('HP DES'), { fn: 'DES', sym: 'HP' });
  assert.deepEqual(Z.parseCommand('cf gp'), { fn: 'GP', sym: 'CF' });
  assert.deepEqual(Z.parseCommand('constructor'), { fn: 'GP', sym: 'CONSTRUCTOR' });
  assert.equal(Z.parseCommand('   '), null);
});

test('screener expressions', () => {
  const rows = [{ t: 'A', pe: 10, margin: 0.3 }, { t: 'B', pe: 40, margin: 0.05 }, { t: 'C', pe: 15, margin: 0.02 }, { t: 'D', margin: 0.5 }];
  assert.deepEqual(Z.screen(rows, 'pe < 20 and margin > 10%').map((r) => r.t), ['A']);
  assert.deepEqual(Z.screen(rows, 'pe >= 40 or (pe < 20 and margin < 0.05)').map((r) => r.t), ['B', 'C']);
  assert.equal(Z.screen(rows, '').length, 4);
  assert.throws(() => Z.screen(rows, 'pe <'), /Expected num/);
  assert.throws(() => Z.screen(rows, '('.repeat(40) + 'pe < 1' + ')'.repeat(40)), /Too many brackets/);
});

test('sdmx, csv and treemap', () => {
  const j = { data: { dataSets: [{ series: { '0:0': { observations: { 0: ['5.5', 0], 1: ['5.25', 0] } }, '0:1': { observations: { 1: [4, 0] } } } }],
    structure: { dimensions: { series: [{ id: 'FREQ', values: [{ id: 'D' }] }, { id: 'REF_AREA', values: [{ id: 'IN' }, { id: 'US' }] }], observation: [{ values: [{ id: '2026-12-14' }, { id: '2026-12-15' }] }] } } } };
  const s = Z.parseSdmx(j);
  assert.equal(s[0].key.REF_AREA, 'IN'); assert.deepEqual(s[0].obs, [['2026-12-14', 5.5], ['2026-12-15', 5.25]]);
  assert.deepEqual(Z.parseCsv('a,"b,c"\n1,"say ""hi"""\r\n'), [['a', 'b,c'], ['1', 'say "hi"']]);
  const r = Z.treemap([{ w: 6 }, { w: 3 }, { w: 1 }], 100, 50);
  const area = r.reduce((s2, x) => s2 + x.w * x.h, 0);
  near(area, 5000, 1e-6); near(r[0].w * r[0].h, 3000, 1e-6);
});

test('fx crosses and degree days', () => {
  const perUsd = { USD: 1, EUR: 0.92, INR: 92.5, JPY: 150 };
  near(Z.crossRate(perUsd, 'EUR', 'INR'), 92.5 / 0.92, 1e-12);
  near(Z.crossRate(perUsd, 'USD', 'JPY'), 150, 1e-12);
  assert.deepEqual(Z.degreeDays(40), { hdd: 25, cdd: 0 });
  assert.deepEqual(Z.degreeDays(80), { hdd: 0, cdd: 15 });
});

console.log(`\n${passed} tests passed`);
