// BotArena bootstrap: mounts the five screens (arena, replay, leaderboard,
// version comparison, developer) and applies screenshot setups from the URL
// (?shot=arena|replay|leaderboard|compare&seed=42) so screenshots are real
// renders of the app at a deterministic state. No network requests: every
// module is a relative file under game/.

import { mountBotArena } from './arena-ui.js';

const app = mountBotArena({
  arena: document.querySelector('#screen-arena'),
  replay: document.querySelector('#screen-replay'),
  leaderboard: document.querySelector('#screen-leaderboard'),
  compare: document.querySelector('#screen-compare'),
  developer: document.querySelector('#screen-developer'),
});

const params = new URLSearchParams(location.search);
const shot = params.get('shot');
if (shot) {
  const seed = params.has('seed') ? Number(params.get('seed')) : NaN;
  app.setShot(shot, seed);
}
