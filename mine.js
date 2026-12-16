// Your orders: the owner's own buys, sells and stop-losses at Tiger Brokers, sent through the same job
// as the AI funds' orders (scripts/ai-fund.mjs checks and queues them, scripts/tiger_broker.py sends them
// and brings back fills). They go to the one Tiger account the funds use: paper or live is that account's
// (the TIGEROPEN_ACCOUNT secret), and a live account stays blocked unless TIGER_LIVE_TRADING=yes.
//
// Kept apart from every fund, in the funds file as `c.mine`: { positions, stops, brokerOrders, trades }.
// Its holdings come only from its own fills at Tiger, so a sell can never take shares a fund holds, and
// the funds count your shares as someone else's (funds.js otherTigerHoldings, reconcileAll).
//
// The checks, in code, the same on the page and in the job (checkMyOrder):
//   - a watchlist stock with a current price; buys and sells only while its market is trading (day orders)
//   - a limit price no more than MY_LIMITS.priceBand worse than the latest price (buy at most 5% above,
//     sell at least 5% below), so a typo can't buy dear or sell cheap; on the exchange's price grid
//   - at most MY_LIMITS.maxOrderValue a order (in the stock's currency)
//   - sell only the shares you hold at Tiger, less those already in your open sell orders: no shorts
//   - no buy while an AI fund is short the stock: in the one account it would close the fund's short
//   - a stop-loss below the latest price (and above half of it), for the shares you hold. It's held by
//     Tiger as a standing (good-till-cancelled) stop order, re-placed for what's left after a sale
//     (syncMyStops), like the funds' stop-losses.

import { tigerSymbol, tickSize } from './fund.js';
import { tradingStatus, MARKETS } from './markets.js';

export const MY_LIMITS = { maxOrderValue: { USD: 20000, SGD: 20000 }, priceBand: 0.05, keepOrders: 200 };
const OPEN = ['queued', 'sent', 'partial'];
export const isOpenOrder = (o) => OPEN.includes(o.status);
const isStop = (o) => o.type === 'stop';

export const newMine = () => ({ positions: {}, stops: {}, brokerOrders: [], trades: [] });
const ready = (mine) => Object.assign(mine, { positions: mine.positions ?? {}, stops: mine.stops ?? {}, brokerOrders: mine.brokerOrders ?? [], trades: mine.trades ?? [] });

// On the exchange's price grid: a buy's limit rounds down, a sell's up (never worse than asked); a sell stop down.
export function onGrid(price, market, side) {
  const tick = tickSize(market, price);
  const steps = side === 'buy' ? Math.floor(price / tick + 1e-9) : Math.ceil(price / tick - 1e-9);
  return Math.round(steps * tick * 1e6) / 1e6;
}

// Shares of `symbol` you can still sell: held at Tiger, less what your open sell orders (not the stop) will sell.
export function sellable(mine, symbol) {
  const held = mine?.positions?.[symbol]?.qty ?? 0;
  const out = (mine?.brokerOrders ?? []).filter((o) => o.symbol === symbol && o.side === 'sell' && !isStop(o) && isOpenOrder(o) && !o.cancelRequested)
    .reduce((s, o) => s + (o.qty - (o.filledQty ?? 0)), 0);
  return Math.max(0, held - out);
}

