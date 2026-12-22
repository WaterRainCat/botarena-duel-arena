// The built-in reference bots. Every bot is deterministic: the same visible
// state (and, for Zufall-fix, the same seeded stream) always yields the
// same bid, so a duel replays identically from its seed.
//
// Bot interface (also shown on the developer page):
//
//   const myBot = {
//     id: 'my-bot',            // stable slug used in duel logs
//     name: 'My Bot',          // display name
//     blurb: 'What it does',   // one line for the bot picker
//     create({ seed, seat, playing }) {
//       // Called once per playing. Return the bidding function:
//       return function bid(state) {
//         // state: { orderIndex, ordersLeft, size, ceiling, cost,
//         //          capacityLeft, seat, history }
//         // Return an integer bid above state.cost and at most
//         // state.ceiling, or null to pass.
//         return null;
//       };
//     },
//   };
//
// `history` is the public record of settled orders in this playing, oldest
// first; each entry is a round record from duel-engine.js (bids, winner,
// profit, explanation, ...). A bot never sees the opponent's hidden bid for
// the current order or the opponent's remaining capacity.

import { seededRandom } from './duel-engine.js';

/** Smallest legal bid for this order, or null when no legal bid exists. */
function lowestLegalBid(state) {
  if (state.size > state.capacityLeft) return null;
  const bid = state.cost + 1;
  return bid <= state.ceiling ? bid : null;
}

/** Bid cost + margin, clamped to the ceiling; pass if that is not legal. */
function bidWithMargin(state, margin) {
  if (state.size > state.capacityLeft) return null;
  const bid = Math.min(state.ceiling, state.cost + Math.max(1, Math.round(margin)));
  return bid > state.cost ? bid : null;
}

// Sprint: bids a thin margin (cost + size) on everything it can carry, to
// win volume. It burns capacity early and often ends a playing with
// capacity 0 and nothing left for the rich late orders.
const sprint = {
  id: 'sprint',
  name: 'Sprint',
  blurb: 'Bids cost+size on everything — wins volume, burns capacity early.',
  create() {
    return (state) => bidWithMargin(state, state.size);
  },
};

// Marge: bids for margin. It asks a margin that grows with order size and
// passes whenever the ceiling cannot pay that margin, so it keeps capacity
// for orders that are actually worth carrying.
const marge = {
  id: 'marge',
  name: 'Marge',
  blurb: 'Bids for a size-scaled margin; passes thin orders.',
  create() {
    return (state) => {
      const wantedMargin = Math.max(2, Math.round(state.size * 1.6));
      if (state.ceiling < state.cost + wantedMargin) return null;
      return bidWithMargin(state, wantedMargin);
    };
  },
};

// Taktik (v1): adapts its margin to remaining capacity and orders left.
// When capacity is plentiful relative to the orders still to come it bids
// cheaply to spend it; when capacity is scarce it raises the margin and
// waits. Late in the playing it dumps leftover capacity at cost+1.
const taktikV1 = {
  id: 'taktik-v1',
  name: 'Taktik v1',
  blurb: 'Paces capacity against orders left; margin adapts to scarcity.',
  create() {
    return (state) => {
      if (state.size > state.capacityLeft) return null;
      const ordersAfter = state.ordersLeft - 1;
      // Average order needs ~3 units; capacity beyond what the remaining
      // orders can absorb is free to spend aggressively.
      const absorbable = ordersAfter * 3;
      if (state.capacityLeft - state.size >= absorbable) return lowestLegalBid(state);
      const scarcity = 1 - state.capacityLeft / Math.max(1, state.ordersLeft * 3);
      const margin = 2 + Math.round(scarcity * 5);
      // Skip big orders when capacity is precious and the ceiling is thin.
      if (state.size >= 4 && scarcity > 0.55 && state.ceiling < state.cost + 6) return null;
      return bidWithMargin(state, margin);
    };
  },
};

