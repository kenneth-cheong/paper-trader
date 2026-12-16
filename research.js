// The Research tab: for a few stocks and both markets' indexes, what brokers' published price targets say,
// and how each company's finances stand against its peers, its market's index and its own last few
// years. Pure functions, used by scripts/research.mjs (the Research workflow, research.yml) and the page
// (research-view.js). Which stocks, their peers and the trusted sites are in research.json.
//
// Facts only, never advice: every figure is Yahoo Finance's or a source's, with its date and link. A
// target price or a sector figure counts only if it comes from a trusted site, is dated, and the
// source's own words (a short quote) contain the number; scripts/research_verify.py then looks for that
// quote on the page itself. Comparisons are tags (better, in line, worse; cheaper or dearer for
// valuations), and the summary only names the strongest and weakest of them: no buy or sell verdict.

export const RESEARCH = {
  maxTargetAgeDays: 365, // a target older than a year is dropped
  maxFigureAgeDays: 550, // a sector figure from a report more than ~18 months old is dropped
  minPeers: 2, // a peer median needs at least two peers with the figure
  farFromMean: 0.3, // a target more than 30% from Yahoo's average target is flagged
  farFromLevel: 0.25, // an index target more than 25% from today's level is flagged
  quoteWords: 25,
};

// Yahoo's figures (quoteSummary: financialData, defaultKeyStatistics, summaryDetail, price). unit '%' is a
// fraction (0.123 = 12.3%). better: 'high' or 'low' is better; 'cheap' is a valuation (lower = cheaper,
// tagged cheaper/dearer rather than better/worse); null is shown without a tag. band: how close counts
// as in line (an absolute fraction for '%', else relative). skip: kinds of company it means nothing for.
export const METRICS = [
  { key: 'pe', label: 'P/E, last 12 months', unit: 'x', better: 'cheap', group: 'Valuation' },
  { key: 'forwardPE', label: 'P/E, next 12 months', unit: 'x', better: 'cheap', group: 'Valuation' },
  { key: 'pb', label: 'Price to book', unit: 'x', better: 'cheap', group: 'Valuation' },
  { key: 'yield', label: 'Dividend yield', unit: '%', better: 'high', band: 0.005, group: 'Valuation' },
  { key: 'roe', label: 'Return on equity', unit: '%', better: 'high', group: 'Profitability' },
  { key: 'netMargin', label: 'Net profit margin', unit: '%', better: 'high', group: 'Profitability' },
  { key: 'opMargin', label: 'Operating margin', unit: '%', better: 'high', group: 'Profitability', skip: ['bank'] },
  { key: 'revenueGrowth', label: 'Revenue growth, year on year', unit: '%', better: 'high', group: 'Growth' },
  { key: 'earningsGrowth', label: 'Earnings growth, year on year', unit: '%', better: 'high', group: 'Growth' },
  { key: 'debtToEquity', label: 'Debt to equity', unit: '%', better: 'low', band: 0.1, group: 'Balance sheet', skip: ['bank'] },
  { key: 'currentRatio', label: 'Current ratio', unit: 'x', better: 'high', group: 'Balance sheet', skip: ['bank', 'reit'] },
  { key: 'fcfYield', label: 'Free cash flow yield', unit: '%', better: 'high', band: 0.01, group: 'Balance sheet', skip: ['bank'] },
  { key: 'beta', label: 'Beta: how much it swings with the market', unit: 'x', better: null, group: 'Risk' },
];

// Figures Yahoo doesn't have, which the research call finds in results releases and the press, for the
// kinds of company they matter for. value is a fraction for '%', as above.
export const SECTOR_METRICS = {
  bank: [
    { key: 'nim', label: 'Net interest margin', unit: '%', better: 'high', band: 0.001 },
    { key: 'cet1', label: 'CET1 capital ratio', unit: '%', better: 'high', band: 0.005 },
    { key: 'npl', label: 'Non-performing loan ratio', unit: '%', better: 'low', band: 0.002 },
    { key: 'costIncome', label: 'Cost-to-income ratio', unit: '%', better: 'low', band: 0.02 },
    { key: 'payout', label: 'Dividend payout ratio', unit: '%', better: null },
  ],
  reit: [
    { key: 'gearing', label: 'Gearing, aggregate leverage', unit: '%', better: 'low', band: 0.02 },
    { key: 'distYield', label: 'Distribution yield', unit: '%', better: 'high', band: 0.003 },
    { key: 'occupancy', label: 'Portfolio occupancy', unit: '%', better: 'high', band: 0.01 },
    { key: 'wale', label: 'Weighted average lease expiry', unit: 'years', better: 'high' },
    { key: 'interestCover', label: 'Interest coverage', unit: 'x', better: 'high' },
  ],
  airline: [
    { key: 'loadFactor', label: 'Passenger load factor', unit: '%', better: 'high', band: 0.01 },
  ],
  general: [],
};

