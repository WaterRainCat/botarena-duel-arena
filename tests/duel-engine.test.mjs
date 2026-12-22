// BotArena engine tests: node --test tests/duel-engine.test.mjs
// Covers the briefed rules, determinism/replay verification, log JSON
// export/import, the round-robin leaderboard and version comparison.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDuelLog, generateOrders, invalidBidReason, settleOrder,
  verifyDuelLog, duelLogHash, ORDERS_PER_DUEL, START_CAPACITY,
} from '../game/src/duel-engine.js';
import { REFERENCE_BOTS, botById } from '../game/src/reference-bots.js';
import { exportDuelLogJson, importDuelLogJson } from '../game/src/duel-log-io.js';
import { runRoundRobin, compareBotVersions } from '../game/src/league-and-compare.js';

const sprint = botById('sprint');
const marge = botById('marge');
const taktikV1 = botById('taktik-v1');
const taktikV2 = botById('taktik-v2');
const zufall = botById('zufall-fix');

test('order sequence: exactly 30 orders, size 1-5, ceiling 8-28, cost 3x size', () => {
  for (const seed of [0, 1, 42, 137, 99999, -7]) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const order of orders) {
      assert.ok(order.size >= 1 && order.size <= 5, `size ${order.size}`);
      assert.ok(order.ceiling >= 8 && order.ceiling <= 28, `ceiling ${order.ceiling}`);
      assert.equal(order.cost, 3 * order.size);
    }
  }
});

test('bid validity: above cost, at most ceiling, fits capacity, integer or pass', () => {
  const order = { index: 0, size: 3, ceiling: 20, cost: 9 };
  assert.equal(invalidBidReason(10, order, 24), null);
  assert.equal(invalidBidReason(20, order, 24), null);
  assert.match(invalidBidReason(9, order, 24), /not above cost/);
  assert.match(invalidBidReason(21, order, 24), /above ceiling/);
  assert.match(invalidBidReason(10, order, 2), /capacity/);
  assert.match(invalidBidReason(10.5, order, 24), /not an integer/);
  assert.equal(invalidBidReason(null, order, 24), 'passed');
});

test('settlement: lowest valid bid wins, seat A wins ties, profit is bid minus cost', () => {
  const order = { index: 0, size: 2, ceiling: 18, cost: 6 };
  const seats = { A: 'a-bot', B: 'b-bot' };
  let round = settleOrder(order, { A: 12, B: 9 }, { A: 24, B: 24 }, seats);
  assert.equal(round.winnerSeat, 'B');
  assert.equal(round.profit, 3);
  assert.equal(round.capacityAfter.B, 22);

  round = settleOrder(order, { A: 10, B: 10 }, { A: 24, B: 24 }, seats);
  assert.equal(round.winnerSeat, 'A'); // fixed seat priority
  assert.match(round.explanation, /seat priority/);

  round = settleOrder(order, { A: null, B: 25 }, { A: 24, B: 24 }, seats);
  assert.equal(round.winnerSeat, null); // pass + invalid ceiling bid
  assert.equal(round.profit, 0);
  assert.deepEqual(round.capacityAfter, { A: 24, B: 24 });
});

test('an order whose ceiling is not above cost goes to nobody', () => {
  const order = { index: 0, size: 5, ceiling: 14, cost: 15 };
  const round = settleOrder(order, { A: 15, B: 14 }, { A: 24, B: 24 }, { A: 'a', B: 'b' });
  assert.equal(round.winnerSeat, null);
  assert.match(round.explanation, /No valid bid was possible/);
});

test('duel: sequence played twice with seats swapped, capacity resets to 24', () => {
  const log = createDuelLog(taktikV2, marge, 42);
  assert.equal(log.playings.length, 2);
  assert.deepEqual(log.playings[0].seats, { A: 'taktik-v2', B: 'marge' });
  assert.deepEqual(log.playings[1].seats, { A: 'marge', B: 'taktik-v2' });
  for (const playing of log.playings) {
    assert.equal(playing.rounds.length, 30);
    let spentA = 0; let spentB = 0; let scoreA = 0; let scoreB = 0;
    for (const round of playing.rounds) {
      assert.ok(round.capacityAfter.A >= 0 && round.capacityAfter.B >= 0);
      if (round.winnerSeat === 'A') { spentA += round.size; scoreA += round.profit; }
      if (round.winnerSeat === 'B') { spentB += round.size; scoreB += round.profit; }
    }
    assert.equal(playing.capacityLeft.A, START_CAPACITY - spentA);
    assert.equal(playing.capacityLeft.B, START_CAPACITY - spentB);
    assert.equal(playing.score.A, scoreA);
    assert.equal(playing.score.B, scoreB);
  }
  assert.equal(log.totalA, log.playings[0].score.A + log.playings[1].score.B);
  assert.equal(log.totalB, log.playings[0].score.B + log.playings[1].score.A);
  assert.equal(log.draw, log.totalA === log.totalB);
});

test('determinism: same seed and bots reproduce the identical log and hash', () => {
  for (const [a, b, seed] of [[sprint, marge, 1], [taktikV2, zufall, 42], [zufall, zufall, 7]]) {
    const first = createDuelLog(a, b, seed);
    const second = createDuelLog(a, b, seed);
    assert.deepEqual(second, first);
    assert.equal(second.hash, first.hash);
    assert.match(first.hash, /^[0-9a-f]{8}$/);
    const check = verifyDuelLog(first, a, b);
    assert.equal(check.ok, true, check.detail);
    assert.equal(check.rerunOk, true);
  }
  // Different seeds give different order sequences (checked over a range).
  const hashes = new Set(Array.from({ length: 50 }, (_, s) => createDuelLog(sprint, marge, s).hash));
  assert.ok(hashes.size > 45, `expected varied hashes, got ${hashes.size}`);
});

