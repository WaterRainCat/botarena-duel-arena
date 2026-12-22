// Export and import of a full duel log as JSON, for the developer page.
// An exported log is self-contained: seed, both bot ids, all 30 orders, both
// playings round by round, totals, winner and the log hash. Importing one
// validates the shape, re-checks the hash, and then re-derives the whole
// duel from the seed and the recorded bids — orders, settlement, capacity,
// scores, totals, winner — before the replay screen will step through it.
// The hash alone is only a checksum (anyone can recompute it after editing),
// so a hand-edited log is caught by the re-derivation, not trusted.

import {
  ORDERS_PER_DUEL, START_CAPACITY, SEAT_PRIORITY,
  duelLogHash, generateOrders, settleOrder,
} from './duel-engine.js';

/** Serialize a duel log for download / copy-paste. Pretty-printed on purpose. */
export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 2);
}

/** Suggested file name for an exported log, e.g. botarena-seed42-a1b2c3d4.json */
export function duelLogFileName(log) {
  return `botarena-seed${log.seed}-${log.hash}.json`;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message) {
  return { ok: false, log: null, error: message };
}

/**
 * Parse and validate duel-log JSON text.
 * Returns { ok: true, log, error: null } or { ok: false, log: null, error }.
 * Validation is structural (fields, counts, ranges), the hash check, and a
 * full re-derivation from seed + recorded bids; whether the named bots
 * actually bid that way on that seed is verifyDuelLog's job.
 */
export function importDuelLogJson(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch (err) {
    return fail(`Not valid JSON: ${err.message}`);
  }
  if (!isPlainObject(log)) return fail('A duel log must be a JSON object.');
  if (log.format !== 'botarena-duel-log/v1') {
    return fail(`Unknown log format ${JSON.stringify(log.format)} — expected "botarena-duel-log/v1".`);
  }
  if (!Number.isInteger(log.seed)) return fail('Log seed must be an integer.');
  if (!Array.isArray(log.bots) || log.bots.length !== 2 || log.bots.some((b) => typeof b !== 'string')) {
    return fail('Log bots must be an array of two bot ids.');
  }
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL) {
    return fail(`Log must contain exactly ${ORDERS_PER_DUEL} orders.`);
  }
  for (const order of log.orders) {
    if (!isPlainObject(order) || ![order.size, order.ceiling, order.cost].every(Number.isInteger)) {
      return fail('Every order needs integer size, ceiling and cost.');
    }
    if (order.size < 1 || order.size > 5 || order.ceiling < 8 || order.ceiling > 28) {
      return fail(`Order ${order.index} is out of range (size 1-5, ceiling 8-28).`);
    }
  }
  if (!Array.isArray(log.playings) || log.playings.length !== 2) {
    return fail('Log must contain exactly two playings (seats swapped).');
  }
  for (const [p, playing] of log.playings.entries()) {
    if (!isPlainObject(playing) || !Array.isArray(playing.rounds) || playing.rounds.length !== ORDERS_PER_DUEL) {
      return fail(`Playing ${p + 1} must contain exactly ${ORDERS_PER_DUEL} rounds.`);
    }
    for (const round of playing.rounds) {
      if (!isPlainObject(round) || !isPlainObject(round.bids) || typeof round.explanation !== 'string') {
        return fail(`Playing ${p + 1} has a malformed round record.`);
      }
    }
  }
  if (typeof log.hash !== 'string' || !/^[0-9a-f]{8}$/.test(log.hash)) {
    return fail('Log hash must be 8 lowercase hex characters.');
  }
  if (duelLogHash(log) !== log.hash) {
    return fail(
      `Hash mismatch: log says ${log.hash}, contents hash to ${duelLogHash(log)}. ` +
        'The log was edited or corrupted after the duel.',
    );
  }
  const inconsistency = rederiveDuelLog(log);
  if (inconsistency) return fail(inconsistency);
  return { ok: true, log, error: null };
}

/**
 * Re-derive a log from its seed and recorded bids and compare every derived
 * field. Returns null when the log is exactly what the engine would have
 * produced, otherwise a message naming the first inconsistency. This catches
 * edits whose hash was recomputed to match, which the hash check cannot.
 */
