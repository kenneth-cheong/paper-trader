// The Research tab's job (research.yml): Yahoo's figures for the stocks in research.json, their peers and
// both markets' indexes; published target prices and sector figures found by Claude Code on the Claude
// plan with its own web search (no API cost); then the sources checked and the summary written. See
// research.js for the rules, research_verify.py for the source check.
//
// Usage: node scripts/research.mjs start                                    (in prices.yml: the app's command asked for research)
//        node scripts/research.mjs plan <plan.json>                         (RESEARCH_SYMBOLS: all, or symbols / index ids)
//        node scripts/research.mjs build <raw folder> <plan.json> <prev.json> <research.json>
//        node scripts/research.mjs gather <plan.json> <research.json>       (CLAUDE_CODE_OAUTH_TOKEN; RESEARCH_MODEL)
//        node scripts/research.mjs finish <checks.json> <research.json>
// Each step writes research.json as it goes, so a step that fails keeps what came before it: a stock whose
// research call fails keeps its last targets, marked with the failure. All of it is public market data.

import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import {
  mergeStock, mergeIndex, selectTargets, yahooSymbols, fundamentalsOf, seriesFrom, historyOf, standingOf, HISTORY_TYPES, stockRequest, indexRequest,
  checkTargets, checkFigures, checkIndex, sectorRows, summaryOf, sitesFor, RESEARCH_SYSTEM,
} from '../research.js';
import { runClaude, usesSubscription } from './claude-code.mjs';

const ROOT = new URL('..', import.meta.url);
const readJson = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const config = JSON.parse(await readFile(new URL('research.json', ROOT), 'utf8'));
const env = process.env;
const now = new Date();
const [mode, ...args] = process.argv.slice(2);

// Must match summary_name() and history_name() in yahoo_fetch.py.
const summaryPath = (dir, s) => `${dir}/${encodeURIComponent(s)}_summary.json`;
const historyPath = (dir, s) => `${dir}/${encodeURIComponent(s)}_history.json`;
const save = (file, state) => writeFile(file, JSON.stringify(state, null, 1));

// The app's "Run research" reaches the update job as its fund_command, {"fund":"all","research":{"symbols"}},
// read here from the event file. Only symbols and index ids from research.json are passed on.
if (mode === 'start') {
  const event = await readJson(env.GITHUB_EVENT_PATH ?? '');
  let command = {};
  try { command = JSON.parse(event?.inputs?.fund_command || '{}'); } catch { /* not a research request */ }
  if (!command?.research) process.exit(0);
  const sel = selectTargets(config, command.research.symbols);
  const all = sel.items.length === config.items.length && sel.indexes.length === config.indexes.length;
  const symbols = all ? 'all' : [...sel.items.map((i) => i.symbol), ...sel.indexes.map((x) => x.id)].join(',');
  if (!symbols) { console.log('Research: the request named nothing in research.json.'); process.exit(0); }
  execFileSync('gh', ['workflow', 'run', 'research.yml', '-R', env.GITHUB_REPOSITORY, '-f', `symbols=${symbols}`], { stdio: 'inherit' });
  console.log(`Research: started for ${symbols}.`);
}

if (mode === 'plan') {
  const sel = selectTargets(config, env.RESEARCH_SYMBOLS);
  if (!sel.items.length && !sel.indexes.length) {
    console.log(`::error::Research: nothing in research.json matches "${String(env.RESEARCH_SYMBOLS).slice(0, 60)}".`);
    process.exit(1);
  }
  await writeFile(args[0], JSON.stringify({
    items: sel.items.map((i) => i.symbol), indexes: sel.indexes.map((x) => x.id),
    summary: yahooSymbols(sel), history: sel.items.map((i) => i.symbol), types: HISTORY_TYPES,
  }));
  console.log(`Research: ${sel.items.length} stock(s) and ${sel.indexes.length} index(es).`);
}

const chosen = (plan) => ({
  items: config.items.filter((i) => plan.items.includes(i.symbol)),
  indexes: config.indexes.filter((x) => plan.indexes.includes(x.id)),
});

if (mode === 'build') {
  const [dir, planFile, prevFile, file] = args;
  const plan = await readJson(planFile);
  const state = { items: {}, indexes: {}, ...((await readJson(prevFile)) ?? {}) };
  const funds = {};
  for (const s of plan.summary) {
    const r = (await readJson(summaryPath(dir, s)))?.quoteSummary?.result?.[0];
    const f = fundamentalsOf(r);
    if (f) funds[s] = f;
  }
  const { items, indexes } = chosen(plan);
  let ok = 0;
  for (const item of items) {
    const prev = state.items[item.symbol] ?? {};
    const base = { ...prev, symbol: item.symbol, name: item.name, market: item.market, kind: item.kind, peerNote: item.peerNote };
    const own = funds[item.symbol];
    if (!own) {
      state.items[item.symbol] = { ...base, fundamentalsError: 'Yahoo didn\'t answer for this stock: the figures are from the last run.' };
      console.warn(`! ${item.symbol}: no Yahoo figures; keeping the last copy.`);
      continue;
    }
    state.items[item.symbol] = {
      ...base, currency: own.currency, price: own.price, marketCap: own.marketCap, consensus: own.consensus,
      standing: standingOf(item, funds), history: historyOf(seriesFrom(await readJson(historyPath(dir, item.symbol))), item.kind),
      fundamentalsAt: now.toISOString(), fundamentalsError: null,
    };
    ok++;
  }
  for (const x of indexes) {
    const prev = state.indexes[x.id] ?? {};
    const level = funds[x.symbol]?.price ?? null, fund = funds[x.fund];
    state.indexes[x.id] = {
      ...prev, id: x.id, name: x.name, market: x.market, symbol: x.symbol, fund: x.fund,
      level: level ?? prev.level ?? null,
      fundValues: fund ? { pe: fund.values.pe, yield: fund.values.yield, price: fund.price, currency: fund.currency } : prev.fundValues ?? null,
      fundamentalsAt: level || fund ? now.toISOString() : prev.fundamentalsAt ?? null,
    };
  }
  state.peersMissing = Object.fromEntries(items.map((i) => [i.symbol, state.items[i.symbol]?.standing?.missingPeers ?? []]));
  await save(file, state);
  console.log(`Research: Yahoo figures for ${ok}/${items.length} stock(s), ${Object.keys(funds).length}/${plan.summary.length} symbols in all.`);
}

