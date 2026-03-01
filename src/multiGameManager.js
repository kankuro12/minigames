'use strict';

/**
 * MultiGameManager
 * ──────────────────────────────────────────────────────────────────────────────
 * Authoritative in-memory store of all active Game objects with support for
 * multiple game types via the GameRegistry plugin system.
 * 
 * Features:
 *   - Multi-game support via dynamic logic loading
 *   - Per-game inactivity timer (15 minutes)
 *   - Periodic SQLite snapshot on critical events
 *   - Reconnection support via playerToken
 */

const { v4: uuidv4 }   = require('uuid');
const db               = require('./db');
const gameRegistry     = require('./gameRegistry');

const INACTIVITY_MS        = 15 * 60 * 1000; // 15 minutes
const WARN_BEFORE_MS       = 60 * 1000;       // warn 1 minute before
const SNAPSHOT_INTERVAL_MS = 10 * 1000;       // periodic snapshot every 10 s
const MAX_GAME_ID_ATTEMPTS = 10;

// ── In-memory registry ────────────────────────────────────────────────────────

const games = new Map(); // gameId → GameRecord
const gameTickIntervals = new Map(); // gameId → NodeJS.Timeout (for real-time games)
let _io = null;          // socket.io server reference

/**
 * @typedef {Object} GameRecord
 * @property {string}         gameId
 * @property {string}         gameType        - Game type identifier
 * @property {Object}         state           - Full authoritative game state
 * @property {string|null}    hostSocketId
 * @property {NodeJS.Timeout} inactivityTimer
 * @property {NodeJS.Timeout} snapshotTimer
 * @property {boolean}        warningSent
 * @property {Map<string,string>} socketToPlayer - socketId → playerId
 */

// ── Init ──────────────────────────────────────────────────────────────────────

function setIo(ioServer) {
  _io = ioServer;
}

// ── GameId generator ──────────────────────────────────────────────────────────

function generateGameId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < MAX_GAME_ID_ATTEMPTS; attempt++) {
    let id = '';
    for (let i = 0; i < 6; i++) id += chars[Math.floor(Math.random() * chars.length)];
    if (!games.has(id) && !db.getGame(id)) return id;
  }
  return uuidv4().slice(0, 8).toUpperCase();
}

// ── Timer management ──────────────────────────────────────────────────────────

function resetInactivityTimer(record) {
  clearTimeout(record.inactivityTimer);
  record.warningSent = false;

  const warnTimer = setTimeout(() => {
    record.warningSent = true;
    broadcastToGame(record.gameId, 'inactivity_warning', {
      gameId: record.gameId,
      secondsLeft: WARN_BEFORE_MS / 1000
    });
  }, INACTIVITY_MS - WARN_BEFORE_MS);

  record.inactivityTimer = setTimeout(() => {
    clearTimeout(warnTimer);
    pauseGame(record.gameId, 'inactivity_timeout');
  }, INACTIVITY_MS);
}

function startSnapshotTimer(record) {
  clearInterval(record.snapshotTimer);
  record.snapshotTimer = setInterval(() => {
    if (games.has(record.gameId)) snapshotGame(record.gameId);
  }, SNAPSHOT_INTERVAL_MS);
}

// ── Game Tick Management (for real-time games) ───────────────────────────────

/**
 * Start the tick interval for a real-time game.
 * @param {string} gameId - Game ID
 */
function startGameTick(gameId) {
  const record = games.get(gameId);
  if (!record) return;

  const gamePlugin = gameRegistry.getGame(record.gameType);
  if (!gamePlugin) return;

  const logic = gamePlugin.logic;
  
  // Check if this game needs ticking
  if (typeof logic.needsTicking !== 'function' || !logic.needsTicking()) {
    return;
  }

  // Stop any existing tick
  stopGameTick(gameId);

  const tickInterval = typeof logic.getTickInterval === 'function' 
    ? logic.getTickInterval() 
    : 150; // default 150ms

  const interval = setInterval(() => {
    if (!games.has(gameId)) {
      stopGameTick(gameId);
      return;
    }

    const rec = games.get(gameId);
    if (rec.state.status !== 'active') {
      stopGameTick(gameId);
      return;
    }

    try {
      const { newState, broadcast } = logic.handleAction(rec.state, { type: 'tick' });
      rec.state = newState;

      // Broadcast state to all clients
      if (broadcast) {
        broadcastToGame(gameId, broadcast.type || 'gameState', broadcast.state || newState);
      }

      // Check if game ended
      if (newState.status === 'finished') {
        stopGameTick(gameId);
        clearInterval(rec.snapshotTimer);
        clearTimeout(rec.inactivityTimer);
        db.setGameStatus(gameId, 'finished');
        snapshotGame(gameId);
      }
    } catch (err) {
      console.error(`[GameTick] Error in tick for ${gameId}:`, err.message);
    }
  }, tickInterval);

  gameTickIntervals.set(gameId, interval);
}