// What the research call may report about an index's valuation.
export const INDEX_MEASURES = {
  pe_trailing: 'P/E, last 12 months',
  pe_forward: 'P/E, next 12 months',
  pe_10y_avg: '10-year average P/E',
  pe_10y_avg_forward: '10-year average forward P/E',
};

// The company's own history, from Yahoo's annual figures (fundamentals-timeseries): `from` names the
// series; `ratio` divides two of them.
export const HISTORY = [
  { key: 'revenue', label: 'Revenue', from: 'annualTotalRevenue', unit: 'money', better: 'high' },
  { key: 'netIncome', label: 'Net income', from: 'annualNetIncome', unit: 'money', better: 'high' },
  { key: 'netMargin', label: 'Net profit margin', ratio: ['annualNetIncome', 'annualTotalRevenue'], unit: '%', better: 'high' },
  { key: 'roe', label: 'Return on equity', ratio: ['annualNetIncome', 'annualStockholdersEquity'], unit: '%', better: 'high' },
  { key: 'debtToEquity', label: 'Debt to equity', ratio: ['annualTotalDebt', 'annualStockholdersEquity'], unit: '%', better: 'low', skip: ['bank'] }, // a bank's deposits aren't debt in this sense
  { key: 'fcf', label: 'Free cash flow', from: 'annualFreeCashFlow', unit: 'money', better: 'high' },
];
export const HISTORY_TYPES = ['annualTotalRevenue', 'annualNetIncome', 'annualStockholdersEquity', 'annualTotalDebt', 'annualFreeCashFlow'];

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const raw = (v) => num(v?.raw ?? v);
export const median = (xs) => {
  const v = xs.filter((x) => num(x) !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

export const metricsFor = (kind) => METRICS.filter((m) => !(m.skip ?? []).includes(kind));
export const sectorMetricsFor = (kind) => SECTOR_METRICS[kind] ?? [];

// Which items and indexes a run covers: 'all' (or nothing), or a list of symbols and index ids.
export function selectTargets(config, wanted) {
  const words = String(wanted ?? '').split(/[\s,]+/).map((w) => w.trim().toUpperCase()).filter(Boolean);
  const all = !words.length || words.includes('ALL');
  return {
    items: config.items.filter((i) => all || words.includes(i.symbol.toUpperCase())),
    indexes: config.indexes.filter((x) => all || words.includes(x.id.toUpperCase()) || words.includes(x.symbol.toUpperCase())),
  };
}

// Every symbol whose Yahoo figures a run needs.
export function yahooSymbols({ items, indexes }) {
  const set = new Set();
  for (const i of items) { set.add(i.symbol); for (const p of i.peers) set.add(p); }
  for (const x of indexes) { set.add(x.symbol); set.add(x.fund); }
  // a stock's comparison with its index needs that market's index fund
  for (const i of items) for (const x of INDEX_OF[i.market] ? [INDEX_OF[i.market]] : []) set.add(x);
  return [...set];
}
export const INDEX_OF = { SGX: 'ES3.SI', US: 'QQQ' };

// One quoteSummary result as the figures above, plus price, name and Yahoo's analysts' consensus.
export function fundamentalsOf(result) {
  if (!result) return null;
  const fd = result.financialData ?? {}, ks = result.defaultKeyStatistics ?? {}, sd = result.summaryDetail ?? {}, pr = result.price ?? {};
  const price = raw(fd.currentPrice) ?? raw(pr.regularMarketPrice) ?? raw(sd.previousClose);
  const marketCap = raw(pr.marketCap) ?? raw(sd.marketCap);
  const fcf = raw(fd.freeCashflow);
  const de = raw(fd.debtToEquity);
  const values = {
    pe: positive(raw(sd.trailingPE)),
    forwardPE: positive(raw(ks.forwardPE) ?? raw(sd.forwardPE)),
    pb: positive(raw(ks.priceToBook)),
    yield: raw(sd.dividendYield) ?? raw(sd.yield) ?? raw(ks.yield),
    roe: raw(fd.returnOnEquity),
    netMargin: raw(fd.profitMargins) ?? raw(ks.profitMargins),
    opMargin: raw(fd.operatingMargins),
    revenueGrowth: raw(fd.revenueGrowth),
    earningsGrowth: raw(fd.earningsGrowth),
    debtToEquity: de === null ? null : de / 100, // Yahoo gives 58.97 for 58.97%
    currentRatio: raw(fd.currentRatio),
    fcfYield: fcf !== null && marketCap ? fcf / marketCap : null,
    beta: raw(ks.beta) ?? raw(sd.beta) ?? raw(ks.beta3Year),
  };
  const n = raw(fd.numberOfAnalystOpinions);
  const consensus = raw(fd.targetMeanPrice) ? {
    mean: raw(fd.targetMeanPrice), median: raw(fd.targetMedianPrice), high: raw(fd.targetHighPrice), low: raw(fd.targetLowPrice), n,
  } : null;
  return {
    name: pr.shortName ?? pr.longName ?? null,
    currency: pr.currency ?? fd.financialCurrency ?? null,
    price, marketCap, values, consensus,
    quoteType: pr.quoteType ?? null,
  };
}
const positive = (x) => (x !== null && x > 0 ? x : null);

// How `value` compares with `bench` for `metric`: 'better', 'worse', 'in line', 'cheaper', 'dearer', or null.
export function compare(value, bench, metric) {
  if (num(value) === null || num(bench) === null || !metric?.better) return null;
  const diff = value - bench;
  const close = metric.unit === '%' ? Math.abs(diff) <= (metric.band ?? 0.02) : Math.abs(diff) <= (metric.band ?? 0.1) * Math.abs(bench);
  if (close) return 'in line';
  const up = diff > 0;
  if (metric.better === 'cheap') return up ? 'dearer' : 'cheaper';
  return (metric.better === 'high') === up ? 'better' : 'worse';
}

// Yahoo's annual series ({type: [[date, value]]}) from a fundamentals-timeseries answer.
export function seriesFrom(json) {
  const out = {};
  for (const t of json?.timeseries?.result ?? []) {
    const type = t?.meta?.type?.[0];
    if (!type) continue;
    out[type] = (t[type] ?? []).filter(Boolean)
      .map((v) => [String(v.asOfDate ?? ''), raw(v.reportedValue)])
      .filter(([d, v]) => d && v !== null)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }
  return out;
}

// A series' direction over its years: rising, flat or falling, and whether that's good for this figure.
export function trendOf(points, def) {
  const pts = (points ?? []).filter(([, v]) => num(v) !== null);
  if (pts.length < 2) return null;
  const [from, to] = [pts[0], pts.at(-1)];
  const years = Math.max(1, Number(to[0].slice(0, 4)) - Number(from[0].slice(0, 4)));
  let change, flat;
  if (def.unit === '%') { // a ratio: the change in percentage points
    change = to[1] - from[1];
    flat = Math.abs(change) < 0.01;
  } else if (from[1] > 0 && to[1] > 0) { // a level: growth a year
    change = (to[1] / from[1]) ** (1 / years) - 1;
    flat = Math.abs(change) < 0.03;
  } else {
    change = null;
    flat = to[1] === from[1];
  }
  const dir = flat ? 'flat' : to[1] > from[1] ? 'rising' : 'falling';
  const good = dir === 'flat' || !def.better ? null : (dir === 'rising') === (def.better === 'high');
  return { from: from[0].slice(0, 4), to: to[0].slice(0, 4), first: from[1], last: to[1], years, change, dir, good, points: pts.map(([d, v]) => [d.slice(0, 4), v]) };
}

// The company's own history: each HISTORY figure's points and trend (`kind`: the figures that mean nothing
// for that kind of company are left out).
export function historyOf(series, kind = 'general') {
  const rows = [];
  for (const def of HISTORY.filter((d) => !(d.skip ?? []).includes(kind))) {
    let pts;
    if (def.from) pts = series[def.from] ?? [];
    else {
      const [a, b] = def.ratio.map((t) => new Map(series[t] ?? []));
      pts = [...a.keys()].filter((d) => b.get(d) > 0).map((d) => [d, a.get(d) / b.get(d)]);
    }
    const trend = trendOf(pts, def);
    if (trend) rows.push({ key: def.key, label: def.label, unit: def.unit, ...trend });
  }
  return rows;
}

// One stock's standing: each Yahoo figure against its peers' median and its market's index fund.
export function standingOf(item, funds) {
  const own = funds[item.symbol];
  if (!own) return null;
  const peers = item.peers.map((s) => ({ symbol: s, f: funds[s] })).filter((p) => p.f);
  const index = funds[INDEX_OF[item.market]] ?? null;
  const rows = metricsFor(item.kind).map((m) => {
    const value = own.values[m.key];
    const peerVals = peers.map((p) => p.f.values[m.key]).filter((v) => num(v) !== null);
    const peerMedian = peerVals.length >= RESEARCH.minPeers ? median(peerVals) : null;
    const idx = index ? (m.key === 'beta' ? 1 : ['pe', 'yield'].includes(m.key) ? index.values[m.key] : null) : null;
    // a company that pays no dividend isn't "worse" on yield: it just has none
    const tagged = !(m.key === 'yield' && value === 0);
    return {
      key: m.key, label: m.label, unit: m.unit, group: m.group, value,
      peers: peerMedian, peerCount: peerVals.length, index: idx,
      vsPeers: tagged ? compare(value, peerMedian, m) : null, vsIndex: tagged ? compare(value, idx, m) : null,
    };
  });
  return {
    rows,
    peers: peers.map((p) => ({ symbol: p.symbol, name: p.f.name, values: p.f.values })),
    missingPeers: item.peers.filter((s) => !funds[s]),
  };
}

// ---------- what the research call found ----------

export const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return null; } };
// A trusted site's own pages, not its development or staging copies (alfi.dev.theedgesingapore.com).
export const onSites = (url, sites) => {
  const host = hostOf(url);
  return Boolean(host) && /^https?:/.test(url) && !/(^|\.)(dev|staging|stage|test|uat|preview)[0-9-]*\./.test(host)
    && sites.some((d) => host === d || host.endsWith(`.${d}`));
};
// The peers whose sector figures are looked up: the few the trusted sites cover (each one costs the look-up turns).
export const sectorPeersOf = (item) => item.sectorPeers ?? item.peers;
export const sitesFor = (config, item) => [...new Set([...(config.trusted[item.market] ?? []), ...(item.own ?? []), ...(item.peerOwn ?? [])])];

