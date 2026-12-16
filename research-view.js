// The Research tab's HTML (research.js has the rules; the Research workflow writes research.json to the
// research-state branch, which app.js loads). Pure: state in, HTML out, so the tests can render it.

import { fmt, pct, money, METRICS, SECTOR_METRICS, INDEX_MEASURES } from './research.js';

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
  return `<span class="rs-trend ${cls}" title="${esc(`${h.from}: ${fmt(h.first, h.unit)} → ${h.to}: ${fmt(h.last, h.unit)}`)}">${arrow} ${esc(h.dir)}${esc(change)}</span>`;
};

// The run button and when it last ran.
function head(state, { admin, busy }) {
  const when = state?.updatedAt ? `Last run ${day(state.updatedAt)}.` : 'Not run yet.';
  const btn = admin
    ? `<button class="primary" data-research-run="all" ${busy ? 'disabled' : ''}>${busy ? 'Research running…' : 'Run research'}</button>`
    : '<span class="muted small">Admins can run it from here when signed in.</span>';
  return `<div class="panel-head"><h2>Research</h2>${btn}</div>
    <p class="muted small">Published target prices for each stock, and how its finances stand against its peers, its market's index and its own last few years. Figures come from Yahoo Finance and from trusted sites (each with its date and link); nothing here is a buy or sell recommendation. ${esc(when)} A full run takes about 15–25 minutes and uses the Claude plan, not API credit.</p>`;
}

function targetsTable(entry) {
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
  return `${consLine}<div class="table-wrap"><table class="rs-table"><thead><tr><th>Firm</th><th>Rating</th><th class="num">Target</th><th class="num">vs price</th><th>Published</th><th>Source</th><th>Check</th></tr></thead><tbody>${rows}</tbody></table></div>`;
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

function stockCard(entry) {
  const peers = (entry.standing?.peers ?? []).map((p) => esc(p.name ?? p.symbol)).join(', ');
  const status = entry.researchError
    ? `<p class="rs-warn small">The last look-up failed (${esc(entry.researchError)}); targets and sector figures are from ${entry.researchedAt ? day(entry.researchedAt) : 'no earlier run'}.</p>` : '';
  const yahooErr = entry.fundamentalsError ? `<p class="rs-warn small">${esc(entry.fundamentalsError)}</p>` : '';
  const doubt = (entry.targets ?? []).some((t) => t.check === 'not-found') ? '<p class="muted small">Rows greyed out: the quote wasn\'t found on the page, so they\'re left out of the summary.</p>' : '';
  return `<section class="panel rs-card" id="research-${esc(entry.symbol)}">
    <div class="panel-head"><h3>${esc(entry.name)} <span class="muted small">${esc(entry.symbol)} · ${esc(money(entry.price, entry.currency))}</span></h3>
      <button class="ghost small" data-research-run="${esc(entry.symbol)}" data-admin-only>Re-run</button></div>
    ${yahooErr}${status}
    ${(entry.summary ?? []).length ? `<ul class="rs-summary">${entry.summary.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
    <h4>Published target prices</h4>${targetsTable(entry)}${doubt}${notes(entry)}
    <h4>Financial standing</h4>
    <p class="muted small">Peers: ${peers || '—'}${entry.peerNote ? ` (${esc(entry.peerNote)})` : ''}. Index: the ${entry.market === 'SGX' ? 'STI (through the SPDR STI ETF)' : 'Nasdaq-100 (through QQQ)'}, which has only P/E and yield. ${entry.fundamentalsAt ? `Yahoo figures from ${esc(day(entry.fundamentalsAt))}.` : ''}</p>
    ${standingTable(entry)}
  </section>`;
}

function indexCard(entry) {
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
    <h4>Valuation</h4>${vsAvg}
    ${valRows.length ? `<div class="table-wrap"><table class="rs-table"><thead><tr><th>Measure</th><th class="num">Value</th><th>Source</th><th>Check</th></tr></thead><tbody>${valRows.join('')}</tbody></table></div>` : '<p class="muted small">Looked up when research runs.</p>'}
    <h4>Strategists' targets</h4>${notes(entry)}
    ${ts.length ? `<div class="table-wrap"><table class="rs-table"><thead><tr><th>Firm</th><th class="num">Target</th><th class="num">vs level</th><th>Horizon</th><th>Published</th><th>Source</th><th>Check</th></tr></thead><tbody>${tRows}</tbody></table></div>` : `<p class="muted small">${entry.researchedAt ? 'None found on the trusted sites on the last run.' : 'Looked up when research runs.'}</p>`}
  </section>`;
}

// The whole tab. `admin`: whether the run buttons work; `busy`: a run was just requested.
export function researchHtml(state, { admin = false, busy = false, error = null } = {}) {
  if (error) return `${head(null, { admin, busy })}<p class="rs-warn small">${esc(error)}</p>`;
  if (!state?.items) return `${head(null, { admin, busy })}<p class="muted">No research yet.${admin ? ' Press Run research.' : ''}</p>`;
  const order = state.order ?? { items: Object.keys(state.items), indexes: Object.keys(state.indexes ?? {}) };
  const items = order.items.map((s) => state.items[s]).filter(Boolean);
  const indexes = order.indexes.map((id) => state.indexes?.[id]).filter(Boolean);
  const byMarket = (m) => items.filter((e) => e.market === m);
  const jump = [...indexes.map((x) => [x.id, x.name]), ...items.map((e) => [e.symbol, e.name])]
    .map(([id, name]) => `<a href="#research" data-research-jump="${esc(id)}">${esc(name)}</a>`).join(' · ');
  const section = (title, list, idx) => (list.length || idx ? `<h2 class="rs-market">${esc(title)}</h2>${idx ? indexCard(idx) : ''}${list.map(stockCard).join('')}` : '');
  const html = `${head(state, { admin, busy })}<p class="small rs-jump">${jump}</p>
    ${section('Singapore', byMarket('SGX'), indexes.find((x) => x.market === 'SGX'))}
    ${section('Nasdaq', byMarket('US'), indexes.find((x) => x.market === 'US'))}`;
  return admin ? html : html.replace(/<button class="ghost small" data-research-run="[^"]*" data-admin-only>Re-run<\/button>/g, '');
}

// Kept for the tests: every metric the page can show has a label.
export const LABELS = [...METRICS.map((m) => m.label), ...Object.values(SECTOR_METRICS).flat().map((m) => m.label)];
