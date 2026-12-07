/* PocketPulse front-end — no framework, just the API and a little care. */

const CURRENCY = {
  usd: { symbol: '$', code: 'USD' },
  cny: { symbol: '¥', code: 'CNY' },
  eur: { symbol: '€', code: 'EUR' },
  gbp: { symbol: '£', code: 'GBP' },
};

const ALLOC_COLORS = ['#0b8a57', '#8bc53f', '#e2a94f', '#5a4bc0', '#4b8fd6', '#c96f4a', '#7a9e8e', '#b9a7d6'];

const state = {
  address: null,
  currency: 'usd',
  digest: null,
  showAllHoldings: false,
  showAllSwaps: false,
  loadingTimer: null,
};

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html != null) node.innerHTML = html;
  return node;
};

const shortAddr = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '—');

function money(value, { decimals, sign = false } = {}) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v = Number(value);
  const abs = Math.abs(v);
  const d = decimals ?? (abs !== 0 && abs < 1 ? 4 : 2);
  const body = abs.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const prefix = v < 0 ? '-' : sign && v > 0 ? '+' : '';
  return `${prefix}${CURRENCY[state.currency].symbol}${body}`;
}

function amount(n, symbol) {
  if (n == null) return '—';
  const v = Number(n);
  let body;
  if (v >= 1e9) body = (v / 1e9).toFixed(2) + 'B';
  else if (v >= 1e6) body = (v / 1e6).toFixed(2) + 'M';
  else if (v >= 1000) body = v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  else if (v >= 1) body = v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  else body = v.toPrecision(3);
  return symbol ? `${body} ${symbol}` : body;
}

const pct = (n, digits = 1) => (n == null ? '—' : `${n > 0 ? '+' : ''}${Number(n).toFixed(digits)}%`);

function timeAgo(iso) {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => node.classList.remove('show'), 2200);
}

/* ---------------- data ---------------- */

async function load(address) {
  const clean = (address || '').trim();
  if (!clean) return;
  state.address = clean;
  state.showAllHoldings = false;
  state.showAllSwaps = false;
  showLoading(true);
  startLoadingSteps();
  try {
    const res = await fetch(`/api/wallet/${encodeURIComponent(clean)}?currency=${state.currency}`);
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error || 'We could not read that wallet.');
    state.digest = json.data;
    render(json.data);
    showView('results');
    const url = new URL(location.href);
    url.searchParams.set('address', clean);
    if (state.currency !== 'usd') url.searchParams.set('currency', state.currency);
    else url.searchParams.delete('currency');
    history.replaceState(null, '', url);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    $('#error-message').textContent = err.message || 'Please check the address and try again.';
    showView('error');
  } finally {
    stopLoadingSteps();
    showLoading(false);
  }
}

const LOADING_STEPS = [
  'Reading balances from Solana',
  'Pricing every coin with CoinGecko',
  'Checking each swap at its exact minute',
  'Writing your plain-English summary',
];

function startLoadingSteps() {
  let i = 0;
  $('#loading-step').textContent = LOADING_STEPS[0];
  clearInterval(state.loadingTimer);
  state.loadingTimer = setInterval(() => {
    i = (i + 1) % LOADING_STEPS.length;
    const node = $('#loading-step');
    node.style.opacity = 0;
    setTimeout(() => {
      node.textContent = LOADING_STEPS[i];
      node.style.opacity = 1;
    }, 160);
  }, 2400);
}
function stopLoadingSteps() {
  clearInterval(state.loadingTimer);
}

function showLoading(on) {
  $('#loading').hidden = !on;
  if (on) $('#hero').hidden = false;
}
function showView(view) {
  $('#hero').hidden = view !== 'hero';
  $('#results').hidden = view !== 'results';
  $('#error').hidden = view !== 'error';
  if (view === 'hero') {
    $('#hero').hidden = false;
    state.digest = null;
  }
}

/* ---------------- render ---------------- */

