import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  selectTargets, yahooSymbols, fundamentalsOf, compare, seriesFrom, trendOf, historyOf, standingOf, checkTargets, checkFigures,
  checkIndex, sectorRows, summaryOf, stockRequest, indexRequest, numbersIn, quoteStates, onSites, sitesFor, median, METRICS, fmt, pct,
} from '../research.js';
import { researchHtml } from '../research-view.js';
import { claudeArgs } from '../scripts/claude-code.mjs';
import { schemaErrors } from '../ai.js';

const root = new URL('..', import.meta.url).pathname;
const config = JSON.parse(readFileSync(new URL('../research.json', import.meta.url), 'utf8'));
const NOW = new Date('2026-12-16T08:00:00Z');
const dbs = config.items.find((i) => i.symbol === 'D05.SI');
const nvda = config.items.find((i) => i.symbol === 'NVDA');
const sti = config.indexes.find((x) => x.id === 'STI');

// A quoteSummary result with the given figures (fd: financialData, ks: defaultKeyStatistics, sd: summaryDetail).
const r = (x) => ({ raw: x });
function summary({ price = 10, pe = null, pb = null, roe = null, margin = null, op = null, growth = null, eg = null, de = null, cr = null, fcf = null, cap = 1e9, yld = null, beta = null, target = null, name = 'Co', currency = 'SGD' } = {}) {
  return {
    financialData: {
      currentPrice: r(price), returnOnEquity: roe === null ? {} : r(roe), profitMargins: margin === null ? {} : r(margin), operatingMargins: op === null ? {} : r(op),
      revenueGrowth: growth === null ? {} : r(growth), earningsGrowth: eg === null ? {} : r(eg), debtToEquity: de === null ? {} : r(de), currentRatio: cr === null ? {} : r(cr),
      freeCashflow: fcf === null ? {} : r(fcf),
      ...(target ? { targetMeanPrice: r(target.mean), targetMedianPrice: r(target.mean), targetHighPrice: r(target.high), targetLowPrice: r(target.low), numberOfAnalystOpinions: r(target.n) } : {}),
    },
    defaultKeyStatistics: { priceToBook: pb === null ? {} : r(pb), beta: beta === null ? {} : r(beta) },
    summaryDetail: { trailingPE: pe === null ? {} : r(pe), dividendYield: yld === null ? {} : r(yld) },
    price: { shortName: name, currency, marketCap: r(cap), regularMarketPrice: r(price) },
  };
}

test('selectTargets takes all, or named symbols and index ids', () => {
  assert.equal(selectTargets(config, 'all').items.length, 8);
  assert.equal(selectTargets(config, '').indexes.length, 2);
  const some = selectTargets(config, 'd05.si, NVDA STI');
  assert.deepEqual(some.items.map((i) => i.symbol), ['D05.SI', 'NVDA']);
  assert.deepEqual(some.indexes.map((x) => x.id), ['STI']);
  assert.equal(selectTargets(config, 'NOPE').items.length, 0);
});

test('the config: 4 Singapore stocks, 4 Nasdaq stocks, both indexes, peers and trusted sites for each', () => {
  assert.deepEqual(config.items.filter((i) => i.market === 'SGX').map((i) => i.symbol), ['D05.SI', 'C38U.SI', 'C6L.SI', 'BN4.SI']);
  assert.deepEqual(config.items.filter((i) => i.market === 'US').map((i) => i.symbol), ['NVDA', 'TSLA', 'MSFT', 'AMZN']);
  assert.deepEqual(config.indexes.map((x) => x.id), ['STI', 'NDX']);
  for (const i of config.items) {
    assert.ok(i.peers.length >= 4, i.symbol);
    assert.ok(!i.peers.includes(i.symbol), i.symbol);
    assert.ok(sitesFor(config, i).length >= 10, i.symbol);
  }
});

test('yahooSymbols: each stock, its peers, the indexes and their funds, once each', () => {
  const s = yahooSymbols(selectTargets(config, 'D05.SI'));
  assert.ok(s.includes('D05.SI') && s.includes('O39.SI') && s.includes('ES3.SI'));
  assert.ok(!s.includes('QQQ'));
  const all = yahooSymbols(selectTargets(config, 'all'));
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.includes('^STI') && all.includes('^NDX') && all.includes('QQQ'));
});