/**
 * Stop the tick interval for a game.
 * @param {string} gameId - Game ID
 */
function stopGameTick(gameId) {
  if (gameTickIntervals.has(gameId)) {
    clearInterval(gameTickIntervals.get(gameId));
    gameTickIntervals.delete(gameId);
  }
}

// ── Snapshot ──────────────────────────────────────────────────────────────────

function snapshotGame(gameId) {
  const record = games.get(gameId);
  if (!record) return;
  db.saveGame({ 
    ...record.state, 
    gameType: record.gameType,
    hostSocketId: record.hostSocketId 
  });
}

// ── Broadcast helpers ─────────────────────────────────────────────────────────

function broadcastToGame(gameId, event, data) {
  if (_io) _io.to(gameId).emit(event, data);
}

function emitToSocket(socketId, event, data) {
  if (_io && socketId) _io.to(socketId).emit(event, data);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Create a new game instance.
 * @param {string} gameType - Type of game (must be registered)
 * @param {string|null} hostSocketId - Host socket ID
 * @param {Object} options - Game configuration options
 * @returns {{ gameId: string, state: Object, gameType: string }}
 */
function createGame(gameType, hostSocketId, options = {}) {
  // Validate game type
  const gamePlugin = gameRegistry.getGame(gameType);
  if (!gamePlugin) {
    throw new Error(`Unknown game type: ${gameType}`);
  }

  const gameId = generateGameId();
  const logic = gamePlugin.logic;
  const manifest = gamePlugin.manifest;

  // Create initial state using the game's logic
  const state = logic.createInitialState(gameId, options);
  state.gameType = gameType;
  state.status = 'waiting';

  const record = {
    gameId,
    gameType,
    state,
    hostSocketId,
    inactivityTimer: null,
    snapshotTimer: null,
    warningSent: false,
    socketToPlayer: new Map(),
    manifest
  };

  games.set(gameId, record);
  resetInactivityTimer(record);
  startSnapshotTimer(record);
  snapshotGame(gameId);

  return { gameId, state, gameType };
}

/**
 * Join a game as a controller/player.
 * @param {string} gameId - Game ID
 * @param {string} socketId - Socket ID
 * @param {string} name - Player name
 * @param {string|null} reconnectToken - Reconnection token
 * @param {string|null} preferredColor - Preferred color (optional)
 * @returns {{ player: Object, state: Object, reconnected: boolean, gameType: string }}
 */
function joinGame(gameId, socketId, name, reconnectToken, preferredColor = null) {
  let record = games.get(gameId);

  // Try to restore from DB if not in memory
  if (!record) {
    const saved = db.getGame(gameId);
    if (!saved) throw new Error('Game not found');
    if (saved.status === 'finished') throw new Error('Game already finished');

    const gameType = saved.gameType || 'ludo'; // Default fallback
    const gamePlugin = gameRegistry.getGame(gameType);
    if (!gamePlugin) throw new Error(`Game type not available: ${gameType}`);

    record = {
      gameId,
      gameType,
      state: saved,
      hostSocketId: saved.hostSocketId || null,
      inactivityTimer: null,
      snapshotTimer: null,
      warningSent: false,
      socketToPlayer: new Map(),
      manifest: gamePlugin.manifest
    };
    games.set(gameId, record);
    startSnapshotTimer(record);
  }

  const { state, gameType, manifest } = record;
  const gamePlugin = gameRegistry.getGame(gameType);
  const logic = gamePlugin.logic;

  if (state.status === 'finished') throw new Error('Game already finished');

  // ── Reconnection path ──────────────────────────────────────────────────────
  if (reconnectToken) {
    const dbPlayer = db.getPlayerByToken(reconnectToken);
    if (dbPlayer && dbPlayer.game_id === gameId) {
      const existingPlayer = state.players.find(p => p.playerId === dbPlayer.player_id);
      if (existingPlayer) {
        existingPlayer.connected = true;
        record.socketToPlayer.set(socketId, existingPlayer.playerId);
        db.updatePlayerSocket(existingPlayer.playerId, socketId);
        resetInactivityTimer(record);
        snapshotGame(gameId);
        return { player: existingPlayer, state, reconnected: true, gameType };
      }
    }
  }

  // ── New player ─────────────────────────────────────────────────────────────
  if (state.status === 'active') throw new Error('Game already started');
  
  const slots = logic.getPlayerSlots(manifest);
  if (state.players.length >= slots.maxPlayers) throw new Error('Game is full');

  const usedColors = new Set(state.players.map(p => p.color));
  
  // Use preferred color if available, otherwise pick first available
  let color;
  if (preferredColor && slots.colors.includes(preferredColor) && !usedColors.has(preferredColor)) {
    color = preferredColor;
  } else {
    color = slots.colors.find(c => !usedColors.has(c));
  }
  
  if (!color) throw new Error('No colors available');
  
  const slot = state.players.length;
  const playerId = uuidv4();
  const playerToken = uuidv4();

  // Create player state using the game's logic
  const newPlayer = logic.createPlayerState 
    ? logic.createPlayerState(color, slot, name, playerId)
    : {
        playerId,
        name: name || `Player ${slot + 1}`,
        color,
        slot,
        connected: true
      };

  newPlayer.playerId = playerId;
  newPlayer.connected = true;

  state.players.push(newPlayer);
  record.socketToPlayer.set(socketId, playerId);

  db.upsertPlayer({
    playerId,
    gameId,
    name: newPlayer.name,
    color,
    slot,
    socketId,
    playerToken
  });

  resetInactivityTimer(record);
  snapshotGame(gameId);

  return { player: { ...newPlayer, playerToken }, state, reconnected: false, gameType };
}

/**
 * Attach the host (main screen) socket to an existing game.
 */
function attachHost(gameId, socketId) {
  const record = games.get(gameId);
  if (!record) return null;
  record.hostSocketId = socketId;
  db.saveGame({ ...record.state, gameType: record.gameType, hostSocketId: socketId });
  return { gameType: record.gameType, state: record.state };
}

/**
 * Start the game.
 */
function startGame(gameId, requestingSocketId) {
  const record = games.get(gameId);
  if (!record) throw new Error('Game not found');
  if (record.state.status !== 'waiting') throw new Error('Game already started');
  
  const manifest = record.manifest;
  if (record.state.players.length < manifest.minPlayers) {
    throw new Error(`Need at least ${manifest.minPlayers} players`);
  }

  record.state.status = 'active';
  record.state.currentTurnIndex = 0;
  record.state.lastActivity = Date.now();
  resetInactivityTimer(record);
  snapshotGame(gameId);

  return record.state;
}

/**
 * Handle a game action using the game's logic module.
 * @param {string} gameId - Game ID
 * @param {Object} action - Action object { type, playerId, ...payload }
 * @returns {{ state: Object, response: Object, broadcast: Object }}
 */
function handleAction(gameId, action) {
  const record = games.get(gameId);
  if (!record) throw new Error('Game not found');

  const gamePlugin = gameRegistry.getGame(record.gameType);
  if (!gamePlugin) throw new Error(`Game type not available: ${record.gameType}`);

  const logic = gamePlugin.logic;
  const previousStatus = record.state.status;

  // Optional: validate action before processing
  if (logic.validateAction) {
    const validation = logic.validateAction(record.state, action);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid action');
    }
  }

  // Process the action
  const { newState, response, broadcast } = logic.handleAction(record.state, action);
  
  record.state = newState;
  resetInactivityTimer(record);
  snapshotGame(gameId);

  // If game just became active, start ticking for real-time games
  if (previousStatus !== 'active' && newState.status === 'active') {
    startGameTick(gameId);
  }

  // Check for game over
  const gameOver = newState.status === 'finished';
  if (gameOver) {
    stopGameTick(gameId);
    clearInterval(record.snapshotTimer);
    clearTimeout(record.inactivityTimer);
    db.setGameStatus(gameId, 'finished');
  }

  return { state: newState, response, broadcast, gameOver };
}

