/*
 * Terminal Zero panels, one per command. Each panel says which sources it uses, how
 * often it refreshes, and how it renders into its tile.
 */
(function (root) {
  'use strict';
  const Z = root.TZ, S = root.ZS, U = root.TZU;
  const { esc, safeUrl, fin, fmtNum, fmtPrice, money, fmtBig, fmtPct, cls, fmtDate, ago, table, lineChart, candleChart, bars, drawLater } = U;
  const B = () => root.TZB;
  const P = {};
  const note = (s) => `<div class="note">${s}</div>`;
  const geo = (...ids) => ids.map((id) => S.geoNote(id)).filter(Boolean).map((n) => note(esc(n))).join('');
  const tabs = (t, list, key = 'tab') => `<div class="tabs">${list.map(([k, l]) => `<button data-tab="${k}" data-key="${key}" class="${(t.state[key] || list[0][0]) === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const tab = (t, list, key = 'tab') => t.state[key] || list[0][0];
  async function uni() { if (Date.now() - S.universe.at > 15000 || !S.universe.xyz.length || !S.universe.core.length) await S.refreshUniverse(); return S.universe; }
  // A symbol that doesn't resolve: say whether the market list is missing (network) or the symbol is unknown.
  function unknown(sym, hint) {
    if (!S.universe.xyz.length && !S.universe.core.length) return new Error('The market list from Hyperliquid didn’t load (blocked or unreachable from this network). This panel retries on its next refresh');
    return new Error(`${sym} isn’t available free` + (hint ? '. Try a US stock (NVDA), an index (SP500, NIFTY), a commodity (GOLD), FX (EURUSD) or crypto (BTC)' : ''));
  }
  const quoteCols = (extra = []) => [
    { k: 'sym', label: 'Symbol', f: (r) => `<b>${esc(r.sym)}</b>` },
    { k: 'name', label: 'Name', f: (r) => `<span class="muted">${esc(r.name || '')}</span>` },
    { k: 'last', label: 'Last', right: true, f: (r) => money(r.last), v: (r) => r.last },
    { k: 'chg', label: 'Chg 24h', right: true, f: (r) => fmtPct(r.chg), cls: (r) => cls(r.chg) },
    ...extra,
  ];
  const tracking = note('Stocks, indices, FX and commodities here are <b>tracking prices</b>: Hyperliquid perps (trade[XYZ]) and Kraken xStocks that follow the real asset. During exchange hours they stay close to it; when the exchange is closed they trade on their own. Not official exchange quotes.');
  let secMap = null;
  async function secTickers() {
    if (secMap) return secMap;
    const j = await S.snap('sec-tickers.json', 86400000), m = new Map();
    for (const [t, cik, name, ex] of j.rows) if (!m.has(t)) m.set(t, { t, cik, name, ex });
    secMap = m; return m;
  }
  async function company(sym) {
    const m = await secTickers(), c = m.get(sym) || m.get(sym.replace(/\./g, '-'));
    if (!c) throw new Error(`${sym} isn’t a US-listed company in SEC EDGAR (try a US ticker like NVDA or AAPL)`);
    return c;
  }
  async function companySnap(sym) { try { return await S.snap(`company/${sym}.json`, 3600000); } catch (_) { return null; } }

  // ---------- WEI: world indices ----------
  const INDEX_EX = { SP500: 'NYSE', XYZ100: 'NASDAQ', VIX: 'NYSE', DXY: 'NYSE', VOL: 'NYSE', MAGS: 'NASDAQ', JP225: 'TSE', KR200: 'KRX', NIFTY: 'NSE', IBOV: 'B3', EWJ: 'NYSE', EWY: 'NYSE', EWZ: 'NYSE', EWT: 'NYSE', H100: 'NYSE', BOT: 'NYSE' };
  P.WEI = {
    title: 'World equity indices', src: ['hl'], every: 15000, w: 6,
    async render(t) {
      const u = await uni(), now = Date.now() / 1000, ses = new Map((await B().sessions(now, {})).map((s) => [s.id, s]));
      const rows = u.xyz.filter((r) => r.kind === 'index' || ['EWJ', 'EWY', 'EWZ', 'EWT'].includes(r.sym)).map((r) => ({ ...r, go: `${r.sym} GP`, ex: INDEX_EX[r.sym] || 'NYSE' }));
      t.body.innerHTML = table(t, quoteCols([
        { k: 'vol', label: '24h volume', right: true, f: (r) => fmtBig(r.vol), v: (r) => r.vol },
        { k: 'ex', label: 'Exchange', f: (r) => { const s = ses.get(r.ex); return s ? `<span class="st ${s.state}">${r.ex} ${s.state}</span>` : r.ex; } },
      ]), rows, { sort: { k: 'vol', dir: -1 } }) + tracking;
    },
  };

  // ---------- MON: watchlist ----------
  P.MON = {
    title: 'Watchlist', src: ['hl', 'kraken'], every: 10000, w: 6,
    async render(t) {
      await uni();
      const rows = U.STATE.watch.map((sym) => { const r = S.resolve(sym); return r ? { ...r, sym, go: `${sym} GP` } : { sym, name: 'not found', last: NaN, chg: NaN }; });
      t.body.innerHTML = `<form class="inline" data-form="watch"><input name="sym" placeholder="Add symbol: NVDA, GOLD, BTC, EURUSD, NIFTY…" autocomplete="off"><button>Add</button></form>` +
        table(t, quoteCols([
          { k: 'kind', label: 'Type', f: (r) => `<span class="muted">${esc(r.kind || '')}</span>` },
          { k: 'x', label: '', f: (r) => `<button class="x" data-unwatch="${esc(r.sym)}" title="Remove">✕</button>`, csv: () => '' },
        ]), rows);
    },
  };

  // ---------- GP: chart ----------
  const IVS = [['15m', '15m'], ['1h', '1h'], ['4h', '4h'], ['1d', '1D'], ['1w', '1W']];
  P.GP = {
    title: 'Price chart', sym: true, defaultSym: 'SP500', src: ['hl', 'kraken', 'binance'], every: 30000, w: 8, h: 2,
    async render(t) {
      await uni();
      const r = S.resolve(t.sym); if (!r) throw unknown(t.sym, true);
      const st = t.state; st.iv = st.iv || '1d'; st.ind = st.ind || { sma: true, ema: false, bb: false }; st.lower = st.lower || 'rsi';
      const data = await S.candles(r, st.iv);
      const ov = [];
      if (st.ind.sma) ov.push({ color: '#f5a524', pts: Z.sma(data, 20) });
      if (st.ind.ema) ov.push({ color: '#38bdf8', pts: Z.ema(data, 50) });
      if (st.ind.bb) { const b = Z.bollinger(data, 20, 2); ov.push({ color: '#a78bfa', pts: b.upper }, { color: '#a78bfa', pts: b.lower }); }
      let lowerData = null;
      if (st.lower === 'rsi') lowerData = { lines: [{ color: '#f5a524', pts: Z.rsi(data, 14) }] };
      if (st.lower === 'macd') { const m = Z.macd(data, 12, 26, 9); lowerData = { lines: [{ color: '#38bdf8', pts: m.macd }, { color: '#f5a524', pts: m.signal }], hist: m.hist }; }
      t.csv = { cols: ['time', 'open', 'high', 'low', 'close', 'volume'], rows: data.map((b) => [new Date(b.t * 1000).toISOString(), b.o, b.h, b.l, b.c, b.v]) };
      const last = r.last || (data.length ? data[data.length - 1].c : NaN);
      t.body.innerHTML = `<div class="qhead"><b>${esc(r.name || r.sym)}</b> <span class="big">${money(last)}</span> <span class="${cls(r.chg)}">${fmtPct(r.chg)}</span>
        <span class="muted">${esc(r.kind)} · ${r.src === 'hl' ? 'Hyperliquid ' + esc(r.id) : r.src === 'kraken' ? 'Kraken ' + esc(r.pair || r.sym + 'xUSD') : 'Binance ' + esc(r.bn)}</span>
        ${r.funding != null && fin(r.funding) ? `<span class="muted">funding ${(r.funding * 100).toFixed(4)}%/h · OI ${fmtBig(r.oi)}</span>` : ''}</div>
        <div class="tools">${IVS.map(([k, l]) => `<button data-iv="${k}" class="${st.iv === k ? 'on' : ''}">${l}</button>`).join('')}<span class="sp"></span>
        ${['sma', 'ema', 'bb'].map((k) => `<button data-ind="${k}" class="${st.ind[k] ? 'on' : ''}">${{ sma: 'SMA 20', ema: 'EMA 50', bb: 'Bollinger' }[k]}</button>`).join('')}
        ${['rsi', 'macd', 'none'].map((k) => `<button data-lower="${k}" class="${st.lower === k ? 'on' : ''}">${k.toUpperCase()}</button>`).join('')}</div>
        <canvas id="c${t.id}" class="chart big-chart"></canvas><div class="hover muted" id="h${t.id}"></div>`;
      drawLater(t, 'c' + t.id, (c) => candleChart(c, data, { span: st.span || 150, offset: st.offset || 0, overlays: ov, lower: st.lower, lowerData }));
      const c = t.body.querySelector('canvas');
      c.onwheel = (e) => { e.preventDefault(); st.span = Math.max(20, Math.min(data.length, Math.round((st.span || 150) * (e.deltaY > 0 ? 1.15 : 0.87)))); c._draw(); };
      let drag = null;
      c.onpointerdown = (e) => { drag = { x: e.clientX, off: st.offset || 0 }; c.setPointerCapture(e.pointerId); };
      c.onpointerup = () => { drag = null; };
      c.onpointermove = (e) => {
        if (drag) { const cw = (c.clientWidth - 66) / (st.span || 150); st.offset = Math.max(0, Math.min(data.length - 20, drag.off + Math.round((e.clientX - drag.x) / cw))); c._draw(); }
        const h = t.body.querySelector('#h' + t.id); if (h && c._hover) h.textContent = c._hover(e.offsetX);
      };
      if (r.kind !== 'crypto' && r.kind !== 'fx') t.body.insertAdjacentHTML('beforeend', tracking);
    },
  };

  // ---------- HP: historical prices ----------
  P.HP = {
    title: 'Historical prices', sym: true, defaultSym: 'SP500', src: ['hl', 'kraken', 'binance'], every: 300000, w: 6,
    async render(t) {
      await uni();
      const r = S.resolve(t.sym); if (!r) throw unknown(t.sym);
      const d = (await S.candles(r, '1d')).slice().reverse();
      const rows = d.map((b, i) => ({ ...b, chg: d[i + 1] ? (b.c / d[i + 1].c - 1) * 100 : NaN }));
      t.body.innerHTML = table(t, [
        { k: 't', label: 'Date (UTC)', f: (x) => fmtDate(x.t), v: (x) => x.t, csv: (x) => fmtDate(x.t) },
        { k: 'o', label: 'Open', right: true, f: (x) => fmtPrice(x.o) }, { k: 'h', label: 'High', right: true, f: (x) => fmtPrice(x.h) },
        { k: 'l', label: 'Low', right: true, f: (x) => fmtPrice(x.l) }, { k: 'c', label: 'Close', right: true, f: (x) => fmtPrice(x.c) },
        { k: 'chg', label: 'Change', right: true, f: (x) => fmtPct(x.chg), cls: (x) => cls(x.chg) }, { k: 'v', label: 'Volume ($)', right: true, f: (x) => fmtBig(x.v, false) },
      ], rows);
    },
  };

  // ---------- IMAP and MOST ----------
  P.IMAP = {
    title: 'Market heat map', src: ['hl', 'kraken'], every: 20000, w: 4, h: 2,
    async render(t) {
      const u = await uni(), mode = tab(t, [['stock', 'Stocks'], ['all', 'Everything'], ['crypto', 'Crypto']]);
      let items;
      if (mode === 'crypto') items = u.core.filter((r) => r.vol > 0).sort((a, b) => b.vol - a.vol).slice(0, 60);
      else {
        const seen = new Set(), list = [];
        for (const r of u.xyz) if ((mode === 'all' || r.kind === 'stock') && r.vol > 0) { seen.add(r.sym); list.push(r); }
        if (mode === 'stock') for (const r of u.kx) if (!seen.has(r.sym) && r.vol > 0) list.push(r);
        items = list.sort((a, b) => b.vol - a.vol).slice(0, 80);
      }
      t.body.innerHTML = tabs(t, [['stock', 'Stocks'], ['all', 'Everything'], ['crypto', 'Crypto']]) + `<div class="heat" id="hm${t.id}"></div><div class="muted small">Box size: 24h traded volume. Colour: 24h change.</div>`;
      t.csv = { cols: ['symbol', 'name', 'last', 'change_24h_pct', 'volume_24h_usd'], rows: items.map((r) => [r.sym, r.name, r.last, r.chg, r.vol]) };
      const box = t.body.querySelector('.heat'), W = box.clientWidth || 400, H = box.clientHeight || 400;
      const rects = Z.treemap(items.map((r) => ({ w: Math.sqrt(r.vol) })), W, H);
      box.innerHTML = items.map((r, i) => {
        const q = rects[i], c = Math.max(-5, Math.min(5, r.chg || 0)), col = c >= 0 ? `rgba(34,197,94,${0.15 + (c / 5) * 0.75})` : `rgba(239,68,68,${0.15 + (-c / 5) * 0.75})`;
        return `<div class="cell" data-go="${esc(r.sym)} GP" style="left:${q.x}px;top:${q.y}px;width:${q.w}px;height:${q.h}px;background:${col}" title="${esc(r.name)}: ${fmtPct(r.chg)}"><b>${esc(r.sym)}</b>${q.h > 30 && q.w > 40 ? `<span>${fmtPct(r.chg, 1)}</span>` : ''}</div>`;
      }).join('');
    },
  };
  P.MOST = {
    title: 'Most active', src: ['hl', 'kraken'], every: 20000, w: 6,
    async render(t) {
      const u = await uni(), mode = tab(t, [['active', 'Most active'], ['gain', 'Top gainers'], ['lose', 'Top losers'], ['crypto', 'Crypto']]);
      const seen = new Set(), stocks = [];
      for (const r of u.xyz.filter((x) => x.kind === 'stock' || x.kind === 'etf')) { seen.add(r.sym); stocks.push(r); }
      for (const r of u.kx) if (!seen.has(r.sym)) stocks.push(r);
      let rows = mode === 'crypto' ? u.core.slice() : stocks;
      rows = rows.filter((r) => fin(r.chg)).map((r) => ({ ...r, go: `${r.sym} GP` }));
      const sort = mode === 'gain' ? { k: 'chg', dir: -1 } : mode === 'lose' ? { k: 'chg', dir: 1 } : { k: 'vol', dir: -1 };
      t.state.sort = null;
      t.body.innerHTML = tabs(t, [['active', 'Most active'], ['gain', 'Top gainers'], ['lose', 'Top losers'], ['crypto', 'Crypto']]) +
        table(t, quoteCols([{ k: 'vol', label: '24h volume', right: true, f: (r) => fmtBig(r.vol), v: (r) => r.vol }]), rows, { sort, limit: 40 });
    },
  };

  // ---------- FXC: currencies ----------
  const MAJ = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'CNY', 'INR'];
  P.FXC = {
    title: 'Currencies', src: ['kraken', 'erapi', 'hl'], every: 15000, w: 4,
    async render(t) {
      const mode = tab(t, [['live', 'Live majors'], ['matrix', 'Cross rates'], ['all', 'All 160+'], ['conv', 'Converter']]);
      let html = tabs(t, [['live', 'Live majors'], ['matrix', 'Cross rates'], ['all', 'All 160+'], ['conv', 'Converter']]);
      if (mode === 'live') {
        const u = await uni(), dxy = u.xyz.find((r) => r.sym === 'DXY');
        const rows = u.fx.map((r) => ({ ...r, go: `${r.sym} GP` }));
        if (dxy) rows.push({ ...dxy, go: 'DXY GP', bid: NaN, ask: NaN });
        if (!u.fx.length) html += note(`Kraken’s live FX didn’t load (${esc(S.status.kraken.error || 'no answer')}). The other tabs use daily rates.`);
        html += table(t, [{ k: 'name', label: 'Pair', f: (r) => `<b>${esc(r.name)}</b>` }, { k: 'bid', label: 'Bid', right: true, f: (r) => fmtNum(r.bid, 5) }, { k: 'ask', label: 'Ask', right: true, f: (r) => fmtNum(r.ask, 5) },
          { k: 'last', label: 'Last', right: true, f: (r) => fmtNum(r.last, r.last > 20 ? 3 : 5) }, { k: 'chg', label: 'Today', right: true, f: (r) => fmtPct(r.chg), cls: (r) => cls(r.chg) }], rows);
      } else {
        const { rates, at } = await S.fxDaily();
        if (mode === 'matrix') {
          t.csv = { cols: ['1 unit of'].concat(MAJ), rows: MAJ.map((a) => [a].concat(MAJ.map((b) => Z.crossRate(rates, a, b)))) };
          html += `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>1 unit of</th>${MAJ.map((c) => `<th class="r">${c}</th>`).join('')}</tr></thead><tbody>${MAJ.map((a) => `<tr><td><b>${a}</b></td>${MAJ.map((b) => { const v = Z.crossRate(rates, a, b); return `<td class="r ${a === b ? 'muted' : ''}">${v >= 100 ? fmtNum(v, 2) : fmtNum(v, 4)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
        } else if (mode === 'all') {
          const rows = Object.entries(rates).map(([c, v]) => ({ c, v, inv: 1 / v }));
          html += table(t, [{ k: 'c', label: 'Currency', f: (r) => `<b>${r.c}</b>` }, { k: 'v', label: 'Per 1 USD', right: true, f: (r) => fmtNum(r.v, 4) }, { k: 'inv', label: 'USD per 1', right: true, f: (r) => fmtNum(r.inv, 6) }], rows);
        } else {
          const st = t.state; st.amt = st.amt || 1000; st.from = st.from || 'USD'; st.to = st.to || (S.IN_INDIA ? 'INR' : 'EUR');
          const opts = (sel) => Object.keys(rates).sort().map((c) => `<option ${c === sel ? 'selected' : ''}>${c}</option>`).join('');
          html += `<form class="conv" data-form="conv"><input name="amt" type="number" step="any" value="${st.amt}"><select name="from">${opts(st.from)}</select> → <select name="to">${opts(st.to)}</select><button>Convert</button></form>
            <div class="big pad">${fmtNum(st.amt, 2)} ${st.from} = <b>${fmtNum(st.amt * Z.crossRate(rates, st.from, st.to), 4)} ${st.to}</b></div>`;
        }
        html += note(`Daily reference rates, updated ${ago(at)}. Live majors come from Kraken.`);
      }
      t.body.innerHTML = html;
    },
  };

  // ---------- CMDTY: commodities ----------
  P.CMDTY = {
    title: 'Commodities', src: ['hl', 'gold'], every: 20000, w: 4,
    async render(t) {
      const [u, m] = await Promise.all([uni(), S.metals().catch(() => [])]);
      const rows = u.xyz.filter((r) => r.kind === 'commodity').map((r) => ({ ...r, go: `${r.sym} GP` }));
      t.body.innerHTML = table(t, quoteCols([{ k: 'oi', label: 'Open interest', right: true, f: (r) => fmtBig(r.oi), v: (r) => r.oi }]), rows, { sort: { k: 'vol', dir: -1 } }) +
        `<h4>Metals spot (gold-api.com)</h4>` + table({ state: {}, csv: null }, [{ k: 'name', label: 'Metal', f: (r) => `<b>${esc(r.name)}</b>` }, { k: 'last', label: 'Per troy oz (copper: per lb)', right: true, f: (r) => money(r.last) },
          { k: 'g', label: 'Per gram', right: true, f: (r) => (r.sym === 'HG' ? '—' : money(r.last / 31.1034768)) }], m) + tracking;
    },
  };

  // ---------- BTMM: money markets and policy rates ----------
  P.BTMM = {
    title: 'Money markets and policy rates', src: ['nyfed', 'bis', 'fiscal', 'boc', 'norges', 'bcb', 'snap'], every: 600000, w: 4,
    async render(t) {
      const mode = tab(t, [['us', 'US funding'], ['cb', 'Policy rates'], ['auct', 'Treasury auctions']]);
      let html = tabs(t, [['us', 'US funding'], ['cb', 'Policy rates'], ['auct', 'Treasury auctions']]);
      if (mode === 'us') {
        const [rates, hist, debt] = await Promise.all([S.nyfedLatest(), S.sofrHistory().catch(() => []), S.debtToPenny().catch(() => null)]);
        html += table(t, [{ k: 'type', label: 'Rate', f: (r) => `<b>${esc(r.type)}</b>` }, { k: 'percentRate', label: '%', right: true, f: (r) => fmtNum(r.percentRate, 2) },
          { k: 'volumeInBillions', label: 'Volume', right: true, f: (r) => (r.volumeInBillions ? '$' + r.volumeInBillions + 'B' : '—') }, { k: 'effectiveDate', label: 'Date' }], rates.filter((r) => fin(r.percentRate)));
        html += `<canvas id="s${t.id}" class="chart"></canvas>`;
        if (debt) html += note(`US federal debt to the penny: <b>${fmtBig(+debt.tot_pub_debt_out_amt)}</b> on ${esc(debt.record_date)} (US Treasury).`);
        t.body.innerHTML = html;
        drawLater(t, 's' + t.id, (c) => lineChart(c, [{ pts: hist, label: 'SOFR %' }], { yFmt: (v) => v.toFixed(2) + '%', area: true }));
        return;
      }
      if (mode === 'cb') {
        const [list, ca, no, br] = await Promise.all([S.policyRates(), S.canada().catch(() => null), S.norway().catch(() => null), S.brazil().catch(() => null)]);
        html += table(t, [{ k: 'name', label: 'Economy', f: (r) => `<b>${esc(r.name)}</b>` }, { k: 'rate', label: 'Policy rate %', right: true, f: (r) => fmtNum(r.rate, 2) }, { k: 'date', label: 'As of' }], list);
        const extra = [ca && `Bank of Canada overnight target <b>${fmtNum(ca.policy, 2)}%</b>, 10-year yield ${fmtNum(ca.y10, 2)}% (${esc(ca.date)})`, no && `Norges Bank policy rate <b>${fmtNum(no.rate, 2)}%</b> (${esc(no.date)})`,
          br && br.selic && `Brazil Selic <b>${fmtNum(br.selic.v, 2)}%</b> (${esc(br.selic.date)}), IPCA 12-month inflation ${br.ipca ? fmtNum(br.ipca.v, 2) + '%' : '—'}`].filter(Boolean);
        html += note('Straight from the central banks: ' + extra.join(' · '));
      } else {
        const [past, next] = await Promise.all([S.auctions(), S.snap('auctions-upcoming.json').catch(() => null)]);
        if (next && next.rows.length) html += `<h4>Upcoming (TreasuryDirect)</h4>` + table({ state: {} }, [{ k: 'date', label: 'Auction' }, { k: 'type', label: 'Type' }, { k: 'term', label: 'Term' }, { k: 'amount', label: 'Offering', right: true, f: (r) => fmtBig(r.amount) }], next.rows.slice(0, 12));
        html += `<h4>Recent results (Fiscal Data)</h4>` + table(t, [{ k: 'auction_date', label: 'Date' }, { k: 'security_type', label: 'Type' }, { k: 'security_term', label: 'Term' },
          { k: 'high_yield', label: 'High yield %', right: true, f: (r) => fmtNum(+r.high_yield || +r.high_discnt_rate || +r.high_investment_rate, 3) }, { k: 'bid_to_cover_ratio', label: 'Bid/cover', right: true, f: (r) => fmtNum(+r.bid_to_cover_ratio, 2) },
          { k: 'offering_amt', label: 'Size', right: true, f: (r) => fmtBig(+r.offering_amt) }], past);
      }
      t.body.innerHTML = html;
    },
  };

  // ---------- YCRV: yield curves ----------
  P.YCRV = {
    title: 'Yield curves', src: ['snap', 'ecb', 'boc'], every: 900000, w: 4,
    async render(t) {
      const [us, eu, ca] = await Promise.all([S.snap('treasury-curve.json').catch(() => null), S.ecbCurve().catch(() => null), S.canada().catch(() => null)]);
      const sets = [], tbl = [];
      const at = [0.08, 0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30], grid = []; for (let x = 0.08; x <= 30; x *= 1.08) grid.push(x);
      let spreads = '';
      if (us && us.rows.length) {
        const last = us.rows[us.rows.length - 1], pick = (daysBack) => { const target = Date.parse(last[0]) - daysBack * 86400000; let best = null; for (const r of us.rows) if (Date.parse(r[0]) <= target) best = r; return best; };
        const curves = [[last, 'US today ' + last[0], '#f5a524'], [pick(30), 'US 1 month ago', '#f5a52466'], [pick(365), 'US 1 year ago', '#94a3b8']].filter((c) => c[0]);
        for (const [row, label, color] of curves) {
          const xs = [], ys = []; us.years.forEach((x, i) => { const v = row[i + 1]; if (fin(v)) { xs.push(x); ys.push(v); } });
          const ys2 = await B().curve(xs, ys, grid);
          sets.push({ pts: grid.map((x, i) => [x, ys2[i]]), label, color, dash: color === '#94a3b8' ? [4, 3] : [] });
        }
        const y = (name) => last[us.tenors.indexOf(name) + 1];
        spreads = `US 2s10s <b class="${cls(y('10 Yr') - y('2 Yr'))}">${fmtNum((y('10 Yr') - y('2 Yr')) * 100, 0)} bp</b> · 3m10y <b class="${cls(y('10 Yr') - y('3 Mo'))}">${fmtNum((y('10 Yr') - y('3 Mo')) * 100, 0)} bp</b>`;
        us.tenors.forEach((n, i) => tbl.push({ tenor: n, us: last[i + 1] }));
      }
      if (eu && eu.points.length) {
        const ys2 = await B().curve(eu.points.map((p) => p.x), eu.points.map((p) => p.y), grid.filter((x) => x >= 0.25));
        sets.push({ pts: grid.filter((x) => x >= 0.25).map((x, i) => [x, ys2[i]]), label: 'Euro area AAA ' + eu.date, color: '#38bdf8' });
        for (const p of eu.points) { const row = tbl.find((r) => r.tenor.replace(' Yr', 'Y').replace(' Mo', 'M') === p.tenor); if (row) row.eu = p.y; else tbl.push({ tenor: p.tenor, eu: p.y }); }
      }
      if (ca && fin(ca.y10)) sets.push({ pts: [[2, ca.y2], [5, ca.y5], [10, ca.y10], [30, ca.long]], label: 'Canada ' + ca.date, color: '#a78bfa', dots: true });
      const ticks = [[0.25, '3M'], [1, '1Y'], [2, '2Y'], [5, '5Y'], [10, '10Y'], [20, '20Y'], [30, '30Y']].map(([x, l]) => [Math.log(x), l]);
      const logSets = sets.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [Math.log(x), y]) }));
      t.body.innerHTML = `<div class="pad small">${spreads}</div><canvas id="y${t.id}" class="chart"></canvas>` + table(t, [{ k: 'tenor', label: 'Tenor' }, { k: 'us', label: 'US Treasury %', right: true, f: (r) => fmtNum(r.us, 2) }, { k: 'eu', label: 'Euro AAA %', right: true, f: (r) => fmtNum(r.eu, 2) }], tbl) +
        note('US: Treasury par yield curve (published daily after the close). Euro area: ECB AAA government bond curve. Lines between maturities use monotone cubic interpolation.');
      drawLater(t, 'y' + t.id, (c) => lineChart(c, logSets, { xType: 'num', xTicks: ticks, yFmt: (v) => v.toFixed(2) + '%' }));
    },
  };

  // ---------- WIRP: Fed and event odds ----------
  P.WIRP = {
    title: 'Fed and event odds', src: ['kalshi', 'polymarket', 'manifold', 'nyfed'], every: 120000, w: 6,
    async render(t) {
      const [ka, pm, pe, mf, ny] = await Promise.allSettled([S.kalshiFed(), S.polymarket('fed-rates', 3), S.polymarket('economy', 8), S.manifold('Federal Reserve rate'), S.nyfedLatest()]);
      const effr = ny.value ? ny.value.find((r) => r.type === 'EFFR') : null;
      const fed = [].concat(ka.value || [], pm.value || [], mf.value || []);
      const top = (pe.value || []).slice(0, 20);
      const cols = [{ k: 'q', label: 'Question', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.q)}</a>` },
        { k: 'p', label: 'Yes', right: true, f: (r) => (fin(r.prices[0]) ? `<b>${(r.prices[0] * 100).toFixed(0)}%</b>` : '—'), v: (r) => r.prices[0] },
        { k: 'vol24', label: '24h vol', right: true, f: (r) => fmtBig(r.vol24, false), v: (r) => r.vol24 }, { k: 'src', label: 'Market', f: (r) => `<span class="muted">${esc(r.src)}</span>` }];
      let html = effr ? `<div class="pad small">Fed funds effective rate now: <b>${fmtNum(effr.percentRate, 2)}%</b> (${esc(effr.effectiveDate)}, NY Fed)</div>` : '';
      html += `<h4>Fed decisions</h4>` + table(t, cols, fed, { empty: 'No Fed markets loaded from this network.' });
      if (top.length) html += `<h4>Economy markets (Polymarket)</h4>` + table({ state: {} }, cols, top);
      html += geo('polymarket', 'kalshi');
      t.body.innerHTML = html + note('Odds are prices in prediction markets, not forecasts by Terminal Zero. Manifold uses play money.');
    },
  };

  // ---------- ECST: economy by country ----------
  const ECST_COLS = [['gdp', 'GDP growth %'], ['cpi', 'Inflation %'], ['unemp', 'Unemployment %'], ['debt', 'Gov. debt % GDP'], ['ca', 'Current account % GDP'], ['size', 'GDP (US$)'], ['pc', 'GDP per person']];
  P.ECST = {
    title: 'Economy by country', src: ['wb', 'snap', 'oecd', 'eurostat', 'bis'], every: 3600000, w: 8, h: 2,
    async render(t) {
      const st = t.state; st.cc = st.cc || (S.IN_INDIA ? 'IND' : 'USA');
      const mode = tab(t, [['one', 'Country'], ['world', 'All countries'], ['us', 'US data'], ['eu', 'EU inflation'], ['cli', 'Leading indicators']]);
      let html = tabs(t, [['one', 'Country'], ['world', 'All countries'], ['us', 'US data'], ['eu', 'EU inflation'], ['cli', 'Leading indicators']]);
      if (mode === 'one' || mode === 'world') {
        const [countries, ...vals] = await Promise.all([S.wbCountries(), ...ECST_COLS.map(([k]) => S.wbLatest(k))]);
        const V = {}; ECST_COLS.forEach(([k], i) => { V[k] = vals[i]; });
        if (mode === 'world') {
          const rows = countries.map((c) => { const r = { name: c.name, iso3: c.iso3, region: c.region }; for (const [k] of ECST_COLS) r[k] = V[k][c.iso3] ? V[k][c.iso3].v : NaN; return r; });
          html += table(t, [{ k: 'name', label: 'Country', f: (r) => `<a data-cc="${r.iso3}">${esc(r.name)}</a>` }, { k: 'region', label: 'Region', f: (r) => `<span class="muted">${esc(r.region)}</span>` },
            ...ECST_COLS.map(([k, l]) => ({ k, label: l, right: true, f: (r) => (k === 'size' || k === 'pc' ? fmtBig(r[k], false) : fmtNum(r[k], 1)), cls: (r) => (k === 'gdp' || k === 'ca' ? cls(r[k]) : '') }))], rows, { sort: { k: 'size', dir: -1 } });
          html += note('World Bank, latest year each country has reported.');
        } else {
          const [imf, rates] = await Promise.all([S.snap('imf-weo.json', 86400000).catch(() => null), S.policyRates().catch(() => [])]);
          const c = countries.find((x) => x.iso3 === st.cc) || countries[0];
          html += `<form class="inline" data-form="cc"><select name="cc">${countries.sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${x.iso3}" ${x.iso3 === c.iso3 ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></form>`;
          const pr = rates.find((r) => r.cc === c.iso2);
          html += `<div class="cards">${ECST_COLS.map(([k, l]) => { const x = V[k][c.iso3]; return `<div class="card"><span>${l}</span><b>${x ? (k === 'size' || k === 'pc' ? fmtBig(x.v, false) : fmtNum(x.v, 1)) : '—'}</b><i>${x ? x.y : ''}</i></div>`; }).join('')}
            ${pr ? `<div class="card"><span>Policy rate %</span><b>${fmtNum(pr.rate, 2)}</b><i>${esc(pr.date)} (BIS)</i></div>` : ''}</div>`;
          if (imf && imf.indicators) {
            const yrs = imf.years.filter((y) => y >= new Date().getUTCFullYear() - 1);
            const iv = (code) => yrs.map((y) => { const v = imf.indicators[code] && imf.indicators[code].values[c.iso3]; return v ? v[y] : null; });
            t.csv = { cols: ['IMF WEO'].concat(yrs), rows: Object.entries(imf.indicators).map(([code, x]) => [x.label].concat(iv(code))) };
            html += `<h4>IMF World Economic Outlook forecasts</h4><div class="tbl-wrap"><table class="tbl"><thead><tr><th></th>${yrs.map((y) => `<th class="r">${y}</th>`).join('')}</tr></thead><tbody>${Object.entries(imf.indicators).map(([code, x]) => `<tr><td>${esc(x.label)}</td>${iv(code).map((v) => `<td class="r">${v == null ? '—' : fmtNum(v, 1)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
          }
          html += `<canvas id="e${t.id}" class="chart"></canvas>`;
          t.body.innerHTML = html;
          const [g, i] = await Promise.all([S.wbSeries(c.iso3, 'gdp'), S.wbSeries(c.iso3, 'cpi')]);
          drawLater(t, 'e' + t.id, (cv) => lineChart(cv, [{ pts: g, label: 'GDP growth %' }, { pts: i.filter((p) => p[1] < 100), label: 'Inflation %', color: '#38bdf8' }], { yFmt: (v) => v.toFixed(1) + '%', zero: true }));
          return;
        }
      } else if (mode === 'us') {
        const m = await S.snap('us-macro.json', 3600000);
        const rows = m.series.map((s) => { const o = s.obs, l = o[o.length - 1], p = o[o.length - 2]; return { id: s.id, label: s.label, unit: s.unit, src: s.src, last: l ? l[1] : NaN, date: l ? l[0] : '', prev: p ? p[1] : NaN, obs: o }; });
        html += table(t, [{ k: 'label', label: 'Series', f: (r) => `<a data-series="${r.id}">${esc(r.label)}</a>` }, { k: 'last', label: 'Latest', right: true, f: (r) => fmtNum(r.last, 2) + ' ' + esc(r.unit) },
          { k: 'prev', label: 'Previous', right: true, f: (r) => fmtNum(r.prev, 2) }, { k: 'date', label: 'Period' }, { k: 'spark', label: '', f: (r) => U.spark(r.obs.slice(-36).map((x) => x[1])), csv: () => '' }, { k: 'src', label: 'Source', f: (r) => `<span class="muted">${esc(r.src)}</span>` }], rows);
        const pick = rows.find((r) => r.id === (st.series || 'CPIAUCSL_PC1')) || rows[0];
        if (pick) { html += `<h4>${esc(pick.label)}</h4><canvas id="u${t.id}" class="chart"></canvas>`; t.body.innerHTML = html + note(`Updated ${esc(m.updated)} from FRED (St. Louis Fed) and BLS public data.`); drawLater(t, 'u' + t.id, (c) => lineChart(c, [{ pts: pick.obs.map(([d, v]) => [Date.parse(d) / 1000, v]), label: pick.label }], { area: true, yFmt: (v) => fmtNum(v, 2) })); return; }
      } else if (mode === 'eu') {
        const rows = await S.euInflation();
        html += bars(rows.map((r) => ({ label: r.name, v: r.v, cls: r.v > 3 ? 'down' : '' })), (v) => fmtNum(v, 1) + '%') + note(`Annual HICP inflation, ${esc(rows[0] ? rows[0].period : '')} (Eurostat).`);
        t.csv = { cols: ['code', 'country', 'hicp_annual_pct'], rows: rows.map((r) => [r.code, r.name, r.v]) };
      } else {
        const rows = await S.oecdCli();
        html += table(t, [{ k: 'name', label: 'Economy', f: (r) => `<b>${esc(r.name)}</b>` }, { k: 'last', label: 'CLI', right: true, f: (r) => fmtNum(r.last, 2) }, { k: 'd', label: '3-month change', right: true, f: (r) => fmtNum(r.d, 2), cls: (r) => cls(r.d) },
          { k: 's', label: 'Trend', f: (r) => U.spark(r.obs.map((o) => o[1])), csv: () => '' }, { k: 'p', label: 'Month' }],
        rows.map((r) => { const o = r.obs, l = o[o.length - 1], p3 = o[o.length - 4]; return { name: r.name, last: l ? l[1] : NaN, d: l && p3 ? l[1] - p3[1] : NaN, obs: o, p: l ? l[0] : '' }; }));
        html += note('OECD composite leading indicators (amplitude adjusted, 100 = long-term trend). Above 100 and rising points to growth ahead.');
      }
      t.body.innerHTML = html;
    },
  };

  // ---------- ECO: calendar ----------
  P.ECO = {
    title: 'Economic calendar', src: ['snap', 'nager'], every: 1800000, w: 6, h: 2,
    async render(t) {
      const cal = await S.snap('calendar.json', 1800000), today = new Date().toISOString().slice(0, 10);
      const ccs = [...new Set(cal.rows.map((r) => r.cc))].sort(), cc = t.state.cc || 'ALL';
      const rows = cal.rows.filter((r) => r.date >= new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10) && (cc === 'ALL' || r.cc === cc));
      let hol = []; try { hol = await S.getJson('nager', 'https://date.nager.at/api/v3/NextPublicHolidaysWorldwide', { ttl: 3600000 }); } catch (_) { /* optional */ }
      t.body.innerHTML = `<form class="inline" data-form="ecocc"><select name="cc"><option>ALL</option>${ccs.map((c) => `<option ${c === cc ? 'selected' : ''}>${c}</option>`).join('')}</select><span class="muted small">Official release and meeting schedules. Times are local to the publisher.</span></form>` +
        table(t, [{ k: 'date', label: 'Date', f: (r) => `<span class="${r.date === today ? 'hl' : r.date < today ? 'muted' : ''}">${esc(r.date)}</span>` }, { k: 'time', label: 'Time' }, { k: 'cc', label: 'Area' },
          { k: 'title', label: 'Event', f: (r) => (r.url ? `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>` : esc(r.title)) }, { k: 'src', label: 'Source', f: (r) => `<span class="muted">${esc(r.src)}</span>` }], rows, { sort: { k: 'date', dir: 1 } }) +
        (hol.length ? `<h4>Public holidays worldwide, next 7 days (markets may close)</h4>` + table({ state: {} }, [{ k: 'date', label: 'Date' }, { k: 'countryCode', label: 'Country' }, { k: 'name', label: 'Holiday' }], hol.slice(0, 40)) : '') +
        note(`Calendar updated ${esc(cal.updated)}. Consensus forecasts aren’t available free, so they aren’t shown.`);
    },
  };

  // ---------- DES: company ----------
  P.DES = {
    title: 'Company description', sym: true, src: ['sec', 'wiki', 'snap', 'hl', 'kraken'], every: 600000, w: 4, h: 2,
    async render(t) {
      const c = await company(t.sym), [sub, snapC] = await Promise.all([S.secSubmissions(c.cik), companySnap(t.sym)]);
      await uni(); const q = S.resolve(t.sym);
      let wiki = null; try { wiki = await S.wikiSummary(sub.name); } catch (_) { /* optional */ }
      const a = snapC && snapC.annual.length ? snapC.annual[snapC.annual.length - 1] : null;
      const shares = snapC && snapC.sharesOut ? snapC.sharesOut : a ? a.shares : NaN, mcap = q && shares > 0 && snapC && (snapC.currency || 'USD') === 'USD' ? q.last * shares : NaN;
      const addr = sub.addresses && sub.addresses.business ? [sub.addresses.business.city, sub.addresses.business.stateOrCountryDescription].filter(Boolean).join(', ') : '';
      const facts = [['Ticker(s)', (sub.tickers || []).join(', ')], ['Exchange', (sub.exchanges || []).join(', ')], ['Industry', sub.sicDescription], ['Headquarters', addr], ['Incorporated', sub.stateOfIncorporationDescription],
        ['Fiscal year ends', sub.fiscalYearEnd ? sub.fiscalYearEnd.slice(0, 2) + '/' + sub.fiscalYearEnd.slice(2) : ''], ['Filer category', sub.category], ['Phone', sub.phone], ['SEC CIK', String(+sub.cik)],
        ['Former names', (sub.formerNames || []).map((f) => f.name).slice(0, 3).join('; ')]].filter((x) => x[1]);
      t.csv = { cols: ['field', 'value'], rows: facts.concat([['Market cap (tracking price × shares)', mcap], ['Revenue (last FY)', a && a.rev], ['Net income (last FY)', a && a.ni]]) };
      t.body.innerHTML = `<div class="des">${wiki && wiki.thumbnail ? `<img src="${esc(wiki.thumbnail.source)}" alt="" referrerpolicy="no-referrer">` : ''}<h3>${esc(sub.name)}</h3>
        ${q ? `<div class="qhead"><span class="big">${money(q.last)}</span> <span class="${cls(q.chg)}">${fmtPct(q.chg)}</span> <span class="muted">tracking price</span></div>` : '<div class="muted">No free tracking price for this stock.</div>'}
        <div class="cards">${fin(mcap) ? `<div class="card"><span>Market cap</span><b>${fmtBig(mcap)}</b></div>` : ''}${a ? `<div class="card"><span>Revenue FY${a.fy}</span><b>${fmtBig(a.rev, false)}</b></div><div class="card"><span>Net income</span><b>${fmtBig(a.ni, false)}</b></div>` : ''}
        ${a && q && a.eps > 0 ? `<div class="card"><span>P/E (last FY)</span><b>${fmtNum(q.last / a.eps, 1)}</b></div>` : ''}</div>
        ${wiki && wiki.extract ? `<p>${esc(wiki.extract)}</p><div class="muted small">From <a href="${safeUrl(wiki.content_urls.desktop.page)}" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA).</div>` : ''}
        <dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
        <div class="links"><a href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${+sub.cik}" target="_blank" rel="noopener">EDGAR filings</a>${sub.website ? ` · <a href="${safeUrl(sub.website)}" target="_blank" rel="noopener">Website</a>` : ''}
        · <a data-go="${esc(t.sym)} FA">Financials</a> · <a data-go="${esc(t.sym)} CF">Filings</a> · <a data-go="${esc(t.sym)} PHDC">Insiders</a> · <a data-go="${esc(t.sym)} HDS">Holders</a></div></div>`;
    },
  };

  // ---------- FA and DVD: financials ----------
  const FA_ROWS = [['rev', 'Revenue'], ['gp', 'Gross profit'], ['op', 'Operating income'], ['ni', 'Net income'], ['eps', 'EPS (diluted)'], ['rnd', 'R&D'], ['cfo', 'Operating cash flow'], ['capex', 'Capital spending'], ['fcf', 'Free cash flow'],
    ['assets', 'Total assets'], ['liab', 'Total liabilities'], ['equity', 'Shareholders’ equity'], ['cash', 'Cash'], ['debt', 'Long-term debt'], ['divps', 'Dividend per share'], ['gm', 'Gross margin %'], ['nm', 'Net margin %'], ['roe', 'Return on equity %']];
  function derive(p) { return { ...p, fcf: fin(p.cfo) && fin(p.capex) ? p.cfo - Math.abs(p.capex) : NaN, gm: p.rev > 0 && fin(p.gp) ? (p.gp / p.rev) * 100 : NaN, nm: p.rev > 0 && fin(p.ni) ? (p.ni / p.rev) * 100 : NaN, roe: p.equity > 0 && fin(p.ni) ? (p.ni / p.equity) * 100 : NaN }; }
  P.FA = {
    title: 'Financial statements', sym: true, src: ['snap', 'sec'], every: 3600000, w: 6, h: 1,
    async render(t) {
      await company(t.sym);
      const s = await companySnap(t.sym);
      if (!s) { t.body.innerHTML = note(`${esc(t.sym)} isn’t in the fundamentals snapshot yet. It covers the largest US-listed companies plus every stock with a free tracking price, refreshed nightly from SEC XBRL filings.`); return; }
      const mode = tab(t, [['annual', 'Annual'], ['quarterly', 'Quarterly']]), per = (mode === 'annual' ? s.annual : s.quarterly).map(derive).slice(-10);
      const label = (p) => (mode === 'annual' ? 'FY' + p.fy : `${p.fp} ${p.fy}`);
      const fmt = (k, v) => (['eps', 'divps'].includes(k) ? fmtNum(v, 2) : ['gm', 'nm', 'roe'].includes(k) ? fmtNum(v, 1) : fmtBig(v, false));
      t.csv = { cols: ['metric'].concat(per.map(label)), rows: FA_ROWS.map(([k, l]) => [l].concat(per.map((p) => p[k]))) };
      t.body.innerHTML = tabs(t, [['annual', 'Annual'], ['quarterly', 'Quarterly']]) + `<canvas id="f${t.id}" class="chart small-chart"></canvas><div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(s.currency || 'USD')}</th>${per.map((p) => `<th class="r">${label(p)}</th>`).join('')}</tr></thead><tbody>${FA_ROWS.map(([k, l]) => `<tr><td>${l}</td>${per.map((p) => `<td class="r">${fmt(k, p[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` +
        note(`From ${esc(s.name)}’s XBRL filings with the SEC, updated ${esc(s.updated)}. Period end dates follow the company’s fiscal calendar.`);
      drawLater(t, 'f' + t.id, (c) => lineChart(c, [{ pts: per.map((p, i) => [i, p.rev]), label: 'Revenue', dots: true }, { pts: per.map((p, i) => [i, p.ni]), label: 'Net income', color: '#38bdf8', dots: true }], { xType: 'num', xTicks: per.map((p, i) => [i, label(p)]), yFmt: (v) => fmtBig(v, false), zero: true }));
    },
  };
  P.DVD = {
    title: 'Dividends', sym: true, src: ['snap', 'hl', 'kraken'], every: 3600000, w: 4,
    async render(t) {
      await company(t.sym);
      const s = await companySnap(t.sym); await uni(); const q = S.resolve(t.sym);
      if (!s) { t.body.innerHTML = note(`${esc(t.sym)} isn’t in the fundamentals snapshot yet.`); return; }
      const rows = s.annual.filter((p) => fin(p.divps) && p.divps > 0).map((p) => ({ fy: p.fy, end: p.end, divps: p.divps, payout: p.eps > 0 ? (p.divps / p.eps) * 100 : NaN })).reverse();
      const last = rows[0], yld = last && q && q.last > 0 ? (last.divps / q.last) * 100 : NaN;
      t.body.innerHTML = (rows.length ? `<div class="cards"><div class="card"><span>Last FY dividend/share</span><b>${fmtNum(last.divps, 2)}</b></div><div class="card"><span>Yield on tracking price</span><b>${fmtNum(yld, 2)}%</b></div><div class="card"><span>Payout ratio</span><b>${fmtNum(last.payout, 0)}%</b></div></div>` : '<div class="pad">No dividends declared in its XBRL filings.</div>') +
        table(t, [{ k: 'fy', label: 'Fiscal year' }, { k: 'end', label: 'Year end' }, { k: 'divps', label: 'Declared per share', right: true, f: (r) => fmtNum(r.divps, 3) }, { k: 'payout', label: 'Payout % of EPS', right: true, f: (r) => fmtNum(r.payout, 0) }], rows);
    },
  };

  // ---------- EQS: screener ----------
  const EQS_FIELDS = [['price', 'Price'], ['mcap', 'Market cap'], ['pe', 'P/E'], ['ps', 'P/S'], ['pb', 'P/B'], ['rev', 'Revenue'], ['revg', 'Revenue growth'], ['margin', 'Net margin'], ['roe', 'ROE'], ['fcfm', 'FCF margin'], ['de', 'Debt/equity'], ['divy', 'Dividend yield'], ['chg', 'Change 24h %']];
  P.EQS = {
    title: 'Equity screener', src: ['snap', 'hl', 'kraken'], every: 120000, w: 12, h: 2,
    async render(t) {
      const [sc] = await Promise.all([S.snap('screener.json', 3600000), uni()]);
      const rows = sc.rows.map((r) => {
        const q = S.resolve(r.t), price = q ? q.last : NaN, usd = (r.currency || 'USD') === 'USD', mcap = usd && price > 0 && r.shares > 0 ? price * r.shares : NaN;
        return { ...r, price, chg: q ? q.chg : NaN, mcap, pe: r.eps > 0 && usd ? price / r.eps : NaN, ps: mcap > 0 && r.rev > 0 ? mcap / r.rev : NaN, pb: mcap > 0 && r.equity > 0 ? mcap / r.equity : NaN,
          revg: r.revPrev > 0 ? r.rev / r.revPrev - 1 : NaN, margin: r.rev > 0 ? r.ni / r.rev : NaN, roe: r.equity > 0 ? r.ni / r.equity : NaN, fcfm: r.rev > 0 && fin(r.cfo) ? (r.cfo - Math.abs(r.capex || 0)) / r.rev : NaN,
          de: r.equity > 0 && fin(r.debt) ? r.debt / r.equity : NaN, divy: price > 0 && r.divps > 0 && usd ? r.divps / price : NaN, go: `${r.t} DES` };
      });
      const expr = t.state.expr == null ? 'mcap > 10e9 and pe < 30 and margin > 10%' : t.state.expr;
      let shown = rows, err = '';
      try { shown = await B().screen(rows, expr); } catch (e) { err = e.message; }
      const pctf = (v) => (fin(v) ? (v * 100).toFixed(1) + '%' : '—');
      t.body.innerHTML = `<form class="inline" data-form="eqs"><input name="expr" value="${esc(expr)}" spellcheck="false"><button>Screen</button><span class="muted small">${shown.length} of ${rows.length} companies. Fields: ${EQS_FIELDS.map((f) => f[0]).join(', ')}. Use and, or, brackets, and % (10% = 0.1).</span></form>${err ? `<div class="err pad">${esc(err)}</div>` : ''}` +
        table(t, [{ k: 't', label: 'Ticker', f: (r) => `<b>${esc(r.t)}</b>` }, { k: 'name', label: 'Company', f: (r) => `<span class="muted">${esc(r.name)}</span>` },
          { k: 'price', label: 'Price', right: true, f: (r) => money(r.price) }, { k: 'chg', label: '24h', right: true, f: (r) => fmtPct(r.chg), cls: (r) => cls(r.chg) }, { k: 'mcap', label: 'Mkt cap', right: true, f: (r) => fmtBig(r.mcap) },
          { k: 'pe', label: 'P/E', right: true, f: (r) => fmtNum(r.pe, 1) }, { k: 'ps', label: 'P/S', right: true, f: (r) => fmtNum(r.ps, 1) }, { k: 'pb', label: 'P/B', right: true, f: (r) => fmtNum(r.pb, 1) },
          { k: 'rev', label: 'Revenue', right: true, f: (r) => fmtBig(r.rev, false) }, { k: 'revg', label: 'Rev growth', right: true, f: (r) => pctf(r.revg), cls: (r) => cls(r.revg) },
          { k: 'margin', label: 'Net margin', right: true, f: (r) => pctf(r.margin) }, { k: 'roe', label: 'ROE', right: true, f: (r) => pctf(r.roe) }, { k: 'fcfm', label: 'FCF margin', right: true, f: (r) => pctf(r.fcfm) },
          { k: 'de', label: 'Debt/eq', right: true, f: (r) => fmtNum(r.de, 2) }, { k: 'divy', label: 'Div yield', right: true, f: (r) => pctf(r.divy) }], shown, { sort: { k: 'mcap', dir: -1 } }) +
        note(`Fundamentals: last fiscal year from SEC XBRL filings (updated ${esc(sc.updated)}). Prices: free tracking prices, so valuation ratios exist only for stocks that have one.`);
    },
  };

  // ---------- CF and CN: filings and company news ----------
  const ITEMS = { '1.01': 'Material agreement', '1.02': 'Agreement ended', '1.05': 'Cybersecurity incident', '2.01': 'Acquisition or sale', '2.02': 'Results', '2.03': 'New debt', '2.05': 'Restructuring', '2.06': 'Impairment', '3.01': 'Listing notice', '4.01': 'Auditor change', '5.02': 'Officers or directors', '5.03': 'Bylaws', '5.07': 'Shareholder vote', '7.01': 'Reg FD', '8.01': 'Other events', '9.01': 'Exhibits' };
  const items = (s) => String(s || '').split(',').filter(Boolean).filter((x) => x !== '9.01').map((x) => ITEMS[x] || x).join(', ');
  P.CF = {
    title: 'Company filings', sym: true, src: ['sec'], every: 600000, w: 6,
    async render(t) {
      const c = await company(t.sym), sub = await S.secSubmissions(c.cik), all = S.filingsOf(sub), form = t.state.form || 'ALL';
      const forms = ['ALL', '10-K', '10-Q', '8-K', '4', 'S-1', 'DEF 14A', 'SCHEDULE 13G', 'SCHEDULE 13D', '20-F', '6-K'];
      const rows = all.filter((f) => form === 'ALL' || f.form === form || f.form.startsWith(form + '/') || (form.startsWith('SCHEDULE') && f.form.replace('SC ', 'SCHEDULE ').startsWith(form)));
      t.body.innerHTML = `<div class="tabs">${forms.map((f) => `<button data-tab="${f}" data-key="form" class="${f === form ? 'on' : ''}">${f}</button>`).join('')}</div>` +
        table(t, [{ k: 'date', label: 'Filed' }, { k: 'form', label: 'Form', f: (r) => `<b>${esc(r.form)}</b>` }, { k: 'desc', label: 'Description', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.form === '8-K' && r.items ? items(r.items) : r.desc)}</a>` }, { k: 'report', label: 'Period' }], rows, { limit: 200 });
    },
  };
  P.CN = {
    title: 'Company news', sym: true, src: ['sec', 'hn', 'gdelt'], every: 600000, w: 4,
    async render(t) {
      const c = await company(t.sym), sub = await S.secSubmissions(c.cik);
      const name = sub.name.replace(/,?\s+(inc|corp|corporation|co|ltd|plc|holdings?)\.?$/i, '');
      const [h, g] = await Promise.allSettled([S.hn(name, 14), S.gdelt(`"${name}"`)]);
      const eights = S.filingsOf(sub).filter((f) => f.form === '8-K').slice(0, 15).map((f) => ({ title: `8-K: ${items(f.items) || f.desc}`, url: f.url, at: Date.parse(f.date + 'T12:00:00Z') / 1000, src: 'SEC filing' }));
      const rows = eights.concat(h.value || [], g.value || []).sort((a, b) => b.at - a.at);
      t.body.innerHTML = table(t, [{ k: 'at', label: 'When', f: (r) => ago(r.at), v: (r) => r.at, csv: (r) => new Date(r.at * 1000).toISOString() }, { k: 'title', label: 'Headline', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>` }, { k: 'src', label: 'Source', f: (r) => `<span class="muted">${esc(r.src)}</span>` }], rows, { limit: 60 }) + geo('gdelt');
    },
  };

  // ---------- PHDC, HDS, SI, ECDR ----------
  const CODE = { P: 'Buy', S: 'Sell' };
  P.PHDC = {
    title: 'Insider trades', src: ['snap'], every: 1800000, w: 6,
    async render(t) {
      const j = await S.snap('insiders.json', 1800000), rows = j.rows.filter((r) => !t.sym || r.t === t.sym).map((r) => ({ ...r, go: `${r.t} DES` }));
      const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10), clusters = {};
      for (const r of j.rows) if (r.code === 'P' && r.date >= since) (clusters[r.t] = clusters[r.t] || new Set()).add(r.owner);
      const cl = Object.entries(clusters).filter(([, s]) => s.size >= 2).map(([k, s]) => `<a data-go="${esc(k)} PHDC">${esc(k)}</a> (${s.size})`);
      t.body.innerHTML = (t.sym ? '' : cl.length ? note(`Cluster buys, last 14 days (2+ insiders buying): ${cl.join(', ')}`) : '') +
        table(t, [{ k: 'date', label: 'Trade date' }, { k: 't', label: 'Ticker', f: (r) => `<b>${esc(r.t)}</b>` }, { k: 'owner', label: 'Insider', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.owner)}</a>` }, { k: 'role', label: 'Role', f: (r) => `<span class="muted">${esc(r.role)}</span>` },
          { k: 'code', label: 'Type', f: (r) => `<b class="${r.code === 'P' ? 'up' : 'down'}">${CODE[r.code] || r.code}</b>` }, { k: 'shares', label: 'Shares', right: true, f: (r) => fmtBig(r.shares, false) }, { k: 'price', label: 'Price', right: true, f: (r) => fmtPrice(r.price) },
          { k: 'value', label: 'Value ($)', right: true, f: (r) => fmtBig(r.value, false) }, { k: 'after', label: 'Owned after', right: true, f: (r) => fmtBig(r.after, false) }], rows, { sort: { k: 'date', dir: -1 }, limit: 300, empty: t.sym ? `No open-market insider buys or sells for ${t.sym} in the last 30 days.` : 'No insider trades in the snapshot.' }) +
        note(`Open-market purchases and sales (Form 4 codes P and S) from SEC filings, last 30 days, updated ${esc(j.updated)}.`);
    },
  };
  P.HDS = {
    title: 'Big holders (5%+)', sym: true, src: ['snap', 'sec'], every: 3600000, w: 4,
    async render(t) {
      await company(t.sym);
      const s = await companySnap(t.sym);
      if (!s) { t.body.innerHTML = note(`${esc(t.sym)} isn’t in the snapshot yet.`); return; }
      t.body.innerHTML = table(t, [{ k: 'name', label: 'Holder', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` }, { k: 'form', label: 'Form' }, { k: 'date', label: 'Filed' }], s.holders || [], { empty: 'No Schedule 13D or 13G filings found.' }) +
        note('Investors who reported owning 5% or more, from Schedule 13D (active) and 13G (passive) filings with the SEC.');
    },
  };
  P.SI = {
    title: 'Short volume', sym: true, src: ['finra', 'snap'], every: 3600000, w: 6,
    async render(t) {
      const [f, s] = await Promise.all([S.finraShort(), companySnap(t.sym)]), today = f.bySym.get(t.sym.replace(/-/g, '.'));
      const hist = s && s.shortvol ? s.shortvol : [];
      const ratio = today && today.total > 0 ? (today.short / today.total) * 100 : NaN;
      const top = [...f.bySym.entries()].filter(([, v]) => v.total > 2e6).map(([k, v]) => ({ k, r: (v.short / v.total) * 100, total: v.total })).sort((a, b) => b.r - a.r).slice(0, 12);
      t.body.innerHTML = `<div class="cards"><div class="card"><span>${esc(t.sym)} short volume ratio ${esc(f.date)}</span><b>${fmtNum(ratio, 1)}%</b></div><div class="card"><span>Short volume</span><b>${today ? fmtBig(today.short, false) : '—'}</b></div><div class="card"><span>Total volume</span><b>${today ? fmtBig(today.total, false) : '—'}</b></div></div>` +
        (hist.length ? `<canvas id="sv${t.id}" class="chart small-chart"></canvas>` : '') + `<h4>Highest short ratio today (2M+ shares traded)</h4>` + bars(top.map((x) => ({ label: x.k, v: x.r, go: `${x.k} SI` })), (v) => fmtNum(v, 1) + '%') +
        note('FINRA daily short sale volume (trades reported to FINRA facilities). It counts shares sold short that day, not total short interest.');
      t.csv = { cols: ['date', 'short', 'total', 'ratio_pct'], rows: hist.map(([d, a, b]) => [d, a, b, b > 0 ? (a / b) * 100 : '']) };
      if (hist.length) drawLater(t, 'sv' + t.id, (c) => lineChart(c, [{ pts: hist.map(([d, a, b]) => [Date.parse(d) / 1000, b > 0 ? (a / b) * 100 : NaN]), label: 'Short ratio %' }], { yFmt: (v) => v.toFixed(0) + '%', area: true }));
    },
  };
  P.ECDR = {
    title: 'IPO pipeline', src: ['snap', 'hl'], every: 1800000, w: 6,
    async render(t) {
      const [j, u] = await Promise.all([S.snap('ipos.json', 1800000), uni()]);
      const pre = u.xyz.filter((r) => r.kind === 'preipo').map((r) => ({ ...r, go: `${r.sym} GP` }));
      t.body.innerHTML = (pre.length ? `<h4>Pre-IPO prices (Hyperliquid perps)</h4>` + table({ state: {} }, quoteCols([{ k: 'vol', label: '24h vol', right: true, f: (r) => fmtBig(r.vol) }]), pre) : '') +
        `<h4>New IPO registrations with the SEC</h4>` + table(t, [{ k: 'date', label: 'Filed' }, { k: 'form', label: 'Form', f: (r) => `<b>${esc(r.form)}</b>` }, { k: 'name', label: 'Company', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` }], j.rows, { sort: { k: 'date', dir: -1 } }) +
        note(`S-1 and F-1 registration statements, last 60 days, updated ${esc(j.updated)}. A filing isn’t a confirmed IPO date.`);
    },
  };

  // ---------- OMON: crypto options ----------
  const MON3 = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  function parseInst(n) { const m = /^([A-Z]+)(?:_USDC)?-(\d{1,2})([A-Z]{3})(\d{2})-([\dd.]+)-([CP])$/.exec(n); if (!m) return null; return { base: m[1], exp: Date.UTC(2000 + +m[4], MON3[m[3]], +m[2], 8) / 1000, strike: parseFloat(m[5].replace('d', '.')), call: m[6] === 'C', expLabel: m[2] + m[3] + m[4] }; }
  P.OMON = {
    title: 'Crypto options', sym: true, defaultSym: 'BTC', src: ['deribit'], every: 60000, w: 12, h: 2,
    async render(t) {
      const base = ['BTC', 'ETH', 'SOL', 'XRP'].includes(t.sym) ? t.sym : 'BTC', cur = base === 'BTC' || base === 'ETH' ? base : 'USDC';
      const { rows } = await S.deribitChain(cur), now = Date.now() / 1000;
      const opts = rows.map((r) => ({ ...r, p: parseInst(r.instrument_name) })).filter((r) => r.p && r.p.base === base && r.p.exp > now);
      const exps = [...new Set(opts.map((o) => o.p.expLabel))].sort((a, b) => opts.find((o) => o.p.expLabel === a).p.exp - opts.find((o) => o.p.expLabel === b).p.exp);
      const exp = exps.includes(t.state.exp) ? t.state.exp : exps[Math.min(2, exps.length - 1)];
      const sel = opts.filter((o) => o.p.expLabel === exp), und = sel.length ? sel[0].underlying_price : NaN, T = sel.length ? (sel[0].p.exp - now) / (365 * 86400) : 0;
      const usd = (o, x) => (cur === 'USDC' ? x : x * o.underlying_price);
      const strikes = [...new Set(sel.map((o) => o.p.strike))].sort((a, b) => a - b);
      const chain = [];
      for (const k of strikes) {
        const c = sel.find((o) => o.p.strike === k && o.p.call), p = sel.find((o) => o.p.strike === k && !o.p.call);
        const gc = c && c.mark_iv > 0 ? await B().option(und, k, T, 0, c.mark_iv / 100, true) : null, gp = p && p.mark_iv > 0 ? await B().option(und, k, T, 0, p.mark_iv / 100, false) : null;
        chain.push({ k, cBid: c ? usd(c, c.bid_price) : NaN, cAsk: c ? usd(c, c.ask_price) : NaN, cIv: c ? c.mark_iv : NaN, cD: gc ? gc.delta : NaN, cOi: c ? c.open_interest : NaN, pBid: p ? usd(p, p.bid_price) : NaN, pAsk: p ? usd(p, p.ask_price) : NaN, pIv: p ? p.mark_iv : NaN, pD: gp ? gp.delta : NaN, pOi: p ? p.open_interest : NaN, gamma: gc ? gc.gamma : NaN, vega: gc ? gc.vega : NaN });
      }
      const near = chain.filter((r) => r.k > und * 0.6 && r.k < und * 1.5);
      let dvol = []; if (base === 'BTC' || base === 'ETH') { try { dvol = await S.deribitDvol(base); } catch (_) { /* optional */ } }
      const atm = near.reduce((b, r) => (!b || Math.abs(r.k - und) < Math.abs(b.k - und) ? r : b), null);
      t.body.innerHTML = `<div class="tools">${['BTC', 'ETH', 'SOL', 'XRP'].map((b) => `<button data-go="${b} OMON" class="${b === base ? 'on' : ''}">${b}</button>`).join('')}<span class="sp"></span>${exps.slice(0, 14).map((e) => `<button data-tab="${e}" data-key="exp" class="${e === exp ? 'on' : ''}">${e}</button>`).join('')}</div>
        <div class="pad small">${base} forward for ${esc(exp)}: <b>${money(und)}</b> · ${fmtNum(T * 365, 1)} days · ATM IV <b>${atm ? fmtNum(atm.cIv, 1) : '—'}%</b>${dvol.length ? ` · DVOL ${fmtNum(dvol[dvol.length - 1][1], 1)}` : ''}</div>
        <div class="split"><div>${table(t, [{ k: 'cOi', label: 'Call OI', right: true, f: (r) => fmtNum(r.cOi, 1) }, { k: 'cD', label: 'Δ', right: true, f: (r) => fmtNum(r.cD, 2) }, { k: 'cIv', label: 'IV %', right: true, f: (r) => fmtNum(r.cIv, 1) },
          { k: 'cBid', label: 'Bid', right: true, f: (r) => money(r.cBid) }, { k: 'cAsk', label: 'Ask', right: true, f: (r) => money(r.cAsk) }, { k: 'k', label: 'Strike', right: true, f: (r) => `<b class="${Math.abs(r.k - und) / und < 0.02 ? 'hl' : ''}">${fmtNum(r.k, r.k < 10 ? 2 : 0)}</b>` },
          { k: 'pBid', label: 'Bid', right: true, f: (r) => money(r.pBid) }, { k: 'pAsk', label: 'Ask', right: true, f: (r) => money(r.pAsk) }, { k: 'pIv', label: 'IV %', right: true, f: (r) => fmtNum(r.pIv, 1) }, { k: 'pD', label: 'Δ', right: true, f: (r) => fmtNum(r.pD, 2) }, { k: 'pOi', label: 'Put OI', right: true, f: (r) => fmtNum(r.pOi, 1) }], near, { sort: { k: 'k', dir: 1 } })}</div>
        <div><h4>Volatility smile</h4><canvas id="sm${t.id}" class="chart"></canvas>${dvol.length ? `<h4>${base} DVOL, 30 days</h4><canvas id="dv${t.id}" class="chart small-chart"></canvas>` : ''}</div></div>` +
        note('Deltas are Black-Scholes values from each option’s mark IV (Terminal Zero’s own calculation). Stock options aren’t available free without a key, so this covers crypto options from Deribit.');
      drawLater(t, 'sm' + t.id, (c) => lineChart(c, [{ pts: near.filter((r) => r.cIv > 0).map((r) => [r.k, r.cIv]), label: 'Calls', dots: true }, { pts: near.filter((r) => r.pIv > 0).map((r) => [r.k, r.pIv]), label: 'Puts', color: '#38bdf8', dots: true }], { xType: 'num', yFmt: (v) => v.toFixed(0) + '%' }));
      if (dvol.length) drawLater(t, 'dv' + t.id, (c) => lineChart(c, [{ pts: dvol, label: 'DVOL' }], { yFmt: (v) => v.toFixed(0), area: true }));
    },
  };

  // ---------- CRYPTO ----------
  P.CRYPTO = {
    title: 'Crypto overview', src: ['coingecko', 'hl', 'bybit', 'bnfut', 'binance', 'coinbase', 'kraken', 'llama', 'mempool', 'fng'], every: 60000, w: 8, h: 2,
    async render(t) {
      const mode = tab(t, [['over', 'Overview'], ['top', 'Top 100'], ['fund', 'Funding & OI'], ['venues', 'Across exchanges'], ['defi', 'DeFi']]);
      let html = tabs(t, [['over', 'Overview'], ['top', 'Top 100'], ['fund', 'Funding & OI'], ['venues', 'Across exchanges'], ['defi', 'DeFi']]);
      if (mode === 'over') {
        const [g, f, m] = await Promise.allSettled([S.cgGlobal(), S.fearGreed(), S.mempoolStats()]);
        const G = g.value, F = f.value, M = m.value;
        html += `<div class="cards">${G ? `<div class="card"><span>Total market cap</span><b>${fmtBig(G.total_market_cap.usd)}</b><i class="${cls(G.market_cap_change_percentage_24h_usd)}">${fmtPct(G.market_cap_change_percentage_24h_usd)} 24h</i></div>
          <div class="card"><span>24h volume</span><b>${fmtBig(G.total_volume.usd)}</b></div><div class="card"><span>BTC dominance</span><b>${fmtNum(G.market_cap_percentage.btc, 1)}%</b></div><div class="card"><span>ETH dominance</span><b>${fmtNum(G.market_cap_percentage.eth, 1)}%</b></div>` : ''}
          ${F ? `<div class="card"><span>Fear &amp; Greed</span><b>${esc(F[0].value)}</b><i>${esc(F[0].value_classification)}</i></div>` : ''}
          ${M ? `<div class="card"><span>Bitcoin fees (sat/vB)</span><b>${M.fees.fastestFee} / ${M.fees.hourFee}</b><i>fast / 1 hour</i></div><div class="card"><span>Hashrate</span><b>${fmtNum(M.hashrate / 1e18, 0)} EH/s</b></div><div class="card"><span>Block height</span><b>${fmtNum(M.height, 0)}</b></div>` : ''}</div>`;
        if (F) html += `<canvas id="fg${t.id}" class="chart small-chart"></canvas>`;
        t.body.innerHTML = html + (G ? note('Market data by CoinGecko.') : '');
        if (F) drawLater(t, 'fg' + t.id, (c) => lineChart(c, [{ pts: F.map((x) => [+x.timestamp, +x.value]).reverse(), label: 'Fear & Greed (0 fear – 100 greed)' }], { yFmt: (v) => v.toFixed(0), area: true }));
        return;
      }
      if (mode === 'top') {
        const rows = (await S.cgMarkets()).map((c) => ({ ...c, go: `${c.symbol.toUpperCase()} GP` }));
        html += table(t, [{ k: 'market_cap_rank', label: '#', right: true }, { k: 'name', label: 'Coin', f: (r) => `<b>${esc(r.symbol.toUpperCase())}</b> <span class="muted">${esc(r.name)}</span>` }, { k: 'current_price', label: 'Price', right: true, f: (r) => money(r.current_price) },
          { k: 'price_change_percentage_24h_in_currency', label: '24h', right: true, f: (r) => fmtPct(r.price_change_percentage_24h_in_currency), cls: (r) => cls(r.price_change_percentage_24h_in_currency) },
          { k: 'price_change_percentage_7d_in_currency', label: '7d', right: true, f: (r) => fmtPct(r.price_change_percentage_7d_in_currency), cls: (r) => cls(r.price_change_percentage_7d_in_currency) },
          { k: 'market_cap', label: 'Market cap', right: true, f: (r) => fmtBig(r.market_cap) }, { k: 'total_volume', label: 'Volume', right: true, f: (r) => fmtBig(r.total_volume) }], rows) + note('Market data by CoinGecko.');
      } else if (mode === 'fund') {
        const [hl, by, bn] = await Promise.allSettled([S.hlCore(), S.bybitLinear(), S.binanceFunding()]);
        const map = new Map();
        for (const r of hl.value || []) map.set(r.sym, { sym: r.sym, last: r.last, oi: r.oi, vol: r.vol, hl: r.funding });
        for (const r of by.value || []) { const x = map.get(r.sym) || { sym: r.sym, last: r.last }; x.by = r.funding; x.byOi = r.oi; map.set(r.sym, x); }
        for (const r of bn.value || []) { const x = map.get(r.sym); if (x) x.bn = r.funding; }
        const rows = [...map.values()].filter((r) => r.vol > 1e6 || r.byOi > 1e7).map((r) => ({ ...r, go: `${r.sym} GP` }));
        const fr = (v) => (fin(v) ? (v * 100).toFixed(4) + '%' : '—');
        html += table(t, [{ k: 'sym', label: 'Coin', f: (r) => `<b>${esc(r.sym)}</b>` }, { k: 'last', label: 'Price', right: true, f: (r) => money(r.last) },
          { k: 'hl', label: 'Hyperliquid /h', right: true, f: (r) => fr(r.hl), cls: (r) => cls(r.hl) }, { k: 'by', label: 'Bybit /h', right: true, f: (r) => fr(r.by), cls: (r) => cls(r.by) }, { k: 'bn', label: 'Binance /h', right: true, f: (r) => fr(r.bn), cls: (r) => cls(r.bn) },
          { k: 'oi', label: 'HL open interest', right: true, f: (r) => fmtBig(r.oi) }, { k: 'byOi', label: 'Bybit OI', right: true, f: (r) => fmtBig(r.byOi) }], rows, { sort: { k: 'oi', dir: -1 }, limit: 80 }) +
          note('Funding per hour (Bybit and Binance charge every 8 hours; shown divided by 8). Positive: longs pay shorts.') + geo('bnfut');
      } else if (mode === 'venues') {
        const coins = [['BTC', 'BTCUSDT', 'BTC-USD', 'XBTUSD'], ['ETH', 'ETHUSDT', 'ETH-USD', 'ETHUSD'], ['SOL', 'SOLUSDT', 'SOL-USD', 'SOLUSD'], ['XRP', 'XRPUSDT', 'XRP-USD', 'XRPUSD']];
        const [bn, hl, by] = await Promise.allSettled([S.binanceTickers(coins.map((c) => c[1])), S.hlCore(), S.bybitLinear()]);
        const rows = await Promise.all(coins.map(async ([sym, b, cb, kr]) => {
          const [c, k] = await Promise.allSettled([S.coinbaseSpot(cb), S.krakenSpot(kr)]);
          const r = { sym, binance: ((bn.value || []).find((x) => x.sym === b) || {}).last, coinbase: c.value, kraken: k.value, hyperliquid: ((hl.value || []).find((x) => x.sym === sym) || {}).last, bybit: ((by.value || []).find((x) => x.sym === sym) || {}).last };
          const v = [r.binance, r.coinbase, r.kraken, r.hyperliquid, r.bybit].filter((x) => x > 0); r.spread = v.length > 1 ? (Math.max(...v) / Math.min(...v) - 1) * 100 : NaN;
          return r;
        }));
        html += table(t, [{ k: 'sym', label: 'Coin', f: (r) => `<b>${r.sym}</b>` }, ...['binance', 'coinbase', 'kraken', 'bybit', 'hyperliquid'].map((k) => ({ k, label: k[0].toUpperCase() + k.slice(1), right: true, f: (r) => money(r[k]) })), { k: 'spread', label: 'Max gap', right: true, f: (r) => fmtNum(r.spread, 3) + '%' }], rows) +
          note('Spot on Binance (USDT), Coinbase and Kraken (USD); perpetuals on Bybit and Hyperliquid.');
      } else {
        const [ch, stb, dx] = await Promise.allSettled([S.llamaChains(), S.llamaStables(), S.llamaDexs()]);
        const tot = (ch.value || []).reduce((s, c) => s + c.tvl, 0);
        html += `<div class="cards"><div class="card"><span>DeFi TVL (all chains)</span><b>${fmtBig(tot)}</b></div>${dx.value ? `<div class="card"><span>DEX volume 24h</span><b>${fmtBig(dx.value.total24h)}</b><i class="${cls(dx.value.change_1d)}">${fmtPct(dx.value.change_1d)}</i></div>` : ''}
          ${stb.value ? `<div class="card"><span>Stablecoins</span><b>${fmtBig(stb.value.reduce((s, x) => s + (x.cap || 0), 0))}</b></div>` : ''}</div><div class="split"><div><h4>TVL by chain</h4>${bars((ch.value || []).slice(0, 15).map((c) => ({ label: c.name, v: c.tvl })), (v) => fmtBig(v))}</div>
          <div><h4>Largest stablecoins (7-day change)</h4>${table(t, [{ k: 'sym', label: 'Coin', f: (r) => `<b>${esc(r.sym)}</b>` }, { k: 'cap', label: 'Supply', right: true, f: (r) => fmtBig(r.cap) }, { k: 'chg', label: '7d', right: true, f: (r) => fmtPct(r.prev > 0 ? (r.cap / r.prev - 1) * 100 : NaN), v: (r) => (r.prev > 0 ? r.cap / r.prev - 1 : NaN) }], (stb.value || []).slice(0, 12))}</div></div>` + note('DeFi data by DefiLlama.');
      }
      t.body.innerHTML = html;
    },
  };

  // ---------- N: news ----------
  const HN_Q = ['stock market', 'federal reserve', 'inflation', 'bitcoin', 'earnings', 'ipo', 'tariffs', 'economy', 'treasury yields', 'oil prices'];
  P.N = {
    title: 'Top news', src: ['hn', 'gdelt', 'snap', 'fedreg'], every: 300000, w: 6,
    async render(t) {
      const mode = tab(t, [['mkts', 'Markets'], ['cb', 'Central banks & regulators'], ['world', 'World (GDELT)'], ['rules', 'US rules']]);
      let rows = [], extra = '';
      if (mode === 'mkts') { const all = await Promise.allSettled(HN_Q.map((q) => S.hn(q, 2))); const seen = new Set(); for (const r of all) for (const x of r.value || []) if (!seen.has(x.url)) { seen.add(x.url); rows.push(x); } }
      else if (mode === 'cb') { const j = await S.snap('press.json', 900000); rows = j.rows; extra = note(`Press releases from the Fed, ECB, Bank of England, RBI, SEC, CFTC, IMF, BIS and US Treasury, updated ${esc(j.updated)}.`); }
      else if (mode === 'world') { rows = await S.gdelt('(economy OR markets OR inflation OR "central bank" OR stocks)').catch(() => []); extra = geo('gdelt'); }
      else rows = await S.fedRegister();
      rows.sort((a, b) => b.at - a.at);
      t.body.innerHTML = tabs(t, [['mkts', 'Markets'], ['cb', 'Central banks & regulators'], ['world', 'World (GDELT)'], ['rules', 'US rules']]) +
        table(t, [{ k: 'at', label: 'When', f: (r) => ago(r.at), v: (r) => r.at, csv: (r) => new Date(r.at * 1000).toISOString() }, { k: 'title', label: 'Headline', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>` }, { k: 'src', label: 'Source', f: (r) => `<span class="muted">${esc(r.src)}</span>` }], rows, { limit: 80, empty: 'No stories loaded from this network.' }) + extra;
    },
  };

  // ---------- COMP: compare, beta, correlation ----------
  P.COMP = {
    title: 'Compare, beta and correlation', src: ['hl', 'kraken', 'binance'], every: 600000, w: 6,
    async render(t) {
      await uni();
      const st = t.state, list = (st.list || (t.sym ? [t.sym].concat(U.STATE.compare.filter((x) => x !== t.sym)).slice(0, 5) : U.STATE.compare)).slice(0, 8), days = st.days || 365;
      const got = await Promise.all(list.map(async (s) => { const r = S.resolve(s); if (!r) return { s, err: 'not available' }; try { return { s, r, d: (await S.daily(r)).filter((p) => p[0] >= Date.now() / 1000 - days * 86400) }; } catch (e) { return { s, err: e.message }; } }));
      const ok = got.filter((g) => g.d && g.d.length > 5);
      const stats = await Promise.all(ok.map((g) => B().stats(g.d, g.r.kind === 'crypto' ? 365 : 252)));
      const betas = await Promise.all(ok.map((g) => B().beta(g.d, ok[0].d)));
      const matrix = await B().corr(ok.map((g) => g.d));
      const rows = ok.map((g, i) => ({ sym: g.s, ...stats[i], beta: betas[i].beta }));
      t.body.innerHTML = `<form class="inline" data-form="comp"><input name="list" value="${esc(list.join(' '))}" spellcheck="false"><select name="days">${[[90, '3 months'], [180, '6 months'], [365, '1 year'], [730, '2 years']].map(([d, l]) => `<option value="${d}" ${d === days ? 'selected' : ''}>${l}</option>`).join('')}</select><button>Compare</button></form>
        <canvas id="cp${t.id}" class="chart"></canvas>` +
        table(t, [{ k: 'sym', label: 'Symbol', f: (r) => `<b>${esc(r.sym)}</b>` }, { k: 'totalReturn', label: 'Return', right: true, f: (r) => fmtPct(r.totalReturn * 100), cls: (r) => cls(r.totalReturn) }, { k: 'annVol', label: 'Volatility (yr)', right: true, f: (r) => fmtNum(r.annVol * 100, 1) + '%' },
          { k: 'sharpe', label: 'Sharpe', right: true, f: (r) => fmtNum(r.sharpe, 2) }, { k: 'maxDrawdown', label: 'Max drawdown', right: true, f: (r) => fmtNum(r.maxDrawdown * 100, 1) + '%', cls: () => 'down' }, { k: 'var95', label: '1-day VaR 95%', right: true, f: (r) => fmtNum(r.var95 * 100, 2) + '%' },
          { k: 'beta', label: `Beta vs ${esc(ok[0] ? ok[0].s : '')}`, right: true, f: (r) => fmtNum(r.beta, 2) }], rows) +
        `<h4>Correlation of daily returns</h4><div class="tbl-wrap"><table class="tbl corr"><thead><tr><th></th>${ok.map((g) => `<th class="r">${esc(g.s)}</th>`).join('')}</tr></thead><tbody>${ok.map((g, i) => `<tr><td><b>${esc(g.s)}</b></td>${matrix[i].map((v) => `<td class="r" style="background:${fin(v) ? (v >= 0 ? `rgba(34,197,94,${Math.abs(v) * 0.5})` : `rgba(239,68,68,${Math.abs(v) * 0.5})`) : ''}">${fmtNum(v, 2)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` +
        got.filter((g) => g.err).map((g) => note(`${esc(g.s)}: ${esc(g.err)}`)).join('') + note('Calculated by Terminal Zero from daily closes on days both markets have a price. Past results don’t predict future ones.');
      drawLater(t, 'cp' + t.id, (c) => lineChart(c, ok.map((g) => ({ pts: Z.rebase(g.d), label: g.s })), { yFmt: (v) => v.toFixed(0) }));
    },
  };

  // ---------- PORT: portfolio ----------
  P.PORT = {
    title: 'Portfolio (paper)', src: ['hl', 'kraken', 'binance'], every: 15000, w: 6,
    async render(t) {
      await uni();
      const tx = U.STATE.txns, syms = [...new Set(tx.map((x) => x.sym))], prices = {};
      for (const s of syms) prices[s] = S.lastPrice(s);
      let p, err = '';
      try { p = await B().portfolio(tx, prices); } catch (e) { err = e.message; p = { rows: [], value: 0, cost: 0, pnl: 0, realized: 0, pnlPct: 0 }; }
      t.body.innerHTML = `<form class="inline" data-form="txn"><select name="side"><option>BUY</option><option>SELL</option></select><input name="sym" placeholder="Symbol" size="8" required><input name="qty" type="number" step="any" placeholder="Qty" required><input name="price" type="number" step="any" placeholder="Price (blank = now)"><button>Add</button></form>${err ? `<div class="err pad">${esc(err)}</div>` : ''}
        <div class="cards"><div class="card"><span>Value</span><b>${money(p.value)}</b></div><div class="card"><span>Unrealized P&amp;L</span><b class="${cls(p.pnl)}">${money(p.pnl)}</b><i>${fmtPct(p.pnlPct * 100)}</i></div><div class="card"><span>Realized P&amp;L</span><b class="${cls(p.realized)}">${money(p.realized)}</b></div></div>` +
        table(t, [{ k: 'sym', label: 'Symbol', f: (r) => `<b>${esc(r.sym)}</b>` }, { k: 'qty', label: 'Qty', right: true, f: (r) => fmtNum(r.qty, 4) }, { k: 'avg', label: 'Avg cost', right: true, f: (r) => money(r.avg) }, { k: 'price', label: 'Price', right: true, f: (r) => (r.priced ? money(r.price) : '—') },
          { k: 'value', label: 'Value', right: true, f: (r) => money(r.value) }, { k: 'pnl', label: 'P&L', right: true, f: (r) => money(r.pnl), cls: (r) => cls(r.pnl) }, { k: 'weight', label: 'Weight', right: true, f: (r) => fmtNum(r.weight * 100, 1) + '%' }], p.rows.map((r) => ({ ...r, go: `${r.sym} GP` })), { empty: 'No holdings yet. Add a buy above (prices are paper, nothing is traded).' }) +
        (tx.length ? `<details><summary>${tx.length} transactions</summary>${table({ state: {} }, [{ k: 'when', label: 'When' }, { k: 'side', label: 'Side' }, { k: 'sym', label: 'Symbol' }, { k: 'qty', label: 'Qty', right: true }, { k: 'price', label: 'Price', right: true, f: (r) => money(r.price) }, { k: 'x', label: '', f: (r) => `<button class="x" data-deltx="${r.i}">✕</button>` }], tx.map((x, i) => ({ ...x, i })).reverse())}</details>` : '') +
        note('A paper portfolio: values use free tracking prices and every calculation runs on this device. Average-cost accounting in exact fixed-point money.');
    },
  };

  // ---------- ALRT: alerts ----------
  const KINDS = [['above', 'Price rises above'], ['below', 'Price falls below'], ['up', 'Rises % from now'], ['down', 'Falls % from now'], ['funding', 'Funding |rate| ≥ %/h']];
  P.ALRT = {
    title: 'Alerts', src: ['hl', 'kraken'], every: 15000, w: 6,
    async render(t) {
      await uni();
      const rows = U.STATE.alerts.map((a) => ({ ...a, now: S.lastPrice(a.sym) }));
      t.body.innerHTML = `<form class="inline" data-form="alert"><input name="sym" placeholder="Symbol" size="8" required><select name="kind">${KINDS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input name="value" type="number" step="any" placeholder="Level or %" required><button>Add alert</button>
        <button type="button" data-a="notify">${typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'Notifications on' : 'Turn on notifications'}</button></form>` +
        table(t, [{ k: 'sym', label: 'Symbol', f: (r) => `<b>${esc(r.sym)}</b>` }, { k: 'kind', label: 'When', f: (r) => esc((KINDS.find((k) => k[0] === r.kind) || [])[1] || r.kind) }, { k: 'value', label: 'Level', right: true, f: (r) => fmtNum(r.value, 4) },
          { k: 'now', label: 'Now', right: true, f: (r) => money(r.now) }, { k: 'armed', label: 'State', f: (r) => (r.armed ? '<span class="st open">armed</span>' : `<button data-rearm="${r.id}">Re-arm</button>`) }, { k: 'x', label: '', f: (r) => `<button class="x" data-delalert="${r.id}">✕</button>` }], rows, { empty: 'No alerts. Alerts are checked every 15 seconds while this page is open.' }) +
        (U.STATE.fired.length ? `<h4>Fired</h4>` + table({ state: {} }, [{ k: 'at', label: 'When', f: (r) => ago(r.at / 1000) }, { k: 'text', label: 'Alert' }], U.STATE.fired.slice(-20).reverse()) : '') +
        note('Alerts run in this tab (or in the native binary’s tab) while it is open. Nothing is sent anywhere.');
    },
  };

  // ---------- BBXL: export ----------
  const DATASETS = [['treasury-curve', 'US Treasury par yield curve, daily'], ['screener', 'Fundamentals for the screener universe'], ['insiders', 'Insider buys and sells, last 30 days'], ['ipos', 'S-1 and F-1 registrations, last 60 days'], ['us-macro', 'US macro series (FRED, BLS)'], ['calendar', 'Economic calendar'], ['press', 'Central bank and regulator press releases']];
  P.BBXL = {
    title: 'Export and spreadsheet links', src: ['snap'], every: 3600000, w: 6,
    async render(t) {
      const man = await S.snap('manifest.json', 600000).catch(() => null);
      t.csv = { cols: ['dataset', 'csv_url', 'json_url'], rows: DATASETS.map(([k]) => [k, S.SNAP + 'csv/' + k + '.csv', S.SNAP + k + '.json']) };
      t.body.innerHTML = `<p class="pad">Every panel has a <b>CSV</b> button. These datasets also update on their own, so you can pull them straight into Google Sheets with <code>IMPORTDATA</code>, or into Excel with <i>Data → From Web</i>:</p>` +
        table(t, [{ k: 'k', label: 'Dataset', f: (r) => `<b>${r.k}</b><div class="muted small">${esc(r.d)}</div>` }, { k: 'f', label: 'Google Sheets formula', f: (r) => `<code class="copy" data-copy='=IMPORTDATA("${S.SNAP}csv/${r.k}.csv")'>=IMPORTDATA("${esc(S.SNAP)}csv/${r.k}.csv")</code>` },
          { k: 'u', label: 'Updated', f: (r) => esc(r.u) }], DATASETS.map(([k, d]) => ({ k, d, u: man && man.files[k + '.json'] ? man.files[k + '.json'].updated : '' }))) +
        note('Click a formula to copy it. The data is public: from the SEC, US Treasury, FRED, BLS and the central banks named in each file.');
    },
  };

  // ---------- WETR: weather ----------
  const CITIES = [['New York', 40.71, -74.01], ['Chicago', 41.88, -87.63], ['Houston', 29.76, -95.37], ['Atlanta', 33.75, -84.39], ['Boston', 42.36, -71.06], ['Dallas', 32.78, -96.8]];
  const AG = [['Iowa (corn)', 41.6, -93.6], ['Kansas (wheat)', 37.69, -97.34], ['Mato Grosso, Brazil (soy)', -15.6, -56.1], ['Punjab, India (wheat)', 30.9, 75.85], ['Kharkiv, Ukraine (wheat)', 49.99, 36.23], ['New South Wales (wheat)', -33.87, 147.2]];
  P.WETR = {
    title: 'Weather and degree days', src: ['meteo'], every: 3600000, w: 6,
    async render(t) {
      const mode = tab(t, [['energy', 'Energy (US degree days)'], ['ag', 'Crop regions']]);
      if (mode === 'energy') {
        const rows = await Promise.all(CITIES.map(async ([n, la, lo]) => { const d = await S.weather(la, lo); let h = 0, c = 0; for (const tf of d.temperature_2m_mean) { const x = Z.degreeDays(tf); h += x.hdd; c += x.cdd; } return { n, hdd: h, cdd: c, mean: d.temperature_2m_mean.reduce((s, x) => s + x, 0) / d.temperature_2m_mean.length, series: d.temperature_2m_mean }; }));
        t.body.innerHTML = tabs(t, [['energy', 'Energy (US degree days)'], ['ag', 'Crop regions']]) + table(t, [{ k: 'n', label: 'City' }, { k: 'mean', label: 'Avg °F, next 14 days', right: true, f: (r) => fmtNum(r.mean, 1) },
          { k: 'hdd', label: 'Heating degree days', right: true, f: (r) => fmtNum(r.hdd, 0) }, { k: 'cdd', label: 'Cooling degree days', right: true, f: (r) => fmtNum(r.cdd, 0) }, { k: 's', label: 'Trend', f: (r) => U.spark(r.series), csv: () => '' }], rows) +
          note('Degree days (base 65 °F) drive gas and power demand: more heating degree days, more gas burned. Forecasts by Open-Meteo.');
      } else {
        const rows = await Promise.all(AG.map(async ([n, la, lo]) => { const d = await S.weather(la, lo); return { n, tmax: Math.max(...d.temperature_2m_max), tmin: Math.min(...d.temperature_2m_min), rain: d.precipitation_sum.reduce((s, x) => s + (x || 0), 0) }; }));
        t.body.innerHTML = tabs(t, [['energy', 'Energy (US degree days)'], ['ag', 'Crop regions']]) + table(t, [{ k: 'n', label: 'Region' }, { k: 'tmax', label: 'Max °F (14 days)', right: true, f: (r) => fmtNum(r.tmax, 0) }, { k: 'tmin', label: 'Min °F', right: true, f: (r) => fmtNum(r.tmin, 0) }, { k: 'rain', label: 'Rain (mm, 14 days)', right: true, f: (r) => fmtNum(r.rain, 0) }], rows) + note('Forecasts by Open-Meteo.');
      }
    },
  };

  // ---------- HOURS: market hours ----------
  P.HOURS = {
    title: 'Market hours and holidays', src: ['nager'], every: 30000, w: 6,
    async render(t) {
      const year = new Date().getUTCFullYear(), hol = {};
      await Promise.all([...new Set(Z.EXCHANGES.map((e) => e.cc))].map(async (cc) => { try { const h = await S.holidays(cc, year); hol[cc] = new Set(h.map((x) => x[0])); } catch (_) { hol[cc] = new Set(); } }));
      const ses = await B().sessions(Date.now() / 1000, hol), byId = new Map(ses.map((s) => [s.id, s]));
      const rows = Z.EXCHANGES.map((e) => ({ ...e, ...byId.get(e.id) }));
      const mins = (m) => (m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`);
      t.body.innerHTML = table(t, [{ k: 'id', label: 'Exchange', f: (r) => `<b>${esc(r.id)}</b> <span class="muted">${esc(r.name)}</span>` }, { k: 'city', label: 'City' }, { k: 'local', label: 'Local time', right: true },
        { k: 'state', label: 'Now', f: (r) => `<span class="st ${r.state}">${r.state}</span>` }, { k: 'minutes', label: 'Changes in', right: true, f: (r) => (r.state === 'open' ? 'closes ' : r.state === 'lunch' ? 'reopens ' : 'opens ') + mins(r.minutes) },
        { k: 'hours', label: 'Hours (local)', f: (r) => `${String(Math.floor(r.open / 60)).padStart(2, '0')}:${String(r.open % 60).padStart(2, '0')}–${String(Math.floor(r.close / 60)).padStart(2, '0')}:${String(r.close % 60).padStart(2, '0')}${r.l1 ? ' (lunch)' : ''}` }], rows, { sort: { k: 'state', dir: -1 } }) +
        note('Regular sessions; holidays are each country’s public holidays from Nager.Date, and exchanges may close on extra days. Daylight-saving rules are built in.');
    },
  };

  // ---------- SRC and HELP ----------
  P.SRC = {
    title: 'Data sources status', src: ['snap'], every: 10000, w: 12,
    async render(t) {
      const man = await S.snap('manifest.json', 600000).catch(() => null);
      const rows = Object.entries(S.SOURCES).map(([id, [name, what, url]]) => ({ id, name, what, url, ...S.status[id], geo: S.GEO[id] || '' }));
      t.body.innerHTML = (S.IN_INDIA ? note('<b>Visitors in India:</b> Polymarket and Kalshi block Indian visitors, and GDELT and Binance futures often can’t be reached from Indian networks. Those panels show other sources instead; everything else works.') : '') +
        table(t, [{ k: 'name', label: 'Source', f: (r) => `<a href="${safeUrl(r.url)}" target="_blank" rel="noopener"><b>${esc(r.name)}</b></a>` }, { k: 'what', label: 'Provides', f: (r) => `<span class="muted">${esc(r.what)}</span>` },
          { k: 'state', label: 'Status', f: (r) => `<span class="st ${r.state === 'ok' ? 'open' : r.state === 'error' ? 'holiday' : 'closed'}">${r.state === 'idle' ? 'not used yet' : r.state}</span>` }, { k: 'at', label: 'Last load', f: (r) => (r.at ? ago(r.at / 1000) : '') }, { k: 'error', label: 'Note', f: (r) => esc(r.error ? r.error + (r.geo ? ' — ' + r.geo : '') : '') }], rows) +
        (man ? `<h4>Snapshots</h4>` + table({ state: {} }, [{ k: 'f', label: 'File' }, { k: 'u', label: 'Updated' }, { k: 'n', label: 'Rows', right: true }, { k: 'e', label: 'Note' }], Object.entries(man.files).map(([f, x]) => ({ f, u: x.updated, n: x.rows, e: x.error || '' }))) : '') +
        note('No keys, no accounts, no trackers. Your browser talks to each source directly; your watchlist, portfolio and alerts stay on this device.');
    },
  };
  P.HELP = {
    title: 'Help', every: 3600000, w: 6, h: 2,
    async render(t) {
      t.csv = { cols: ['command', 'what it shows'], rows: Object.entries(Z.FUNCTIONS) };
      t.body.innerHTML = `<div class="pad"><p>Type a command in the bar at the top, like <code>NVDA DES</code>, <code>ECO</code>, <code>BTC OMON</code> or <code>NIFTY GP</code>, then press Enter. Press <kbd>/</kbd> to jump to the bar. Each command opens a panel; drag the size buttons in a panel’s header, and use <b>Share</b> to copy a link to your whole screen.</p></div>` +
        table(t, [{ k: 0, label: 'Command', f: (r) => `<a data-go="${r[0]}"><b>${r[0]}</b></a>` }, { k: 1, label: 'What it shows', f: (r) => esc(r[1]) }, { k: 2, label: 'Needs a symbol', f: (r) => (P[r[0]] && P[r[0]].sym ? 'yes' : '') }], Object.entries(Z.FUNCTIONS)) +
        `<div class="pad"><p><b>Symbols:</b> US stocks and ETFs (NVDA, AAPL, TSLA, SMH), indices (SP500, XYZ100, NIFTY, JP225, KR200, IBOV, VIX, DXY), commodities (GOLD, SILVER, CL, BRENTOIL, NATGAS, COPPER), FX (EURUSD, USDJPY, GBPUSD), crypto (BTC, ETH, SOL), pre-IPO (OPENAI, ANT, SPCX) and Indian names (RELIANCE, JIO).</p>
        <p>Terminal Zero is free and open source, built by <a href="https://x.com/intent/follow?screen_name=RitOnchain" target="_blank" rel="noopener">@RitOnchain</a>. It is for information and learning, not financial advice. Market data belongs to its sources.</p></div>`;
    },
  };

  root.TZP = P;
})(typeof window !== 'undefined' ? window : globalThis);