test('fundamentalsOf reads ratios, valuation and the analysts\' consensus; debt to equity as a fraction', () => {
  const f = fundamentalsOf(summary({ price: 60, pe: 11, pb: 2.4, roe: 0.18, de: 58.97, fcf: 5e7, cap: 1e9, target: { mean: 77, high: 88, low: 64, n: 17 } }));
  assert.equal(f.price, 60);
  assert.equal(f.values.pe, 11);
  assert.equal(f.values.debtToEquity, 0.5897);
  assert.equal(f.values.fcfYield, 0.05);
  assert.deepEqual(f.consensus, { mean: 77, median: 77, high: 88, low: 64, n: 17 });
  assert.equal(fundamentalsOf(summary({ pe: -4 })).values.pe, null); // a loss has no meaningful P/E
  assert.equal(fundamentalsOf(null), null);
});

test('compare: better or worse by the figure\'s direction, cheaper or dearer for valuations, in line inside the band', () => {
  const roe = METRICS.find((m) => m.key === 'roe'), pe = METRICS.find((m) => m.key === 'pe'), de = METRICS.find((m) => m.key === 'debtToEquity');
  assert.equal(compare(0.18, 0.12, roe), 'better');
  assert.equal(compare(0.08, 0.12, roe), 'worse');
  assert.equal(compare(0.125, 0.12, roe), 'in line'); // within 2 points
  assert.equal(compare(15, 10, pe), 'dearer');
  assert.equal(compare(8, 10, pe), 'cheaper');
  assert.equal(compare(10.5, 10, pe), 'in line'); // within 10%
  assert.equal(compare(0.3, 0.9, de), 'better'); // less debt
  assert.equal(compare(null, 1, roe), null);
  assert.equal(compare(1, 1, METRICS.find((m) => m.key === 'beta')), null); // shown, never tagged
});

test('trendOf: growth a year for levels, points for ratios, and whether that is good', () => {
  const rev = trendOf([['2022-12-31', 100], ['2025-12-31', 133.1]], { unit: 'money', better: 'high' });
  assert.equal(rev.dir, 'rising');
  assert.ok(Math.abs(rev.change - 0.1) < 1e-9);
  assert.equal(rev.good, true);
  const de = trendOf([['2022-12-31', 0.8], ['2025-12-31', 1.1]], { unit: '%', better: 'low' });
  assert.equal(de.dir, 'rising');
  assert.equal(de.good, false);
  assert.equal(trendOf([['2022-12-31', 0.20], ['2025-12-31', 0.205]], { unit: '%', better: 'high' }).dir, 'flat');
  assert.equal(trendOf([['2025-12-31', 1]], { unit: 'money' }), null);
  assert.equal(trendOf([['2022-12-31', -5], ['2025-12-31', 10]], { unit: 'money', better: 'high' }).dir, 'rising');
});

test('historyOf builds ratios from Yahoo\'s annual series (a bank has no revenue series)', () => {
  const ts = { timeseries: { result: [
    { meta: { type: ['annualNetIncome'] }, annualNetIncome: [{ asOfDate: '2022-12-31', reportedValue: { raw: 8 } }, null, { asOfDate: '2025-12-31', reportedValue: { raw: 11 } }] },
    { meta: { type: ['annualStockholdersEquity'] }, annualStockholdersEquity: [{ asOfDate: '2022-12-31', reportedValue: { raw: 56 } }, { asOfDate: '2025-12-31', reportedValue: { raw: 69 } }] },
    { meta: { type: ['annualTotalRevenue'] } },
  ] } };
  const h = historyOf(seriesFrom(ts));
  assert.deepEqual(h.map((x) => x.key), ['netIncome', 'roe']);
  assert.ok(Math.abs(h[1].last - 11 / 69) < 1e-9);
  assert.equal(h[1].from, '2022');
  const debt = { ...seriesFrom(ts), annualTotalDebt: [['2022-12-31', 40], ['2025-12-31', 75]] };
  assert.ok(historyOf(debt).some((x) => x.key === 'debtToEquity'));
  assert.ok(!historyOf(debt, 'bank').some((x) => x.key === 'debtToEquity')); // deposits aren't debt in this sense
});

