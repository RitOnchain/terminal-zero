#!/usr/bin/env node
// UI development server: `node tools/dev-server.mjs [port]`.
// It serves the page straight from web/ (no rebuild needed) and answers the same HTTP API
// as the native Terminal Zero binary, using the browser engine in web/engine.js. Use it to
// work on the UI without building Rattle; the page shows "DEV SERVER · NATIVE API" because
// it speaks the native API, and /api/health says server: "dev".
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const Z = createRequire(import.meta.url)(path.join(root, 'web', 'engine.js'));
const port = Number(process.argv[2] || process.env.TZ_PORT || 8080);
const MAX_BODY = 2 * 1024 * 1024;
// The page is rebuilt only when one of its source files changes, then reused (and its gzip copy with it).
const SOURCES = ['web/terminal.src.html', 'web/engine.js', 'web/sources.js', 'web/ui-core.js', 'web/ui-panels.js', 'tools/pfp.css'].map((f) => path.join(root, f));
let cached = { key: '', html: '' };
const page = () => {
  const key = SOURCES.map((f) => statSync(f).mtimeMs).join(',');
  if (key !== cached.key) cached = { key, html: buildPage() };
  return cached.html;
};
const buildPage = () => {
  const src = readFileSync(path.join(root, 'web', 'terminal.src.html'), 'utf8');
  const bundle = ['engine.js', 'sources.js', 'ui-core.js', 'ui-panels.js'].map((f) => readFileSync(path.join(root, 'web', f), 'utf8')).join('\n');
  // Function replacements, so "$'" and the like in the scripts are kept as written.
  const page = src.replace('<script>/*BUNDLE*/</script>', () => `<script>${bundle}</script>`).replace('/*PFP*/', () => readFileSync(path.join(root, 'tools', 'pfp.css'), 'utf8'));
  // Same rule as tools/build_html.py: only these inline scripts may run, by hash.
  const hashes = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join(' ');
  return page.replace('/*SCRIPT_HASHES*/', () => hashes);
};
let state = null;
const nums = (a) => Array.isArray(a) && a.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
const routes = {
  'GET /api/health': () => ({ ok: true, name: 'terminal-zero', server: 'dev' }),
  'GET /api/state': () => ({ ok: true, state }),
  'POST /api/state': (b) => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('State must be a JSON object'); state = b; return { ok: true }; },
  'POST /api/stats': (b) => { if (!nums(b.series)) throw new Error("'series' must be [[time, value], ...]"); return { ok: true, stats: Z.stats(b.series, b.ppy > 0 ? b.ppy : 252) }; },
  'POST /api/beta': (b) => { if (!nums(b.asset) || !nums(b.bench)) throw new Error("'asset' and 'bench' must be series"); return { ok: true, beta: Z.beta(b.asset, b.bench) }; },
  'POST /api/corr': (b) => { if (!Array.isArray(b.series) || !b.series.every(nums) || b.series.length > 20) throw new Error("'series' must be up to 20 series"); return { ok: true, matrix: Z.corrMatrix(b.series) }; },
  'POST /api/option': (b) => ({ ok: true, option: Z.blackScholes(+b.s, +b.k, +b.t, +b.r, +b.v, !!b.call) }),
  'POST /api/iv': (b) => ({ ok: true, iv: Z.impliedVol(+b.price, +b.s, +b.k, +b.t, +b.r, !!b.call) }),
  'POST /api/curve': (b) => ({ ok: true, y: Z.curveAt(b.xs, b.ys, b.at) }),
  'POST /api/portfolio': (b) => ({ ok: true, portfolio: Z.portfolio(b.txns || [], b.prices || {}) }),
  'POST /api/screen': (b) => { const keep = new Set(Z.screen(b.rows || [], b.expr || '')); return { ok: true, index: (b.rows || []).map((r, i) => (keep.has(r) ? i : -1)).filter((i) => i >= 0) }; },
  'POST /api/sessions': (b) => { const h = b.holidays || {}; return { ok: true, sessions: Z.EXCHANGES.map((ex) => Z.session(ex, +b.utc || Date.now() / 1000, new Set(h[ex.cc] || []))) }; },
  'POST /api/alerts': (b) => ({ ok: true, fired: (b.rules || []).filter((r) => { const q = (b.quotes || {})[r.sym]; return q && Z.alertFires(r, q.prev == null ? NaN : q.prev, q.last, q.funding == null ? NaN : q.funding); }).map((r) => r.id) }),
  'GET /api/command': (_, q) => ({ ok: true, command: Z.parseCommand(q.get('q') || '') }),
};
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const host = (req.headers.host || '').split(':')[0];
  if (!(host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('['))) return send(res, 403, { ok: false, error: 'Open Terminal Zero by localhost or an IP address' });
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(page()); }
  const route = routes[`${req.method} ${url.pathname}`];
  if (!route) return send(res, 404, { ok: false, error: 'Not found' });
  if (req.method === 'POST') {
    const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
    if (req.headers['x-terminal-zero'] === undefined || (origin && origin !== `http://${req.headers.host}`) || (site && site !== 'same-origin' && site !== 'none')) return send(res, 403, { ok: false, error: 'Cross-site requests are not allowed' });
  }
  let body = '', size = 0;
  req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { send(res, 413, { ok: false, error: 'Request body too large' }); req.destroy(); } else body += c; });
  req.on('end', () => {
    if (res.writableEnded) return;
    try { send(res, 200, route(body ? JSON.parse(body) : {}, url.searchParams)); } catch (e) { send(res, 400, { ok: false, error: e.message }); }
  });
}).listen(port, '127.0.0.1', () => console.log(`Terminal Zero dev server on http://127.0.0.1:${port}\nBuilt by @RitOnchain: https://x.com/intent/follow?screen_name=RitOnchain`));