const money = (v, ccy) => `${ccy} ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Checks an order: { kind: 'buy' | 'sell', symbol, qty, limitPrice } or { kind: 'stop', symbol, stopPrice }
// (null stopPrice: remove the stop-loss) or { kind: 'cancel', id }. `fundsHold`: the Tiger funds' shares
// of each stock, signed (funds.js otherTigerHoldings). Returns { ok, error } or { ok: true, order: the
// cleaned order with its market, currency and value }.
export function checkMyOrder(mine, x, quotes, prices, now = new Date(), { fundsHold = {} } = {}) {
  const bad = (error) => ({ ok: false, error });
  if (!x || typeof x !== 'object') return bad('No order.');
  if (x.kind === 'cancel') {
    const o = (mine?.brokerOrders ?? []).find((b) => b.id === x.id);
    if (!o || isStop(o)) return bad('That order isn\'t one of your open orders.');
    if (!isOpenOrder(o)) return bad('That order has already finished at Tiger.');
    return { ok: true, order: { kind: 'cancel', id: o.id, symbol: o.symbol } };
  }
  const symbol = String(x.symbol ?? '').trim();
  const q = quotes?.[symbol];
  if (!q || !(q.price > 0)) return bad(`${symbol || 'That stock'} has no current price: only the watchlist's stocks can be traded here.`);
  const { market, currency } = q;
  if (x.kind === 'stop') {
    const held = mine?.positions?.[symbol]?.qty ?? 0;
    if (x.stopPrice == null) return { ok: true, order: { kind: 'stop', symbol, stopPrice: null, market, currency } };
    if (held <= 0) return bad(`You hold no ${symbol} at Tiger, so there's nothing for a stop-loss to sell.`);
    const stop = onGrid(Number(x.stopPrice), market, 'sell');
    if (!(stop > 0) || stop >= q.price) return bad(`A stop-loss has to be below today's price of ${money(q.price, currency)}.`);
    if (stop < q.price * 0.5) return bad(`${money(stop, currency)} is less than half today's price: check the number.`);
    return { ok: true, order: { kind: 'stop', symbol, stopPrice: stop, qty: held, market, currency } };
  }
  if (!['buy', 'sell'].includes(x.kind)) return bad('Unknown kind of order.');
  const qty = Number(x.qty);
  if (!Number.isInteger(qty) || qty < 1) return bad('Shares must be a whole number, 1 or more.');
  const limit = onGrid(Number(x.limitPrice), market, x.kind);
  if (!(limit > 0)) return bad('Give a limit price.');
  const band = MY_LIMITS.priceBand;
  if (x.kind === 'buy' && limit > q.price * (1 + band)) return bad(`A buy's limit can be at most ${band * 100}% above today's price (${money(q.price * (1 + band), currency)}).`);
  if (x.kind === 'sell' && limit < q.price * (1 - band)) return bad(`A sell's limit can be at most ${band * 100}% below today's price (${money(q.price * (1 - band), currency)}).`);
  const value = qty * limit;
  const cap = MY_LIMITS.maxOrderValue[currency];
  if (cap && value > cap) return bad(`${money(value, currency)} is over the ${money(cap, currency)} a order limit.`);
  if (x.kind === 'buy' && (fundsHold[symbol] ?? 0) < 0) return bad(`An AI fund is short ${symbol} in the same Tiger account: buying it would close the fund's short.`);
  if (x.kind === 'sell') {
    const can = sellable(mine, symbol);
    if (qty > can) return bad(can ? `You can sell at most ${can} ${symbol} at Tiger (what you hold, less your open sell orders).` : `You hold no ${symbol} at Tiger to sell (shorting isn't allowed here).`);
  }
  if (tradingStatus(market, prices, now) !== 'open') return bad(`${MARKETS[market]?.label ?? market} isn't trading now. Day orders go only while it trades.`);
  return { ok: true, order: { kind: x.kind, symbol, qty, limitPrice: limit, value, market, currency } };
}

let seq = 0;
const newId = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;

function queue(mine, { symbol, market, currency, side, qty, limitPrice = null, stopPrice = null, refPrice = null }, now) {
  const o = {
    id: newId(), source: stopPrice != null ? 'guard' : 'mine', createdAt: now.toISOString(),
    symbol, tigerSymbol: tigerSymbol(symbol), currency, market, action: side, side, qty, limitPrice, refPrice,
    status: 'queued', filledQty: 0, appliedQty: 0, avgFillPrice: null, tigerOrderId: null, error: null,
    ...(stopPrice != null ? { type: 'stop', stopPrice, timeInForce: 'GTC' } : {}),
  };
  mine.brokerOrders.push(o);
  return o;
}

// Carries out the owner's order from the app (after checkMyOrder). Returns { ok, message }: the message is
// for the page only (the job never prints it: the Actions log is public).
export function placeMyOrder(mine, x, quotes, prices, now = new Date(), opts = {}) {
  ready(mine);
  const r = checkMyOrder(mine, x, quotes, prices, now, opts);
  if (!r.ok) return { ok: false, message: r.error };
  const o = r.order;
  if (o.kind === 'cancel') {
    mine.brokerOrders.find((b) => b.id === o.id).cancelRequested = true;
    return { ok: true, message: `Cancelling your ${o.symbol} order at Tiger.` };
  }
  if (o.kind === 'stop') {
    if (o.stopPrice == null) delete mine.stops[o.symbol]; else mine.stops[o.symbol] = { stopPrice: o.stopPrice, setAt: now.toISOString() };
    syncMyStops(mine, quotes, now);
    return { ok: true, message: o.stopPrice == null ? `Removed your stop-loss on ${o.symbol}.` : `Stop-loss on ${o.symbol} at ${money(o.stopPrice, o.currency)}: Tiger holds it until you change it.` };
  }
  const q = quotes[o.symbol];
  queue(mine, { symbol: o.symbol, market: o.market, currency: o.currency, side: o.kind, qty: o.qty, limitPrice: o.limitPrice, refPrice: q.price }, now);
  return { ok: true, message: `${o.kind === 'buy' ? 'Buying' : 'Selling'} ${o.qty} ${o.symbol} at a limit of ${money(o.limitPrice, o.currency)}: sent to Tiger as a day order.` };
}