test('standingOf: each figure against the peers\' median (two peers at least) and the index fund', () => {
  const funds = {
    'D05.SI': fundamentalsOf(summary({ pe: 11, roe: 0.18, margin: 0.49, yld: 0.055 })),
    'O39.SI': fundamentalsOf(summary({ pe: 9, roe: 0.13, margin: 0.40, yld: 0.06 })),
    'U11.SI': fundamentalsOf(summary({ pe: 8, roe: 0.11, margin: 0.38, yld: 0.065 })),
    'ES3.SI': fundamentalsOf(summary({ pe: 10, yld: 0.035 })),
  };
  const s = standingOf(dbs, funds);
  const row = (k) => s.rows.find((x) => x.key === k);
  assert.equal(row('roe').peers, 0.12);
  assert.equal(row('roe').vsPeers, 'better');
  assert.equal(row('pe').vsPeers, 'dearer');
  assert.equal(row('pe').index, 10);
  assert.equal(row('yield').vsIndex, 'better');
  assert.equal(row('roe').index, null); // the index fund has no ROE
  assert.ok(!s.rows.some((x) => x.key === 'debtToEquity')); // means nothing for a bank
  assert.deepEqual(s.missingPeers, ['0005.HK', '1155.KL', 'BBCA.JK']);
  // no dividend: shown, never tagged
  const none = standingOf(dbs, { ...funds, 'D05.SI': fundamentalsOf(summary({ yld: 0 })) });
  assert.equal(none.rows.find((x) => x.key === 'yield').value, 0);
  assert.equal(none.rows.find((x) => x.key === 'yield').vsPeers, null);
  assert.equal(standingOf(dbs, {}), null);
});

test('numbersIn and quoteStates read figures as written', () => {
  assert.deepEqual(numbersIn('target of S$1,234.50, up 2.1%'), [1234.5, 2.1]);
  assert.ok(quoteStates('raised its target to S$88.00 from S$80', 88));
  assert.ok(!quoteStates('raised its target to S$88.00', 80.5));
  assert.ok(quoteStates('NIM of 2.13 per cent', 2.13));
  assert.ok(quoteStates('margin 2.1%', 0.021, '%'));
});

test('onSites: only the trusted sites and their subdomains, over http(s)', () => {
  const sites = ['businesstimes.com.sg', 'reuters.com'];
  assert.ok(onSites('https://www.businesstimes.com.sg/companies/x', sites));
  assert.ok(!onSites('https://businesstimes.com.sg.evil.com/x', sites));
  assert.ok(!onSites('https://notreuters.com/x', sites));
  assert.ok(!onSites('javascript:alert(1)', sites));
  assert.ok(!onSites('not a url', sites));
  assert.ok(!onSites('https://alfi.dev.businesstimes.com.sg/x', sites)); // a development copy
  assert.ok(!onSites('https://staging.reuters.com/x', sites));
  assert.ok(onSites('https://www.reuters.com/devices/x', sites)); // 'dev' in the path is fine
});

test('checkTargets keeps trusted, dated, quoted targets, one per firm, and flags one outside the analysts\' range', () => {
  const sites = sitesFor(config, dbs);
  const rows = [
    { firm: 'Maybank Securities', rating: 'Buy', target: 82, date: '2026-11-10', url: 'https://www.businesstimes.com.sg/a', quote: 'Maybank kept its buy call with a target price of S$82' },
    { firm: 'Maybank', rating: 'Buy', target: 80, date: '2026-08-01', url: 'https://www.theedgesingapore.com/b', quote: 'target price of S$80' }, // older, same firm
    { firm: 'CGS International', rating: 'Add', target: 120, date: '2026-12-01', url: 'https://www.theedgesingapore.com/c', quote: 'a target of S$120' }, // outside the range
    { firm: 'Blog', rating: 'Buy', target: 90, date: '2026-12-01', url: 'https://someblog.example/d', quote: 'target S$90' },
    { firm: 'Old', rating: 'Buy', target: 70, date: '2025-06-01', url: 'https://www.businesstimes.com.sg/e', quote: 'target S$70' },
    { firm: 'Mute', rating: 'Buy', target: 75, date: '2026-12-01', url: 'https://www.businesstimes.com.sg/f', quote: 'raised its target' },
    { firm: 'Future', rating: 'Buy', target: 75, date: '2027-03-01', url: 'https://www.businesstimes.com.sg/g', quote: 'target S$75' },
  ];
  const { kept, dropped } = checkTargets(rows, { sites, consensus: { mean: 77.8, high: 88, low: 64.3, n: 17 }, price: 60.86, now: NOW });
  assert.deepEqual(kept.map((k) => k.firm).sort(), ['CGS International', 'Maybank Securities']);
  const cgs = kept.find((k) => k.firm === 'CGS International');
  assert.deepEqual(cgs.flags, ["outside the range of Yahoo's 17 analysts"]);
  assert.ok(Math.abs(kept.find((k) => k.firm === 'Maybank Securities').upside - (82 / 60.86 - 1)) < 1e-9);
  assert.equal(kept[0].site.startsWith('www.'), false);
  const why = Object.fromEntries(dropped.map((d) => [d.firm, d.why]));
  assert.equal(why.Blog, 'not from a trusted site');
  assert.equal(why.Old, 'more than a year old');
  assert.equal(why.Mute, 'the quote doesn\'t state the target');
  assert.equal(why.Future, 'no date, or a date in the future');
  assert.equal(why.Maybank, 'an older target from the same firm');
});

