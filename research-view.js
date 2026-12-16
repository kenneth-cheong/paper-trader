// The Research tab's HTML (research.js has the rules; the Research workflow writes research.json to the
// research-state branch, which app.js loads). Pure: state in, HTML out, so the tests can render it. Charts
// go through `slot` (app.js chartSlot: the chart is drawn once its box is on the page, with charts.js's
// hover tooltips and a Table switch); each chart's title says what it shows, with the number that matters.

import { fmt, pct, money, median, METRICS, SECTOR_METRICS, INDEX_MEASURES } from './research.js';
import { hbars, tableToggle, axisNum, OTHER, SERIES } from './charts.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const RESEARCH_URL = 'https://raw.githubusercontent.com/kenneth-cheong/paper-trader/research-state/research.json';

const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const TAG = {
  better: ['up', 'Better'], worse: ['down', 'Worse'], 'in line': ['', 'In line'], cheaper: ['', 'Cheaper'], dearer: ['', 'Dearer'],
};
const tag = (t) => (t ? `<span class="rs-tag ${TAG[t]?.[0] ?? ''}">${esc(TAG[t]?.[1] ?? t)}</span>` : '<span class="muted">—</span>');
const CHECK = {
  found: ['ok', '✓ On the page', 'The quote with this figure was found on the page.'],
  'not-found': ['bad', 'Not on the page', 'The page opened, but the quote with this figure wasn\'t on it: left out of the summary.'],
  blocked: ['', 'Not checked', 'The page couldn\'t be opened to check (a paywall or a blocked page).'],
};
const check = (c) => {
  const [cls, label, title] = CHECK[c] ?? CHECK.blocked;
  return `<span class="rs-check ${cls}" title="${esc(title)}">${esc(label)}</span>`;
};
const link = (url, site) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(site ?? 'source')}</a>` : '—');
const trend = (h) => {
  if (!h) return '<span class="muted">—</span>';
  const arrow = { rising: '↑', falling: '↓', flat: '→' }[h.dir];
  const cls = h.good === true ? 'up' : h.good === false ? 'down' : '';
  const change = h.change === null || h.change === undefined ? '' : h.unit === '%' ? ` ${pct(h.change, true).replace('%', ' pts')}` : ` ${pct(h.change, true)} a year`;
  return `<span class="rs-trend-cell">${spark(h)}<span class="rs-trend ${cls}" title="${esc(`${h.from}: ${fmt(h.first, h.unit)} → ${h.to}: ${fmt(h.last, h.unit)}`)}">${arrow} ${esc(h.dir)}${esc(change)}</span></span>`;
};

// ---------- charts ----------

// The slot the tests use: the chart's frame without drawing it (there's no page to draw on).
const bareSlot = (draw, { title = '', caption = '', table = '' } = {}) => `<figure class="chart-card">${title ? `<h3>${esc(title)}</h3>` : ''}${caption ? `<p class="caption muted small">${caption}</p>` : ''}<div class="chart-box"></div>${table}</figure>`;
const pctTick = (v, d) => `${v > 0 ? '+' : ''}${axisNum(v * 100, Math.max(0, d - 2))}%`;
const tickFor = (unit) => (unit === '%' ? (v, d) => `${axisNum(v * 100, Math.max(0, d - 2))}%` : (v, d) => `${axisNum(v, d)}×`);
const usable = (rows) => (rows ?? []).filter((t) => t.check !== 'not-found');
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

// Every stock's average published target against today's price, with Yahoo's analysts' average marked.
function overviewChart(items, slot) {
  const rows = items.map((e) => {
    const ts = usable(e.targets);
    if (!ts.length || !e.price) return null;
    const avg = ts.reduce((s, t) => s + t.target, 0) / ts.length;
    const cons = e.consensus?.mean ? e.consensus.mean / e.price - 1 : null;
    return { e, n: ts.length, avg, value: avg / e.price - 1, cons };
  }).filter(Boolean).sort((a, b) => b.value - a.value);
  if (rows.length < 2) return '';
  const [top, low] = [rows[0], rows.at(-1)];
  const title = `Average published target against today's price: from ${pct(top.value, true)} (${top.e.name}) to ${pct(low.value, true)} (${low.e.name})`;
  const bars = rows.map((r) => ({
    label: r.e.name, sub: `${r.n} target${r.n === 1 ? '' : 's'}`, value: r.value, display: pct(r.value, true),
    ...(r.cons !== null ? { marker: r.cons } : {}),
    tip: [{ label: r.e.name }, { value: money(r.avg, r.e.currency), label: `average of ${r.n} published target${r.n === 1 ? '' : 's'}` },
      { value: money(r.e.price, r.e.currency), label: "today's price" },
      ...(r.cons !== null ? [{ value: `${money(r.e.consensus.mean, r.e.currency)} (${pct(r.cons, true)})`, label: `Yahoo's ${r.e.consensus.n ?? ''} analysts' average`.replace('  ', ' ') }] : [])],
  }));
  const table = tableToggle(['Stock', 'Targets', 'Average target', 'vs price', "Yahoo's average", 'vs price'],
    rows.map((r) => [r.e.name, String(r.n), money(r.avg, r.e.currency), pct(r.value, true), money(r.e.consensus?.mean, r.e.currency), pct(r.cons, true)]));
  return slot((el) => hbars(el, bars, { signColors: true, markerLabel: "Yahoo's analysts' average", tickFmt: pctTick, ariaLabel: title }),
    { title, caption: esc('Bars: the average of the targets found on trusted sites (rows whose quote wasn\'t on the page left out). Ticks: the average of the analysts Yahoo Finance counts.'), table, key: 'research-overview' });
}

