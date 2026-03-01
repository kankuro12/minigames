'use strict';
/**
 * board.js — Ludo Board Client (Host/TV view)
 * Connects as the "host" view; renders the board and game state.
 */

(function () {

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const $gameIdText    = document.getElementById('game-id-text');
  const $statusBadge   = document.getElementById('status-badge');
  const $qrImg         = document.getElementById('qr-img');
  const $qrPlaceholder = document.getElementById('qr-placeholder');
  const $copyBtn       = document.getElementById('copy-link-btn');
  const $playersList   = document.getElementById('players-list');
  const $startBtn      = document.getElementById('start-btn');
  const $turnInfo      = document.getElementById('turn-info');
  const $logList       = document.getElementById('log-list');
  const $dieCanvas     = document.getElementById('die-canvas');
  const $winnerOverlay = document.getElementById('winner-overlay');
  const $winnerList    = document.getElementById('winner-list');
  const $newGameBtn    = document.getElementById('new-game-btn');
  const $inactivity    = document.getElementById('inactivity-toast');
  const $boardCanvas   = document.getElementById('board-canvas');

  // ── State ──────────────────────────────────────────────────────────────────
  let gameId         = null;
  let controllerUrl  = null;
  let gameState      = null;
  let movable        = [];

  const COLOR_NAMES = { red: '🔴 Red', blue: '🔵 Blue', green: '🟢 Green', yellow: '🟡 Yellow' };
  const COLOR_HEX   = { red: '#ef4444', blue: '#3b82f6', green: '#22c55e', yellow: '#eab308' };

  // ── Socket ─────────────────────────────────────────────────────────────────
  const socket = io({ transports: ['websocket'] });

  socket.on('connect', () => {
    console.log('[ludo-board] connected', socket.id);
    if (gameId) {
      socket.emit('host_attach', { gameId });
    } else {
      createGame();
    }
  });

  socket.on('disconnect', () => console.log('[ludo-board] disconnected'));

  socket.on('state_update', ({ gameId: gid, state }) => {
    if (gid !== gameId) return;
    gameState = state;
    movable   = [];
    renderAll(state);
  });

  socket.on('game_started', ({ state }) => {
    gameState = state;
    renderAll(state);
    $startBtn.style.display = 'none';
  });

  socket.on('dice_rolled', ({ state, movable: mv, autoAdvanced }) => {
    gameState = state;
    movable   = mv || [];
    animateDie(state.diceValue);
    renderAll(state);
    if (autoAdvanced) movable = [];
    renderBoard();
  });

  socket.on('piece_moved', ({ state, captured, bonusTurn, gameOver }) => {
    gameState = state;
    movable   = [];
    renderAll(state);
  });

  socket.on('game_over', ({ winners, state }) => {
    gameState = state;
    renderAll(state);
    showWinner(winners, state);
  });

  socket.on('player_disconnected', ({ playerId, color }) => {
    appendLog(`${COLOR_NAMES[color] || color} disconnected.`);
  });

  socket.on('inactivity_warning', ({ secondsLeft }) => {
    $inactivity.classList.add('show');
    setTimeout(() => $inactivity.classList.remove('show'), secondsLeft * 1000);
  });

  socket.on('game_paused', () => {
    $statusBadge.className = 'badge-paused';
    $statusBadge.textContent = 'Paused';
    appendLog('Game paused due to inactivity.');
  });

  socket.on('error', ({ message }) => {
    appendLog(`⚠️ ${message}`);
  });

  // ── Init ───────────────────────────────────────────────────────────────────

  BoardRenderer.init($boardCanvas);

  async function createGame() {
    try {
      const res  = await fetch('/api/games/ludo', { method: 'POST' });
      const data = await res.json();

      gameId        = data.gameId;
      controllerUrl = data.controllerUrl;

      $gameIdText.textContent = gameId;
      $qrImg.src              = data.qrDataUrl;
      $qrImg.style.display    = 'block';
      $qrPlaceholder.style.display = 'none';

      socket.emit('host_attach', { gameId });

      $startBtn.style.display = 'block';
      $startBtn.disabled      = true;

      appendLog(`Game created. Game ID: ${gameId}`);
    } catch (err) {
      console.error('Failed to create game', err);
      $qrPlaceholder.textContent = 'Error creating game.\nRefresh to retry.';
    }
  }

  // ── Start button ───────────────────────────────────────────────────────────

  $startBtn.addEventListener('click', () => {
    if (!gameId) return;
    socket.emit('start_game', { gameId });
    $startBtn.disabled = true;
  });

  // ── Copy link ──────────────────────────────────────────────────────────────

  $copyBtn.addEventListener('click', () => {
    if (!controllerUrl) return;
    navigator.clipboard.writeText(controllerUrl).then(() => {
      $copyBtn.textContent = '✅ Copied!';
      setTimeout(() => ($copyBtn.textContent = '📋 Copy join link'), 2000);
    });
  });

  // ── New game ───────────────────────────────────────────────────────────────

  $newGameBtn.addEventListener('click', () => {
    window.location.reload();
  });

  // ── Render helpers ─────────────────────────────────────────────────────────

  function renderAll(state) {
    if (!state) return;
    renderStatus(state);
    renderPlayers(state);
    renderTurnInfo(state);
    renderLog(state);
    renderBoard();
    updateStartBtn(state);
  }

  function renderBoard() {
    BoardRenderer.draw(gameState, movable);
  }

  function renderStatus(state) {
    const map = {
      waiting:  ['badge-waiting',  'Waiting'],
      active:   ['badge-active',   'Playing'],
      finished: ['badge-finished', 'Finished'],
      paused:   ['badge-paused',   'Paused']
    };
    const [cls, label] = map[state.status] || ['badge-waiting', state.status];
    $statusBadge.className   = cls;
    $statusBadge.textContent = label;
  }

  function renderPlayers(state) {
    const colors = ['red', 'blue', 'green', 'yellow'];
    $playersList.innerHTML = '';

    for (let slot = 0; slot < 4; slot++) {
      const player = state.players.find(p => p.slot === slot);
      if (!player) {
        const el = document.createElement('div');
        el.className = 'player-slot-empty';
        el.textContent = `Slot ${slot + 1} — waiting…`;
        $playersList.appendChild(el);
        continue;
      }

      const isActive = state.status === 'active' && state.currentTurnIndex === state.players.indexOf(player);
      const el = document.createElement('div');
      el.className = `player-card${isActive ? ' active-turn' : ''}${!player.connected ? ' disconnected' : ''}`;

      const homePieces = player.pieces.filter(p => p.progress === 57).length;
      const pieceMini  = player.pieces.map((p, i) => `<div class="piece-mini${p.progress === 57 ? ' home' : ''}"></div>`).join('');

      el.innerHTML = `
        <div class="player-color-dot ${player.color}"></div>
        <span class="player-name">${escHtml(player.name)}${player.finished ? ' 🏆' : ''}</span>
        <div class="player-pieces-mini">${pieceMini}</div>
      `;
      $playersList.appendChild(el);
    }
  }

  function renderTurnInfo(state) {
    if (state.status !== 'active') {
      $turnInfo.innerHTML = state.status === 'waiting' ? 'Waiting for players…' : '—';
      return;
    }
    const player = state.players[state.currentTurnIndex];
    if (!player) return;
    $turnInfo.innerHTML = `Turn: <span style="color:${COLOR_HEX[player.color]}">${escHtml(player.name)}</span>`;
  }

  function renderLog(state) {
    if (!state.log || state.log.length === 0) return;
    $logList.innerHTML = '';
    for (const entry of state.log.slice(0, 30)) {
      appendLog(entry.msg, true);
    }
  }

  function appendLog(msg, quiet) {
    const el = document.createElement('div');
    el.className = `log-entry${quiet ? '' : ' new'}`;
    el.textContent = msg;
    $logList.prepend(el);
    while ($logList.children.length > 50) $logList.removeChild($logList.lastChild);
  }

  function updateStartBtn(state) {
    if (state.status !== 'waiting') {
      $startBtn.style.display = 'none';
      return;
    }
    $startBtn.style.display = 'block';
    $startBtn.disabled = state.players.length < 2;
    $startBtn.textContent = state.players.length < 2
      ? `▶ Start (need ${2 - state.players.length} more)`
      : `▶ Start Game (${state.players.length} players)`;
  }

  // ── Dice animation ────────────────────────────────────────────────────────

  const DIE_DOTS = {
    1: [[1,1]],
    2: [[0,0],[2,2]],
    3: [[0,0],[1,1],[2,2]],
    4: [[0,0],[0,2],[2,0],[2,2]],
    5: [[0,0],[0,2],[1,1],[2,0],[2,2]],
    6: [[0,0],[0,2],[1,0],[1,2],[2,0],[2,2]]
  };

  function animateDie(value) {
    if (!$dieCanvas.getContext) return;
    const dc = $dieCanvas.getContext('2d');
    let frames = 0;
    const total = 8;
    const interval = setInterval(() => {
      const v = frames < total - 1 ? Math.ceil(Math.random() * 6) : value;
      drawDie(dc, v);
      frames++;
      if (frames >= total) clearInterval(interval);
    }, 60);
  }

  function drawDie(dc, value) {
    const s = 56;
    dc.clearRect(0, 0, s, s);
    dc.fillStyle = '#f8fafc';
    dc.beginPath();
    dc.roundRect(1, 1, s - 2, s - 2, 8);
    dc.fill();
    dc.strokeStyle = '#94a3b8';
    dc.lineWidth = 1.5;
    dc.stroke();

    const dots = DIE_DOTS[value] || [];
    const cellW = (s - 16) / 3;
    for (const [r, c] of dots) {
      const cx = 8 + c * cellW + cellW / 2;
      const cy = 8 + r * cellW + cellW / 2;
      dc.beginPath();
      dc.arc(cx, cy, 4.5, 0, Math.PI * 2);
      dc.fillStyle = '#1e293b';
      dc.fill();
    }
  }

  // ── Winner overlay ────────────────────────────────────────────────────────

  function showWinner(winners, state) {
    $winnerOverlay.classList.add('show');
    $winnerList.innerHTML = '';
    const medals = ['🥇', '🥈', '🥉', '4️⃣'];
    winners.forEach((pid, i) => {
      const p = state.players.find(pl => pl.playerId === pid);
      if (!p) return;
      const el = document.createElement('div');
      el.className = 'winner-item';
      el.style.background = hexWithAlpha(COLOR_HEX[p.color], 0.15);
      el.style.color       = COLOR_HEX[p.color];
      el.textContent       = `${medals[i] || (i+1+'.')} ${p.name}`;
      $winnerList.appendChild(el);
    });
  }

  // ── Utilities ─────────────────────────────────────────────────────────────

  function escHtml(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
  function hexWithAlpha(hex, a) {
    const r = parseInt(hex.slice(1,3),16);
    const g = parseInt(hex.slice(3,5),16);
    const b = parseInt(hex.slice(5,7),16);
    return `rgba(${r},${g},${b},${a})`;
  }

  // Init die display
  if ($dieCanvas.getContext) drawDie($dieCanvas.getContext('2d'), 1);

})();