test('checkFigures keeps the sector figures for the stock and its peers; percentages become fractions', () => {
  const sites = sitesFor(config, dbs);
  const { kept, dropped } = checkFigures([
    { symbol: 'D05.SI', metric: 'nim', value: 2.13, period: '3Q 2026', date: '2026-11-06', url: 'https://www.dbs.com/ir/x', quote: 'net interest margin of 2.13%' },
    { symbol: 'O39.SI', metric: 'nim', value: 2.0, period: '3Q 2026', date: '2026-11-07', url: 'https://www.ocbc.com/y', quote: 'NIM was 2.00%' },
    { symbol: 'U11.SI', metric: 'nim', value: 1.9, period: '3Q 2026', date: '2026-11-07', url: 'https://www.uobgroup.com/z', quote: 'NIM 1.90%' },
    { symbol: 'D05.SI', metric: 'pe', value: 11, period: '', date: '2026-11-07', url: 'https://www.dbs.com/ir/x', quote: 'pe 11' },
    { symbol: 'AAPL', metric: 'nim', value: 2, period: '', date: '2026-11-07', url: 'https://www.dbs.com/ir/x', quote: '2' },
    { symbol: 'BBCA.JK', metric: 'nim', value: 5, period: '', date: '2026-11-07', url: 'https://www.dbs.com/ir/x', quote: '5%' },
  ], { item: dbs, sites, now: NOW });
  assert.equal(kept.length, 3);
  assert.ok(Math.abs(kept.find((k) => k.symbol === 'D05.SI').value - 0.0213) < 1e-12);
  assert.deepEqual(dropped.map((d) => d.why), ['not a figure we track', 'not this company or one of its peers', 'not this company or one of its peers']);
  const rows = sectorRows(dbs, kept);
  const nim = rows.find((x) => x.key === 'nim');
  assert.ok(Math.abs(nim.peers - 0.0195) < 1e-12);
  assert.equal(nim.vsPeers, 'better');
  // a figure whose quote wasn't on its page is left out
  kept.find((k) => k.symbol === 'D05.SI').check = 'not-found';
  assert.equal(sectorRows(dbs, kept).find((x) => x.key === 'nim').value, null);
});

test('checkIndex keeps strategists\' targets against the level, and valuation figures with sources', () => {
  const sites = config.trusted.SGX;
  const r = checkIndex({
    targets: [{ firm: 'DBS', target: 4800, horizon: 'end-2027', date: '2026-12-01', url: 'https://www.businesstimes.com.sg/sti', quote: 'STI target of 4,800 for end-2027' }],
    valuation: [
      { measure: 'pe_10y_avg', value: 13.1, date: '2026-12-01', url: 'https://www.businesstimes.com.sg/v', quote: 'its 10-year average of 13.1 times' },
      { measure: 'pe_10y_avg', value: 13.5, date: '2026-12-01', url: 'https://www.businesstimes.com.sg/w', quote: '13.5 times' },
      { measure: 'pe_now', value: 12, date: '2026-12-01', url: 'https://www.businesstimes.com.sg/v', quote: '12 times' },
    ],
  }, { index: sti, sites, level: 4512, now: NOW });
  assert.equal(r.targets.length, 1);
  assert.equal(r.targets[0].horizon, 'end-2027');
  assert.ok(Math.abs(r.targets[0].upside - (4800 / 4512 - 1)) < 1e-9);
  assert.deepEqual(r.targets[0].flags, []);
  const far = checkIndex({ targets: [{ firm: 'X', target: 6682, horizon: '12 months', date: '2026-12-01', url: 'https://www.businesstimes.com.sg/sti', quote: 'a target of 6,682' }], valuation: [] }, { index: sti, sites, level: 4748, now: NOW });
  assert.deepEqual(far.targets[0].flags, ["far from today's level"]);
  assert.deepEqual(r.valuation.map((v) => [v.measure, v.value]), [['pe_10y_avg', 13.1]]);
  assert.deepEqual(r.dropped.map((d) => d.why), ['not a measure we track']);
});

