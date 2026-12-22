// Round-robin leaderboard and bot version comparison, both built purely on
// createDuelLog so every number on those screens comes from real duels that
// can be opened in the replay screen from their seed.

import { createDuelLog } from './duel-engine.js';

/**
 * Round-robin of all given bots: every pair meets in both seat orders.
 * A duel already contains both seat orders internally (the sequence is
 * played twice, seats swapped), so the two meetings of a pair use two
 * different seeds derived from `seedBase` — one with X listed first, one
 * with Y listed first — giving each pair two independent duels.
 *
 * Returns { seedBase, rows, duels } where rows are sorted by league points
 * (3 per win, 1 per draw), then average score, then name. Each row:
 * { bot, played, wins, draws, losses, points, totalScore, averageScore }.
 * Each duel entry keeps its full log so the UI can open it in the replay.
 */
export function runRoundRobin(bots, seedBase) {
  const table = new Map(
    bots.map((bot) => [
      bot.id,
      { bot, played: 0, wins: 0, draws: 0, losses: 0, points: 0, totalScore: 0, averageScore: 0 },
    ]),
  );
  const duels = [];
  let pairIndex = 0;
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      const meetings = [
        { first: bots[i], second: bots[j], seed: seedBase + pairIndex * 2 },
        { first: bots[j], second: bots[i], seed: seedBase + pairIndex * 2 + 1 },
      ];
      pairIndex++;
      for (const { first, second, seed } of meetings) {
        const log = createDuelLog(first, second, seed);
        duels.push({ log, first, second, seed });
        recordDuel(table.get(first.id), log.totalA, log.totalB);
        recordDuel(table.get(second.id), log.totalB, log.totalA);
      }
    }
  }
  const rows = [...table.values()];
  for (const row of rows) row.averageScore = row.played ? row.totalScore / row.played : 0;
  rows.sort(
    (a, b) =>
      b.points - a.points ||
      b.averageScore - a.averageScore ||
      b.wins - a.wins ||
      a.bot.name.localeCompare(b.bot.name),
  );
  return { seedBase, rows, duels };
}

function recordDuel(row, myScore, opponentScore) {
  row.played++;
  row.totalScore += myScore;
  if (myScore > opponentScore) {
    row.wins++;
    row.points += 3;
  } else if (myScore === opponentScore) {
    row.draws++;
    row.points += 1;
  } else {
    row.losses++;
  }
}

/**
 * Version comparison: bot versions X and Y face the same opponents on the
 * same seeds, so any difference is the version change, not the draw.
 * For each opponent and seed both duels are run in full; the result lists
 * every order (across both playings) whose outcome changed between the
 * X-duel and the Y-duel — winner, or profit when the winner stayed.
 *
 * Returns { versionX, versionY, seeds, matches, totals } where each match:
 * { opponent, seed, logX, logY, scoreX, scoreY, opponentScoreVsX,
 *   opponentScoreVsY, changedOrders: [{ playing, index, size, ceiling,
 *   outcomeX, outcomeY }] }.
 */
export function compareBotVersions(versionX, versionY, opponents, seeds) {
  const matches = [];
  const totals = {
    scoreX: 0,
    scoreY: 0,
    winsX: 0,
    drawsX: 0,
    lossesX: 0,
    winsY: 0,
    drawsY: 0,
    lossesY: 0,
    changedOrders: 0,
  };
  for (const opponent of opponents) {
    for (const seed of seeds) {
      const logX = createDuelLog(versionX, opponent, seed);
      const logY = createDuelLog(versionY, opponent, seed);
      const changedOrders = diffDuelOutcomes(logX, logY, versionX, versionY, opponent);
      matches.push({
        opponent,
        seed,
        logX,
        logY,
        scoreX: logX.totalA,
        scoreY: logY.totalA,
        opponentScoreVsX: logX.totalB,
        opponentScoreVsY: logY.totalB,
        changedOrders,
      });
      totals.scoreX += logX.totalA;
      totals.scoreY += logY.totalA;
      totals.changedOrders += changedOrders.length;
      tally(totals, 'X', logX.totalA, logX.totalB);
      tally(totals, 'Y', logY.totalA, logY.totalB);
    }
  }
  return { versionX, versionY, seeds, matches, totals };
}

function tally(totals, side, myScore, opponentScore) {
  if (myScore > opponentScore) totals[`wins${side}`]++;
  else if (myScore === opponentScore) totals[`draws${side}`]++;
  else totals[`losses${side}`]++;
}

/**
 * Orders whose result differs between two duels over the same seed.
 * Outcomes are described from the compared bot's point of view, e.g.
 * "won +6" / "lost to Marge" / "unawarded". In playing 2 the compared bot
 * sits in seat B, which the seat-aware winner check handles.
 */
export function diffDuelOutcomes(logX, logY, versionX, versionY, opponent) {
  const changed = [];
  for (let playing = 0; playing < 2; playing++) {
    const mySeat = playing === 0 ? 'A' : 'B'; // compared bot is listed first
    for (let index = 0; index < logX.playings[playing].rounds.length; index++) {
      const roundX = logX.playings[playing].rounds[index];
      const roundY = logY.playings[playing].rounds[index];
      const outcomeX = describeOutcome(roundX, mySeat, opponent);
      const outcomeY = describeOutcome(roundY, mySeat, opponent);
      if (outcomeX !== outcomeY) {
        changed.push({
          playing: playing + 1,
          index,
          size: roundX.size,
          ceiling: roundX.ceiling,
          bidX: roundX.bids[mySeat],
          bidY: roundY.bids[mySeat],
          outcomeX,
          outcomeY,
        });
      }
    }
  }
  return changed;
}

function describeOutcome(round, mySeat, opponent) {
  if (round.winnerSeat === null) return 'unawarded';
  if (round.winnerSeat === mySeat) return `won +${round.profit}`;
  return `lost to ${opponent.name} (+${round.profit})`;
}
