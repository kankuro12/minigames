'use strict';

/**
 * GameManager
 * ──────────────────────────────────────────────────────────────────────────────
 * Authoritative in-memory store of all active Game objects, with:
 *   - Per-game inactivity timer (15 minutes)
 *   - Periodic SQLite snapshot on critical events
 *   - Reconnection support via playerToken
 */

const { v4: uuidv4 }        = require('uuid');
const db                    = require('./db');
const {
  COLORS,
  createInitialState,
  applyRoll,
  applyMove,
  getMovablePieces
}                           = require('./ludoLogic');

const INACTIVITY_MS         = 15 * 60 * 1000; // 15 minutes
const WARN_BEFORE_MS        = 60 * 1000;       // warn 1 minute before
const SNAPSHOT_INTERVAL_MS  = 10 * 1000;       // periodic snapshot every 10 s
const MAX_GAME_ID_ATTEMPTS  = 10;

// ── In-memory registry ────────────────────────────────────────────────────────

const games   = new Map(); // gameId → GameRecord
let _io       = null;      // socket.io server reference, injected via setIo()

/**
 * @typedef {Object} GameRecord
 * @property {string}         gameId
 * @property {Object}         state          - full authoritative Ludo state
 * @property {string|null}    hostSocketId
 * @property {NodeJS.Timeout} inactivityTimer
 * @property {NodeJS.Timeout} snapshotTimer
 * @property {boolean}        warningSent
 * @property {Map<string,string>} socketToPlayer  - socketId → playerId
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

  // Warning at 14 minutes
  const warnTimer = setTimeout(() => {
    record.warningSent = true;
    broadcastToGame(record.gameId, 'inactivity_warning', {
      gameId:      record.gameId,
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

// ── Snapshot ──────────────────────────────────────────────────────────────────

function snapshotGame(gameId) {
  const record = games.get(gameId);
  if (!record) return;
  db.saveGame({ ...record.state, hostSocketId: record.hostSocketId });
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
 * Create a new game and return { gameId, game }.
 */
function createGame(hostSocketId) {
  const gameId = generateGameId();

  const state = createInitialState(gameId, []); // players added via joinGame
  state.status = 'waiting';

  const record = {
    gameId,
    state,
    hostSocketId,
    inactivityTimer: null,
    snapshotTimer:   null,
    warningSent:     false,
    socketToPlayer:  new Map()
  };

  games.set(gameId, record);
  resetInactivityTimer(record);
  startSnapshotTimer(record);
  snapshotGame(gameId);

  return { gameId, state };
}

/**
 * Join a game as a controller/player.
 * Returns { player, state } or throws.
 */
function joinGame(gameId, socketId, name, reconnectToken) {
  let record = games.get(gameId);

  // Try to restore from DB if not in memory
  if (!record) {
    const saved = db.getGame(gameId);
    if (!saved) throw new Error('Game not found');
    if (saved.status === 'finished') throw new Error('Game already finished');

    record = {
      gameId,
      state:           saved,
      hostSocketId:    saved.hostSocketId || null,
      inactivityTimer: null,
      snapshotTimer:   null,
      warningSent:     false,
      socketToPlayer:  new Map()
    };
    games.set(gameId, record);
    startSnapshotTimer(record);
  }

  const { state } = record;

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
        return { player: existingPlayer, state, reconnected: true };
      }
    }
  }

  // ── New player ─────────────────────────────────────────────────────────────
  if (state.status === 'active') throw new Error('Game already started');
  if (state.players.length >= 4) throw new Error('Game is full');

  const usedColors = new Set(state.players.map(p => p.color));
  const color      = ['red', 'blue', 'green', 'yellow'].find(c => !usedColors.has(c));
  const slot       = state.players.length;
  const playerId   = uuidv4();
  const playerToken = uuidv4();

  const newPlayer = {
    playerId,
    name:      name || `Player ${slot + 1}`,
    color,
    slot,
    pieces:    [{ progress: 0 }, { progress: 0 }, { progress: 0 }, { progress: 0 }],
    finished:  false,
    connected: true
  };

  state.players.push(newPlayer);
  record.socketToPlayer.set(socketId, playerId);

  db.upsertPlayer({
    playerId,
    gameId,
    name:        newPlayer.name,
    color,
    slot,
    socketId,
    playerToken
  });

  resetInactivityTimer(record);
  snapshotGame(gameId);

  return { player: { ...newPlayer, playerToken }, state, reconnected: false };
}