function render(d) {
  renderTotal(d);
  renderStory(d);
  renderSlippage(d);
  renderHoldings(d);
  renderActivity(d);
  renderBlink(d);
  $('#wallet-address').textContent = shortAddr(d.address);
  $('#wallet-address').dataset.full = d.address;
  $('#as-of').textContent = 'updated ' + new Date(d.generatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function renderTotal(d) {
  const t = d.total;
  $('#total-value').textContent = money(t.value);
  const change = $('#total-change');
  change.innerHTML = '';
  if (t.changePct7d == null) {
    change.appendChild(el('span', 'change-pill change-flat', 'No 7-day comparison'));
    change.appendChild(el('span', null, `We could price 7-day history for ${t.coveragePct}% of this wallet.`));
  } else {
    const up = t.changePct7d >= 0;
    change.appendChild(
      el('span', `change-pill ${Math.abs(t.changePct7d) < 0.05 ? 'change-flat' : up ? 'change-up' : 'change-down'}`,
        `${up ? '▲' : '▼'} ${Math.abs(t.changePct7d).toFixed(2)}%`)
    );
    change.appendChild(el('span', null, `${money(Math.abs(t.change7d))} ${up ? 'up' : 'down'} this week · on today's holdings`));
  }
  const note = $('#total-note');
  note.textContent = t.coveragePct < 100
    ? `Based on ${t.coveragePct}% of your balance. Some tokens have no 7-day price history yet.`
    : 'All of your balance has a 7-day price history.';

  // sparkline
  const wrap = $('#spark');
  wrap.innerHTML = '';
  if (d.sparkline && d.sparkline.length > 1) {
    wrap.appendChild(sparkline(d.sparkline));
  } else {
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = '';
}

function sparkline(points) {
  const W = 640;
  const H = 72;
  const pad = 6;
  const values = points.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = W / (points.length - 1);
  const coords = points.map((p, i) => {
    const x = i * step;
    const y = pad + (1 - (p.v - min) / span) * (H - pad * 2);
    return [x, y];
  });
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const up = values[values.length - 1] >= values[0];
  const color = up ? '#0b8a57' : '#b3341f';
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const defs = document.createElementNS(svgNS, 'defs');
  defs.innerHTML = `<linearGradient id="sparkfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.22"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient>`;
  const areaPath = document.createElementNS(svgNS, 'path');
  areaPath.setAttribute('d', area);
  areaPath.setAttribute('fill', 'url(#sparkfill)');
  const linePath = document.createElementNS(svgNS, 'path');
  linePath.setAttribute('d', line);
  linePath.setAttribute('fill', 'none');
  linePath.setAttribute('stroke', color);
  linePath.setAttribute('stroke-width', '2.4');
  linePath.setAttribute('stroke-linecap', 'round');
  linePath.setAttribute('stroke-linejoin', 'round');
  linePath.setAttribute('vector-effect', 'non-scaling-stroke');
  const [lx, ly] = coords[coords.length - 1];
  const dot = document.createElementNS(svgNS, 'circle');
  dot.setAttribute('cx', lx - 2);
  dot.setAttribute('cy', ly);
  dot.setAttribute('r', '4');
  dot.setAttribute('fill', color);
  dot.setAttribute('stroke', '#fff');
  dot.setAttribute('stroke-width', '2');
  const dotHit = document.createElementNS(svgNS, 'circle');
  dotHit.setAttribute('cx', lx - 2);
  dotHit.setAttribute('cy', ly);
  dotHit.setAttribute('r', '8');
  dotHit.setAttribute('fill', color);
  dotHit.setAttribute('opacity', '0.15');
  svg.append(defs, areaPath, linePath, dotHit, dot);
  return svg;
}

function renderStory(d) {
  $('#story-headline').textContent = d.story.headline;
  const list = $('#story-list');
  list.innerHTML = '';
  const icon = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3.2 11.7 8l4.8 1.7-4.8 1.7L10 16.2 8.3 11.4 3.5 9.7 8.3 8 10 3.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  for (const line of d.story.lines) {
    const li = el('li');
    li.innerHTML = icon + `<span>${escapeHtml(line)}</span>`;
    list.appendChild(li);
  }
}

function verdictClass(v) {
  if (v === 'great' || v === 'normal') return 'ok';
  if (v === 'pricey') return 'warn';
  if (v === 'expensive' || v === 'severe') return 'bad';
  return 'neutral';
}
function tagClass(v) {
  return `tag-${v || 'unknown'}`;
}

function renderSlippage(d) {
  const s = d.slippage;
  const count = $('#slip-count');
  count.textContent = s.priced === 0 && s.volatileCount
    ? `${s.volatileCount} swaps too jumpy to judge`
    : `${s.priced} of ${s.checked} swaps priced`;
  count.className = 'pill ' + (s.priced === 0 || Math.abs(s.avgBps || 0) < 50 ? 'pill-neutral' : s.totalExtra > 0 ? 'pill-warn' : 'pill-good');

  const amountNode = $('#slip-amount');
  const caption = $('#slip-caption');
  const plain = $('#slip-plain');
  const meter = $('#meter-marker');
  const meterWrap = $('.slip-meter');

  const swapListEl = $('#swap-list');
  const footEl = $('#slip-footnote');
  if (!s.checked) {
    amountNode.textContent = 'No swaps this week';
    caption.textContent = 'Nothing to check — your wallet stayed out of the DEXes.';
    plain.textContent = 'Slippage is what you lose when a trade fills worse than the market price. No swaps means nothing lost.';
    meterWrap.style.visibility = 'hidden';
    amountNode.style.fontSize = '34px';
    swapListEl.hidden = true;
    footEl.hidden = true;
  } else if (!s.priced) {
    swapListEl.hidden = false;
    footEl.hidden = false;
    amountNode.textContent = s.volatileCount ? 'Too jumpy to judge' : 'Not enough price data';
    caption.textContent = s.volatileCount
      ? `All ${s.checked} swaps were in coins moving more than 8% a minute.`
      : `We found ${s.checked} swap${s.checked === 1 ? '' : 's'} but could not match them to a reliable market price.`;
    plain.textContent = s.volatileCount
      ? 'When a price swings that fast, the difference between your fill and the market is mostly the market moving — not slippage. We will not put a number on it and pretend it is exact.'
      : 'These tokens trade in pools with too little history to price at the exact minute. Try a wallet that trades more established tokens.';
    meterWrap.style.visibility = 'hidden';
  } else {
    const value = s.totalExtra;
    amountNode.textContent = value >= 0 ? `${money(value)} above market` : `${money(Math.abs(value))} better than market`;
    amountNode.style.fontSize = '';
    caption.textContent = value >= 0
      ? `On ${money(s.totalVolume)} of trading — ${(Math.abs(s.avgBps) / 100).toFixed(2)}% of what you moved.`
      : `On ${money(s.totalVolume)} of trading — your fills beat the market rate by ${(Math.abs(s.avgBps) / 100).toFixed(2)}%.`;
    plain.textContent = value >= 0
      ? `That is the extra you paid compared with the market price in the minute each trade settled. It includes the pool fee and the price impact of your own order.`
      : `Good news: your trades filled slightly better than the market price in the minute they settled. That usually means the price moved in your favour.`;
  }
  if (s.priced > 0 && s.totalExtra >= 0) {
    const position = Math.max(0, Math.min(100, (Math.abs(s.avgBps || 0) / 150) * 100));
    meter.style.left = `${position}%`;
    meterWrap.style.visibility = 'visible';
  } else if (s.priced > 0) {
    meterWrap.style.visibility = 'hidden';
  }

  const list = $('#swap-list');
  list.innerHTML = '';
  if (!s.swaps.length) {
    list.appendChild(el('div', 'swap-empty', 'No swaps in the last seven days.'));
  }
  const visibleSwaps = state.showAllSwaps ? s.swaps : s.swaps.slice(0, 6);
  for (const swap of visibleSwaps) {
    const row = el('div', 'swap-row');
    const fairOut = swap.marketPrice && swap.marketPrice.boughtUsd > 0 && swap.marketPrice.soldUsd > 0
      ? swap.soldAmount * (swap.marketPrice.soldUsd / swap.marketPrice.boughtUsd)
      : null;
    const priceLine = fairOut
      ? `Market price: ${amount(fairOut, swap.boughtSymbol)} · you got ${amount(swap.boughtAmount, swap.boughtSymbol)}`
      : 'No reliable market price at this minute';
    const costClass = swap.extraUsd == null ? 'neutral' : swap.extraUsd > 0 ? (swap.bps > 300 ? 'bad' : swap.bps > 100 ? 'warn' : 'neutral') : 'ok';
    row.innerHTML = `
      <div class="swap-icon">→</div>
      <div class="swap-main">
        <div class="swap-pair">${escapeHtml(swap.pair)} <span class="dex">${escapeHtml(swap.dex)}</span></div>
        <div class="swap-amounts">${escapeHtml(swap.soldLabel)} → ${escapeHtml(swap.boughtLabel)}</div>
        <div class="swap-price">${escapeHtml(priceLine)}</div>
      </div>
      <div class="swap-time">${timeAgo(swap.at)}</div>
      <div class="swap-cost cost-${costClass}">
        <b>${swap.extraUsd == null ? '—' : (swap.extraUsd >= 0 ? '+' : '−') + money(Math.abs(swap.extraUsd), { decimals: Math.abs(swap.extraUsd) < 0.01 ? 4 : 2 })}</b>
        <span class="verdict-tag ${tagClass(swap.verdict)}">${escapeHtml(swap.plain)}</span>
      </div>`;
    list.appendChild(row);
  }
  const moreBtn = $('#show-all-swaps');
  if (s.swaps.length > 6) {
    moreBtn.hidden = false;
    moreBtn.textContent = state.showAllSwaps ? 'Show fewer swaps' : `Show all ${s.swaps.length} swaps`;
  } else {
    moreBtn.hidden = true;
  }

  $('#slip-footnote').textContent = s.checked > s.priced
    ? `${s.checked - s.priced} swap${s.checked - s.priced === 1 ? '' : 's'} could not be priced reliably and are left out of the total. Market prices come from CoinGecko OHLCV candles at each trade's timestamp.`
    : 'Each row compares your fill with the CoinGecko market price in the minute the swap settled. Small differences are normal; 0.25% is often just the pool fee.';
}

function renderHoldings(d) {
  const list = $('#holding-list');
  list.innerHTML = '';
  if (!d.holdings.length) {
    const empty = el('li', 'activity-empty', d.unpriced?.length
      ? 'No tokens with a known price yet. Tokens without a market price are listed below.'
      : 'No tokens yet — this wallet is empty.');
    list.appendChild(empty);
    $('#alloc-bar').innerHTML = '';
    $('#alloc-legend').innerHTML = '';
    $('#show-all-holdings').hidden = true;
    $('#dust-note').textContent = d.unpriced?.length ? `${d.unpriced.length} token(s) with no price` : '';
    return;
  }
  const accent = $('#holdings-count');
  accent.textContent = `${d.holdings.length} coin${d.holdings.length === 1 ? '' : 's'}`;

  const top = d.holdings.slice(0, 6);
  const rest = d.holdings.slice(6);
  const restValue = rest.reduce((s, h) => s + h.value, 0);
  const segments = top.map((h) => ({ label: h.symbol, value: h.value, color: null }));
  if (restValue > 0) segments.push({ label: 'Other', value: restValue });
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const bar = $('#alloc-bar');
  bar.innerHTML = '';
  const legend = $('#alloc-legend');
  legend.innerHTML = '';
  segments.forEach((seg, i) => {
    const color = ALLOC_COLORS[i % ALLOC_COLORS.length];
    seg.color = color;
    const piece = el('span', 'alloc-seg');
    piece.style.width = `${(seg.value / total) * 100}%`;
    piece.style.background = color;
    bar.appendChild(piece);
    if (i < 5 || seg.label === 'Other') {
      const item = el('span', 'alloc-item', `<span class="alloc-swatch" style="background:${color}"></span>${escapeHtml(seg.label)} ${Math.round((seg.value / total) * 100)}%`);
      legend.appendChild(item);
    }
  });

  const shown = state.showAllHoldings ? d.holdings : d.holdings.slice(0, 8);
  for (const h of shown) {
    const row = el('li', 'holding-row');
    const mono = escapeHtml((h.symbol || '?').slice(0, 3));
    const src = safeImage(h.image);
    const icon = `<span class="token-icon"><span class="token-mono">${mono}</span>${
      src ? `<img src="${escapeAttr(src)}" alt="" loading="lazy" onerror="this.remove()" />` : ''
    }</span>`;
    const delta = h.change7dPct == null
      ? '<span class="holding-delta delta-flat">—</span>'
      : `<span class="holding-delta ${h.change7dPct >= 0 ? 'delta-up' : 'delta-down'}">${pct(h.change7dPct)}</span>`;
    row.innerHTML = `
      ${icon}
      <div class="holding-name"><b title="${escapeAttr(h.name)}">${escapeHtml(h.name)}</b><small>${escapeHtml(amount(h.amount, h.symbol))}</small></div>
      <div class="holding-value"><b>${money(h.value)}</b><small>${h.share != null ? h.share.toFixed(1) + '%' : ''}</small>${delta}</div>`;
    list.appendChild(row);
  }
  const btn = $('#show-all-holdings');
  if (d.holdings.length > 8) {
    btn.hidden = false;
    btn.textContent = state.showAllHoldings ? 'Show less' : `Show all ${d.holdings.length} holdings`;
  } else btn.hidden = true;

  const dustParts = [];
  if (d.dust?.count) dustParts.push(`${d.dust.count} tiny balance${d.dust.count === 1 ? '' : 's'} under $0.01 (${money(d.dust.value)})`);
  if (d.hiddenHoldings) dustParts.push(`${d.hiddenHoldings} more coins not listed`);
  if (d.unpriced?.length) dustParts.push(`${d.unpriced.length} token${d.unpriced.length === 1 ? '' : 's'} with no price`);
  $('#dust-note').textContent = dustParts.length ? dustParts.join(' · ') : '';
}

function renderActivity(d) {
  const list = $('#activity-list');
  list.innerHTML = '';
  const a = d.activity;
  $('#tx-count').textContent = `${a.txCountCapped ? a.txCount7d + '+ ' : a.txCount7d} transactions this week`;
  if (!a.transfers.length) {
    list.appendChild(el('li', 'activity-empty', a.swapsReviewed
      ? 'No plain sends or receives — this week was all swaps. See the check above.'
      : 'No sends or receives in the last seven days.'));
    return;
  }
  for (const t of a.transfers) {
    const row = el('li', 'activity-row');
    const arrow = t.direction === 'in'
      ? '<svg viewBox="0 0 16 16" fill="none"><path d="M8 12V4m0 0L4.5 7.5M8 4l3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : '<svg viewBox="0 0 16 16" fill="none"><path d="M8 4v8m0 0 3.5-3.5M8 12 4.5 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    row.innerHTML = `
      <span class="act-icon ${t.direction === 'in' ? 'act-in' : 'act-out'}">${arrow}</span>
      <span class="act-text">${t.direction === 'in' ? 'Received' : 'Sent'} ${escapeHtml(amount(t.amount, t.symbol))}</span>
      <span class="act-amount">${t.value ? money(t.value) : ''}<br /><span class="act-time">${timeAgo(t.at)}</span></span>`;
    list.appendChild(row);
  }
}

function renderBlink(d) {
  const origin = location.origin;
  const link = `${origin}/api/actions/digest?address=${d.address}`;
  $('#blink-endpoint').textContent = `GET /api/actions/digest?address=${shortAddr(d.address)}`;
  $('#blink-endpoint').title = link;
  $('#copy-blink').onclick = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('Blink link copied');
    } catch {
      toast(link);
    }
  };
  $('#open-blink').href = `solana-action:${link}`;
  $('#receipt-wallet').textContent = shortAddr(d.address);
  $('#receipt-id').textContent = d.receiptId || '—';
  $('#receipt-swaps').textContent = String(d.slippage.priced);
  const extra = d.slippage.totalExtra;
  $('#receipt-extra-label').textContent = extra == null ? 'Above market' : extra >= 0 ? 'Above market' : 'Better than market';
  $('#receipt-extra').textContent = extra == null ? '—' : money(Math.abs(extra));
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(str) {
  return String(str ?? '').replace(/["'<>`&\\]/g, '');
}

function safeImage(url) {
  const value = String(url || '');
  return /^https?:\/\//i.test(value) ? value : '';
}

/* ---------------- wiring ---------------- */

function setCurrency(code) {
  if (!CURRENCY[code]) return;
  state.currency = code;
  document.querySelectorAll('.currency-toggle button').forEach((b) => {
    b.classList.toggle('active', b.dataset.currency === code);
  });
}

$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const value = $('#address').value.trim();
  if (!value) {
    $('#address').focus();
    return;
  }
  load(value);
});