// Taktik v2: the improved version, shipped so the version-comparison screen
// has a real before/after. On top of v1's pacing it adds a value filter (thin
// orders are not worth scarce capacity) and reads the public history: when
// the opponent typically bids a fat margin, v2 raises its own margin to just
// under that level and still wins — profit is the winner's own bid minus
// cost, so it never undercuts itself below v1's price.
const taktikV2 = {
  id: 'taktik-v2',
  name: 'Taktik v2',
  blurb: 'Taktik v1 pacing + value filter + reads opponent margins from history.',
  create() {
    return (state) => {
      if (state.size > state.capacityLeft) return null;
      // Opponent's typical margin per capacity unit, from revealed bids.
      const opponentMarginPerUnit = [];
      for (const round of state.history) {
        const oppSeat = state.seat === 'A' ? 'B' : 'A';
        if (round.valid[oppSeat]) {
          opponentMarginPerUnit.push((round.bids[oppSeat] - round.cost) / round.size);
        }
      }
      const ordersAfter = state.ordersLeft - 1;
      const absorbable = ordersAfter * 3;
      const mustSpend = state.capacityLeft - state.size >= absorbable;
      const scarcity = 1 - state.capacityLeft / Math.max(1, state.ordersLeft * 3);

      // Value filter v1 lacks: an order whose best possible margin per unit
      // is thin is not worth scarce capacity while better ceilings may come.
      const bestMarginPerUnit = (state.ceiling - state.cost) / state.size;
      if (!mustSpend && bestMarginPerUnit < 1.1 && state.ordersLeft > 6) return null;

      // Start from v1's pacing margin, then use history only to raise it:
      // if the opponent typically bids a fat margin, v2 can ask nearly as
      // much and still win; it never undercuts itself below v1's price,
      // because profit is the winner's own bid minus cost.
      let margin = 2 + Math.round(scarcity * 5) + Math.round(state.size * 0.4);
      if (opponentMarginPerUnit.length >= 3) {
        const sorted = [...opponentMarginPerUnit].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        margin = Math.max(margin, Math.round(median * state.size) - 1);
      }
      if (mustSpend) margin = Math.max(1, Math.round(state.size * 0.8));
      return bidWithMargin(state, margin);
    };
  },
};

// Zufall-fix: seeded pseudo-random. Its stream is derived from the duel
// seed, seat and playing, so "random" bids replay identically every time.
const zufallFix = {
  id: 'zufall-fix',
  name: 'Zufall-fix',
  blurb: 'Seeded pseudo-random margins — chaotic, but perfectly replayable.',
  create({ seed, seat, playing }) {
    const seatSalt = seat === 'A' ? 0x51ab : 0x9e37;
    const random = seededRandom((seed ^ seatSalt ^ (playing * 0x85eb)) >>> 0);
    return (state) => {
      const roll = random();
      if (state.size > state.capacityLeft) return null;
      if (roll < 0.15) return null; // sits out about one order in seven
      const maxMargin = state.ceiling - state.cost;
      if (maxMargin < 1) return null;
      const margin = 1 + Math.floor(random() * maxMargin);
      return bidWithMargin(state, margin);
    };
  },
};

// Sparfuchs: the hoarder. Only small orders, only at a healthy margin, and
// it keeps a reserve for the endgame — the opposite of Sprint.
const sparfuchs = {
  id: 'sparfuchs',
  name: 'Sparfuchs',
  blurb: 'Hoards capacity: small orders only, healthy margin or pass.',
  create() {
    return (state) => {
      if (state.size > 3 && state.ordersLeft > 5) return null;
      if (state.ceiling < state.cost + 4 && state.ordersLeft > 3) return null;
      return bidWithMargin(state, Math.max(2, Math.round(state.size * 1.5)));
    };
  },
};

/** All built-in bots, in picker order. */
export const REFERENCE_BOTS = [sprint, marge, taktikV1, taktikV2, zufallFix, sparfuchs];

export function botById(id, extraBots = []) {
  return [...REFERENCE_BOTS, ...extraBots].find((bot) => bot.id === id) ?? null;
}