// ── Legacy Ludo-specific handlers (for backwards compatibility) ───────────────

function handleRoll(gameId, playerId) {
  return handleAction(gameId, { type: 'roll', playerId });
}

function handleMove(gameId, playerId, pieceIndex) {
  return handleAction(gameId, { type: 'move', playerId, pieceIndex });
}

// ── Player connection management ──────────────────────────────────────────────

function handleHeartbeat(socketId) {
  const record = findRecordBySocket(socketId);
  if (!record) return;
  const playerId = record.socketToPlayer.get(socketId);
  if (playerId) db.touchPlayer(playerId);
  resetInactivityTimer(record);
}

function handleDisconnect(socketId) {
  for (const [gameId, record] of games.entries()) {
    if (record.hostSocketId === socketId) {
      record.hostSocketId = null;
    }
    const playerId = record.socketToPlayer.get(socketId);
    if (playerId) {
      record.socketToPlayer.delete(socketId);
      const player = record.state.players.find(p => p.playerId === playerId);
      if (player) {
        player.connected = false;
        db.markPlayerInactive(playerId);
        broadcastToGame(gameId, 'player_disconnected', { playerId, color: player.color });
        snapshotGame(gameId);
      }
    }
  }
}

function pauseGame(gameId, reason) {
  const record = games.get(gameId);
  if (!record) return;
  if (record.state.status === 'finished') return;

  record.state.status = 'paused';
  stopGameTick(gameId);
  clearInterval(record.snapshotTimer);
  db.setGameStatus(gameId, 'paused');
  snapshotGame(gameId);

  broadcastToGame(gameId, 'game_paused', { gameId, reason });
  games.delete(gameId);
}

