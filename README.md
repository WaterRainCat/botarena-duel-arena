# botarena-duel-arena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/WaterRainCat/botarena-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/WaterRainCat/botarena-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena** — a replayable duel arena for autonomous bots. Two bot strategies
bid blind on 30 delivery orders; every duel is deterministic from its seed, so
a loss can be replayed order by order, and two versions of your own bot can be
compared on identical tasks. Pure static files, no network requests, no build
step, no dependencies.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Any static HTTP server over `game/` works just as well. (ES modules do not
load from `file://` in Chrome, so serve the folder rather than double-clicking
`game/index.html`.)

Tests (Node 22+, standard library only):

```sh
node --test tests/duel-engine.test.mjs
```

## The discipline: sealed-bid delivery orders

- A duel has exactly **30 delivery orders**. Each needs **1–5 capacity units**
  and has a **price ceiling of 8–28 points**.
- Each bot starts each playing with **24 capacity units**.
- On every order both bots see the order size, the ceiling and their own
  remaining capacity, then submit one hidden integer bid — or pass.
- A bid is valid only if it is **above the bot's cost (3 points per capacity
  unit)**, **not above the ceiling**, and the bot has enough capacity left.
- The **lowest valid bid wins**; on equal bids the fixed seat priority
  decides — **seat A wins ties**, shown on every screen.
- The winner spends the capacity and earns **its own bid minus its cost**.
- An order with no valid bid (for example a large order whose ceiling is not
  above cost) **goes to nobody**.
- The 30-order sequence is **played twice with the seats swapped**, each
  playing starting again from 24 capacity. Higher total score wins the duel;
  equal totals are a draw.

## Screens

1. **Arena / live duel** — pick bot A, bot B and a seed; play, pause, step
   forward and back through all 60 orders (30 × 2 playings) with both bids,
   the winner, capacity left and running score visible, plus a clickable
   order strip.
2. **Replay** — open any finished duel from its seed and step through every
   order with a slider; each order explains why it was won or lost. The seed
   and the duel-log hash are shown large, and **Verify determinism** re-runs
   the seed and compares the log byte for byte.
3. **Leaderboard** — round-robin of all built-in bots, each pair in both seat
   orders, with wins/draws/losses, league points (3 per win, 1 per draw) and
   average score. Every duel in the list opens in the replay.
4. **Version comparison** — run bot version X and version Y against the same
   three opponents on the same seeds; see the score difference per match-up
   and the list of orders where the result changed. Ships with Taktik v1 vs
   Taktik v2: on seeds 11/42/137 against Sprint, Marge and Zufall-fix, v2
   scores 1043 vs v1's 840 (+203, 8W/0D/1L vs 6W/0D/3L, 153 orders changed).
5. **Developer** — the bot interface, a live custom-bot registration box, and
   JSON export/import of a full duel log (on import the hash is re-checked
   and the whole duel is re-derived from the seed and recorded bids, so an
   edited log is refused even if its hash was recomputed to match).

## Built-in bots

All deterministic; the same visible state always yields the same bid.

| Bot | Strategy |
| --- | --- |
| **Sprint** | Bids cost+size on everything — wins volume, burns capacity early. |
| **Marge** | Bids for a size-scaled margin; passes thin orders. |
| **Taktik v1** | Paces capacity against orders left; margin adapts to scarcity. |
| **Taktik v2** | v1 pacing + value filter + reads the opponent's typical margin from history. |
| **Zufall-fix** | Seeded pseudo-random margins — chaotic, but perfectly replayable. |
| **Sparfuchs** | Hoards capacity: small orders only, healthy margin or pass. |

## Bot interface — add your own bot

A bot is a JavaScript object whose `create(context)` is called once per
playing and returns the bidding function:

```js
const myBot = {
  id: 'my-bot',            // stable slug used in duel logs
  name: 'My Bot',          // display name
  blurb: 'What it does',   // one line for the bot picker
  create({ seed, seat, playing }) {
    return function bid(state) {
      // state: { orderIndex, ordersLeft, size, ceiling,
      //          cost, capacityLeft, seat, history }
      // Return an integer bid above state.cost and at most
      // state.ceiling, or null to pass.
      if (state.size > state.capacityLeft) return null;
      return state.cost + 2;
    };
  },
};
```

`history` is the public record of settled orders in this playing (bids,
winner, profit, explanation), handed over as a frozen snapshot — a bot
cannot rewrite settled rounds or change what its opponent sees. A bot never
sees the opponent's current hidden bid or remaining capacity. Bots must be
deterministic — no `Math.random()`,
no clock — or replays diverge; seed your own PRNG from `context.seed` like
Zufall-fix does.

To add a bot permanently, define it in `game/src/reference-bots.js` and append
it to `REFERENCE_BOTS`. To try one immediately, paste a `bid(state)` function
into the Developer screen — it appears in every bot picker at once.

## Determinism and the duel log

Orders come from a seeded mulberry32 PRNG; every bot is a pure function of the
visible state. The same seed and the same two bots therefore always produce
exactly the same duel log. The log (`botarena-duel-log/v1`) carries the seed,
both bot ids, all 30 orders, both playings round by round, totals, winner and
an 8-hex-character FNV-1a hash of its canonical JSON. Example: Taktik v2 vs
Marge on seed 42 finishes 95:80 with hash `#37e364cc` — open the replay, press
**Verify determinism**, and it re-runs the seed to prove it.

## Architecture

- `game/index.html` — page shell and styles (no external requests)
- `game/src/duel-engine.js` — rules, seeded orders, settlement, duel log, hash, verification
- `game/src/reference-bots.js` — the six built-in bots and the bot interface
- `game/src/duel-log-io.js` — duel-log JSON export/import with validation
- `game/src/league-and-compare.js` — round-robin leaderboard and version comparison
- `game/src/arena-ui.js` — the five screens, all driven by real duel logs
- `game/src/main.js` — bootstrap and deterministic screenshot setups (`?shot=…&seed=…`)
- `tests/duel-engine.test.mjs` — 14 Node tests: rules, determinism, tamper
  detection (including rehashed edits), history isolation, log round-trip,
  leaderboard arithmetic, version comparison
- `main.ts` / `serve.ts` / `vendor/makefun-game.ts` — make.fun kit entry
  program, local static server, vendored dossier library

## Screenshots

`screenshots/1-arena.jpg` live duel in progress (seed + hash readable),
`2-replay.jpg` replay stepped to playing 2, order 17, `3-leaderboard.jpg`
round-robin table, `4-compare.jpg` Taktik v1 → v2 version comparison. All are
real renders of the app at `?shot=…&seed=42` (see `shots.json`).

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