// The numbers written in a piece of text ("S$1,234.50" → 1234.5; "2.1%" → 2.1).
export const numbersIn = (text) => [...String(text ?? '').replace(/(\d),(?=\d{3}\b)/g, '$1').matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
// Whether the quote states `n` (for a percentage, as 2.1 or as 0.021).
export const quoteStates = (quote, n, unit = null) => numbersIn(quote).some((x) => {
  const near = (a, b) => Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 0.002);
  return near(x, n) || (unit === '%' && near(x, n * 100));
});

const dayMs = 86400e3;
// A date the source gives (YYYY-MM-DD or YYYY-MM): its time, or null if missing or in the future.
export function dateOf(text, now) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(text ?? ''));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 15));
  return Number.isFinite(t) && t <= now.getTime() + 2 * dayMs ? t : null;
}
const words = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean);
const clip = (s, n = RESEARCH.quoteWords) => words(s).slice(0, n).join(' ');
const firmKey = (f) => String(f ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(/\b(securities|research|capital|group|bank|investment|investments|asia|singapore|equity|equities|markets|global|inc|ltd|limited|llc|plc|the|and|co)\b/g, '').replace(/\s+/g, ' ').trim();

// The target prices worth keeping: on a trusted site, dated in the last year, the quote stating the
// number, one per firm (its latest). Flags a target outside Yahoo's analysts' range or far from their average.
export function checkTargets(rows, { sites, consensus = null, price = null, now = new Date() }) {
  const kept = [], dropped = [];
  for (const r of rows ?? []) {
    const target = num(r?.target);
    const t = dateOf(r?.date, now);
    const why = !r?.firm ? 'no firm named'
      : !target || target <= 0 ? 'no target price'
        : !onSites(r.url, sites) ? 'not from a trusted site'
          : t === null ? 'no date, or a date in the future'
            : now - t > RESEARCH.maxTargetAgeDays * dayMs ? 'more than a year old'
              : !quoteStates(r.quote, target) ? 'the quote doesn\'t state the target'
                : null;
    if (why) { dropped.push({ firm: String(r?.firm ?? '').slice(0, 60), why }); continue; }
    const flags = [];
    if (consensus?.high && consensus?.low && (target > consensus.high * 1.02 || target < consensus.low * 0.98)) flags.push(`outside the range of Yahoo's ${consensus.n ?? ''} analysts`.replace('  ', ' '));
    else if (consensus?.mean && Math.abs(target / consensus.mean - 1) > RESEARCH.farFromMean) flags.push('far from the analysts\' average');
    kept.push({
      firm: String(r.firm).slice(0, 60), rating: String(r.rating ?? '').slice(0, 40), target,
      date: new Date(t).toISOString().slice(0, 10), url: r.url, site: hostOf(r.url).replace(/^www\./, ''), quote: clip(r.quote),
      upside: price ? target / price - 1 : null, flags,
    });
  }
  // one per firm: its latest
  const byFirm = new Map();
  for (const k of kept.sort((a, b) => b.date.localeCompare(a.date))) {
    const key = firmKey(k.firm) || k.firm;
    if (!byFirm.has(key)) byFirm.set(key, k);
    else dropped.push({ firm: k.firm, why: 'an older target from the same firm' });
  }
  return { kept: [...byFirm.values()], dropped };
}

// What a run found, merged with what earlier runs found, so a run that finds less (a site blocked that
// day, a look-up cut short) doesn't wipe the rest: per key the newer row by its date (this run's on a
// tie), and an earlier row past `maxAgeDays` left out. A row from an earlier run keeps its `foundAt` and
// its source check. Newest first.
export function mergeFound(prev, fresh, keyOf, { now = new Date(), maxAgeDays = Infinity, foundAt = null } = {}) {
  const today = now.toISOString().slice(0, 10);
  const out = new Map();
  for (const r of fresh ?? []) out.set(keyOf(r), { ...r, foundAt: today });
  for (const r of prev ?? []) {
    const k = keyOf(r), cur = out.get(k);
    if (cur && String(cur.date ?? '') >= String(r.date ?? '')) continue;
    const t = r.date ? Date.parse(r.date) : NaN;
    if (Number.isFinite(t) && now - t > maxAgeDays * dayMs) continue;
    out.set(k, { ...r, foundAt: r.foundAt ?? foundAt ?? null });
  }
  return [...out.values()].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
}
export const targetKey = (r) => firmKey(r.firm) || String(r.firm ?? '');
export const figureKey = (r) => `${r.symbol}|${r.metric}`;
export const measureKey = (r) => r.measure;

// The merged targets and figures for a stock: targets against today's price; only the figures this
// stock's set-up still asks for (its kind's figures, for it and its sector peers).
export function mergeStock(item, entry, found, { now = new Date() } = {}) {
  const foundAt = entry.researchedAt ? String(entry.researchedAt).slice(0, 10) : null;
  const targets = mergeFound(entry.targets, found.targets, targetKey, { now, maxAgeDays: RESEARCH.maxTargetAgeDays, foundAt })
    .map((t) => ({ ...t, upside: entry.price ? t.target / entry.price - 1 : t.upside ?? null }));
  const who = new Set([item.symbol, ...sectorPeersOf(item)]), metrics = new Set(sectorMetricsFor(item.kind).map((m) => m.key));
  const prevFigures = (entry.figures ?? []).filter((f) => who.has(f.symbol) && metrics.has(f.metric));
  const figures = mergeFound(prevFigures, found.figures, figureKey, { now, maxAgeDays: RESEARCH.maxFigureAgeDays, foundAt });
  return { targets, figures };
}

// The same for an index: its strategists' targets against today's level, and its valuation figures.
export function mergeIndex(entry, found, { now = new Date() } = {}) {
  const foundAt = entry.researchedAt ? String(entry.researchedAt).slice(0, 10) : null;
  const targets = mergeFound(entry.targets, found.targets, targetKey, { now, maxAgeDays: RESEARCH.maxTargetAgeDays, foundAt })
    .map((t) => ({ ...t, upside: entry.level ? t.target / entry.level - 1 : t.upside ?? null }));
  const valuation = mergeFound(entry.valuation, found.valuation, measureKey, { now, maxAgeDays: RESEARCH.maxFigureAgeDays, foundAt });
  return { targets, valuation };
}

// Sector figures worth keeping (bank, REIT, airline): a known figure, for the stock or a named peer, from
// a trusted or the company's own site, the quote stating it. Percentages arrive as 2.1 for 2.1%.
export function checkFigures(rows, { item, sites, now = new Date() }) {
  const defs = new Map(sectorMetricsFor(item.kind).map((m) => [m.key, m]));
  const who = new Set([item.symbol, ...sectorPeersOf(item)]);
  const kept = [], dropped = [];
  for (const r of rows ?? []) {
    const def = defs.get(r?.metric);
    const value = num(r?.value);
    const t = dateOf(r?.date, now);
    const why = !def ? 'not a figure we track'
      : !who.has(r?.symbol) ? 'not this company or one of its peers'
        : value === null ? 'no value'
          : !onSites(r.url, sites) ? 'not from a trusted site'
            : t !== null && now - t > RESEARCH.maxFigureAgeDays * dayMs ? 'too old'
              : !quoteStates(r.quote, value) ? 'the quote doesn\'t state the figure'
                : null;
    if (why) { dropped.push({ metric: String(r?.metric ?? ''), symbol: String(r?.symbol ?? ''), why }); continue; }
    kept.push({
      symbol: r.symbol, metric: r.metric, value: def.unit === '%' ? value / 100 : value, period: String(r.period ?? '').slice(0, 30),
      date: t === null ? null : new Date(t).toISOString().slice(0, 10), url: r.url, site: hostOf(r.url).replace(/^www\./, ''), quote: clip(r.quote),
    });
  }
  // one per company and figure: the latest
  const best = new Map();
  for (const k of kept.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))) {
    const key = `${k.symbol}|${k.metric}`;
    if (!best.has(key)) best.set(key, k);
  }
  return { kept: [...best.values()], dropped };
}