test('summaryOf names the strongest and weakest figures, how it is priced and what the targets say: no verdict', () => {
  const entry = {
    price: 60, currency: 'SGD', consensus: { mean: 77.8, n: 17 },
    standing: { rows: [
      { key: 'roe', label: 'Return on equity', unit: '%', value: 0.18, peers: 0.12, vsPeers: 'better' },
      { key: 'netMargin', label: 'Net profit margin', unit: '%', value: 0.49, peers: 0.40, vsPeers: 'better' },
      { key: 'revenueGrowth', label: 'Revenue growth, year on year', unit: '%', value: -0.024, peers: 0.05, vsPeers: 'worse' },
      { key: 'pe', label: 'P/E, last 12 months', unit: 'x', value: 11, peers: 9, vsPeers: 'dearer' },
      { key: 'pb', label: 'Price to book', unit: 'x', value: 1.2, peers: 1.6, vsPeers: 'cheaper' },
    ] },
    targets: [{ target: 80 }, { target: 84 }, { target: 1, check: 'not-found' }],
  };
  const lines = summaryOf(entry);
  assert.equal(lines[0], 'Stronger than its peers on net profit margin (49.0% vs 40.0%) and return on equity (18.0% vs 12.0%).'); // the widest gap first
  assert.equal(lines[1], 'Weaker than its peers on revenue growth, year on year (−2.4% vs 5.0%).');
  assert.equal(lines[2], 'Priced cheaper than its peers on some measures and dearer on others: P/E, last 12 months 11.0× vs 9.0×; Price to book 1.2× vs 1.6×.');
  assert.equal(lines[3], '2 published targets found, averaging S$82.00: +36.7% from today\'s price. Yahoo\'s 17 analysts average S$77.80.');
  assert.ok(!lines.join(' ').match(/\b(buy|sell|recommend)\b/i));
});

test('the research requests: trusted sites only, the sector figures for its kind, and answers their schemas accept', () => {
  const req = stockRequest(dbs, { config, entry: { price: 60.86, currency: 'SGD' }, names: { 'O39.SI': 'OCBC' }, now: NOW });
  assert.ok(req.prompt.includes('DBS Group (SGX: D05.SI)'));
  assert.ok(req.prompt.includes('OCBC (O39.SI)'));
  assert.ok(!req.prompt.includes('BBCA.JK')); // only the peers the trusted sites cover
  assert.equal(req.maxTurns, 90);
  assert.ok(req.prompt.includes('nim: Net interest margin'));
  assert.ok(req.prompt.includes('- dbs.com') && req.prompt.includes('- businesstimes.com.sg'));
  assert.deepEqual(req.schema.required, ['targets', 'notes', 'figures']);
  const answer = { targets: [{ firm: 'A', rating: 'Buy', target: 80, date: '2026-12-01', url: 'https://x.com', quote: 'q' }], notes: '', figures: [{ symbol: 'O39.SI', metric: 'cet1', value: 15, period: '3Q', date: '2026-11-01', url: 'https://x.com', quote: 'q' }] };
  assert.deepEqual(schemaErrors(req.schema, answer), []);
  const plain = stockRequest(nvda, { config, now: NOW });
  assert.ok(!plain.schema.properties.figures); // no sector figures for a general company
  assert.ok(!plain.prompt.includes('businesstimes'));
  const ix = indexRequest(sti, { config, level: 4512, now: NOW });
  assert.ok(ix.prompt.includes('Its level today is 4512'));
  assert.deepEqual(schemaErrors(ix.schema, { targets: [], valuation: [{ measure: 'pe_trailing', value: 12, date: '', url: '', quote: '' }], notes: '' }), []);
});

test('claudeArgs: with web, only WebSearch and WebFetch for the listed sites, refused without asking; without, no tools as before', () => {
  const plain = claudeArgs({ model: 'm', system: 's', schema: {} });
  assert.equal(plain[plain.indexOf('--tools') + 1], '');
  assert.equal(plain[plain.indexOf('--max-turns') + 1], '4');
  assert.ok(!plain.includes('--permission-mode'));
  const web = claudeArgs({ model: 'm', system: 's', schema: {}, web: { sites: ['reuters.com', 'dbs.com'] } });
  assert.equal(web[web.indexOf('--tools') + 1], 'WebSearch,WebFetch');
  assert.equal(web[web.indexOf('--permission-mode') + 1], 'dontAsk');
  const allowed = web.slice(web.indexOf('--allowedTools') + 1, web.indexOf('--json-schema'));
  assert.deepEqual(allowed, ['WebSearch', 'WebFetch(domain:reuters.com)', 'WebFetch(domain:www.reuters.com)', 'WebFetch(domain:dbs.com)', 'WebFetch(domain:www.dbs.com)']);
  assert.equal(web[web.indexOf('--max-turns') + 1], '40');
});

