// BotArena screens: arena (live duel), replay, leaderboard, version
// comparison and the developer page. Every screen reads from real duel logs
// produced by duel-engine.js — nothing here is a mock-up: stepping, playing,
// ranking and comparing all re-derive from createDuelLog / runRoundRobin /
// compareBotVersions, and any duel can be opened in the replay by its seed.

import { createDuelLog, verifyDuelLog, START_CAPACITY } from './duel-engine.js';
import { REFERENCE_BOTS, botById } from './reference-bots.js';
import { exportDuelLogJson, importDuelLogJson, duelLogFileName } from './duel-log-io.js';
import { runRoundRobin, compareBotVersions } from './league-and-compare.js';

const TOTAL_STEPS = 60; // 30 orders x 2 playings (seats swapped)

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function botOptions(bots, selectedId) {
  return bots.map((bot) =>
    `<option value="${escapeHtml(bot.id)}" ${bot.id === selectedId ? 'selected' : ''}>${escapeHtml(bot.name)}</option>`,
  ).join('');
}

/** Cumulative seat score / capacity after `count` rounds of one playing. */
function seatStateAfter(playing, count) {
  if (count <= 0) return { score: { A: 0, B: 0 }, capacity: { A: START_CAPACITY, B: START_CAPACITY } };
  const round = playing.rounds[count - 1];
  return { score: { ...round.scoreAfter }, capacity: { ...round.capacityAfter } };
}

/** Duel totals per listed bot after `step` revealed rounds (0..60). */
function duelTotalsAfter(log, step) {
  const first = seatStateAfter(log.playings[0], Math.min(step, 30)).score;
  const second = seatStateAfter(log.playings[1], Math.max(0, step - 30)).score;
  return { totalA: first.A + second.B, totalB: first.B + second.A };
}