// One stock's (or index's) published targets, each against today's price or level.
function targetsChart(entry, slot, { level = null, key }) {
  const base = level ?? entry.price;
  const ts = (entry.targets ?? []).filter((t) => t.target > 0);
  if (!ts.length || !base) return '';
  const unitOf = (v) => (level ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : money(v, entry.currency));
  const ups = usable(ts).map((t) => t.target / base - 1);
  const cons = !level && entry.consensus?.mean ? entry.consensus.mean / base - 1 : null;
  const range = ups.length ? (ups.length === 1 ? `${pct(ups[0], true)}` : `${pct(Math.min(...ups), true)} to ${pct(Math.max(...ups), true)}`) : 'none confirmed';
  const title = `${ts.length} published target${ts.length === 1 ? '' : 's'}: ${range} from today's ${level ? 'level' : 'price'} of ${unitOf(base)}`;
  const rows = [...ts].sort((a, b) => b.target - a.target).map((t) => ({
    label: t.firm, sub: `${unitOf(t.target)} · ${day(t.date)}`, value: t.target / base - 1, display: pct(t.target / base - 1, true),
    muted: t.check === 'not-found',
    tip: [{ label: t.firm }, { value: unitOf(t.target), label: t.horizon ? `target, ${t.horizon}` : `target${t.rating ? `, ${t.rating}` : ''}` }, { value: day(t.date), label: t.site },
      { value: CHECK[t.check]?.[1] ?? 'Not checked', label: 'source check' }],
  }));
  const table = tableToggle(['Firm', 'Target', `vs ${level ? 'level' : 'price'}`, 'Published', 'Check'],
    rows.map((r, i) => { const t = [...ts].sort((a, b) => b.target - a.target)[i]; return [t.firm, unitOf(t.target), pct(r.value, true), day(t.date), CHECK[t.check]?.[1] ?? 'Not checked']; }),
    1, { rowClass: (r) => (r[4] === CHECK['not-found'][1] ? 'muted-row' : '') });
  const grey = ts.some((t) => t.check === 'not-found') ? " Grey rows: the quote wasn't found on the page." : '';
  // the numbers for Yahoo's average are in the line above the chart (consLine): the caption only names the line
  const caption = esc(`${cons !== null ? "Dashed line: Yahoo's analysts' average." : ''}${grey}`.trim());
  return slot((el) => hbars(el, rows, { signColors: true, ...(cons !== null ? { ref: cons, refLabel: "Yahoo's average" } : {}), tickFmt: pctTick, ariaLabel: title }),
    { title, caption, table, key });
}