test('formatting', () => {
  assert.equal(fmt(0.1234, '%'), '12.3%');
  assert.equal(fmt(11.04, 'x'), '11.0×');
  assert.equal(fmt(null, 'x'), '—');
  assert.equal(pct(0.05, true), '+5.0%');
  assert.equal(pct(-0.05, true), '−5.0%');
  assert.equal(median([3, 1, 2, null]), 2);
});

test('research.mjs: plan, build from Yahoo files, finish with checks; the page renders it and escapes what sources say', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'research-'));
  const raw = join(dir, 'raw');
  await mkdir(raw);
  const env = { ...process.env, RESEARCH_SYMBOLS: 'D05.SI,STI', CLAUDE_CODE_OAUTH_TOKEN: '' };
  const run = (...a) => execFileSync('node', [join(root, 'scripts/research.mjs'), ...a], { env, cwd: dir, encoding: 'utf8' });
  run('plan', join(dir, 'plan.json'));
  const plan = JSON.parse(await readFile(join(dir, 'plan.json'), 'utf8'));
  assert.deepEqual(plan.items, ['D05.SI']);
  assert.deepEqual(plan.indexes, ['STI']);
  assert.deepEqual(plan.history, ['D05.SI']);
  const put = (s, body) => writeFile(join(raw, `${encodeURIComponent(s)}_summary.json`), JSON.stringify(body));
  await put('D05.SI', { quoteSummary: { result: [summary({ price: 60.86, pe: 11, roe: 0.18, margin: 0.49, name: 'DBS', target: { mean: 77.8, high: 88, low: 64.3, n: 17 } })] } });
  await put('O39.SI', { quoteSummary: { result: [summary({ pe: 9, roe: 0.13, margin: 0.40, name: 'OCBC' })] } });
  await put('U11.SI', { quoteSummary: { result: [summary({ pe: 8, roe: 0.11, margin: 0.38, name: 'UOB' })] } });
  await put('0005.HK', { error: 'HTTP 404' });
  await put('ES3.SI', { quoteSummary: { result: [summary({ price: 4.8, pe: 9.8, yld: 0.035 })] } });
  await put('^STI', { quoteSummary: { result: [summary({ price: 4512.3 })] } });
  await writeFile(join(raw, 'D05.SI_history.json'), JSON.stringify({ timeseries: { result: [
    { meta: { type: ['annualNetIncome'] }, annualNetIncome: [{ asOfDate: '2022-12-31', reportedValue: { raw: 8 } }, { asOfDate: '2025-12-31', reportedValue: { raw: 11 } }] },
  ] } }));
  await writeFile(join(dir, 'prev.json'), '{}');
  run('build', raw, join(dir, 'plan.json'), join(dir, 'prev.json'), join(dir, 'research.json'));
  // what gather would have added (gather itself needs the plan's token: without it, it changes nothing)
  run('gather', join(dir, 'plan.json'), join(dir, 'research.json'));
  const state = JSON.parse(await readFile(join(dir, 'research.json'), 'utf8'));
  assert.equal(state.items['D05.SI'].price, 60.86);
  assert.equal(state.items['D05.SI'].standing.rows.find((x) => x.key === 'roe').vsPeers, 'better');
  assert.equal(state.indexes.STI.level, 4512.3);
  state.items['D05.SI'].targets = [{ firm: 'Maybank <b>', rating: 'Buy', target: 82, date: '2026-11-10', url: 'https://www.businesstimes.com.sg/a"onmouseover="x', site: 'businesstimes.com.sg', quote: 'target of S$82', upside: 0.347, flags: [] }];
  await writeFile(join(dir, 'research.json'), JSON.stringify(state));
  await writeFile(join(dir, 'checks.json'), JSON.stringify({ 'https://www.businesstimes.com.sg/a"onmouseover="x\ntarget of S$82': 'found' }));
  run('finish', join(dir, 'checks.json'), join(dir, 'research.json'));
  const done = JSON.parse(await readFile(join(dir, 'research.json'), 'utf8'));
  const e = done.items['D05.SI'];
  assert.equal(e.targets[0].check, 'found');
  assert.ok(e.summary.some((l) => l.startsWith('Stronger than its peers on') && l.includes('return on equity (18.0% vs 12.0%)')));
  assert.ok(e.summary.some((l) => l.startsWith('1 published target found')));
  assert.deepEqual(done.order.indexes, ['STI', 'NDX']);

  const html = researchHtml(done, { admin: true });
  assert.ok(html.includes('Maybank &lt;b&gt;'));
  assert.ok(!html.includes('"onmouseover'));
  assert.ok(html.includes('✓ On the page'));
  assert.ok(html.includes('Straits Times Index'));
  assert.ok(html.includes('data-research-run="D05.SI"'));
  assert.ok(!researchHtml(done, { admin: false }).includes('data-research-run'));
  assert.ok(researchHtml(null).includes('No research yet'));
  done.indexes.NDX = { id: 'NDX', name: 'Nasdaq-100', market: 'US', symbol: '^NDX', notes: 'No Nasdaq-100 targets <found>.', researchedAt: '2026-12-16T07:00:00Z' };
  assert.ok(researchHtml(done, {}).includes("Look-up's note: No Nasdaq-100 targets &lt;found&gt;."));
});