/**
 * Attach the host (main screen) socket to an existing game.
 */
function attachHost(gameId, socketId) {
  const record = games.get(gameId);
  if (!record) return false;
  record.hostSocketId = socketId;
  db.saveGame({ ...record.state, hostSocketId: socketId });
  return true;
}

/**
 * Start the game (only when ≥2 players joined).
 */
function startGame(gameId, requestingSocketId) {
  const record = games.get(gameId);
  if (!record) throw new Error('Game not found');
  if (record.state.status !== 'waiting') throw new Error('Game already started');
  if (record.state.players.length < 2) throw new Error('Need at least 2 players');

  record.state.status        = 'active';
  record.state.currentTurnIndex = 0;
  record.state.lastActivity  = Date.now();
  resetInactivityTimer(record);
  snapshotGame(gameId);

  return record.state;
}

/**
 * Roll dice for the current player.
 */
function handleRoll(gameId, playerId) {
  const record = games.get(gameId);
  if (!record) throw new Error('Game not found');

  const { newState, movable, autoAdvanced } = applyRoll(record.state, playerId);
  record.state = newState;
  resetInactivityTimer(record);
  snapshotGame(gameId);

  return { state: newState, movable, autoAdvanced };
}

/**
 * Move a piece.
 */
function handleMove(gameId, playerId, pieceIndex) {
  const record = games.get(gameId);
  if (!record) throw new Error('Game not found');

  const { newState, captured, bonusTurn, gameOver } = applyMove(record.state, playerId, pieceIndex);
  record.state = newState;

  if (gameOver) {
    clearInterval(record.snapshotTimer);
    clearTimeout(record.inactivityTimer);
    db.setGameStatus(gameId, 'finished');
  } else {
    resetInactivityTimer(record);
  }

  snapshotGame(gameId);

  // Log move to DB
  const piece = newState.players.find(p => p.playerId === playerId)?.pieces[pieceIndex];
  if (piece) {
    db.logMove(gameId, playerId, {
      pieceIndex,
      toProgress: piece.progress,
      diceValue:  record.state.diceValue ?? newState.players[newState.currentTurnIndex - 1]?.pieces[pieceIndex]?.progress
    });
  }

  return { state: newState, captured, bonusTurn, gameOver };
}

/**
 * Handle a client heartbeat — refresh last seen.
 */
function handleHeartbeat(socketId) {
  const record = findRecordBySocket(socketId);
  if (!record) return;
  const playerId = record.socketToPlayer.get(socketId);
  if (playerId) db.touchPlayer(playerId);
  resetInactivityTimer(record);
}

/**
 * Mark a socket as disconnected.
 */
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

/**
 * Pause game due to inactivity.
 */
function pauseGame(gameId, reason) {
  const record = games.get(gameId);
  if (!record) return;
  if (record.state.status === 'finished') return;

  record.state.status = 'paused';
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
 * Get player id for a socket.
 */
function getPlayerIdForSocket(socketId) {
  for (const record of games.values()) {
    const pid = record.socketToPlayer.get(socketId);
    if (pid) return { playerId: pid, gameId: record.gameId };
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

// ── Cleanup loop (run from server startup) ────────────────────────────────────

function startCleanupJob() {
  setInterval(() => {
    const paused = db.evictStaleGames(15);
    if (paused.length > 0) {
      console.log(`[cleanup] Paused stale games: ${paused.join(', ')}`);
      for (const gid of paused) games.delete(gid);
    }
  }, 60 * 1000); // check every minute
}

module.exports = {
  setIo,
  createGame,
  joinGame,
  attachHost,
  startGame,
  handleRoll,
  handleMove,
  handleHeartbeat,
  handleDisconnect,
  pauseGame,
  getState,
  getPlayerIdForSocket,
  startCleanupJob,
  broadcastToGame // exported for server use
};