export function mountBotArena(screens) {
  const customBots = [];
  const allBots = () => [...REFERENCE_BOTS, ...customBots];
  const findBot = (id) => botById(id, customBots);

  // ---------------------------------------------------------------- arena
  const arena = {
    botAId: 'taktik-v2', botBId: 'marge', seed: 42,
    log: null, step: 0, timer: null, speedMs: 900,
  };

  function newArenaDuel() {
    stopArenaTimer();
    arena.log = createDuelLog(findBot(arena.botAId), findBot(arena.botBId), arena.seed);
    arena.step = 0;
    renderArena();
  }

  function stopArenaTimer() {
    if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
  }

  function renderArena() {
    const log = arena.log;
    const step = arena.step;
    const playingIndex = step > 30 ? 1 : 0;
    const revealedInPlaying = step - playingIndex * 30;
    const playing = log.playings[playingIndex];
    const seatBots = [findBot(playing.seats.A), findBot(playing.seats.B)];
    const seatNames = [log.botNames[playingIndex === 0 ? 0 : 1], log.botNames[playingIndex === 0 ? 1 : 0]];
    const state = seatStateAfter(playing, revealedInPlaying);
    const totals = duelTotalsAfter(log, step);
    const current = revealedInPlaying > 0 ? playing.rounds[revealedInPlaying - 1] : null;
    const nextOrder = log.orders[Math.min(revealedInPlaying, 29)];

    const botCard = (seatIdx) => {
      const seat = seatIdx === 0 ? 'A' : 'B';
      const bot = seatBots[seatIdx];
      const duelTotal = (playingIndex === 0) === (seatIdx === 0) ? totals.totalA : totals.totalB;
      let bidLine = '<span class="lose">sealed bid not revealed yet</span>';
      if (current) {
        const bid = current.bids[seat];
        if (!current.valid[seat]) {
          bidLine = `<span class="invalid">${bid === null ? 'passed' : `bid ${bid} invalid`} — ${escapeHtml(current.invalidReason[seat])}</span>`;
        } else if (current.winnerSeat === seat) {
          bidLine = `<span class="win">bid ${bid} — won, +${current.profit} profit</span>`;
        } else {
          bidLine = `<span class="lose">bid ${bid} — lost</span>`;
        }
      }
      return `<div class="botcard ${seat.toLowerCase()}">
        <div class="seat">SEAT ${seat}${seat === 'A' ? ' · WINS TIES' : ''} · PLAYING ${playingIndex + 1} OF 2</div>
        <div class="name">${escapeHtml(seatNames[seatIdx])}</div>
        <div class="blurb">${escapeHtml(bot?.blurb ?? 'Custom bot')}</div>
        <div class="stats">
          <div><b>${state.score[seat]}</b><span>SCORE · THIS PLAYING</span></div>
          <div><b>${duelTotal}</b><span>DUEL TOTAL</span></div>
          <div><b>${state.capacity[seat]}</b><span>CAPACITY LEFT</span></div>
        </div>
        <div class="capbar"><div style="width:${(state.capacity[seat] / START_CAPACITY) * 100}%"></div></div>
        <div class="bidchip">${bidLine}</div>
      </div>`;
    };

    const strip = playing.rounds.map((round, i) => {
      const revealed = i < revealedInPlaying;
      const cls = !revealed ? 'future'
        : round.winnerSeat === 'A' ? 'won-a'
        : round.winnerSeat === 'B' ? 'won-b' : 'unawarded';
      return `<button class="${cls} ${i === revealedInPlaying - 1 ? 'current' : ''}"
        data-strip="${playingIndex * 30 + i + 1}" title="Order ${i + 1}: size ${round.size}, ceiling ${round.ceiling}">${i + 1}</button>`;
    }).join('');

    const finished = step >= TOTAL_STEPS;
    const winnerName = log.draw ? null : log.botNames[log.winner === log.bots[0] ? 0 : 1];

    screens.arena.innerHTML = `
      <div class="controls">
        <label class="field">Bot A (seat A first)<select id="arena-bot-a">${botOptions(allBots(), arena.botAId)}</select></label>
        <label class="field">Bot B<select id="arena-bot-b">${botOptions(allBots(), arena.botBId)}</select></label>
        <label class="field">Seed<input id="arena-seed" type="number" value="${arena.seed}"></label>
        <button class="btn primary" id="arena-new">New duel</button>
        <button class="btn" id="arena-random">Random seed</button>
        <button class="btn" id="arena-to-replay">Open in replay</button>
      </div>
      <div class="seedhash">
        <span><span class="k">SEED</span> <span class="v">${log.seed}</span></span>
        <span><span class="k">DUEL-LOG HASH</span> <span class="v hash">#${log.hash}</span></span>
        <span class="note">Same seed + same bots = identical log. Seat A wins equal bids.</span>
      </div>
      <div class="versus">
        ${botCard(0)}
        <div class="card ordercard">
          <div class="round">PLAYING ${playingIndex + 1} / 2 · ORDER ${Math.max(revealedInPlaying, 1)} / 30${current ? ' SETTLED' : ''}</div>
          <div class="big">${current ? `size ${current.size}` : `size ${nextOrder.size}`}</div>
          <div class="sub">ceiling ${current ? current.ceiling : nextOrder.ceiling} · cost ${current ? current.cost : nextOrder.cost}
            (3 × size)</div>
          <div class="sub">${finished ? 'duel finished' : current ? 'bids revealed' : 'bids sealed — step or play'}</div>
        </div>
        ${botCard(1)}
      </div>
      <p class="explain">${current ? escapeHtml(current.explanation)
        : 'Both bots see the order size, the ceiling and their own capacity, then bid blind. Press play or step to reveal the first order.'}</p>
      <div class="strip" aria-label="Orders in this playing">${strip}</div>
      <div class="transport">
        <button class="btn" id="arena-restart">⏮ Restart</button>
        <button class="btn" id="arena-back" ${step === 0 ? 'disabled' : ''}>◀ Step back</button>
        <button class="btn primary" id="arena-play">${arena.timer ? '⏸ Pause' : '▶ Play'}</button>
        <button class="btn" id="arena-forward" ${finished ? 'disabled' : ''}>Step forward ▶</button>
        <button class="btn" id="arena-end">⏭ End</button>
        <label class="field">Speed
          <select id="arena-speed">
            <option value="1600" ${arena.speedMs === 1600 ? 'selected' : ''}>slow</option>
            <option value="900" ${arena.speedMs === 900 ? 'selected' : ''}>normal</option>
            <option value="350" ${arena.speedMs === 350 ? 'selected' : ''}>fast</option>
          </select></label>
        <span class="spacer"></span>
        <span class="muted"><b>${step} / ${TOTAL_STEPS}</b> orders settled</span>
      </div>
      ${finished ? `<div class="result-banner">${log.draw
        ? `Draw — ${log.totalA} : ${log.totalB} over both playings`
        : `${escapeHtml(winnerName)} wins the duel ${Math.max(log.totalA, log.totalB)} : ${Math.min(log.totalA, log.totalB)}`}
        <span class="muted small">· replay it from seed ${log.seed}, hash #${log.hash}</span></div>` : ''}
    `;

    const $ = (id) => screens.arena.querySelector(id);
    $('#arena-new').onclick = () => {
      arena.botAId = $('#arena-bot-a').value;
      arena.botBId = $('#arena-bot-b').value;
      arena.seed = Math.trunc(Number($('#arena-seed').value)) || 0;
      newArenaDuel();
    };
    $('#arena-random').onclick = () => {
      arena.botAId = $('#arena-bot-a').value;
      arena.botBId = $('#arena-bot-b').value;
      arena.seed = Math.floor(Math.random() * 100000);
      newArenaDuel();
    };
    $('#arena-to-replay').onclick = () => openReplay(arena.log, TOTAL_STEPS);
    $('#arena-restart').onclick = () => { stopArenaTimer(); arena.step = 0; renderArena(); };
    $('#arena-back').onclick = () => { stopArenaTimer(); arena.step = Math.max(0, arena.step - 1); renderArena(); };
    $('#arena-forward').onclick = () => { stopArenaTimer(); arena.step = Math.min(TOTAL_STEPS, arena.step + 1); renderArena(); };
    $('#arena-end').onclick = () => { stopArenaTimer(); arena.step = TOTAL_STEPS; renderArena(); };
    $('#arena-speed').onchange = (e) => {
      arena.speedMs = Number(e.target.value);
      // Changing speed mid-play restarts the timer at the new pace; it
      // must not pause the duel (toggleArenaPlay would stop it).
      if (arena.timer) { stopArenaTimer(); toggleArenaPlay(); }
    };
    $('#arena-play').onclick = toggleArenaPlay;
    screens.arena.querySelectorAll('[data-strip]').forEach((btn) => {
      btn.onclick = () => { stopArenaTimer(); arena.step = Number(btn.dataset.strip); renderArena(); };
    });
  }

  function toggleArenaPlay() {
    if (arena.timer) { stopArenaTimer(); renderArena(); return; }
    if (arena.step >= TOTAL_STEPS) arena.step = 0;
    arena.timer = setInterval(() => {
      arena.step = Math.min(TOTAL_STEPS, arena.step + 1);
      if (arena.step >= TOTAL_STEPS) stopArenaTimer();
      renderArena();
    }, arena.speedMs);
    renderArena();
  }

  // --------------------------------------------------------------- replay
  const replay = { log: null, step: 0, verifyText: '', verifyOk: null };

  function openReplay(log, step = 0) {
    replay.log = log;
    replay.step = step;
    replay.verifyText = '';
    replay.verifyOk = null;
    renderReplay();
    switchScreen('replay');
  }

  function renderReplay() {
    const log = replay.log;
    if (!log) { screens.replay.innerHTML = '<div class="card">No duel loaded yet.</div>'; return; }
    const step = replay.step;
    const playingIndex = step > 30 ? 1 : 0;
    const revealedInPlaying = step - playingIndex * 30;
    const playing = log.playings[playingIndex];
    const current = revealedInPlaying > 0 ? playing.rounds[revealedInPlaying - 1] : null;
    const state = seatStateAfter(playing, revealedInPlaying);
    const totals = duelTotalsAfter(log, step);
    const nameForSeat = (seat) => {
      const idx = playing.seats[seat] === log.bots[0] && log.bots[0] !== log.bots[1] ? 0
        : playing.seats[seat] === log.bots[1] && log.bots[0] !== log.bots[1] ? 1
        : seat === 'A' ? (playingIndex === 0 ? 0 : 1) : (playingIndex === 0 ? 1 : 0);
      return log.botNames[idx] ?? playing.seats[seat];
    };

    const roundRows = playing.rounds.map((round, i) => {
      const revealed = i < revealedInPlaying;
      const winner = !revealed ? '—' : round.winnerSeat ? `${escapeHtml(nameForSeat(round.winnerSeat))} +${round.profit}` : 'nobody';
      return `<tr style="${i === revealedInPlaying - 1 ? 'background:rgba(255,179,64,.15);font-weight:800' : ''}">
        <td>${i + 1}</td><td>${round.size}</td><td>${round.ceiling}</td><td>${round.cost}</td>
        <td>${revealed ? (round.bids.A ?? 'pass') : '?'}</td>
        <td>${revealed ? (round.bids.B ?? 'pass') : '?'}</td>
        <td>${winner}</td>
        <td>${revealed ? `${round.scoreAfter.A} : ${round.scoreAfter.B}` : '—'}</td></tr>`;
    }).join('');

    screens.replay.innerHTML = `
      <div class="controls">
        <label class="field">Bot A<select id="replay-bot-a">${botOptions(allBots(), log.bots[0])}</select></label>
        <label class="field">Bot B<select id="replay-bot-b">${botOptions(allBots(), log.bots[1])}</select></label>
        <label class="field">Seed<input id="replay-seed" type="number" value="${log.seed}"></label>
        <button class="btn primary" id="replay-load">Open duel from seed</button>
        <button class="btn" id="replay-verify">Verify determinism</button>
        ${replay.verifyText ? `<span class="${replay.verifyOk ? 'ok' : 'bad'}">${escapeHtml(replay.verifyText)}</span>` : ''}
      </div>
      <div class="seedhash">
        <span><span class="k">SEED</span> <span class="v">${log.seed}</span></span>
        <span><span class="k">DUEL-LOG HASH</span> <span class="v hash">#${log.hash}</span></span>
        <span class="note">${escapeHtml(log.botNames[0])} vs ${escapeHtml(log.botNames[1])} ·
          final ${log.totalA} : ${log.totalB}${log.draw ? ' (draw)' : ''}</span>
      </div>
      <div class="card">
        <h2>Playing ${playingIndex + 1} of 2 — order ${Math.max(revealedInPlaying, 0)} of 30 settled
          <span class="muted small">(seats ${playingIndex === 0 ? 'as listed' : 'swapped'}; seat A wins ties)</span></h2>
        <div class="transport" style="margin-top:0">
          <button class="btn" id="replay-prev" ${step === 0 ? 'disabled' : ''}>◀ Previous order</button>
          <input type="range" id="replay-slider" min="0" max="${TOTAL_STEPS}" value="${step}" aria-label="Replay position">
          <button class="btn" id="replay-next" ${step >= TOTAL_STEPS ? 'disabled' : ''}>Next order ▶</button>
          <b>${step} / ${TOTAL_STEPS}</b>
        </div>
        ${current ? `<p class="explain"><b>Why:</b> ${escapeHtml(current.explanation)}<br>
          <span class="muted">Order ${current.index + 1}: size ${current.size}, ceiling ${current.ceiling},
          cost ${current.cost}. ${escapeHtml(nameForSeat('A'))} (seat A) bid ${current.bids.A ?? 'pass'},
          ${escapeHtml(nameForSeat('B'))} (seat B) bid ${current.bids.B ?? 'pass'}.
          Capacity left A ${state.capacity.A} · B ${state.capacity.B};
          playing score ${state.score.A} : ${state.score.B};
          duel totals so far ${escapeHtml(log.botNames[0])} ${totals.totalA} · ${escapeHtml(log.botNames[1])} ${totals.totalB}.</span></p>`
        : '<p class="explain">Step forward to settle the first order and see why it was won or lost.</p>'}
        <div class="scrollbox"><table>
          <thead><tr><th>#</th><th>Size</th><th>Ceiling</th><th>Cost</th>
            <th>Bid A (${escapeHtml(nameForSeat('A'))})</th><th>Bid B (${escapeHtml(nameForSeat('B'))})</th>
            <th>Winner</th><th>Score A:B</th></tr></thead>
          <tbody>${roundRows}</tbody>
        </table></div>
      </div>`;

    const $ = (id) => screens.replay.querySelector(id);
    $('#replay-load').onclick = () => {
      const botA = findBot($('#replay-bot-a').value);
      const botB = findBot($('#replay-bot-b').value);
      const seed = Math.trunc(Number($('#replay-seed').value)) || 0;
      openReplay(createDuelLog(botA, botB, seed), 0);
    };
    $('#replay-verify').onclick = () => {
      const result = verifyDuelLog(replay.log, findBot(log.bots[0]), findBot(log.bots[1]));
      replay.verifyOk = result.ok;
      replay.verifyText = result.detail;
      renderReplay();
    };
    $('#replay-prev').onclick = () => { replay.step = Math.max(0, replay.step - 1); renderReplay(); };
    $('#replay-next').onclick = () => { replay.step = Math.min(TOTAL_STEPS, replay.step + 1); renderReplay(); };
    $('#replay-slider').oninput = (e) => { replay.step = Number(e.target.value); renderReplay(); };
  }

  // ---------------------------------------------------------- leaderboard
  const league = { seedBase: 1000, result: null };

  function renderLeaderboard() {
    if (!league.result) league.result = runRoundRobin(allBots(), league.seedBase);
    const { rows, duels } = league.result;
    const tableRows = rows.map((row, i) => `<tr class="${i === 0 ? 'champion' : ''}">
      <td>${i + 1}. <b>${escapeHtml(row.bot.name)}</b> <span class="muted small">${escapeHtml(row.bot.blurb)}</span></td>
      <td>${row.played}</td><td>${row.wins}</td><td>${row.draws}</td><td>${row.losses}</td>
      <td><b>${row.points}</b></td><td>${row.averageScore.toFixed(1)}</td><td>${row.totalScore}</td></tr>`).join('');
    const duelRows = duels.map((duel, i) => `<tr>
      <td>${escapeHtml(duel.first.name)} vs ${escapeHtml(duel.second.name)}</td>
      <td>${duel.seed}</td><td>#${duel.log.hash}</td>
      <td><b>${duel.log.totalA} : ${duel.log.totalB}</b></td>
      <td>${duel.log.draw ? 'draw' : escapeHtml(duel.log.botNames[duel.log.winner === duel.log.bots[0] ? 0 : 1])}</td>
      <td><button class="btn" data-duel="${i}">Replay</button></td></tr>`).join('');

    screens.leaderboard.innerHTML = `
      <div class="controls">
        <label class="field">Seed base<input id="league-seed" type="number" value="${league.seedBase}"></label>
        <button class="btn primary" id="league-run">Run round-robin</button>
        <span class="muted">Every pair meets in both seat orders (two duels, seeds ${league.seedBase}…${league.seedBase + duels.length - 1}).
          League points: 3 per win, 1 per draw.</span>
      </div>
      <div class="card">
        <h2>Leaderboard — ${rows.length} bots, ${duels.length} duels</h2>
        <table><thead><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th>
          <th>Points</th><th>Avg score</th><th>Total score</th></tr></thead>
          <tbody>${tableRows}</tbody></table>
        <h3>All duels (open any in the replay)</h3>
        <div class="scrollbox"><table>
          <thead><tr><th>Pairing</th><th>Seed</th><th>Hash</th><th>Result</th><th>Winner</th><th></th></tr></thead>
          <tbody>${duelRows}</tbody></table></div>
      </div>`;

    screens.leaderboard.querySelector('#league-run').onclick = () => {
      league.seedBase = Math.trunc(Number(screens.leaderboard.querySelector('#league-seed').value)) || 0;
      league.result = runRoundRobin(allBots(), league.seedBase);
      renderLeaderboard();
    };
    screens.leaderboard.querySelectorAll('[data-duel]').forEach((btn) => {
      btn.onclick = () => openReplay(duels[Number(btn.dataset.duel)].log, TOTAL_STEPS);
    });
  }

  // --------------------------------------------------- version comparison
  const compare = {
    xId: 'taktik-v1', yId: 'taktik-v2',
    opponentIds: ['sprint', 'marge', 'zufall-fix'],
    seedsText: '11, 42, 137', result: null,
  };

  function runCompare() {
    const seeds = compare.seedsText.split(/[,\s]+/).filter(Boolean)
      .map((s) => Math.trunc(Number(s))).filter((n) => Number.isFinite(n));
    compare.result = compareBotVersions(
      findBot(compare.xId), findBot(compare.yId),
      compare.opponentIds.map(findBot).filter(Boolean),
      seeds.length ? seeds : [42],
    );
  }

  function renderCompare() {
    if (!compare.result) runCompare();
    const r = compare.result;
    const diff = r.totals.scoreY - r.totals.scoreX;
    const matchRows = r.matches.map((m) => `<tr>
      <td>${escapeHtml(m.opponent.name)}</td><td>${m.seed}</td>
      <td>${m.scoreX} <span class="muted">vs ${m.opponentScoreVsX}</span></td>
      <td>${m.scoreY} <span class="muted">vs ${m.opponentScoreVsY}</span></td>
      <td><b class="${m.scoreY > m.scoreX ? 'ok' : m.scoreY < m.scoreX ? 'bad' : ''}">${m.scoreY - m.scoreX >= 0 ? '+' : ''}${m.scoreY - m.scoreX}</b></td>
      <td>${m.changedOrders.length}</td></tr>`).join('');
    const changedItems = r.matches.flatMap((m) => m.changedOrders.map((c) => `<li>
      vs ${escapeHtml(m.opponent.name)}, seed ${m.seed}, playing ${c.playing}, order ${c.index + 1}
      (size ${c.size}, ceiling ${c.ceiling}):
      ${escapeHtml(r.versionX.name)} bid ${c.bidX ?? 'pass'} → ${escapeHtml(c.outcomeX)};
      ${escapeHtml(r.versionY.name)} bid ${c.bidY ?? 'pass'} → ${escapeHtml(c.outcomeY)}</li>`)).join('');

    screens.compare.innerHTML = `
      <div class="controls">
        <label class="field">Version X<select id="cmp-x">${botOptions(allBots(), compare.xId)}</select></label>
        <label class="field">Version Y<select id="cmp-y">${botOptions(allBots(), compare.yId)}</select></label>
        ${compare.opponentIds.map((id, i) =>
          `<label class="field">Opponent ${i + 1}<select id="cmp-opp-${i}">${botOptions(allBots(), id)}</select></label>`).join('')}
        <label class="field">Seeds<input id="cmp-seeds" type="text" value="${escapeHtml(compare.seedsText)}" style="width:150px"></label>
        <button class="btn primary" id="cmp-run">Compare versions</button>
      </div>
      <div class="card">
        <h2>${escapeHtml(r.versionX.name)} → ${escapeHtml(r.versionY.name)}:
          <span class="${diff >= 0 ? 'ok' : 'bad'}">${diff >= 0 ? '+' : ''}${diff} points</span>
          over ${r.matches.length} identical match-ups</h2>
        <p>Both versions faced the same ${compare.opponentIds.length} opponents on the same seeds
          (${r.seeds.join(', ')}), so the difference is the version change, not the draw.
          ${escapeHtml(r.versionX.name)}: ${r.totals.scoreX} pts, ${r.totals.winsX}W/${r.totals.drawsX}D/${r.totals.lossesX}L.
          ${escapeHtml(r.versionY.name)}: ${r.totals.scoreY} pts, ${r.totals.winsY}W/${r.totals.drawsY}D/${r.totals.lossesY}L.
          <b>${r.totals.changedOrders} orders</b> changed outcome between the versions.</p>
        <table><thead><tr><th>Opponent</th><th>Seed</th><th>${escapeHtml(r.versionX.name)}</th>
          <th>${escapeHtml(r.versionY.name)}</th><th>Diff (Y−X)</th><th>Changed orders</th></tr></thead>
          <tbody>${matchRows}</tbody></table>
        <h3>Orders where the result changed</h3>
        <div class="scrollbox"><ul>${changedItems || '<li>No order changed outcome — the versions played identically on these seeds.</li>'}</ul></div>
      </div>`;

    screens.compare.querySelector('#cmp-run').onclick = () => {
      compare.xId = screens.compare.querySelector('#cmp-x').value;
      compare.yId = screens.compare.querySelector('#cmp-y').value;
      compare.opponentIds = compare.opponentIds.map((_, i) =>
        screens.compare.querySelector(`#cmp-opp-${i}`).value);
      compare.seedsText = screens.compare.querySelector('#cmp-seeds').value;
      runCompare();
      renderCompare();
    };
  }

  // ------------------------------------------------------------- developer
  const dev = { message: '', messageOk: true };

  function renderDeveloper() {
    const roster = allBots().map((bot) =>
      `<li><b>${escapeHtml(bot.name)}</b> <code>${escapeHtml(bot.id)}</code> — ${escapeHtml(bot.blurb)}</li>`).join('');
    screens.developer.innerHTML = `
      <div class="grid2">
        <div class="card">
          <h2>Bot interface</h2>
          <p>A bot is a JavaScript function. The arena calls <code>create(context)</code> once per
            playing and then <code>bid(state)</code> once per order. Return an integer bid above
            <code>state.cost</code> and at most <code>state.ceiling</code>, or <code>null</code> to pass.
            Bots must be deterministic — no <code>Math.random()</code>, no clock — or replays diverge.</p>
          <pre>const myBot = {
  id: 'my-bot',
  name: 'My Bot',
  blurb: 'What it does',
  create({ seed, seat, playing }) {
    return function bid(state) {
      // state: { orderIndex, ordersLeft, size, ceiling,
      //          cost, capacityLeft, seat, history }
      if (state.size &gt; state.capacityLeft) return null;
      return state.cost + 2; // margin of 2, if legal
    };
  },
};</pre>
          <p class="small muted"><code>history</code> holds the settled rounds of this playing
            (bids, winner, profit, explanation). A bot never sees the opponent's current hidden
            bid or remaining capacity. Add a bot permanently in <code>game/src/reference-bots.js</code>
            and append it to <code>REFERENCE_BOTS</code> — or try one right now:</p>
          <label class="field">Custom bot name<input id="dev-bot-name" type="text" value="My Bot"></label>
          <label class="field" style="margin-top:10px">bid(state) function
            <textarea id="dev-bot-code">(state) =&gt; {
  if (state.size &gt; state.capacityLeft) return null;
  const margin = state.ordersLeft &lt;= 5 ? 1 : 3;
  const bid = Math.min(state.ceiling, state.cost + margin);
  return bid &gt; state.cost ? bid : null;
}</textarea></label>
          <p><button class="btn primary" id="dev-add-bot">Register custom bot</button>
            <span class="muted small">It appears in every bot picker immediately.</span></p>
          <h3>Built-in roster</h3>
          <ul>${roster}</ul>
        </div>
        <div class="card">
          <h2>Duel log export / import (JSON)</h2>
          <p>The full log of the current arena duel — seed, orders, both playings round by round,
            totals and hash. Export it, share it, re-import it anywhere: the hash is re-checked
            on import and the replay can verify that the seed reproduces it exactly.</p>
          <textarea id="dev-export" readonly>${escapeHtml(exportDuelLogJson(arena.log))}</textarea>
          <p><button class="btn" id="dev-download">Download ${escapeHtml(duelLogFileName(arena.log))}</button></p>
          <h3>Import a duel log</h3>
          <textarea id="dev-import" placeholder="Paste a botarena-duel-log/v1 JSON here, or choose a file below"></textarea>
          <p>
            <button class="btn primary" id="dev-import-btn">Import &amp; open in replay</button>
            <input type="file" id="dev-import-file" accept=".json,application/json">
          </p>
          ${dev.message ? `<p class="${dev.messageOk ? 'ok' : 'bad'}">${escapeHtml(dev.message)}</p>` : ''}
          <h3>Determinism</h3>
          <p>Orders come from a seeded mulberry32 PRNG; every bot is a pure function of the visible
            state (Zufall-fix carries its own seeded stream). The log hash is FNV-1a over the
            canonical log JSON. Open the replay and press <b>Verify determinism</b> to re-run the
            seed and compare byte for byte.</p>
        </div>
      </div>`;

    const $ = (id) => screens.developer.querySelector(id);
    $('#dev-add-bot').onclick = () => {
      const name = $('#dev-bot-name').value.trim() || 'Custom Bot';
      try {
        // The developer's own code, typed into their own browser on purpose.
        const bidFunction = new Function(`return (${$('#dev-bot-code').value});`)();
        if (typeof bidFunction !== 'function') throw new Error('Code did not evaluate to a function.');
        const id = `custom-${customBots.length + 1}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        customBots.push({
          id, name, blurb: 'Custom bot registered on the developer page.',
          create: () => bidFunction,
        });
        league.result = null; compare.result = null;
        dev.message = `Registered "${name}" (${id}) — pick it in the arena, replay or comparison.`;
        dev.messageOk = true;
      } catch (err) {
        dev.message = `Could not register bot: ${err.message}`;
        dev.messageOk = false;
      }
      renderDeveloper();
    };
    $('#dev-download').onclick = () => {
      const blob = new Blob([exportDuelLogJson(arena.log)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = duelLogFileName(arena.log);
      link.click();
      URL.revokeObjectURL(url);
    };
    const doImport = (text) => {
      const result = importDuelLogJson(text);
      if (!result.ok) {
        dev.message = `Import refused: ${result.error}`;
        dev.messageOk = false;
        renderDeveloper();
        return;
      }
      dev.message = '';
      openReplay(result.log, 0);
    };
    $('#dev-import-btn').onclick = () => doImport($('#dev-import').value);
    $('#dev-import-file').onchange = async (event) => {
      const file = event.target.files[0];
      if (file) doImport(await file.text());
    };
  }

  // ----------------------------------------------------------------- shell
  function switchScreen(name) {
    for (const [key, element] of Object.entries(screens)) {
      element.classList.toggle('active', key === name);
    }
    document.querySelectorAll('#tabs button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.screen === name);
    });
    // Re-render whichever screen opens, so a custom bot registered on the
    // developer page is already in the arena/replay pickers when you get
    // there (the developer page promises exactly that).
    if (name === 'arena') renderArena();
    if (name === 'leaderboard') renderLeaderboard();
    if (name === 'compare') renderCompare();
    if (name === 'developer') renderDeveloper();
    if (name === 'replay') renderReplay();
  }

  document.querySelectorAll('#tabs button').forEach((btn) => {
    btn.onclick = () => switchScreen(btn.dataset.screen);
  });

  arena.log = createDuelLog(findBot(arena.botAId), findBot(arena.botBId), arena.seed);
  renderArena();
  replay.log = arena.log;
  renderReplay();

  return {
    switchScreen,
    /** Deterministic screenshot setups: ?shot=arena|replay|leaderboard|compare */
    setShot(name, seed) {
      if (Number.isFinite(seed)) {
        arena.seed = seed;
        arena.log = createDuelLog(findBot(arena.botAId), findBot(arena.botBId), seed);
      }
      if (name === 'arena') {
        arena.step = 19; // mid-duel: bids, capacities and scores all moving
        renderArena();
        switchScreen('arena');
      } else if (name === 'replay') {
        openReplay(arena.log, 47); // playing 2, order 17 settled, explanation shown
      } else if (name === 'leaderboard') {
        switchScreen('leaderboard');
      } else if (name === 'compare') {
        switchScreen('compare');
      }
    },
  };
}
