'use strict';
/**
 * board.js — Tic Tac Toe Board Client (Host/TV view)
 * Displays the game grid and manages socket communication.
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
  const $cells         = document.querySelectorAll('.cell');
  const $gameoverOvl   = document.getElementById('gameover-overlay');
  const $gameoverTitle = document.getElementById('gameover-title');
  const $gameoverMsg   = document.getElementById('gameover-message');
  const $newGameBtn    = document.getElementById('new-game-btn');
  const $inactivity    = document.getElementById('inactivity-toast');

  // ── State ──────────────────────────────────────────────────────────────────
  let gameId         = null;
  let controllerUrl  = null;
  let gameState      = null;

  // ── Socket ─────────────────────────────────────────────────────────────────
  const socket = io({ transports: ['websocket'] });

  socket.on('connect', () => {
    console.log('[ttt-board] connected', socket.id);
    if (gameId) {
      socket.emit('host_attach', { gameId });
    } else {
      createGame();
    }
  });

  socket.on('disconnect', () => console.log('[ttt-board] disconnected'));

  socket.on('state_update', ({ gameId: gid, state }) => {
    if (gid !== gameId) return;
    gameState = state;
    renderAll(state);
  });

  socket.on('game_started', ({ state }) => {
    gameState = state;
    renderAll(state);
    $startBtn.style.display = 'none';
  });

  socket.on('cell_placed', ({ cellIndex, symbol, gameOver, isDraw, winningPattern, state }) => {
    gameState = state;
    renderAll(state);
    
    if (gameOver) {
      if (winningPattern) {
        highlightWinning(winningPattern);
      }
      setTimeout(() => showGameOver(isDraw, state), 800);
    }
  });

  socket.on('game_over', ({ winners, state }) => {
    gameState = state;
    renderAll(state);
  });

  socket.on('player_disconnected', ({ playerId, color }) => {
    appendLog(`${color} player disconnected.`);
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

  async function createGame() {
    try {
      const res  = await fetch('/api/games/tictactoe', { method: 'POST' });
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
    renderBoard(state);
    renderLog(state);
    updateStartBtn(state);
  }

  function renderBoard(state) {
    $cells.forEach((cell, i) => {
      const symbol = state.board[i];
      cell.textContent = symbol || '';
      cell.className = 'cell';
      if (symbol) {
        cell.classList.add('taken', symbol.toLowerCase());
      }
      cell.disabled = state.status !== 'active' || symbol !== null;
    });
  }

  function highlightWinning(pattern) {
    pattern.forEach(i => {
      $cells[i].classList.add('winning');
    });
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
    $playersList.innerHTML = '';

    for (let slot = 0; slot < 2; slot++) {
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

      el.innerHTML = `
        <span class="player-symbol ${player.color.toLowerCase()}">${player.color}</span>
        <span class="player-name">${escHtml(player.name)}</span>
      `;
      $playersList.appendChild(el);
    }
  }

  function renderTurnInfo(state) {
    if (state.status !== 'active') {
      $turnInfo.innerHTML = state.status === 'waiting' ? 'Waiting for players…' : 'Game over';
      return;
    }
    const player = state.players[state.currentTurnIndex];
    if (!player) return;
    $turnInfo.innerHTML = `<span class="${player.color.toLowerCase()}">${player.color}</span>'s turn (${escHtml(player.name)})`;
  }

  function renderLog(state) {
    if (!state.log || state.log.length === 0) return;
    $logList.innerHTML = '';
    for (const entry of state.log.slice(0, 20)) {
      appendLog(entry.msg, true);
    }
  }

  function appendLog(msg, quiet) {
    const el = document.createElement('div');
    el.className = `log-entry${quiet ? '' : ' new'}`;
    el.textContent = msg;
    $logList.prepend(el);
    while ($logList.children.length > 30) $logList.removeChild($logList.lastChild);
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
      : `▶ Start Game`;
  }

  function showGameOver(isDraw, state) {
    $gameoverOvl.classList.add('show');
    if (isDraw) {
      $gameoverTitle.textContent = "🤝 It's a Draw!";
      $gameoverMsg.textContent = "No winner this time. Good game!";
    } else {
      const winner = state.players.find(p => state.winners.includes(p.playerId));
      $gameoverTitle.textContent = `🎉 ${winner ? winner.color : 'Someone'} Wins!`;
      $gameoverMsg.textContent = winner ? `${winner.name} takes the victory!` : 'Congratulations!';
    }
  }

  // ── Utilities ─────────────────────────────────────────────────────────────

  function escHtml(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

})();
