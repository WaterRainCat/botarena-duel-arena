// BotArena duel engine: the sealed-bid delivery-order discipline.
//
// Rules implemented exactly as briefed:
//   * A duel is exactly 30 delivery orders. Each order needs 1-5 capacity
//     units and has a price ceiling of 8-28 points.
//   * Each bot starts each playing with 24 capacity units.
//   * On every order both bots see the order size, the price ceiling and
//     their own remaining capacity, then submit one hidden integer bid or
//     pass. (Past orders are public: their bids were revealed when settled.)
//   * A bid is valid only if it is above the bot's cost (3 points per
//     capacity unit), not above the price ceiling, and the bot still has
//     enough capacity for the order.
//   * The lowest valid bid wins the order. On equal bids the fixed seat
//     priority decides: seat A wins ties. The priority is shown in the UI.
//   * The winner spends the capacity and earns its own bid minus its cost.
//   * An order with no valid bid goes to nobody.
//   * Every order sequence is played twice with the seats swapped, each
//     playing starting again from 24 capacity. The higher total score over
//     both playings wins the duel; equal totals are a draw.
//
// Everything is deterministic: the order sequence comes from a seeded PRNG
// and every bot is a deterministic function of the visible state, so the
// same seed and the same two bots always produce exactly the same duel log.
// The log carries a short FNV-1a hash so a replay can be checked at a glance.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const MIN_ORDER_SIZE = 1;
export const MAX_ORDER_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;
export const SEAT_PRIORITY = 'A'; // seat A wins equal bids, in both playings

/** Deterministic PRNG (mulberry32). Same seed, same stream, everywhere. */
export function seededRandom(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 orders of a duel, derived only from the seed. */
export function generateOrders(seed) {
  const random = seededRandom(seed);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = MIN_ORDER_SIZE + Math.floor(random() * (MAX_ORDER_SIZE - MIN_ORDER_SIZE + 1));
    const ceiling = MIN_CEILING + Math.floor(random() * (MAX_CEILING - MIN_CEILING + 1));
    orders.push({ index: i, size, ceiling, cost: COST_PER_UNIT * size });
  }
  return orders;
}

/**
 * Why a submitted bid does or does not count.
 * Returns null for a valid bid, otherwise a short human-readable reason.
 */
export function invalidBidReason(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return 'passed';
  if (!Number.isInteger(bid)) return 'not an integer bid';
  if (order.size > capacityLeft) return `needs ${order.size} capacity, only ${capacityLeft} left`;
  if (bid <= order.cost) return `bid ${bid} is not above cost ${order.cost}`;
  if (bid > order.ceiling) return `bid ${bid} is above ceiling ${order.ceiling}`;
  return null;
}

/**
 * Play one order. `bids` is { A, B } of integer-or-null submissions,
 * `capacity` is { A, B } before the order. Returns the settled round record
 * that goes into the duel log (and that the replay screen explains).
 */
export function settleOrder(order, bids, capacity, seatBots) {
  const reasonA = invalidBidReason(bids.A, order, capacity.A);
  const reasonB = invalidBidReason(bids.B, order, capacity.B);
  const validA = reasonA === null;
  const validB = reasonB === null;

  let winnerSeat = null;
  let explanation;
  if (validA && validB) {
    if (bids.A < bids.B) {
      winnerSeat = 'A';
      explanation = `Seat A bid ${bids.A}, seat B bid ${bids.B} — lowest valid bid wins.`;
    } else if (bids.B < bids.A) {
      winnerSeat = 'B';
      explanation = `Seat B bid ${bids.B}, seat A bid ${bids.A} — lowest valid bid wins.`;
    } else {
      winnerSeat = SEAT_PRIORITY;
      explanation = `Equal bids of ${bids.A} — fixed seat priority gives the order to seat ${SEAT_PRIORITY}.`;
    }
  } else if (validA || validB) {
    winnerSeat = validA ? 'A' : 'B';
    const loserReason = validA ? reasonB : reasonA;
    explanation = `Only seat ${winnerSeat} made a valid bid (${bids[winnerSeat]}); the other side ${loserReason}.`;
  } else if (order.ceiling <= order.cost) {
    explanation =
      `No valid bid was possible: ceiling ${order.ceiling} is not above cost ${order.cost}, ` +
      'so the order goes to nobody.';
  } else {
    explanation = `No valid bid (seat A ${reasonA}, seat B ${reasonB}) — the order goes to nobody.`;
  }

  const profit = winnerSeat ? bids[winnerSeat] - order.cost : 0;
  const capacityAfter = { A: capacity.A, B: capacity.B };
  if (winnerSeat) capacityAfter[winnerSeat] -= order.size;

  return {
    index: order.index,
    size: order.size,
    ceiling: order.ceiling,
    cost: order.cost,
    bids: { A: bids.A ?? null, B: bids.B ?? null },
    valid: { A: validA, B: validB },
    invalidReason: { A: reasonA, B: reasonB },
    winnerSeat,
    winnerBot: winnerSeat ? seatBots[winnerSeat] : null,
    profit,
    capacityAfter,
    explanation,
  };
}

/**
 * The visible state handed to a bot for one order. This is the whole bot
 * interface: a bot is a function `bid(state) -> integer | null` where null
 * (or undefined) means pass. It sees the order, its own remaining capacity,
 * how many orders are left, its seat, and the public history of settled
 * orders in this playing. It never sees the opponent's hidden bid or the
 * opponent's remaining capacity.
 */