/**
 * Get state for a game.
 */
function getState(gameId) {
  const record = games.get(gameId);
  if (record) return record.state;
  return db.getGame(gameId);
}

/**
 * Get game info including type.
 */
function getGameInfo(gameId) {
  const record = games.get(gameId);
  if (record) {
    return {
      gameId: record.gameId,
      gameType: record.gameType,
      state: record.state,
      manifest: record.manifest
    };
  }
  const saved = db.getGame(gameId);
  if (saved) {
    const gameType = saved.gameType || 'ludo';
    const gamePlugin = gameRegistry.getGame(gameType);
    return {
      gameId,
      gameType,
      state: saved,
      manifest: gamePlugin ? gamePlugin.manifest : null
    };
  }
  return null;
}

function getPlayerIdForSocket(socketId) {
  for (const record of games.values()) {
    const pid = record.socketToPlayer.get(socketId);
    if (pid) return { playerId: pid, gameId: record.gameId, gameType: record.gameType };
  }
  return null;
}

// ── Internal ──────────────────────────────────────────────────────────────────

function findRecordBySocket(socketId) {
  for (const record of games.values()) {
    if (record.hostSocketId === socketId || record.socketToPlayer.has(socketId)) return record;
  }
  return null;
}

// ── Cleanup loop ──────────────────────────────────────────────────────────────

function startCleanupJob() {
  setInterval(() => {
    const paused = db.evictStaleGames(15);
    if (paused.length > 0) {
      console.log(`[cleanup] Paused stale games: ${paused.join(', ')}`);
      for (const gid of paused) games.delete(gid);
    }
  }, 60 * 1000);
}

/**
 * Get available colors for a game.
 * @param {string} gameId - Game ID
 * @returns {{ gameId: string, takenColors: string[], availableColors: string[] }|null}
 */
function getAvailableColors(gameId) {
  let record = games.get(gameId);

  // Try to restore from DB if not in memory
  if (!record) {
    const saved = db.getGame(gameId);
    if (!saved) return null;
    if (saved.status === 'finished') return null;

    const gameType = saved.gameType || 'ludo';
    const gamePlugin = gameRegistry.getGame(gameType);
    if (!gamePlugin) return null;

    // Don't restore full record, just get colors info
    const slots = gamePlugin.logic.getPlayerSlots(gamePlugin.manifest);
    const takenColors = saved.players ? saved.players.map(p => p.color) : [];
    const availableColors = slots.colors.filter(c => !takenColors.includes(c));
    return { gameId, takenColors, availableColors };
  }

  const { state, gameType, manifest } = record;
  const gamePlugin = gameRegistry.getGame(gameType);
  const slots = gamePlugin.logic.getPlayerSlots(manifest);
  const takenColors = state.players.map(p => p.color);
  const availableColors = slots.colors.filter(c => !takenColors.includes(c));

  return { gameId, takenColors, availableColors };
}

// ── Module exports ────────────────────────────────────────────────────────────

module.exports = {
  setIo,
  createGame,
  joinGame,
  attachHost,
  startGame,
  handleAction,
  handleRoll,      // Legacy
  handleMove,      // Legacy
  handleHeartbeat,
  handleDisconnect,
  pauseGame,
  getState,
  getGameInfo,
  getPlayerIdForSocket,
  startCleanupJob,
  broadcastToGame,
  getAvailableColors
};