$('#paste-btn').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      $('#address').value = text.trim();
      $('#address').focus();
    }
  } catch {
    $('#address').focus();
  }
});

document.querySelectorAll('.example-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    $('#address').value = chip.dataset.address;
    load(chip.dataset.address);
  });
});

document.querySelectorAll('.currency-toggle button').forEach((b) => {
  b.addEventListener('click', () => {
    if (b.dataset.currency === state.currency) return;
    setCurrency(b.dataset.currency);
    if (state.address && state.digest) load(state.address);
  });
});

$('#new-wallet').addEventListener('click', () => {
  state.address = null;
  $('#address').value = '';
  showView('hero');
  const url = new URL(location.href);
  url.searchParams.delete('address');
  history.replaceState(null, '', url);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  $('#address').focus();
});

$('#error-back').addEventListener('click', () => {
  showView('hero');
  $('#address').select();
});

$('#wallet-address').addEventListener('click', async () => {
  const full = $('#wallet-address').dataset.full;
  if (!full) return;
  try {
    await navigator.clipboard.writeText(full);
    toast('Wallet address copied');
  } catch {
    toast(full);
  }
});

$('#show-all-swaps').addEventListener('click', () => {
  state.showAllSwaps = !state.showAllSwaps;
  if (state.digest) renderSlippage(state.digest);
});

$('#show-all-holdings').addEventListener('click', () => {
  state.showAllHoldings = !state.showAllHoldings;
  if (state.digest) renderHoldings(state.digest);
});

/* boot */
(function boot() {
  const params = new URLSearchParams(location.search);
  const currency = params.get('currency');
  if (currency && CURRENCY[currency]) setCurrency(currency);
  const address = params.get('address');
  if (address) {
    $('#address').value = address;
    load(address);
  }
})();
