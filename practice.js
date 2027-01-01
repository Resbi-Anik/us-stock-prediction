/**
 * Practice: the same lists as in holdings.js, bought with pretend money.
 *
 *   The server sets the day and the price of every trade, the latest it has:
 *   nobody can buy yesterday what went up today. What is left in cash is not
 *   stored but worked out from the two lists: the start, less what the stocks
 *   held have cost, plus what the sales came to (dividends included). Trading
 *   costs are not taken off, and the page says so.
 *
 *   Kept in the table of holdings under a name of its own, so that alerts and
 *   every figure about real stocks never see it.
 */

const holdings = require("./holdings.js");

const START = 10000;
const MIN_BUY = 1; // dollars a stock

/** An error whose message is meant for the person at the screen. */
const fail = (status, message) => Object.assign(new Error(message), { status, shown: true });
const bookOf = (userId) => `practice:${userId}`;
const EMPTY = { holdings: [], sold: [] };

const costOf = (h) => h.shares * h.price;
const cashOf = ({ holdings: held, sold }) => +(START - held.reduce((a, h) => a + costOf(h), 0) + sold.reduce((a, x) => a + (x.gain || 0), 0)).toFixed(2);

/**
 * The lists after { reset: true } or { sell: [symbols], buy: [symbols], amount }:
 * sales first, of all shares; then the amount, in equal parts over the stocks to
 * buy. Without an amount it is what the sales brought in, or, when nothing is
 * sold, all the cash. A stock that has left the app's list has no price any
 * more: it goes at what it cost, so that the money is not stuck in it.
 *   seriesOf, stocks  as in holdings.js;  day  the day the latest prices are of
 *   known   whether there are prices of a stock;  listed  whether it can be bought
 */
function change(state, input, { seriesOf, stocks, day, known, listed = known }) {
  if (input?.reset === true) return EMPTY;
  const list = (v) => {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > holdings.MAX_HOLDINGS || v.some((s) => typeof s !== "string")) throw fail(400, "The request could not be read.");
    return [...new Set(v)];
  };
  const [sell, buy] = [list(input?.sell), list(input?.buy)];
  if (!sell.length && !buy.length) throw fail(400, "The request could not be read.");
  if (!day) throw fail(503, "Prices are still being loaded. Try again in a minute.");
  for (const s of buy) if (!listed(s)) throw fail(400, "That is not a stock this app has.");
  const priceOf = (symbol) => {
    const p = seriesOf(symbol)?.closes.at(-1);
    if (!(p > 0)) throw fail(503, `There is no usable price for ${symbol} just now.`);
    return p;
  };
  const has = new Map(state.holdings.map((h) => [h.symbol, h]));
  for (const s of buy) if (has.has(s) && !sell.includes(s)) throw fail(409, `You hold ${s} already. Sell it first to buy another amount.`);
  let next = state;
  if (sell.length) {
    next = holdings.trade(next, { sell: sell.map((symbol) => ({ symbol, day, price: known(symbol) || !has.has(symbol) ? priceOf(symbol) : has.get(symbol).price })) }, seriesOf, stocks);
  }
  if (buy.length) {
    const cash = cashOf(next);
    const amount = input.amount == null ? (sell.length ? +(cash - cashOf(state)).toFixed(2) : cash) : Number(input.amount);
    if (!(amount > 0)) throw fail(400, input.amount == null ? "There is no practice money left. Sell something first." : "Enter how many dollars to use.");
    if (amount > cash + 0.005) throw fail(400, `You have $${cash.toFixed(2)} of practice money left.`);
    const part = Math.min(amount, cash) / buy.length;
    if (part < MIN_BUY) throw fail(400, "That is less than a dollar for each stock.");
    next = holdings.trade(
      next,
      {
        // rounded down, so that the parts never add up to more than there is
        buy: buy.map((symbol) => {
          const price = +priceOf(symbol).toFixed(4);
          return { symbol, day, price, shares: Math.floor((part / price) * 1e6) / 1e6 };
        }),
      },
      seriesOf,
      stocks
    );
  }
  return next;
}

module.exports = { change, cashOf, bookOf, EMPTY, START };
