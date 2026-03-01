'use strict';
/**
 * controller.js — Tic Tac Toe Phone Controller Client
 * Handles pairing and in-game cell placement.
 */

(function () {

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const screens = {
    pair:    document.getElementById('screen-pair'),
    waiting: document.getElementById('screen-waiting'),
    game:    document.getElementById('screen-game')
  };

  const $nameInput   = document.getElementById('name-input');
  const $gameIdInput = document.getElementById('gameid-input');
  const $joinBtn     = document.getElementById('join-btn');
  const $scanBtn     = document.getElementById('scan-btn');
  const $pairError   = document.getElementById('pair-error');

  const $waitingBadge = document.getElementById('waiting-symbol-badge');
  const $waitingMsg   = document.getElementById('waiting-msg');

  const $mySymbol     = document.getElementById('my-symbol');
  const $myName       = document.getElementById('my-player-name');
  const $myGameId     = document.getElementById('my-game-id');
  const $turnBanner   = document.getElementById('turn-banner');
  const $gridCells    = document.querySelectorAll('.grid-cell');
  const $ctrlLog      = document.getElementById('ctrl-log');
  const $connStatus   = document.getElementById('conn-status');

  const $qrOverlay    = document.getElementById('qr-scanner-overlay');
  const $qrVideo      = document.getElementById('qr-video');
  const $qrCancel     = document.getElementById('qr-cancel');

  // ── State ──────────────────────────────────────────────────────────────────
  let myPlayerId     = null;
  let myPlayerToken  = null;
  let mySymbolVal    = null; // 'X' or 'O'
  let mySlot         = null;
  let currentGameId  = null;
  let gameState      = null;
  let isMyTurn       = false;

  const SYMBOL_NAMES = { X: 'X', O: 'O' };

  // ── Persistence ────────────────────────────────────────────────────────────

  function saveSession(gameId, playerId, token) {
    try {
      localStorage.setItem('ttt_gameId', gameId);
      localStorage.setItem('ttt_playerId', playerId);
      localStorage.setItem('ttt_token', token);
    } catch {}
  }

  function loadSession() {
    try {
      return {
        gameId:  localStorage.getItem('ttt_gameId'),
        token:   localStorage.getItem('ttt_token')
      };
    } catch { return {}; }
  }

  function clearSession() {
    try {
      localStorage.removeItem('ttt_gameId');
      localStorage.removeItem('ttt_playerId');
      localStorage.removeItem('ttt_token');
    } catch {}
  }

  // ── Socket ─────────────────────────────────────────────────────────────────
  const socket = io({ transports: ['websocket'] });

  socket.on('connect', () => {
    setConnStatus('ok');
    const { gameId, token } = loadSession();
    if (gameId && token && !myPlayerId) {
      socket.emit('join_game', { gameId, reconnectToken: token });
    }
    if (currentGameId && myPlayerId) {
      socket.emit('request_state', { gameId: currentGameId });
    }
  });

  socket.on('disconnect', () => setConnStatus('lost'));
  socket.on('connect_error', () => setConnStatus('connecting'));

  socket.on('joined', ({ gameId, player, state, reconnected }) => {
    currentGameId  = gameId;
    myPlayerId     = player.playerId;
    mySymbolVal    = player.color; // 'X' or 'O'
    mySlot         = player.slot;
    gameState      = state;

    if (player.playerToken) {
      myPlayerToken = player.playerToken;
      saveSession(gameId, player.playerId, player.playerToken);
    }

    $gameIdInput.value = gameId.toUpperCase();
    $myGameId.textContent = gameId;
    $myName.textContent   = player.name;
    $mySymbol.textContent = mySymbolVal;
    $mySymbol.className   = mySymbolVal.toLowerCase();

    if (state.status === 'active') {
      showScreen('game');
      syncGameScreen(state);
    } else {
      showScreen('waiting');
      $waitingBadge.textContent = `You are ${mySymbolVal}`;
      $waitingBadge.className = `symbol-${mySymbolVal.toLowerCase()}`;
      if (reconnected) $waitingMsg.textContent = 'Reconnected! Waiting for game to resume…';
    }
  });

  socket.on('state_update', ({ gameId, state }) => {
    if (gameId !== currentGameId) return;
    gameState = state;

    if (state.status === 'active' && !screens.game.classList.contains('active')) {
      showScreen('game');
    }
    if (state.status === 'active') syncGameScreen(state);
    if (state.status === 'waiting') showScreen('waiting');
  });

  socket.on('game_started', ({ state }) => {
    gameState = state;
    showScreen('game');
    syncGameScreen(state);
    addLog('🎮 Game started!', true);
  });

  socket.on('cell_placed', ({ playerId, cellIndex, symbol, gameOver, isDraw, winningPattern, state }) => {
    gameState = state;
    
    if (playerId === myPlayerId) {
      addLog(`You placed ${symbol} at cell ${cellIndex + 1}`, true);
    } else {
      const p = state.players.find(x => x.playerId === playerId);
      addLog(`${p ? p.name : 'Opponent'} placed ${symbol}.`);
    }
    
    syncGameScreen(state);
    
    if (gameOver) {
      if (winningPattern) highlightWinning(winningPattern);
      if (isDraw) {
        addLog("🤝 It's a draw!", true);
      } else if (state.winners.includes(myPlayerId)) {
        addLog('🎉 You win!', true);
      } else {
        addLog('😔 You lost. Better luck next time!', true);
      }
      clearSession();
    }
  });

  socket.on('game_over', ({ winners, state }) => {
    gameState = state;
    syncGameScreen(state);
  });

  socket.on('player_disconnected', ({ playerId, color }) => {
    if (playerId !== myPlayerId) addLog(`${color} disconnected.`);
  });

  socket.on('inactivity_warning', ({ secondsLeft }) => {
    addLog(`⚠️ Game will pause in ${secondsLeft}s due to inactivity.`, true);
  });

  socket.on('game_paused', () => {
    addLog('⏸ Game paused due to inactivity.', true);
  });

  socket.on('error', ({ message }) => {
    if (screens.pair.classList.contains('active')) {
      $pairError.textContent = message;
      $joinBtn.disabled = false;
    } else {
      addLog(`⚠️ ${message}`);
    }
  });

  // ── Heartbeat ──────────────────────────────────────────────────────────────

  setInterval(() => {
    if (currentGameId && socket.connected) {
      socket.emit('heartbeat', { gameId: currentGameId });
    }
  }, 30000);

  // ── Pair screen ─────────────────────────────────────────────────────────

  const urlParams = new URLSearchParams(location.search);
  if (urlParams.get('gameId')) {
    $gameIdInput.value = urlParams.get('gameId').toUpperCase();
    $nameInput.focus();
  }

  $joinBtn.addEventListener('click', () => {
    const name   = $nameInput.value.trim() || 'Player';
    const gameId = $gameIdInput.value.trim().toUpperCase();
    $pairError.textContent = '';

    if (!gameId || gameId.length < 4) {
      $pairError.textContent = 'Enter a valid Game ID.';
      return;
    }

    $joinBtn.disabled = true;
    socket.emit('join_game', { gameId, name });
  });

  $gameIdInput.addEventListener('keydown', e => { if (e.key === 'Enter') $joinBtn.click(); });
  $nameInput.addEventListener('keydown',   e => { if (e.key === 'Enter') $joinBtn.click(); });
  $gameIdInput.addEventListener('input',   e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

  // ── QR Scanner ─────────────────────────────────────────────────────────────

  $scanBtn.addEventListener('click', () => startQrScanner());
  $qrCancel.addEventListener('click', () => stopQrScanner());

  let qrStream = null;

  async function startQrScanner() {
    if (!('BarcodeDetector' in window)) {
      $pairError.textContent = 'QR scanning not supported. Enter Game ID manually.';
      return;
    }
    try {
      qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      $qrVideo.srcObject = qrStream;
      $qrOverlay.classList.add('show');

      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      const scan = setInterval(async () => {
        try {
          const codes = await detector.detect($qrVideo);
          for (const code of codes) {
            const url    = new URL(code.rawValue);
            const gameId = url.searchParams.get('gameId');
            if (gameId) {
              clearInterval(scan);
              stopQrScanner();
              $gameIdInput.value = gameId.toUpperCase();
              $joinBtn.click();
            }
          }
        } catch {}
      }, 500);
    } catch (err) {
      $pairError.textContent = 'Camera access denied. Enter Game ID manually.';
    }
  }

  function stopQrScanner() {
    $qrOverlay.classList.remove('show');
    if (qrStream) { qrStream.getTracks().forEach(t => t.stop()); qrStream = null; }
  }

  // ── In-game actions ────────────────────────────────────────────────────────

  $gridCells.forEach(cell => {
    cell.addEventListener('click', () => {
      const idx = parseInt(cell.dataset.cell, 10);
      if (!isMyTurn || !gameState || gameState.board[idx] !== null) return;
      
      // Emit action
      socket.emit('game_action', { 
        gameId: currentGameId, 
        playerId: myPlayerId, 
        action: { type: 'place', cellIndex: idx }
      });
      
      // Optimistic update
      cell.textContent = mySymbolVal;
      cell.classList.add(mySymbolVal.toLowerCase(), 'taken');
      cell.disabled = true;
    });
  });

  // ── Sync game screen ───────────────────────────────────────────────────────

  function syncGameScreen(state) {
    if (!state || !myPlayerId) return;

    const myPlayer = state.players.find(p => p.playerId === myPlayerId);
    if (!myPlayer) return;

    const currentPlayer = state.players[state.currentTurnIndex];
    isMyTurn = currentPlayer && currentPlayer.playerId === myPlayerId && state.status === 'active';

    // Turn banner
    if (state.status === 'active') {
      if (isMyTurn) {
        $turnBanner.textContent = '✨ Your turn!';
        $turnBanner.classList.add('my-turn');
      } else {
        $turnBanner.textContent = `${currentPlayer ? currentPlayer.name + "'s" : "..."} turn`;
        $turnBanner.classList.remove('my-turn');
      }
    } else if (state.status === 'finished') {
      if (state.winners.includes(myPlayerId)) {
        $turnBanner.textContent = '🎉 You win!';
      } else if (state.winners.length === 0) {
        $turnBanner.textContent = "🤝 Draw!";
      } else {
        $turnBanner.textContent = '😔 You lost';
      }
      $turnBanner.classList.remove('my-turn');
    } else {
      $turnBanner.textContent = 'Waiting for game…';
      $turnBanner.classList.remove('my-turn');
    }

    // Update grid cells
    $gridCells.forEach((cell, i) => {
      const symbol = state.board[i];
      cell.textContent = symbol || '';
      cell.className = 'grid-cell';
      
      if (symbol) {
        cell.classList.add('taken', symbol.toLowerCase());
        cell.disabled = true;
      } else {
        cell.disabled = !isMyTurn;
        if (isMyTurn) {
          cell.classList.add('my-turn');
        }
      }
    });
  }

  function highlightWinning(pattern) {
    pattern.forEach(i => {
      $gridCells[i].classList.add('winning');
    });
  }

  // ── Utilities ──────────────────────────────────────────────────────────────

  function showScreen(name) {
    Object.entries(screens).forEach(([k, el]) => {
      el.classList.toggle('active', k === name);
    });
  }

  function addLog(msg, highlight) {
    const el       = document.createElement('div');
    el.className   = `ctrl-log-entry${highlight ? ' highlight' : ''}`;
    el.textContent = msg;
    el.dataset.ts  = Date.now();
    $ctrlLog.prepend(el);
    while ($ctrlLog.children.length > 20) $ctrlLog.removeChild($ctrlLog.lastChild);
  }

  function setConnStatus(state) {
    const map = {
      ok:         ['conn-ok',         '● Online'],
      connecting: ['conn-connecting', '● Connecting…'],
      lost:       ['conn-lost',       '● Offline']
    };
    const [cls, label] = map[state] || map.connecting;
    $connStatus.className   = cls;
    $connStatus.textContent = label;
  }

  // ── Initial state ──────────────────────────────────────────────────────────
  setConnStatus('connecting');
  showScreen('pair');

})();