// Records Tiger's fills on your orders in your holdings (average cost, fees from Tiger when it reports
// them). Returns the trades recorded.
export function applyMyFills(mine, now = new Date()) {
  ready(mine);
  const done = [];
  for (const o of mine.brokerOrders) {
    const fresh = (o.filledQty ?? 0) - (o.appliedQty ?? 0);
    if (fresh <= 0 || !(o.avgFillPrice > 0)) continue;
    const pos = mine.positions[o.symbol] ?? { qty: 0, avgCost: 0, currency: o.currency, market: o.market };
    if (o.side === 'buy') {
      pos.avgCost = (pos.avgCost * pos.qty + o.avgFillPrice * fresh) / (pos.qty + fresh);
      pos.qty += fresh;
    } else {
      pos.qty = Math.max(0, pos.qty - fresh);
    }
    o.appliedQty = o.filledQty;
    if (pos.qty > 0) mine.positions[o.symbol] = pos;
    else { delete mine.positions[o.symbol]; delete mine.stops[o.symbol]; }
    const t = { time: o.filledAt ?? now.toISOString(), symbol: o.symbol, side: o.side, qty: fresh, price: o.avgFillPrice, currency: o.currency, fee: isOpenOrder(o) ? null : (o.fee ?? null), stop: isStop(o) };
    mine.trades.push(t);
    done.push(t);
  }
  if (mine.trades.length > 500) mine.trades.splice(0, mine.trades.length - 500);
  return done;
}

// Keeps one standing stop order at Tiger per stock you set a stop-loss on, for all the shares you hold:
// placed, replaced when the shares or the price change, cancelled when you remove it. While one of your
// sell orders for the stock is open, the stop stays as it is (tiger_broker.py cancels it before the sell
// goes, so the same shares are never sold twice) and is placed again for what's left once the sell is done.
export function syncMyStops(mine, quotes = {}, now = new Date()) {
  ready(mine);
  const changes = [];
  const symbols = new Set([...Object.keys(mine.stops), ...mine.brokerOrders.filter((o) => isStop(o) && isOpenOrder(o)).map((o) => o.symbol)]);
  for (const symbol of symbols) {
    const live = mine.brokerOrders.filter((o) => isStop(o) && o.symbol === symbol && isOpenOrder(o) && !o.cancelRequested);
    const selling = mine.brokerOrders.some((o) => o.symbol === symbol && !isStop(o) && o.side === 'sell' && isOpenOrder(o));
    if (selling) continue;
    const pos = mine.positions[symbol];
    const want = pos?.qty > 0 && mine.stops[symbol] ? { qty: pos.qty, stopPrice: mine.stops[symbol].stopPrice } : null;
    const keep = want && live.find((o) => o.qty === want.qty && o.stopPrice === want.stopPrice && o.status !== 'partial');
    for (const o of live) {
      if (o === keep) continue;
      o.cancelRequested = true;
      changes.push({ symbol, change: 'cancel' });
    }
    if (!want || keep) continue;
    const q = quotes[symbol];
    queue(mine, { symbol, market: pos.market ?? q?.market, currency: pos.currency ?? q?.currency, side: 'sell', qty: want.qty, stopPrice: want.stopPrice, refPrice: q?.price ?? null }, now);
    changes.push({ symbol, change: 'place' });
  }
  return changes;
}

// Each run, before the orders go out: fills recorded, stops kept in step, old finished orders trimmed.
export function runMine(mine, quotes, now = new Date()) {
  ready(mine);
  const fills = applyMyFills(mine, now);
  const stops = syncMyStops(mine, quotes, now);
  const old = mine.brokerOrders.filter((o) => !isOpenOrder(o));
  if (old.length > MY_LIMITS.keepOrders) {
    const drop = new Set(old.slice(0, old.length - MY_LIMITS.keepOrders));
    mine.brokerOrders = mine.brokerOrders.filter((o) => !drop.has(o));
  }
  return { fills, stops };
}

// Your holdings and open orders, signed (buys add), for the funds: someone else's shares in the account.
export function myTigerHoldings(mine) {
  const out = {};
  for (const [s, p] of Object.entries(mine?.positions ?? {})) out[s] = (out[s] ?? 0) + p.qty;
  for (const o of mine?.brokerOrders ?? []) {
    if (!isOpenOrder(o) || isStop(o) || o.side !== 'buy') continue;
    out[o.symbol] = (out[o.symbol] ?? 0) + (o.qty - (o.appliedQty ?? 0));
  }
  return out;
}