// The sector figures as rows like the standing's: the stock's value, its peers' median, the tag.
export function sectorRows(item, figures, { confirmedOnly = false } = {}) {
  const usable = (figures ?? []).filter((f) => !confirmedOnly || f.check !== 'not-found');
  return sectorMetricsFor(item.kind).map((m) => {
    const own = usable.find((f) => f.symbol === item.symbol && f.metric === m.key && f.check !== 'not-found') ?? null;
    const peerVals = usable.filter((f) => f.symbol !== item.symbol && f.metric === m.key && f.check !== 'not-found').map((f) => f.value);
    const peers = peerVals.length >= RESEARCH.minPeers ? median(peerVals) : peerVals.length === 1 ? peerVals[0] : null;
    return {
      key: m.key, label: m.label, unit: m.unit, value: own?.value ?? null, source: own,
      peers, peerCount: peerVals.length, vsPeers: peerVals.length ? compare(own?.value ?? null, peers, m) : null,
    };
  });
}

// An index's research: strategists' targets (kept like brokers' targets, against the index's level) and
// its valuation now and over ten years.
export function checkIndex(answer, { index, sites, level = null, now = new Date() }) {
  const t = checkTargets(answer?.targets, { sites, price: level, now });
  for (const k of t.kept) {
    const r = (answer?.targets ?? []).find((x) => x.url === k.url && num(x.target) === k.target);
    k.horizon = String(r?.horizon ?? '').slice(0, 30);
    // an index has no analysts' range to check against: flag a target far from today's level instead
    if (k.upside !== null && Math.abs(k.upside) > RESEARCH.farFromLevel) k.flags.push('far from today\'s level');
  }
  const valuation = [], dropped = [...t.dropped];
  for (const v of answer?.valuation ?? []) {
    const value = num(v?.value);
    const why = !INDEX_MEASURES[v?.measure] ? 'not a measure we track' : value === null || value <= 0 ? 'no value'
      : !onSites(v.url, sites) ? 'not from a trusted site' : !quoteStates(v.quote, value) ? 'the quote doesn\'t state the figure' : null;
    if (why) { dropped.push({ firm: String(v?.measure ?? ''), why }); continue; }
    if (valuation.some((x) => x.measure === v.measure)) continue;
    const d = dateOf(v.date, now);
    valuation.push({ measure: v.measure, label: INDEX_MEASURES[v.measure], value, date: d === null ? null : new Date(d).toISOString().slice(0, 10), url: v.url, site: hostOf(v.url).replace(/^www\./, ''), quote: clip(v.quote) });
  }
  return { targets: t.kept, valuation, dropped, index: index.id };
}