// Runs `jobs` (async functions) `n` at a time.
async function pool(jobs, n) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) await jobs[next++]();
  }));
}

if (mode === 'gather') {
  const [planFile, file] = args;
  const plan = await readJson(planFile);
  const state = await readJson(file);
  if (!usesSubscription(env)) {
    console.log('::warning::Research: CLAUDE_CODE_OAUTH_TOKEN isn\'t set, so no targets or sector figures were looked up.');
    process.exit(0);
  }
  const model = env.RESEARCH_MODEL || 'claude-sonnet-5';
  const { items, indexes } = chosen(plan);
  const names = Object.fromEntries(items.flatMap((i) => (state.items[i.symbol]?.standing?.peers ?? []).map((p) => [p.symbol, p.name])));
  const timeoutMs = 25 * 60 * 1000;
  const failed = (entry, err) => Object.assign(entry, { researchError: String(err?.message ?? err).slice(0, 200), researchTriedAt: new Date().toISOString() });
  const jobs = [
    ...items.map((item) => async () => {
      const entry = state.items[item.symbol] ??= { symbol: item.symbol, name: item.name, market: item.market, kind: item.kind };
      const req = stockRequest(item, { config, entry, names, now });
      try {
        const answer = await runClaude({ model, system: RESEARCH_SYSTEM, prompt: req.prompt, schema: req.schema, web: { sites: req.sites, maxTurns: req.maxTurns }, env, timeoutMs });
        const t = checkTargets(answer.targets, { sites: req.sites, consensus: entry.consensus, price: entry.price, now });
        const f = checkFigures(answer.figures ?? [], { item, sites: req.sites, now });
        const m = mergeStock(item, entry, { targets: t.kept, figures: f.kept }, { now });
        Object.assign(entry, {
          targets: m.targets, figures: m.figures, dropped: [...t.dropped, ...f.dropped].slice(0, 40), notes: String(answer.notes ?? '').slice(0, 300),
          researchedAt: new Date().toISOString(), researchError: null, model,
        });
        console.log(`Research ${item.symbol}: ${t.kept.length} target(s) and ${f.kept.length} figure(s) found, ${t.dropped.length + f.dropped.length} dropped; ${m.targets.length} target(s) and ${m.figures.length} figure(s) with earlier runs'.`);
      } catch (err) {
        failed(entry, err);
        console.warn(`! Research ${item.symbol}: ${entry.researchError}`);
      }
      await save(file, state);
    }),
    ...indexes.map((index) => async () => {
      const entry = state.indexes[index.id] ??= { id: index.id, name: index.name, market: index.market };
      const req = indexRequest(index, { config, level: entry.level, now });
      try {
        const answer = await runClaude({ model, system: RESEARCH_SYSTEM, prompt: req.prompt, schema: req.schema, web: { sites: req.sites, maxTurns: req.maxTurns }, env, timeoutMs });
        const r = checkIndex(answer, { index, sites: req.sites, level: entry.level, now });
        const m = mergeIndex(entry, { targets: r.targets, valuation: r.valuation }, { now });
        Object.assign(entry, {
          targets: m.targets, valuation: m.valuation, dropped: r.dropped.slice(0, 40), notes: String(answer.notes ?? '').slice(0, 300),
          researchedAt: new Date().toISOString(), researchError: null, model,
        });
        console.log(`Research ${index.id}: ${r.targets.length} target(s) and ${r.valuation.length} valuation figure(s) found, ${r.dropped.length} dropped; ${m.targets.length} and ${m.valuation.length} with earlier runs'.`);
      } catch (err) {
        failed(entry, err);
        console.warn(`! Research ${index.id}: ${entry.researchError}`);
      }
      await save(file, state);
    }),
  ];
  await pool(jobs, Number(env.RESEARCH_PARALLEL) || 3);
}

if (mode === 'finish') {
  const [checksFile, file] = args;
  const checks = (await readJson(checksFile)) ?? {};
  const state = await readJson(file);
  for (const entry of [...Object.values(state.items ?? {}), ...Object.values(state.indexes ?? {})]) {
    for (const key of ['targets', 'figures', 'valuation']) {
      for (const row of entry[key] ?? []) row.check = checks[`${row.url}\n${row.quote}`] ?? row.check ?? 'blocked';
    }
  }
  for (const item of config.items) {
    const entry = state.items?.[item.symbol];
    if (!entry) continue;
    entry.sites = sitesFor(config, item).length;
    entry.sectorRows = sectorRows(item, entry.figures);
    entry.summary = summaryOf(entry);
  }
  state.updatedAt = now.toISOString();
  state.order = { items: config.items.map((i) => i.symbol), indexes: config.indexes.map((x) => x.id) };
  await save(file, state);
  const n = Object.values(checks);
  console.log(`Research saved: ${Object.keys(state.items ?? {}).length} stock(s), ${Object.keys(state.indexes ?? {}).length} index(es); ${n.filter((v) => v === 'found').length}/${n.length} quotes found on their pages.`);
}