// The figures each kind of company is charted on against its peers (the table under them has the rest).
const PEER_CHARTS = {
  bank: ['roe', 'netMargin', 'pb', 'yield'],
  reit: ['yield', 'pb', 'debtToEquity', 'revenueGrowth'],
  airline: ['roe', 'netMargin', 'revenueGrowth', 'forwardPE'],
  general: ['roe', 'netMargin', 'revenueGrowth', 'forwardPE'],
};
const SPARE = ['earningsGrowth', 'opMargin', 'pe', 'debtToEquity', 'fcfYield'];

// One figure for the stock (blue) and each peer (grey), the peers' median as a dashed line; the title
// says where the stock ranks, counted in the direction that's better (or cheaper, for a valuation).
function peerChart(entry, key, slot) {
  const m = METRICS.find((x) => x.key === key);
  const own = entry.standing?.rows?.find((r) => r.key === key);
  if (!m || !own || own.value === null || own.value === undefined) return '';
  const peers = (entry.standing.peers ?? []).filter((p) => typeof p.values?.[key] === 'number');
  if (peers.length < 2) return '';
  const rows = [{ label: entry.name, sub: 'this stock', value: own.value, display: fmt(own.value, m.unit), color: SERIES[0], self: true },
    ...peers.map((p) => ({ label: p.name ?? p.symbol, sub: p.symbol, value: p.values[key], display: fmt(p.values[key], m.unit), color: OTHER }))]
    .sort((a, b) => b.value - a.value);
  const med = median(peers.map((p) => p.values[key]));
  const up = m.better === 'high';
  const order = [...rows].sort((a, b) => (up ? b.value - a.value : a.value - b.value));
  // counted from whichever end is nearer: "2nd dearest of 6", not "5th cheapest of 6"
  const rank = order.findIndex((r) => r.self) + 1, back = rows.length + 1 - rank;
  const [word, other] = m.better === 'cheap' ? ['cheapest', 'dearest'] : up ? ['highest', 'lowest'] : ['lowest', 'highest'];
  const [n, w] = rank <= back ? [rank, word] : [back, other];
  const place = n === 1 ? w : `${ordinal(n)} ${w}`;
  const side = own.value > med ? 'above' : own.value < med ? 'below' : 'at';
  const title = `${m.label}: ${place} of ${rows.length}, ${side} the peers' median of ${fmt(med, m.unit)}`;
  for (const r of rows) r.tip = [{ label: r.label }, { value: r.display, label: m.label }, { value: fmt(med, m.unit), label: "peers' median" }];
  const table = tableToggle(['Company', m.label], rows.map((r) => [r.self ? `${r.label} (this stock)` : r.label, r.display]));
  return slot((el) => hbars(el, rows, { ref: med, refLabel: "Peers' median", tickFmt: tickFor(m.unit), ariaLabel: title }),
    { title, table, key: `research-${entry.symbol}-${key}` });
}

function peerCharts(entry, slot) {
  const want = [...(PEER_CHARTS[entry.kind] ?? PEER_CHARTS.general), ...SPARE];
  const out = [];
  for (const k of want) {
    if (out.length >= 4 || out.some((o) => o.k === k)) continue;
    const html = peerChart(entry, k, slot);
    if (html) out.push({ k, html });
  }
  return out.length ? `<div class="chart-grid rs-peer-grid">${out.map((o) => o.html).join('')}</div>` : '';
}