test('tampered log fails verification', () => {
  const log = createDuelLog(sprint, marge, 42);
  const tampered = JSON.parse(exportDuelLogJson(log));
  tampered.playings[0].rounds[0].profit += 5;
  assert.equal(verifyDuelLog(tampered, sprint, marge).ok, false);
  assert.notEqual(duelLogHash(tampered), tampered.hash);
});

test('log JSON export/import round-trips; malformed logs are refused', () => {
  const log = createDuelLog(taktikV1, zufall, 137);
  const imported = importDuelLogJson(exportDuelLogJson(log));
  assert.equal(imported.ok, true, imported.error);
  assert.deepEqual(imported.log, log);

  assert.equal(importDuelLogJson('not json').ok, false);
  assert.equal(importDuelLogJson('{"format":"other"}').ok, false);
  const edited = JSON.parse(exportDuelLogJson(log));
  edited.totalA += 1;
  const refused = importDuelLogJson(JSON.stringify(edited));
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Hash mismatch/);
});

test('at least four deterministic reference bots, each only bids legally or passes', () => {
  assert.ok(REFERENCE_BOTS.length >= 4);
  for (const bot of REFERENCE_BOTS) {
    const log = createDuelLog(bot, sprint, 42);
    for (const playing of log.playings) {
      for (const round of playing.rounds) {
        for (const seat of ['A', 'B']) {
          if (round.bids[seat] !== null) assert.equal(round.valid[seat], true,
            `${bot.id} submitted invalid bid ${round.bids[seat]}`);
        }
      }
    }
  }
});

test('round-robin: every pair both seat orders, points 3/1/0, sorted table', () => {
  const { rows, duels } = runRoundRobin(REFERENCE_BOTS, 1000);
  const n = REFERENCE_BOTS.length;
  assert.equal(duels.length, n * (n - 1)); // pairs x 2 seat orders
  for (const row of rows) {
    assert.equal(row.played, 2 * (n - 1));
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.points, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.totalScore / row.played) < 1e-9);
  }
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].points >= rows[i].points);
  const totalPoints = rows.reduce((sum, r) => sum + r.points, 0);
  const decisive = duels.filter((d) => !d.log.draw).length;
  assert.equal(totalPoints, decisive * 3 + (duels.length - decisive) * 2);
});

test('version comparison: same opponents, same seeds, changed orders listed', () => {
  const opponents = [sprint, marge, zufall];
  const result = compareBotVersions(taktikV1, taktikV2, opponents, [11, 42, 137]);
  assert.equal(result.matches.length, 9);
  let changed = 0;
  for (const match of result.matches) {
    // Identical tasks: both versions faced the same order sequence.
    assert.deepEqual(match.logY.orders, match.logX.orders);
    assert.equal(match.scoreX, match.logX.totalA);
    assert.equal(match.scoreY, match.logY.totalA);
    changed += match.changedOrders.length;
    for (const order of match.changedOrders) assert.notEqual(order.outcomeX, order.outcomeY);
  }
  assert.equal(result.totals.changedOrders, changed);
  assert.ok(changed > 0, 'Taktik v2 should change some orders vs v1');
});

test('a bot cannot rewrite settled rounds through its history view', () => {
  const vandal = {
    id: 'vandal', name: 'Vandal', blurb: 'tries to edit history',
    create: () => (state) => {
      // Frozen snapshot: these writes throw in strict mode or are ignored;
      // either way the recorded log and the opponent's view must not change.
      try { if (state.history[0]) state.history[0].profit = 9999; } catch { /* frozen */ }
      try { state.history.length = 0; } catch { /* frozen */ }
      return null;
    },
  };
  const log = createDuelLog(vandal, marge, 42);
  assert.notEqual(log.playings[0].rounds[0].profit, 9999);
  assert.equal(log.playings[0].rounds.length, 30);
  assert.equal(verifyDuelLog(log, vandal, marge).ok, true);
  // And the duel is identical to one against a polite bot that just passes.
  const passer = { id: 'vandal', name: 'Vandal', blurb: 'passes', create: () => () => null };
  assert.equal(createDuelLog(passer, marge, 42).hash, log.hash);
});

test('import refuses an edited log even when its hash was recomputed', () => {
  const log = createDuelLog(sprint, marge, 42);
  const rehashed = JSON.parse(exportDuelLogJson(log));
  rehashed.playings[0].rounds[0].profit += 5;
  rehashed.hash = duelLogHash(rehashed); // checksum now matches the edit
  const refused = importDuelLogJson(JSON.stringify(rehashed));
  assert.equal(refused.ok, false);
  assert.match(refused.error, /does not follow from the bids/);

  const swappedOrders = JSON.parse(exportDuelLogJson(log));
  [swappedOrders.orders[0], swappedOrders.orders[1]] =
    [swappedOrders.orders[1], swappedOrders.orders[0]];
  swappedOrders.hash = duelLogHash(swappedOrders);
  assert.equal(importDuelLogJson(JSON.stringify(swappedOrders)).ok, false);

  // A mirror-match log still imports cleanly.
  const mirror = createDuelLog(marge, marge, 7);
  assert.equal(importDuelLogJson(exportDuelLogJson(mirror)).ok, true);
});

test('edge cases: seed 0, negative seed, mirror match, huge seed', () => {
  for (const seed of [0, -1, 2 ** 31 - 1]) {
    const log = createDuelLog(marge, marge, seed);
    assert.equal(log.playings.length, 2);
    assert.equal(verifyDuelLog(log, marge, marge).ok, true);
  }
});
