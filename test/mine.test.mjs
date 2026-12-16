import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMine, checkMyOrder, placeMyOrder, applyMyFills, syncMyStops, runMine, sellable, myTigerHoldings, MY_LIMITS } from '../mine.js';
import { otherTigerHoldings, reconcileAll } from '../funds.js';

// 7 Jan 2026, 15:50 UTC: the US market is trading and NVDA's price is fresh.
const at = (hhmm) => new Date(`2026-01-07T${hhmm}:00Z`);
const now = at('15:50');
const quotes = { NVDA: { currency: 'USD', market: 'US', price: 120, time: at('15:45').toISOString() } };
const prices = { updatedAt: at('15:45').toISOString(), quotes };
const fill = (o, qty, price, status = 'filled') => Object.assign(o, { filledQty: qty, avgFillPrice: price, status, filledAt: now.toISOString() });

test('your orders: checked against the watchlist, the price band, the per-order limit and the market hours', () => {
  const m = newMine();
  const err = (x, t = now, opts) => checkMyOrder(m, x, quotes, prices, t, opts).error;
  assert.match(err({ kind: 'buy', symbol: 'XYZ', qty: 1, limitPrice: 1 }), /only the watchlist/);
  assert.match(err({ kind: 'buy', symbol: 'NVDA', qty: 1.5, limitPrice: 120 }), /whole number/);
  assert.match(err({ kind: 'buy', symbol: 'NVDA', qty: 10, limitPrice: 126.5 }), /at most 5% above/); // a typo can't buy dear
  assert.match(err({ kind: 'buy', symbol: 'NVDA', qty: 200, limitPrice: 120 }), /over the USD 20,000\.00 a order limit/);
  assert.match(err({ kind: 'buy', symbol: 'NVDA', qty: 10, limitPrice: 120 }, at('03:00')), /isn't trading now/);
  assert.match(err({ kind: 'buy', symbol: 'NVDA', qty: 10, limitPrice: 120 }, now, { fundsHold: { NVDA: -50 } }), /AI fund is short NVDA/);
  const ok = checkMyOrder(m, { kind: 'buy', symbol: 'NVDA', qty: 10, limitPrice: 121.237 }, quotes, prices, now);
  assert.deepEqual(ok.order, { kind: 'buy', symbol: 'NVDA', qty: 10, limitPrice: 121.23, value: 1212.3, market: 'US', currency: 'USD' }); // on the price grid, rounded down for a buy
  assert.equal(MY_LIMITS.priceBand, 0.05);
});

test('your orders: sell only what you hold at Tiger, never short, and never below the band', () => {
  const m = newMine();
  assert.match(checkMyOrder(m, { kind: 'sell', symbol: 'NVDA', qty: 1, limitPrice: 120 }, quotes, prices, now).error, /hold no NVDA at Tiger/);
  m.positions.NVDA = { qty: 30, avgCost: 100, currency: 'USD', market: 'US' };
  assert.ok(placeMyOrder(m, { kind: 'sell', symbol: 'NVDA', qty: 20, limitPrice: 119 }, quotes, prices, now).ok);
  assert.equal(sellable(m, 'NVDA'), 10); // less the open sell
  assert.match(checkMyOrder(m, { kind: 'sell', symbol: 'NVDA', qty: 11, limitPrice: 119 }, quotes, prices, now).error, /at most 10 NVDA/);
  assert.match(checkMyOrder(m, { kind: 'sell', symbol: 'NVDA', qty: 5, limitPrice: 100 }, quotes, prices, now).error, /at most 5% below/); // a typo can't sell cheap
});

test('your orders: a buy is queued for Tiger as a day limit order, and its fills build your holdings', () => {
  const m = newMine();
  const r = placeMyOrder(m, { kind: 'buy', symbol: 'NVDA', qty: 10, limitPrice: 121 }, quotes, prices, now);
  assert.equal(r.message, 'Buying 10 NVDA at a limit of USD 121.00: sent to Tiger as a day order.');
  const [o] = m.brokerOrders;
  assert.deepEqual([o.source, o.tigerSymbol, o.side, o.qty, o.limitPrice, o.status, o.type], ['mine', 'NVDA', 'buy', 10, 121, 'queued', undefined]);
  fill(o, 4, 120.5, 'partial');
  applyMyFills(m, now);
  fill(o, 10, 120.8);
  applyMyFills(m, now);
  assert.equal(m.positions.NVDA.qty, 10);
  assert.ok(Math.abs(m.positions.NVDA.avgCost - (4 * 120.5 + 6 * 120.8) / 10) < 1e-9);
  assert.equal(m.trades.length, 2);
  assert.deepEqual(applyMyFills(m, now), []); // each fill once
  // a cancel: only your own open order
  const b = placeMyOrder(m, { kind: 'buy', symbol: 'NVDA', qty: 5, limitPrice: 118 }, quotes, prices, now);
  assert.ok(b.ok);
  const id = m.brokerOrders.at(-1).id;
  assert.equal(placeMyOrder(m, { kind: 'cancel', id }, quotes, prices, now).message, 'Cancelling your NVDA order at Tiger.');
  assert.equal(m.brokerOrders.at(-1).cancelRequested, true);
  assert.match(placeMyOrder(m, { kind: 'cancel', id: o.id }, quotes, prices, now).message, /already finished/);
});

test('your stop-loss: held by Tiger for all your shares, stepped aside for a sale, placed again for what is left', () => {
  const m = newMine();
  m.positions.NVDA = { qty: 30, avgCost: 100, currency: 'USD', market: 'US' };
  assert.match(placeMyOrder(m, { kind: 'stop', symbol: 'NVDA', stopPrice: 125 }, quotes, prices, now).message, /below today's price/);
  assert.match(placeMyOrder(m, { kind: 'stop', symbol: 'NVDA', stopPrice: 50 }, quotes, prices, now).message, /less than half/);
  const r = placeMyOrder(m, { kind: 'stop', symbol: 'NVDA', stopPrice: 108 }, quotes, prices, at('03:00')); // any time: a standing order
  assert.ok(r.ok, r.message);
  const stop = m.brokerOrders[0];
  assert.deepEqual([stop.type, stop.source, stop.side, stop.qty, stop.stopPrice, stop.timeInForce], ['stop', 'guard', 'sell', 30, 108, 'GTC']);
  assert.deepEqual(syncMyStops(m, quotes, now), []); // already in place
  // a sale of 10: the stop is left for tiger_broker.py to cancel before the sale goes, then placed for 20
  placeMyOrder(m, { kind: 'sell', symbol: 'NVDA', qty: 10, limitPrice: 119 }, quotes, prices, now);
  assert.deepEqual(syncMyStops(m, quotes, now), []);
  Object.assign(stop, { status: 'cancelled', cancelRequested: true });
  fill(m.brokerOrders[1], 10, 119.5);
  runMine(m, quotes, now);
  const next = m.brokerOrders.at(-1);
  assert.deepEqual([next.type, next.qty, next.stopPrice, next.status], ['stop', 20, 108, 'queued']);
  // removing it cancels the standing order
  next.status = 'sent';
  placeMyOrder(m, { kind: 'stop', symbol: 'NVDA', stopPrice: null }, quotes, prices, now);
  assert.equal(next.cancelRequested, true);
  assert.equal(m.stops.NVDA, undefined);
  // the stop selling everything ends the holding and its stop-loss
  placeMyOrder(m, { kind: 'stop', symbol: 'NVDA', stopPrice: 110 }, quotes, prices, now);
  fill(m.brokerOrders.at(-1), 20, 109.9);
  runMine(m, quotes, now);
  assert.equal(m.positions.NVDA, undefined);
  assert.equal(m.stops.NVDA, undefined);
  assert.equal(m.trades.at(-1).stop, true);
});

test('the funds count your shares at Tiger as someone else\'s, and Tiger must hold them too', () => {
  const m = newMine();
  m.positions.NVDA = { qty: 30, avgCost: 100, currency: 'USD', market: 'US' };
  placeMyOrder(m, { kind: 'buy', symbol: 'NVDA', qty: 5, limitPrice: 120 }, quotes, prices, now);
  assert.deepEqual(myTigerHoldings(m), { NVDA: 35 });
  const c = { funds: [], mine: m };
  assert.deepEqual(otherTigerHoldings(c, 'f1'), { NVDA: 35 });
  assert.deepEqual(otherTigerHoldings(c, 'f1', { withMine: false }), {});
  m.broker = { time: now.toISOString(), positions: [{ symbol: 'NVDA', qty: 20 }], error: null };
  assert.deepEqual(reconcileAll({ funds: [{ settings: { broker: 'tiger' }, broker: m.broker, portfolio: { positions: {} } }], mine: m }).mismatches, [{ symbol: 'NVDA', fund: 30, tiger: 20 }]);
});

test('the job: your stop-loss order is checked and queued for Tiger, and the public log says only that it went', async () => {
  const { mkdtemp, mkdir, readFile, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const root = new URL('..', import.meta.url).pathname;
  const dir = await mkdtemp(join(tmpdir(), 'your-orders-'));
  for (const d of ['data', 'state']) await mkdir(join(dir, d));
  await writeFile(join(dir, 'data', 'prices.json'), await readFile(new URL('../data/sample-prices.json', import.meta.url)));
  const msft = JSON.parse(await readFile(join(dir, 'data', 'prices.json'), 'utf8')).quotes.MSFT;
  const mine = { positions: { MSFT: { qty: 7, avgCost: 200, currency: 'USD', market: 'US' } }, stops: {}, brokerOrders: [], trades: [] };
  await writeFile(join(dir, 'state', 'ai-fund.json'), JSON.stringify({ version: 2, funds: [], archived: [], mine }));
  const run = (myOrder) => spawnSync('node', [join(root, 'scripts/ai-fund.mjs'), 'state/ai-fund.json', 'state/picks.json'], {
    cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, FUND_COMMAND: JSON.stringify({ fund: 'all', myOrder }) },
  });
  const stop = Math.floor(msft.price * 0.9);
  let out = run({ kind: 'stop', symbol: 'MSFT', stopPrice: stop });
  assert.equal(out.status, 0, out.stderr);
  let c = JSON.parse(await readFile(join(dir, 'state', 'ai-fund.json'), 'utf8'));
  assert.deepEqual([c.lastCommand.action, c.lastCommand.ok], ['order', true]);
  assert.match(c.lastCommand.message, /^Stop-loss on MSFT at USD /);
  const o = c.mine.brokerOrders[0];
  assert.deepEqual([o.type, o.side, o.qty, o.stopPrice, o.status, o.tigerSymbol], ['stop', 'sell', 7, stop, 'queued', 'MSFT']);
  assert.match(out.stdout, /order: queued for Tiger/);
  assert.doesNotMatch(out.stdout + out.stderr, /MSFT|Stop-loss on|\b7\b.*shares/);
  // refused: more shares than you hold; the reason goes to the page only
  out = run({ kind: 'sell', symbol: 'MSFT', qty: 50, limitPrice: msft.price });
  c = JSON.parse(await readFile(join(dir, 'state', 'ai-fund.json'), 'utf8'));
  assert.equal(c.lastCommand.ok, false);
  assert.match(out.stdout, /! order: refused/);
  assert.doesNotMatch(out.stdout + out.stderr, /MSFT/);
  assert.equal(c.mine.brokerOrders.length, 1);
});

test('the website\'s public copy of the funds leaves out your orders and holdings at Tiger', async () => {
  const { mkdtemp, readFile, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const root = new URL('..', import.meta.url).pathname;
  const dir = await mkdtemp(join(tmpdir(), 'your-orders-public-'));
  await writeFile(join(dir, 'in.json'), JSON.stringify({ version: 2, funds: [], archived: [], mine: { positions: { MSFT: { qty: 7 } }, brokerOrders: [] } }));
  const out = spawnSync('node', [join(root, 'scripts/public-fund.mjs'), join(dir, 'in.json'), join(dir, 'out.json')], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(out.status, 0, out.stderr);
  const pub = await readFile(join(dir, 'out.json'), 'utf8');
  assert.doesNotMatch(pub, /mine|MSFT/);
});