// The page's lines for a stock: its strongest and weakest figures against its peers, how it's priced
// against them, and what the targets found say. Facts only.
export function summaryOf(entry) {
  const lines = [];
  const rows = [...(entry.standing?.rows ?? []), ...(entry.sectorRows ?? [])].filter((r) => r.vsPeers && r.peers !== null && r.value !== null);
  // how far apart, on one scale: 10 percentage points count as much as being twice the peers' level
  const gap = (r) => Math.abs(r.unit === '%' ? (r.value - r.peers) / 0.1 : (r.value - r.peers) / Math.abs(r.peers || 1));
  const named = (list) => list.map((r) => `${lower(r.label)} (${fmt(r.value, r.unit)} vs ${fmt(r.peers, r.unit)})`).join(' and ');
  const better = rows.filter((r) => r.vsPeers === 'better').sort((a, b) => gap(b) - gap(a)).slice(0, 2);
  const worse = rows.filter((r) => r.vsPeers === 'worse').sort((a, b) => gap(b) - gap(a)).slice(0, 2);
  if (better.length) lines.push(`Stronger than its peers on ${named(better)}.`);
  if (worse.length) lines.push(`Weaker than its peers on ${named(worse)}.`);
  if (!better.length && !worse.length && rows.length) lines.push('In line with its peers on the figures compared.');
  const val = rows.filter((r) => r.vsPeers === 'cheaper' || r.vsPeers === 'dearer');
  if (val.length) {
    const cheaper = val.filter((r) => r.vsPeers === 'cheaper').length;
    const side = cheaper === val.length ? 'Priced cheaper than its peers' : cheaper === 0 ? 'Priced dearer than its peers'
      : 'Priced cheaper than its peers on some measures and dearer on others';
    lines.push(`${side}: ${val.map((r) => `${r.label} ${fmt(r.value, r.unit)} vs ${fmt(r.peers, r.unit)}`).join('; ')}.`);
  }
  const ts = (entry.targets ?? []).filter((t) => t.check !== 'not-found');
  if (ts.length && entry.price) {
    const avg = ts.reduce((s, t) => s + t.target, 0) / ts.length;
    lines.push(`${ts.length} published target${ts.length === 1 ? '' : 's'} found, averaging ${money(avg, entry.currency)}: ${pct(avg / entry.price - 1, true)} from today's price.${entry.consensus?.mean ? ` Yahoo's ${entry.consensus.n ?? ''} analysts average ${money(entry.consensus.mean, entry.currency)}.`.replace('  ', ' ') : ''}`);
  }
  return lines;
}

// ---------- the research call (Claude Code on the Claude plan, with web search) ----------

export const RESEARCH_SYSTEM = `You are a research assistant collecting published facts for a private research page about listed companies and stock market indexes. Report only what a source states: each figure with the page's address, the date it was published, and a short verbatim quote (at most 20 words, copied exactly) from that page that contains the number. Never estimate, convert, average or round a figure, and never give advice or an opinion. Only use pages on the sites you are given; search them with site: filters. If you can't find something there, leave it out rather than guess. Finish with the structured answer.`;

const listOf = (xs) => xs.map((x) => `- ${x}`).join('\n');
const pctNote = 'Give percentages as the number shown (2.1 means 2.1%).';

// The research call's prompt and answer schema for one stock.
export function stockRequest(item, { config, entry = null, names = {}, now = new Date() }) {
  const sites = sitesFor(config, item);
  const sector = sectorMetricsFor(item.kind);
  const peers = sectorPeersOf(item).map((s) => `${names[s] ?? s} (${s})`);
  const price = entry?.price ? ` Its price today is ${entry.currency ?? ''} ${entry.price}.`.replace('  ', ' ') : '';
  const parts = [
    `Company: ${item.name} (${item.market === 'SGX' ? 'SGX' : 'US'}: ${item.symbol}).${price} Today is ${now.toISOString().slice(0, 10)}.`,
    `1. Analyst price targets: the latest target from each broker or bank that covers ${item.name}, published in the last 12 months (the last 3 months first). For each: the firm, its rating in its own words, the target price in ${entry?.currency ?? 'the stock\'s currency'}, the date published (YYYY-MM-DD), the page's address, and a verbatim quote of at most 20 words from that page containing the target. Up to 12.`,
  ];
  if (sector.length) {
    parts.push(`2. These figures from the latest reported quarter or year, for ${item.name} (${item.symbol}) and for these peers: ${peers.join(', ')}:\n${listOf(sector.map((m) => `${m.key}: ${m.label}`))}\nFor each: the company's symbol as given here, the figure's key, the value, the period it covers (e.g. 3Q 2026), the date published, the page's address and a verbatim quote of at most 20 words containing the number. ${pctNote} Results releases on the companies' own sites are best.`);
  }
  parts.push(`Only use pages on these sites:\n${listOf(sites)}`);
  const target = { type: 'object', additionalProperties: false, properties: {
    firm: { type: 'string' }, rating: { type: 'string' }, target: { type: 'number' }, date: { type: 'string' }, url: { type: 'string' }, quote: { type: 'string' },
  }, required: ['firm', 'rating', 'target', 'date', 'url', 'quote'] };
  const props = { targets: { type: 'array', items: target }, notes: { type: 'string', description: 'One sentence on anything you couldn\'t find.' } };
  if (sector.length) {
    props.figures = { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      symbol: { type: 'string', enum: [item.symbol, ...sectorPeersOf(item)] }, metric: { type: 'string', enum: sector.map((m) => m.key) },
      value: { type: 'number' }, period: { type: 'string' }, date: { type: 'string' }, url: { type: 'string' }, quote: { type: 'string' },
    }, required: ['symbol', 'metric', 'value', 'period', 'date', 'url', 'quote'] } };
  }
  // sector figures for several companies take many more searches than targets alone
  return { sites, maxTurns: sector.length ? 90 : 50, prompt: parts.join('\n\n'), schema: { type: 'object', additionalProperties: false, properties: props, required: Object.keys(props) } };
}