function rederiveDuelLog(log) {
  if (log.seatPriority !== SEAT_PRIORITY) {
    return `Log seat priority must be "${SEAT_PRIORITY}" (seat A wins equal bids).`;
  }
  const expectedOrders = generateOrders(log.seed);
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const order = log.orders[i];
    const expected = expectedOrders[i];
    if (order.index !== expected.index || order.size !== expected.size
      || order.ceiling !== expected.ceiling || order.cost !== expected.cost) {
      return `Order ${i + 1} does not match seed ${log.seed} — the orders were edited.`;
    }
  }
  const expectedSeats = [
    { A: log.bots[0], B: log.bots[1] },
    { A: log.bots[1], B: log.bots[0] }, // seats swapped for the second playing
  ];
  const playingScores = [];
  for (let p = 0; p < 2; p++) {
    const playing = log.playings[p];
    if (!isPlainObject(playing.seats)
      || playing.seats.A !== expectedSeats[p].A || playing.seats.B !== expectedSeats[p].B) {
      return `Playing ${p + 1} seats are not the two bots ${p === 0 ? 'as listed' : 'swapped'}.`;
    }
    const capacity = { A: START_CAPACITY, B: START_CAPACITY };
    const score = { A: 0, B: 0 };
    for (let i = 0; i < ORDERS_PER_DUEL; i++) {
      const round = playing.rounds[i];
      const settled = settleOrder(expectedOrders[i], round.bids ?? {}, capacity, playing.seats);
      capacity.A = settled.capacityAfter.A;
      capacity.B = settled.capacityAfter.B;
      if (settled.winnerSeat) score[settled.winnerSeat] += settled.profit;
      const where = `Playing ${p + 1}, order ${i + 1}`;
      if (round.index !== settled.index || round.size !== settled.size
        || round.ceiling !== settled.ceiling || round.cost !== settled.cost) {
        return `${where} does not match the seeded order.`;
      }
      if (!isPlainObject(round.valid) || round.valid.A !== settled.valid.A || round.valid.B !== settled.valid.B) {
        return `${where}: recorded bid validity does not follow from the bids.`;
      }
      if (round.winnerSeat !== settled.winnerSeat || round.winnerBot !== settled.winnerBot
        || round.profit !== settled.profit) {
        return `${where}: recorded winner/profit does not follow from the bids `
          + `(re-settling gives seat ${settled.winnerSeat ?? 'nobody'}, profit ${settled.profit}).`;
      }
      if (!isPlainObject(round.capacityAfter)
        || round.capacityAfter.A !== capacity.A || round.capacityAfter.B !== capacity.B) {
        return `${where}: recorded capacity left does not follow from the winners.`;
      }
      if (!isPlainObject(round.scoreAfter)
        || round.scoreAfter.A !== score.A || round.scoreAfter.B !== score.B) {
        return `${where}: recorded running score does not follow from the profits.`;
      }
      if (round.explanation !== settled.explanation) {
        return `${where}: recorded explanation does not match the settlement.`;
      }
    }
    if (!isPlainObject(playing.score) || playing.score.A !== score.A || playing.score.B !== score.B) {
      return `Playing ${p + 1} score does not match its rounds.`;
    }
    if (!isPlainObject(playing.capacityLeft)
      || playing.capacityLeft.A !== capacity.A || playing.capacityLeft.B !== capacity.B) {
      return `Playing ${p + 1} capacity left does not match its rounds.`;
    }
    playingScores.push(score);
  }
  const totalA = playingScores[0].A + playingScores[1].B;
  const totalB = playingScores[0].B + playingScores[1].A;
  if (log.totalA !== totalA || log.totalB !== totalB) {
    return `Log totals ${log.totalA}:${log.totalB} do not match the playings (${totalA}:${totalB}).`;
  }
  // A mirror match has one totals key (the second listed total overwrites).
  const totalsOk = isPlainObject(log.totals) && (log.bots[0] === log.bots[1]
    ? log.totals[log.bots[0]] === totalB
    : log.totals[log.bots[0]] === totalA && log.totals[log.bots[1]] === totalB);
  if (!totalsOk) return 'Log per-bot totals do not match the playings.';

  const winner = totalA === totalB ? null : totalA > totalB ? log.bots[0] : log.bots[1];
  if (log.winner !== winner || log.draw !== (winner === null)) {
    return 'Log winner/draw does not match the totals.';
  }
  return null;
}
