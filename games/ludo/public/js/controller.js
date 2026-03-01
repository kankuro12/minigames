'use strict';
/**
 * controller.js — Ludo Phone Controller Client
 * Handles pairing, QR scan, and in-game dice/move actions.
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
  const $colorBtns   = document.querySelectorAll('.color-btn');
  const $colorStatus = document.getElementById('color-status');

  const $waitingBadge = document.getElementById('waiting-color-badge');
  const $waitingMsg   = document.getElementById('waiting-msg');

  const $myColorDot   = document.getElementById('my-color-dot');
  const $myName       = document.getElementById('my-player-name');
  const $myGameId     = document.getElementById('my-game-id');
  const $turnBanner   = document.getElementById('turn-banner');
  const $pieceBtns    = document.querySelectorAll('.piece-btn');
  const $rollBtn      = document.getElementById('roll-btn');
  const $diceResult   = document.getElementById('dice-result');
  const $ctrlLog      = document.getElementById('ctrl-log');
  const $connStatus   = document.getElementById('conn-status');

  const $qrOverlay    = document.getElementById('qr-scanner-overlay');
  const $qrVideo      = document.getElementById('qr-video');
  const $qrCancel     = document.getElementById('qr-cancel');

  // ── State ──────────────────────────────────────────────────────────────────
  let myPlayerId     = null;
  let myPlayerToken  = null;
  let myColor        = null;
  let mySlot         = null;
  let currentGameId  = null;
  let gameState      = null;
  let movablePieces  = [];
  let isMyTurn       = false;
  let diceRolled     = false;
  let selectedColor  = null;
  let availableColors = ['red', 'blue', 'green', 'yellow'];
  let checkColorsTimeout = null;

  const COLOR_ICONS  = { red: '🔴', blue: '🔵', green: '🟢', yellow: '🟡' };
  const COLOR_HEX    = { red: '#ef4444', blue: '#3b82f6', green: '#22c55e', yellow: '#eab308' };
  const COLOR_NAMES  = { red: 'Red', blue: 'Blue', green: 'Green', yellow: 'Yellow' };

  const PROGRESS_LABELS = p => {
    if (p === 0)  return 'Yard';
    if (p >= 57)  return '🏠 Home!';
    if (p >= 52)  return `Home ${p - 51}/5`;
    return `Square ${p}`;
  };

  // ── Persistence ────────────────────────────────────────────────────────────

  function saveSession(gameId, playerId, token) {
    try {
      localStorage.setItem('ludo_gameId', gameId);
      localStorage.setItem('ludo_playerId', playerId);
      localStorage.setItem('ludo_token', token);
    } catch {}
  }

  function loadSession() {
    try {
      return {
        gameId:  localStorage.getItem('ludo_gameId'),
        token:   localStorage.getItem('ludo_token')
      };
    } catch { return {}; }
  }

  function clearSession() {
    try {
      localStorage.removeItem('ludo_gameId');
      localStorage.removeItem('ludo_playerId');
      localStorage.removeItem('ludo_token');
    } catch {}
  }

  // ── Socket ─────────────────────────────────────────────────────────────────
  const socket = io({ transports: ['websocket'] });

  socket.on('connect', () => {
    setConnStatus('ok');
    // Try to reconnect with stored session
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
    myColor        = player.color;
    mySlot         = player.slot;
    gameState      = state;

    if (player.playerToken) {
      myPlayerToken = player.playerToken;
      saveSession(gameId, player.playerId, player.playerToken);
    }

    // Pre-fill game ID inputs for reference
    $gameIdInput.value = gameId.toUpperCase();
    $myGameId.textContent = gameId;
    $myName.textContent   = player.name;
    $myColorDot.style.background = COLOR_HEX[myColor] || '#888';

    if (state.status === 'active') {
      showScreen('game');
      syncGameScreen(state);
    } else {
      showScreen('waiting');
      $waitingBadge.textContent  = `${COLOR_ICONS[myColor] || ''} You are ${COLOR_NAMES[myColor] || myColor}`;
      $waitingBadge.style.background = hexAlpha(COLOR_HEX[myColor], .2);
      $waitingBadge.style.color      = COLOR_HEX[myColor];
      if (reconnected) $waitingMsg.textContent = 'Reconnected! Waiting for game to resume…';
    }
  });

  socket.on('state_update', ({ gameId, state }) => {
    if (gameId !== currentGameId) return;
    gameState = state;

    if (state.status === 'active' && screens.game.classList.contains('active') === false) {
      showScreen('game');
    }
    if (state.status === 'active') syncGameScreen(state);
    if (state.status === 'waiting') {
      showScreen('waiting');
    }
  });

  socket.on('game_started', ({ state }) => {
    gameState = state;
    showScreen('game');
    syncGameScreen(state);
    addLog('🎲 Game started!', true);
  });

  socket.on('dice_rolled', ({ playerId, diceValue, movable, autoAdvanced, state }) => {
    gameState     = state;
    movablePieces = [];

    if (playerId === myPlayerId) {
      diceRolled    = true;
      movablePieces = movable || [];
      $diceResult.textContent = diceEmoji(diceValue);
      if (autoAdvanced) {
        addLog(`You rolled ${diceValue} — no valid moves.`, true);
        diceRolled    = false;
        movablePieces = [];
      }
    } else {
      const p = state.players.find(x => x.playerId === playerId);
      addLog(`${p ? p.name : 'Someone'} rolled ${diceValue}.`);
    }
    syncGameScreen(state);
  });

  socket.on('piece_moved', ({ playerId, pieceIndex, captured, bonusTurn, gameOver, state }) => {
    gameState  = state;
    diceRolled = false;
    movablePieces = [];
    if (playerId === myPlayerId) $diceResult.textContent = '—';
    syncGameScreen(state);
    if (captured && playerId !== myPlayerId) {
      const p = state.players.find(x => x.playerId === playerId);
      addLog(`${p ? p.name : 'Someone'} captured a piece!`, true);
    }
  });

  socket.on('game_over', ({ winners, state }) => {
    gameState = state;
    syncGameScreen(state);
    const rank = winners.indexOf(myPlayerId);
    const medals = ['🥇 First!', '🥈 Second', '🥉 Third', '4th'];
    addLog(rank >= 0 ? `Game over! You finished ${medals[rank] || '—'}` : 'Game over!', true);
    clearSession();
  });

  socket.on('player_disconnected', ({ playerId, color }) => {
    if (playerId !== myPlayerId) addLog(`${COLOR_NAMES[color] || color} disconnected.`);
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

  // Pre-fill from URL params
  const urlParams = new URLSearchParams(location.search);
  if (urlParams.get('gameId')) {
    $gameIdInput.value = urlParams.get('gameId').toUpperCase();
    $nameInput.focus();
    // Auto-request available colors when gameId is pre-filled from URL
    requestAvailableColors($gameIdInput.value);
  }

  $joinBtn.addEventListener('click', () => {
    const name   = $nameInput.value.trim() || 'Player';
    const gameId = $gameIdInput.value.trim().toUpperCase();
    $pairError.textContent = '';

    if (!gameId || gameId.length < 4) {
      $pairError.textContent = 'Enter a valid Game ID.';
      return;
    }

    if (!selectedColor) {
      $pairError.textContent = 'Please select a color.';
      return;
    }

    $joinBtn.disabled = true;
    socket.emit('join_game', { gameId, name, preferredColor: selectedColor });
  });

  // ── Color Selection ────────────────────────────────────────────────────────
  
  $colorBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const color = btn.dataset.color;
      if (btn.disabled || btn.classList.contains('taken')) return;
      
      // Deselect all, select this one
      $colorBtns.forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedColor = color;
    });
  });

  function updateColorPicker(takenColors) {
    const allColors = ['red', 'blue', 'green', 'yellow'];
    availableColors = allColors.filter(c => !takenColors.includes(c));
    
    $colorBtns.forEach(btn => {
      const color = btn.dataset.color;
      const isTaken = takenColors.includes(color);
      btn.disabled = isTaken;
      btn.classList.toggle('taken', isTaken);
      
      // If currently selected color becomes taken, deselect it
      if (isTaken && btn.classList.contains('selected')) {
        btn.classList.remove('selected');
        selectedColor = null;
      }
    });

    if (availableColors.length === 0) {
      $colorStatus.textContent = 'All colors taken. Game is full.';
      $joinBtn.disabled = true;
    } else {
      $colorStatus.textContent = `${availableColors.length} color${availableColors.length > 1 ? 's' : ''} available`;
      $joinBtn.disabled = false;
    }
  }

  function requestAvailableColors(gameId) {
    if (!gameId || gameId.length < 4) {
      $colorStatus.textContent = 'Enter Game ID to see available colors';
      updateColorPicker([]);
      return;
    }
    socket.emit('get_available_colors', { gameId });
  }

  socket.on('available_colors', ({ gameId, takenColors }) => {
    if (gameId.toUpperCase() === $gameIdInput.value.trim().toUpperCase()) {
      updateColorPicker(takenColors);
    }
  });

  // Check colors when game ID changes
  $gameIdInput.addEventListener('input', e => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    clearTimeout(checkColorsTimeout);
    checkColorsTimeout = setTimeout(() => {
      requestAvailableColors(e.target.value);
    }, 300);
  });

  $gameIdInput.addEventListener('keydown', e => { if (e.key === 'Enter') $joinBtn.click(); });
  $nameInput.addEventListener('keydown',   e => { if (e.key === 'Enter') $joinBtn.click(); });

  // ── QR Scanner ─────────────────────────────────────────────────────────────

  $scanBtn.addEventListener('click', () => startQrScanner());
  $qrCancel.addEventListener('click', () => stopQrScanner());

  let qrStream = null;

  async function startQrScanner() {
    if (!('BarcodeDetector' in window)) {
      $pairError.textContent = 'QR scanning not supported in this browser. Enter the Game ID manually.';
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

  $rollBtn.addEventListener('click', () => {
    if (!isMyTurn || diceRolled || !currentGameId) return;
    $rollBtn.disabled = true;
    socket.emit('roll_dice', { gameId: currentGameId, playerId: myPlayerId });
  });

  $pieceBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.piece, 10);
      if (!movablePieces.includes(idx) || !currentGameId) return;
      socket.emit('move_piece', { gameId: currentGameId, playerId: myPlayerId, pieceIndex: idx });
      movablePieces = [];
      $pieceBtns.forEach(b => b.classList.remove('movable'));
    });
  });

  // ── Sync game screen ───────────────────────────────────────────────────────

  function syncGameScreen(state) {
    if (!state || !myPlayerId) return;

    const myPlayer = state.players.find(p => p.playerId === myPlayerId);
    if (!myPlayer) return;

    const currentPlayer = state.players[state.currentTurnIndex];
    isMyTurn = currentPlayer && currentPlayer.playerId === myPlayerId;

    // Turn banner
    if (state.status === 'active') {
      if (isMyTurn) {
        $turnBanner.textContent = '🎲 Your turn!';
        $turnBanner.classList.add('my-turn');
      } else {
        $turnBanner.textContent = `${currentPlayer ? currentPlayer.name + "'s" : "..."} turn`;
        $turnBanner.classList.remove('my-turn');
      }
    } else {
      $turnBanner.textContent = 'Waiting for game…';
      $turnBanner.classList.remove('my-turn');
    }

    // Piece buttons
    $pieceBtns.forEach((btn, i) => {
      const piece   = myPlayer.pieces[i];
      const prog    = piece ? piece.progress : 0;
      const isHome  = prog === 57;
      const isMov   = movablePieces.includes(i);
      const icon    = COLOR_ICONS[myColor] || '●';

      btn.querySelector('.piece-icon').textContent     = isHome ? '🏠' : icon;
      btn.querySelector('.piece-progress').textContent = PROGRESS_LABELS(prog);

      btn.disabled = !isMov;
      btn.classList.toggle('movable',  isMov);
      btn.classList.toggle('finished', isHome);
    });

    // Roll button
    $rollBtn.disabled = !isMyTurn || diceRolled || state.status !== 'active';
    $rollBtn.textContent = isMyTurn
      ? (diceRolled ? '⬆️ Select a piece' : '🎲 Roll Dice')
      : "🎲 Waiting…";

    // Log — sync from state
    if (state.log) {
      const latest = state.log[0];
      if (latest && $ctrlLog.firstChild?.dataset?.ts !== String(latest.ts)) {
        addLog(latest.msg);
      }
    }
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
    while ($ctrlLog.children.length > 30) $ctrlLog.removeChild($ctrlLog.lastChild);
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

  function diceEmoji(v) {
    return ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'][v] || v;
  }

  function hexAlpha(hex, a) {
    const r = parseInt(hex.slice(1,3),16);
    const g = parseInt(hex.slice(3,5),16);
    const b = parseInt(hex.slice(5,7),16);
    return `rgba(${r},${g},${b},${a})`;
  }

  // ── Initial state ──────────────────────────────────────────────────────────
  setConnStatus('connecting');
  showScreen('pair');

})();