// The research call's prompt and answer schema for one index.
export function indexRequest(index, { config, level = null, now = new Date() }) {
  const sites = config.trusted[index.market] ?? [];
  const prompt = [
    `Index: ${index.name} (${index.symbol}).${level ? ` Its level today is ${level}.` : ''} Today is ${now.toISOString().slice(0, 10)}.`,
    '1. Strategists\' targets for the index: from banks and brokers, the latest target level they published in the last 6 months, for the end of next year or about 12 months ahead. For each: the firm, the target level, its horizon (e.g. end-2027), the date published (YYYY-MM-DD), the page\'s address and a verbatim quote of at most 20 words containing the target. Up to 10.',
    `2. The index's valuation: its P/E now (last 12 months and/or next 12 months) and its 10-year average P/E, each with the date, the page's address and a verbatim quote of at most 20 words containing the number. Use these keys: ${Object.keys(INDEX_MEASURES).join(', ')}.`,
    `Only use pages on these sites:\n${listOf(sites)}`,
  ].join('\n\n');
  const schema = { type: 'object', additionalProperties: false, properties: {
    targets: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      firm: { type: 'string' }, target: { type: 'number' }, horizon: { type: 'string' }, date: { type: 'string' }, url: { type: 'string' }, quote: { type: 'string' },
    }, required: ['firm', 'target', 'horizon', 'date', 'url', 'quote'] } },
    valuation: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      measure: { type: 'string', enum: Object.keys(INDEX_MEASURES) }, value: { type: 'number' }, date: { type: 'string' }, url: { type: 'string' }, quote: { type: 'string' },
    }, required: ['measure', 'value', 'date', 'url', 'quote'] } },
    notes: { type: 'string' },
  }, required: ['targets', 'valuation', 'notes'] };
  return { sites, maxTurns: 50, prompt, schema };
}

// ---------- formatting, shared with the page ----------

const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
export const pct = (x, sign = false) => (num(x) === null ? '—' : `${sign && x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(1)}%`);
export const SYMBOL = { SGD: 'S$', USD: 'US$', HKD: 'HK$' };
export const money = (x, cur) => (num(x) === null ? '—' : `${SYMBOL[cur] ?? (cur ? `${cur} ` : '')}${x >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2)}`);
export const big = (x) => {
  if (num(x) === null) return '—';
  const a = Math.abs(x), s = x < 0 ? '−' : '';
  return a >= 1e12 ? `${s}${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}${(a / 1e6).toFixed(0)}M` : `${s}${a.toFixed(0)}`;
};
export function fmt(x, unit) {
  if (num(x) === null) return '—';
  if (unit === '%') return pct(x);
  if (unit === 'x') return `${x.toFixed(x >= 100 ? 0 : 1)}×`;
  if (unit === 'years') return `${x.toFixed(1)} yrs`;
  if (unit === 'money') return big(x);
  return String(x);
}