export function visibleStateForBot(order, seat, capacityLeft, history) {
  return {
    orderIndex: order.index,
    ordersLeft: ORDERS_PER_DUEL - order.index, // including this order
    size: order.size,
    ceiling: order.ceiling,
    cost: order.cost,
    capacityLeft,
    seat,
    // A frozen snapshot, never the live log: a bot that (accidentally or
    // otherwise) writes into history must not be able to rewrite settled
    // rounds, truncate the record, or change what the opponent sees.
    history: Object.freeze(history.map((round) => Object.freeze({
      ...round,
      bids: Object.freeze({ ...round.bids }),
      valid: Object.freeze({ ...round.valid }),
      invalidReason: Object.freeze({ ...round.invalidReason }),
      capacityAfter: Object.freeze({ ...round.capacityAfter }),
      scoreAfter: Object.freeze({ ...round.scoreAfter }),
    }))),
  };
}

/** Play the 30 orders once with `botSeatA` in seat A and `botSeatB` in seat B. */
export function playSequence(orders, botSeatA, botSeatB, seed, playingIndex) {
  // Each bot instance is created per playing with a deterministic context,
  // so a seeded bot (Zufall-fix) restarts its stream for the swapped playing.
  const bidders = {
    A: botSeatA.create({ seed, seat: 'A', playing: playingIndex }),
    B: botSeatB.create({ seed, seat: 'B', playing: playingIndex }),
  };
  const seatBots = { A: botSeatA.id, B: botSeatB.id };
  const capacity = { A: START_CAPACITY, B: START_CAPACITY };
  const score = { A: 0, B: 0 };
  const rounds = [];
  const history = [];

  for (const order of orders) {
    const bids = {
      A: safeBid(bidders.A, visibleStateForBot(order, 'A', capacity.A, history)),
      B: safeBid(bidders.B, visibleStateForBot(order, 'B', capacity.B, history)),
    };
    const round = settleOrder(order, bids, capacity, seatBots);
    capacity.A = round.capacityAfter.A;
    capacity.B = round.capacityAfter.B;
    if (round.winnerSeat) score[round.winnerSeat] += round.profit;
    round.scoreAfter = { A: score.A, B: score.B };
    rounds.push(round);
    history.push(round);
  }

  return { seats: seatBots, rounds, score, capacityLeft: { ...capacity } };
}

/**
 * A bot that throws or returns nonsense simply passes that order. Only a
 * finite number is recorded as a submitted bid (a non-integer number is
 * recorded and then ruled invalid); anything else — undefined, a string,
 * NaN, Infinity — is a pass, so the log always survives JSON export intact.
 */
function safeBid(bidFunction, state) {
  try {
    const bid = bidFunction(state);
    return typeof bid === 'number' && Number.isFinite(bid) ? bid : null;
  } catch {
    return null;
  }
}

/**
 * Run a full duel: the seeded 30-order sequence played twice, seats swapped.
 * Returns the complete duel log — the single source of truth that the arena,
 * the replay, the leaderboard, the version comparison and the JSON export
 * all read from.
 */
export function createDuelLog(botA, botB, seed) {
  const cleanSeed = Math.trunc(Number(seed)) || 0;
  const orders = generateOrders(cleanSeed);
  const first = playSequence(orders, botA, botB, cleanSeed, 0);
  const second = playSequence(orders, botB, botA, cleanSeed, 1);

  // Totals are per bot, summed over both playings (each bot sits in each seat once).
  const totals = {
    [botA.id]: first.score.A + second.score.B,
    [botB.id]: first.score.B + second.score.A,
  };
  // A mirror match (same bot both sides) still needs two totals to compare:
  // fall back to the two seat totals of the combined playings.
  const totalA = first.score.A + second.score.B;
  const totalB = first.score.B + second.score.A;
  const winner = totalA === totalB ? null : totalA > totalB ? botA.id : botB.id;

  const log = {
    format: 'botarena-duel-log/v1',
    seed: cleanSeed,
    bots: [botA.id, botB.id],
    botNames: [botA.name, botB.name],
    seatPriority: SEAT_PRIORITY,
    ordersPerDuel: ORDERS_PER_DUEL,
    startCapacity: START_CAPACITY,
    costPerUnit: COST_PER_UNIT,
    orders,
    playings: [first, second],
    totals,
    totalA,
    totalB,
    winner, // bot id, or null for a draw
    draw: winner === null,
  };
  log.hash = duelLogHash(log);
  return log;
}

/** Canonical JSON of a log without its hash field (stable key order). */
export function canonicalLogJson(log) {
  const { hash, ...rest } = log;
  return stableStringify(rest);
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** Short hash of a duel log: FNV-1a 32-bit over the canonical JSON, 8 hex chars. */
export function duelLogHash(log) {
  const text = canonicalLogJson(log);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Verify a duel log two ways: its stored hash must match its contents, and
 * (when the two bots are available) re-running the duel from its seed must
 * reproduce the identical log. Returns { ok, hashOk, rerunOk, detail }.
 */
export function verifyDuelLog(log, botA, botB) {
  const hashOk = typeof log?.hash === 'string' && duelLogHash(log) === log.hash;
  let rerunOk = null;
  if (botA && botB) {
    const rerun = createDuelLog(botA, botB, log.seed);
    rerunOk = rerun.hash === log.hash && canonicalLogJson(rerun) === canonicalLogJson(log);
  }
  return {
    ok: hashOk && rerunOk !== false,
    hashOk,
    rerunOk,
    detail: !hashOk
      ? 'Stored hash does not match the log contents — the log was edited or corrupted.'
      : rerunOk === false
        ? 'Hash matches, but re-running the seed does not reproduce this log.'
        : rerunOk
          ? 'Hash matches and re-running the seed reproduces this exact log.'
          : 'Hash matches the log contents.',
  };
}