// A small line of the company's own yearly figures, for the table's trend column (hover: each year).
function spark(h) {
  const pts = h?.points ?? [];
  if (pts.length < 2) return '';
  const W = 64, H = 20, P = 3;
  const vals = pts.map(([, v]) => v);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = (i) => P + (i / (pts.length - 1)) * (W - 2 * P);
  const y = (v) => P + (1 - (v - lo) / span) * (H - 2 * P);
  const d = pts.map(([, v], i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const words = pts.map(([yr, v]) => `${yr}: ${fmt(v, h.unit)}`).join(', ');
  return `<svg class="chart spark-trend rs-spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(`${h.label}: ${words}`)}"><title>${esc(words)}</title><path class="line" d="${d}"/><circle class="end-dot" cx="${x(pts.length - 1).toFixed(1)}" cy="${y(vals.at(-1)).toFixed(1)}" r="2.5"/></svg>`;
}

// An index's P/E now against its 10-year average (and the index fund's, from Yahoo).
function indexPeChart(entry, slot) {
  const val = usable(entry.valuation);
  const now = val.find((v) => v.measure === 'pe_trailing') ?? val.find((v) => v.measure === 'pe_forward');
  const avg = val.find((v) => v.measure === 'pe_10y_avg') ?? val.find((v) => v.measure === 'pe_10y_avg_forward');
  if (!now || !avg) return '';
  const rows = [
    { label: now.label, sub: `${now.site} · ${day(now.date)}`, value: now.value, display: fmt(now.value, 'x'), color: SERIES[0] },
    { label: avg.label, sub: `${avg.site} · ${day(avg.date)}`, value: avg.value, display: fmt(avg.value, 'x'), color: OTHER },
  ];
  const gap = now.value / avg.value - 1;
  const title = `P/E ${fmt(now.value, 'x')} against a 10-year average of ${fmt(avg.value, 'x')}: ${Math.abs(gap) < 0.05 ? 'close to it' : `${pct(Math.abs(gap))} ${gap > 0 ? 'above' : 'below'}`}`;
  for (const r of rows) r.tip = [{ label: r.label }, { value: r.display, label: r.sub }];
  return slot((el) => hbars(el, rows, { tickFmt: tickFor('x'), domain: [0], ariaLabel: title }),
    { title, table: tableToggle(['Measure', 'P/E', 'Source'], rows.map((r) => [r.label, r.display, r.sub])), key: `research-${entry.id}-pe` });
}

// The run button and when it last ran.
function head(state, { admin, busy }) {
  const when = state?.updatedAt ? `Last run ${day(state.updatedAt)}.` : 'Not run yet.';
  const btn = admin
    ? `<button class="primary" data-research-run="all" ${busy ? 'disabled' : ''}>${busy ? 'Research running…' : 'Run research'}</button>`
    : '<span class="muted small">Admins can run it from here when signed in.</span>';
  return `<div class="panel-head"><h2>Research</h2>${btn}</div>
    <p class="muted small">Published target prices for each stock, and how its finances stand against its peers, its market's index and its own last few years. Figures come from Yahoo Finance and from trusted sites (each with its date and link); nothing here is a buy or sell recommendation. ${esc(when)} A full run takes about 15–25 minutes and uses the Claude plan, not API credit.</p>`;
}

function targetsTable(entry, slot) {
  const ts = entry.targets ?? [];
  const cons = entry.consensus;
  const consLine = cons?.mean ? `<p class="small">Yahoo's ${esc(cons.n ?? '')} analysts: average target ${esc(money(cons.mean, entry.currency))} (range ${esc(money(cons.low, entry.currency))}–${esc(money(cons.high, entry.currency))}), ${esc(pct(entry.price ? cons.mean / entry.price - 1 : null, true))} from today's ${esc(money(entry.price, entry.currency))}.</p>` : '';
  if (!ts.length) {
    return `${consLine}<p class="muted small">${entry.researchedAt ? 'No published targets from the trusted sites were found on the last run.' : 'Targets are looked up when research runs.'}</p>`;
  }
  const rows = ts.map((t) => `<tr class="${t.check === 'not-found' ? 'rs-doubt' : ''}">
      <td>${esc(t.firm)}</td><td>${esc(t.rating || '—')}</td><td class="num">${esc(money(t.target, entry.currency))}</td>
      <td class="num">${esc(pct(t.upside, true))}</td><td>${esc(day(t.date))}</td><td>${link(t.url, t.site)}</td><td>${check(t.check)}${(t.flags ?? []).map((f) => `<span class="rs-flag" title="Check this figure against the source">${esc(f)}</span>`).join('')}</td>
    </tr>`).join('');
  return `${consLine}${targetsChart(entry, slot, { key: `research-${entry.symbol}-targets` })}
    <details class="rs-sources"><summary>Sources and checks (${ts.length})</summary><div class="table-wrap"><table class="rs-table"><thead><tr><th>Firm</th><th>Rating</th><th class="num">Target</th><th class="num">vs price</th><th>Published</th><th>Source</th><th>Check</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

function standingTable(entry) {
  const rows = entry.standing?.rows ?? [];
  const hist = new Map((entry.history ?? []).map((h) => [h.key, h]));
  if (!rows.length) return '<p class="muted small">No figures from Yahoo yet.</p>';
  let group = '';
  const body = rows.map((r) => {
    const g = r.group !== group ? `<tr class="rs-group"><td colspan="7">${esc(r.group)}</td></tr>` : '';
    group = r.group;
    return `${g}<tr><td>${esc(r.label)}</td><td class="num">${esc(fmt(r.value, r.unit))}</td>
      <td class="num">${esc(fmt(r.peers, r.unit))}${r.peerCount ? ` <span class="muted small">(${r.peerCount})</span>` : ''}</td><td>${tag(r.vsPeers)}</td>
      <td class="num">${esc(fmt(r.index, r.unit))}</td><td>${tag(r.vsIndex)}</td><td>${trend(hist.get(r.key))}</td></tr>`;
  }).join('');
  const sector = (entry.sectorRows ?? []).filter((r) => r.value !== null || r.peers !== null);
  const sectorBody = sector.length ? `<tr class="rs-group"><td colspan="7">Sector figures (from results releases and the press)</td></tr>${sector.map((r) => `<tr>
      <td>${esc(r.label)}${r.source ? ` <span class="muted small">${esc(r.source.period)} · ${link(r.source.url, r.source.site)} ${check(r.source.check)}</span>` : ''}</td>
      <td class="num">${esc(fmt(r.value, r.unit))}</td><td class="num">${esc(fmt(r.peers, r.unit))}${r.peerCount ? ` <span class="muted small">(${r.peerCount})</span>` : ''}</td><td>${tag(r.vsPeers)}</td>
      <td class="num">—</td><td>—</td><td>—</td></tr>`).join('')}` : '';
  const onlyHist = (entry.history ?? []).filter((h) => !rows.some((r) => r.key === h.key));
  const histBody = onlyHist.length ? `<tr class="rs-group"><td colspan="7">Its own history</td></tr>${onlyHist.map((h) => `<tr><td>${esc(h.label)}</td><td class="num">${esc(fmt(h.last, h.unit))} <span class="muted small">(${esc(h.to)})</span></td><td class="num">—</td><td>—</td><td class="num">—</td><td>—</td><td>${trend(h)}</td></tr>`).join('')}` : '';
  const years = entry.history?.[0] ? `${entry.history[0].from}–${entry.history[0].to}` : 'last few years';
  return `<div class="table-wrap"><table class="rs-table"><thead><tr><th>Figure</th><th class="num">${esc(entry.name)}</th><th class="num">Peers (median)</th><th>vs peers</th><th class="num">Index</th><th>vs index</th><th>Trend ${esc(years)}</th></tr></thead><tbody>${body}${sectorBody}${histBody}</tbody></table></div>`;
}

// What the look-up said it couldn't find (its own words, shown as such).
const notes = (entry) => (entry.notes ? `<p class="muted small rs-notes">Look-up's note: ${esc(entry.notes)}</p>` : '');

// A stock's warnings (a failed look-up, no Yahoo figures), its summary, and the note under its targets.
const warnings = (entry) => `${entry.fundamentalsError ? `<p class="rs-warn small">${esc(entry.fundamentalsError)}</p>` : ''}${entry.researchError
  ? `<p class="rs-warn small">The last look-up failed (${esc(entry.researchError)}); targets and sector figures are from ${entry.researchedAt ? day(entry.researchedAt) : 'no earlier run'}.</p>` : ''}`;
const summaryList = (entry) => ((entry.summary ?? []).length ? `<ul class="rs-summary">${entry.summary.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '');
const doubtLine = (entry) => ((entry.targets ?? []).some((t) => t.check === 'not-found') ? '<p class="muted small">Rows greyed out: the quote wasn\'t found on the page, so they\'re left out of the summary.</p>' : '');

// A stock's research on its own page (app.js renderStockPage): the summary, its targets and its peers.
// Every figure, its trend and the index are on the Research tab, which `more` links to.
export function stockResearchHtml(entry, { slot = bareSlot, more = '' } = {}) {
  if (!entry) return '';
  const when = entry.researchedAt ?? entry.fundamentalsAt;
  return `${warnings(entry)}${summaryList(entry)}
    <h4>Published target prices</h4>${targetsTable(entry, slot)}${doubtLine(entry)}
    <h4>Against its peers</h4>${peerCharts(entry, slot) || '<p class="muted small">Not enough peers with these figures yet.</p>'}
    <p class="muted small">${when ? `Researched ${esc(day(when))}. ` : ''}${more}</p>`;
}

function stockCard(entry, slot) {
  const peers = (entry.standing?.peers ?? []).map((p) => esc(p.name ?? p.symbol)).join(', ');
  return `<section class="panel rs-card" id="research-${esc(entry.symbol)}">
    <div class="panel-head"><h3>${esc(entry.name)} <span class="muted small">${esc(entry.symbol)} · ${esc(money(entry.price, entry.currency))}</span></h3>
      <button class="ghost small" data-research-run="${esc(entry.symbol)}" data-admin-only>Re-run</button></div>
    ${warnings(entry)}
    ${summaryList(entry)}
    <h4>Published target prices</h4>${targetsTable(entry, slot)}${doubtLine(entry)}${notes(entry)}
    <h4>Financial standing</h4>
    ${peerCharts(entry, slot)}
    <p class="muted small">Peers: ${peers || '—'}${entry.peerNote ? ` (${esc(entry.peerNote)})` : ''}. Index: the ${entry.market === 'SGX' ? 'STI (through the SPDR STI ETF)' : 'Nasdaq-100 (through QQQ)'}, which has only P/E and yield. ${entry.fundamentalsAt ? `Yahoo figures from ${esc(day(entry.fundamentalsAt))}.` : ''}</p>
    ${standingTable(entry)}
  </section>`;
}

function indexCard(entry, slot) {
  const lvl = entry.level ? entry.level.toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—';
  const val = entry.valuation ?? [];
  const fv = entry.fundValues;
  const valRows = [
    ...(fv?.pe ? [`<tr><td>P/E, last 12 months (Yahoo, for the index fund ${esc(entry.fund)})</td><td class="num">${esc(fmt(fv.pe, 'x'))}</td><td>Yahoo Finance</td><td>—</td></tr>`] : []),
    ...(fv?.yield ? [`<tr><td>Dividend yield (Yahoo, for the index fund ${esc(entry.fund)})</td><td class="num">${esc(pct(fv.yield))}</td><td>Yahoo Finance</td><td>—</td></tr>`] : []),
    ...val.map((v) => `<tr class="${v.check === 'not-found' ? 'rs-doubt' : ''}"><td>${esc(v.label ?? INDEX_MEASURES[v.measure])}${v.date ? ` <span class="muted small">${esc(day(v.date))}</span>` : ''}</td><td class="num">${esc(fmt(v.value, 'x'))}</td><td>${link(v.url, v.site)}</td><td>${check(v.check)}</td></tr>`),
  ];
  const pe = val.find((v) => v.measure === 'pe_trailing')?.value ?? fv?.pe;
  const avg = val.find((v) => v.measure === 'pe_10y_avg')?.value;
  const vsAvg = pe && avg ? `<p class="small">P/E ${esc(fmt(pe, 'x'))} against a 10-year average of ${esc(fmt(avg, 'x'))}: ${pe > avg * 1.05 ? 'above' : pe < avg * 0.95 ? 'below' : 'close to'} its own long-run level.</p>` : '';
  const ts = entry.targets ?? [];
  const tRows = ts.map((t) => `<tr class="${t.check === 'not-found' ? 'rs-doubt' : ''}"><td>${esc(t.firm)}</td><td class="num">${esc(t.target.toLocaleString('en-US'))}</td><td class="num">${esc(pct(t.upside, true))}</td><td>${esc(t.horizon || '—')}</td><td>${esc(day(t.date))}</td><td>${link(t.url, t.site)}</td><td>${check(t.check)}</td></tr>`).join('');
  return `<section class="panel rs-card" id="research-${esc(entry.id)}">
    <div class="panel-head"><h3>${esc(entry.name)} <span class="muted small">${esc(entry.symbol)} · ${esc(lvl)}</span></h3>
      <button class="ghost small" data-research-run="${esc(entry.id)}" data-admin-only>Re-run</button></div>
    ${entry.researchError ? `<p class="rs-warn small">The last look-up failed (${esc(entry.researchError)}).</p>` : ''}
    <h4>Valuation</h4>${indexPeChart(entry, slot) || vsAvg}
    ${valRows.length ? `<div class="table-wrap"><table class="rs-table"><thead><tr><th>Measure</th><th class="num">Value</th><th>Source</th><th>Check</th></tr></thead><tbody>${valRows.join('')}</tbody></table></div>` : '<p class="muted small">Looked up when research runs.</p>'}
    <h4>Strategists' targets</h4>${notes(entry)}
    ${ts.length ? `${targetsChart(entry, slot, { level: entry.level, key: `research-${entry.id}-targets` })}<details class="rs-sources"><summary>Sources and checks (${ts.length})</summary><div class="table-wrap"><table class="rs-table"><thead><tr><th>Firm</th><th class="num">Target</th><th class="num">vs level</th><th>Horizon</th><th>Published</th><th>Source</th><th>Check</th></tr></thead><tbody>${tRows}</tbody></table></div></details>` : `<p class="muted small">${entry.researchedAt ? 'None found on the trusted sites on the last run.' : 'Looked up when research runs.'}</p>`}
  </section>`;
}

// The whole tab. `admin`: whether the run buttons work; `busy`: a run was just requested.
export function researchHtml(state, { admin = false, busy = false, error = null, slot = bareSlot } = {}) {
  if (error) return `${head(null, { admin, busy })}<p class="rs-warn small">${esc(error)}</p>`;
  if (!state?.items) return `${head(null, { admin, busy })}<p class="muted">No research yet.${admin ? ' Press Run research.' : ''}</p>`;
  const order = state.order ?? { items: Object.keys(state.items), indexes: Object.keys(state.indexes ?? {}) };
  const items = order.items.map((s) => state.items[s]).filter(Boolean);
  const indexes = order.indexes.map((id) => state.indexes?.[id]).filter(Boolean);
  const byMarket = (m) => items.filter((e) => e.market === m);
  const jump = [...indexes.map((x) => [x.id, x.name]), ...items.map((e) => [e.symbol, e.name])]
    .map(([id, name]) => `<a href="#research" data-research-jump="${esc(id)}">${esc(name)}</a>`).join(' · ');
  const section = (title, list, idx) => (list.length || idx ? `<h2 class="rs-market">${esc(title)}</h2>${idx ? indexCard(idx, slot) : ''}${list.map((e) => stockCard(e, slot)).join('')}` : '');
  const html = `${head(state, { admin, busy })}<p class="small rs-jump">${jump}</p>${overviewChart(items, slot)}
    ${section('Singapore', byMarket('SGX'), indexes.find((x) => x.market === 'SGX'))}
    ${section('Nasdaq', byMarket('US'), indexes.find((x) => x.market === 'US'))}`;
  return admin ? html : html.replace(/<button class="ghost small" data-research-run="[^"]*" data-admin-only>Re-run<\/button>/g, '');
}

// Kept for the tests: every metric the page can show has a label.
export const LABELS = [...METRICS.map((m) => m.label), ...Object.values(SECTOR_METRICS).flat().map((m) => m.label)];