test('the research view draws its charts through the slot it is given, each titled with what it shows', async () => {
  const { researchHtml } = await import('../research-view.js');
  const peers = [{ symbol: 'O39.SI', name: 'OCBC', values: { roe: 0.12, netMargin: 0.4, pb: 1.3, yield: 0.05 } },
    { symbol: 'U11.SI', name: 'UOB', values: { roe: 0.11, netMargin: 0.38, pb: 1.1, yield: 0.055 } }];
  const entry = (symbol, name, price, targets) => ({
    symbol, name, market: 'SGX', kind: 'bank', currency: 'SGD', price, consensus: { mean: price * 1.2, n: 10 },
    targets: targets.map(([firm, target, check]) => ({ firm, target, check, site: 'theedgesingapore.com', date: '2026-11-01', url: 'https://www.theedgesingapore.com/x', quote: 'x', flags: [] })),
    standing: { peers, rows: [{ key: 'roe', value: 0.17 }, { key: 'netMargin', value: 0.49 }, { key: 'pb', value: 2.5 }, { key: 'yield', value: 0.045 }] },
    history: [{ key: 'netIncome', label: 'Net income', unit: 'money', dir: 'rising', from: '2022', to: '2025', first: 8, last: 10.9, points: [['2022', 8], ['2023', 10], ['2024', 11], ['2025', 10.9]] }],
  });
  const state = { updatedAt: '2026-12-16T00:00:00Z', items: {
    'D05.SI': entry('D05.SI', 'DBS Group', 60, [['RHB', 75, 'found'], ['Macquarie', 52, 'not-found']]),
    'O39.SI': entry('O39.SI', 'OCBC', 17, [['Citi', 19, 'blocked']]),
  }, indexes: {} };
  const drawn = [];
  const slot = (draw, o) => { drawn.push(o.title); return `<figure>${o.title}</figure>`; };
  const html = researchHtml(state, { slot });
  assert.ok(drawn[0].startsWith("Average published target against today's price: from "), drawn[0]);
  assert.ok(drawn.some((t) => /^2 published targets: \+25\.0% from today's price of S\$60\.00$/.test(t)), drawn.join('\n')); // the not-found quote is charted grey, not counted
  assert.ok(drawn.some((t) => t.startsWith('Return on equity: highest of 3, above the peers')), drawn.join('\n'));
  assert.ok(drawn.some((t) => t.startsWith('Price to book: dearest of 3')), drawn.join('\n')); // counted from the nearer end
  assert.ok(drawn.some((t) => t.startsWith('Dividend yield: lowest of 3')), drawn.join('\n'));
  assert.ok(html.includes('class="chart spark-trend rs-spark"'));
  assert.ok(html.includes('Sources and checks (2)'));
  assert.ok(researchHtml(state).includes('<figure class="chart-card">')); // the default slot: frame only
});

test("a stock's page shows its own research: summary, targets and peers, with a link on to the Research tab", async () => {
  const { stockResearchHtml } = await import('../research-view.js');
  const peers = [{ symbol: 'O39.SI', name: 'OCBC', values: { roe: 0.12, pb: 1.3 } }, { symbol: 'U11.SI', name: 'UOB', values: { roe: 0.11, pb: 1.1 } }];
  const entry = {
    symbol: 'D05.SI', name: 'DBS Group', market: 'SGX', kind: 'bank', currency: 'SGD', price: 60, researchedAt: '2026-12-16T00:00:00Z',
    summary: ['Priced <dearer> than its peers.'], researchError: 'error_max_turns',
    targets: [{ firm: 'RHB', target: 75, check: 'found', site: 'theedgesingapore.com', date: '2026-11-01', url: 'https://www.theedgesingapore.com/x', quote: 'x', flags: [] },
      { firm: 'Macquarie', target: 52, check: 'not-found', site: 'theedgesingapore.com', date: '2026-11-02', url: 'https://www.theedgesingapore.com/y', quote: 'y', flags: [] }],
    standing: { peers, rows: [{ key: 'roe', value: 0.17 }, { key: 'pb', value: 2.5 }] },
  };
  const drawn = [];
  const html = stockResearchHtml(entry, { slot: (draw, o) => { drawn.push(o.title); return ''; }, more: '<a href="#research">More</a>' });
  assert.ok(html.includes('<li>Priced &lt;dearer&gt; than its peers.</li>')); // what the run wrote is escaped
  assert.ok(html.includes('The last look-up failed (error_max_turns)'));
  assert.ok(html.includes('Rows greyed out'));
  assert.ok(html.includes('Researched 16 Dec 2026.') && html.endsWith('<a href="#research">More</a></p>'));
  assert.ok(drawn.some((t) => t.startsWith('2 published targets')), drawn.join('\n'));
  assert.ok(drawn.some((t) => t.startsWith('Return on equity: highest of 3')), drawn.join('\n'));
  assert.ok(!html.includes('data-research-run')); // re-runs stay on the Research tab
  assert.equal(stockResearchHtml(null), '');
});

test('a run that finds less keeps what earlier runs found: per firm the newer target, nothing past a year', async () => {
  const { mergeStock, mergeIndex } = await import('../research.js');
  const now = new Date('2026-12-16T08:00:00Z');
  const item = { symbol: 'D05.SI', kind: 'bank', peers: ['O39.SI', '0005.HK'], sectorPeers: ['O39.SI'] };
  const row = (firm, target, date, check = 'found') => ({ firm, target, date, url: `https://x.com/${firm}`, quote: String(target), check, flags: [] });
  const entry = {
    price: 60, researchedAt: '2026-12-16T03:00:00Z',
    targets: [row('Phillip Securities (POEMS)', 76, '2026-11-14'), row('RHB', 75.7, '2026-07-14'), row('Citi', 63.6, '2025-11-01')],
    figures: [{ symbol: 'D05.SI', metric: 'nim', value: 0.019, date: '2026-11-07' }, { symbol: '0005.HK', metric: 'nim', value: 0.016, date: '2026-10-01' },
      { symbol: 'O39.SI', metric: 'nim', value: 0.02, date: '2026-08-01' }],
  };
  const fresh = { targets: [row('Phillip Securities', 80, '2026-12-10', undefined), row('RHB', 70, '2026-05-01', undefined)],
    figures: [{ symbol: 'O39.SI', metric: 'nim', value: 0.021, date: '2026-11-08' }] };
  const m = mergeStock(item, entry, fresh, { now });
  assert.deepEqual(m.targets.map((t) => [t.firm, t.target]), [['Phillip Securities', 80], ['RHB', 75.7]]); // newer wins either way; Citi is past a year
  assert.equal(m.targets[0].foundAt, '2026-12-16');
  assert.equal(mergeStock(item, { targets: [row('Macquarie', 7, '2026-11-25')] }, { targets: [row('Macquarie Equity Research', 7, '2026-11-25')], figures: [] }, { now }).targets.length, 1);
  assert.equal(m.targets[1].foundAt, '2026-12-16'); // carried from the earlier run, keeping its check
  assert.equal(m.targets[1].check, 'found');
  assert.ok(Math.abs(m.targets[1].upside - (75.7 / 60 - 1)) < 1e-9); // against today's price
  assert.deepEqual(m.figures.map((f) => [f.symbol, f.value]), [['O39.SI', 0.021], ['D05.SI', 0.019]]); // HSBC is no longer a sector peer
  const ix = mergeIndex({ level: 4744, targets: [row('UOB Kay Hian', 6682, '2026-08-25')], valuation: [{ measure: 'pe_trailing', value: 14.7, date: '2026-02-24' }] },
    { targets: [row('DBS Group Research', 5550, '2026-12-15')], valuation: [] }, { now });
  assert.deepEqual(ix.targets.map((t) => t.firm), ['DBS Group Research', 'UOB Kay Hian']);
  assert.equal(ix.valuation.length, 1);
});
