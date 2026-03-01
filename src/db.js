'use strict';

/**
 * db.js — SQLite persistence using sql.js (WebAssembly, no native build needed).
 * Call init() once at server startup before using any other function.
 */

const initSqlJs = require('sql.js');
const fs        = require('fs');
const path      = require('path');

const DB_PATH = path.join(__dirname, '..', 'db', 'ludo.db');

// Ensure db directory exists
if (!fs.existsSync(path.dirname(DB_PATH))) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}

let _db    = null;
let _dirty = false;

// ── Init ──────────────────────────────────────────────────────────────────────

async function init() {
  const SQL  = await initSqlJs();
  const data = fs.existsSync(DB_PATH) ? fs.readFileSync(DB_PATH) : null;
  _db        = data ? new SQL.Database(data) : new SQL.Database();
  _db.run('PRAGMA journal_mode=WAL;');
  _db.run('PRAGMA foreign_keys=ON;');
  _applySchema();
  setInterval(flushIfDirty, 5000); // persist every 5 s if dirty
  console.log('[db] SQLite (sql.js) ready →', DB_PATH);
}

function _applySchema() {
  _db.run(`
    CREATE TABLE IF NOT EXISTS games (
      game_id       TEXT PRIMARY KEY,
      state         TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'waiting',
      host_socket   TEXT,
      created_at    TEXT DEFAULT (datetime('now')),
      last_activity TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS players (
      player_id    TEXT PRIMARY KEY,
      game_id      TEXT NOT NULL,
      name         TEXT NOT NULL,
      color        TEXT NOT NULL,
      slot         INTEGER NOT NULL,
      socket_id    TEXT,
      player_token TEXT NOT NULL,
      last_seen    TEXT DEFAULT (datetime('now')),
      is_active    INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS moves (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      game_id    TEXT NOT NULL,
      player_id  TEXT NOT NULL,
      move       TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_players_game ON players(game_id);
    CREATE INDEX IF NOT EXISTS idx_moves_game   ON moves(game_id);
    CREATE INDEX IF NOT EXISTS idx_games_status ON games(status);
  `);
  _markDirty();
}

// ── Flush ─────────────────────────────────────────────────────────────────────

function _markDirty() { _dirty = true; }

function flushIfDirty() {
  if (!_dirty || !_db) return;
  try {
    fs.writeFileSync(DB_PATH, Buffer.from(_db.export()));
    _dirty = false;
  } catch (err) {
    console.error('[db] flush error:', err.message);
  }
}

function flush() { _dirty = true; flushIfDirty(); }

// ── Low-level helpers ─────────────────────────────────────────────────────────

function _all(sql, params = []) {
  try {
    const results = _db.exec(sql, params);
    if (!results.length) return [];
    const { columns, values } = results[0];
    return values.map(row => {
      const obj = {};
      columns.forEach((c, i) => { obj[c] = row[i]; });
      return obj;
    });
  } catch (err) {
    console.error('[db] _all error:', err.message, '\nSQL:', sql);
    return [];
  }
}

function _get(sql, params = []) {
  const rows = _all(sql, params);
  return rows.length ? rows[0] : null;
}

function _run(sql, params = []) {
  try {
    _db.run(sql, params);
    _markDirty();
  } catch (err) {
    console.error('[db] _run error:', err.message, '\nSQL:', sql);
  }
}

// ── Games ─────────────────────────────────────────────────────────────────────

function saveGame(game) {
  const exists = _get('SELECT game_id FROM games WHERE game_id = ?', [game.gameId]);
  if (exists) {
    _run(
      `UPDATE games SET state=?, status=?, host_socket=?, last_activity=datetime('now') WHERE game_id=?`,
      [JSON.stringify(game), game.status, game.hostSocketId || null, game.gameId]
    );
  } else {
    _run(
      `INSERT INTO games (game_id, state, status, host_socket) VALUES (?,?,?,?)`,
      [game.gameId, JSON.stringify(game), game.status, game.hostSocketId || null]
    );
  }
}

function getGame(gameId) {
  const row = _get('SELECT state FROM games WHERE game_id = ?', [gameId]);
  if (!row) return null;
  try { return JSON.parse(row.state); } catch { return null; }
}

function listActiveGames() {
  return _all("SELECT game_id, status, last_activity FROM games WHERE status IN ('waiting','active')");
}

function touchGame(gameId) {
  _run("UPDATE games SET last_activity=datetime('now') WHERE game_id=?", [gameId]);
}

function setGameStatus(gameId, status) {
  _run("UPDATE games SET status=?, last_activity=datetime('now') WHERE game_id=?", [status, gameId]);
}

// ── Players ───────────────────────────────────────────────────────────────────

function upsertPlayer(player) {
  const exists = _get('SELECT player_id FROM players WHERE player_id = ?', [player.playerId]);
  if (exists) {
    _run(
      `UPDATE players SET socket_id=?, name=?, last_seen=datetime('now'), is_active=1 WHERE player_id=?`,
      [player.socketId || null, player.name, player.playerId]
    );
  } else {
    _run(
      `INSERT INTO players (player_id, game_id, name, color, slot, socket_id, player_token) VALUES (?,?,?,?,?,?,?)`,
      [player.playerId, player.gameId, player.name, player.color,
       player.slot, player.socketId || null, player.playerToken]
    );
  }
}

function getPlayerByToken(playerToken) {
  return _get('SELECT * FROM players WHERE player_token = ?', [playerToken]);
}

function getPlayersForGame(gameId) {
  return _all('SELECT * FROM players WHERE game_id = ?', [gameId]);
}

function updatePlayerSocket(playerId, socketId) {
  _run(
    "UPDATE players SET socket_id=?, last_seen=datetime('now'), is_active=1 WHERE player_id=?",
    [socketId, playerId]
  );
}

function touchPlayer(playerId) {
  _run("UPDATE players SET last_seen=datetime('now'), is_active=1 WHERE player_id=?", [playerId]);
}

function markPlayerInactive(playerId) {
  _run('UPDATE players SET is_active=0, socket_id=NULL WHERE player_id=?', [playerId]);
}

// ── Moves ─────────────────────────────────────────────────────────────────────

function logMove(gameId, playerId, moveData) {
  _run('INSERT INTO moves (game_id, player_id, move) VALUES (?,?,?)',
    [gameId, playerId, JSON.stringify(moveData)]);
}

// ── Cleanup ───────────────────────────────────────────────────────────────────

function evictStaleGames(maxAgeMinutes = 15) {
  const rows = _all(
    "SELECT game_id FROM games WHERE status IN ('waiting','active') AND last_activity < datetime('now', ?)",
    [`-${maxAgeMinutes} minutes`]
  );
  for (const { game_id } of rows) {
    _run("UPDATE games SET status='paused', last_activity=datetime('now') WHERE game_id=?", [game_id]);
  }
  if (rows.length) flush();
  return rows.map(r => r.game_id);
}

module.exports = {
  init, flush,
  saveGame, getGame, listActiveGames, touchGame, setGameStatus,
  upsertPlayer, getPlayerByToken, getPlayersForGame, updatePlayerSocket,
  touchPlayer, markPlayerInactive,
  logMove,
  evictStaleGames
};
