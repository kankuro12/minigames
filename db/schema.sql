-- Ludo game state persisted to SQLite
-- Used by better-sqlite3 (synchronous API)

CREATE TABLE IF NOT EXISTS games (
  game_id       TEXT PRIMARY KEY,
  state         TEXT    NOT NULL,          -- JSON blob of full authoritative game state
  status        TEXT    NOT NULL DEFAULT 'waiting', -- waiting | active | finished | paused
  host_socket   TEXT,                      -- last known socket id of the main screen
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_activity DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS players (
  player_id    TEXT PRIMARY KEY,
  game_id      TEXT NOT NULL,
  name         TEXT NOT NULL,
  color        TEXT NOT NULL,              -- red | blue | green | yellow
  slot         INTEGER NOT NULL,           -- 0-3
  socket_id    TEXT,                       -- current socket id (nullable)
  player_token TEXT NOT NULL,             -- ephemeral reconnect token stored in phone's localStorage
  last_seen    DATETIME DEFAULT CURRENT_TIMESTAMP,
  is_active    INTEGER  NOT NULL DEFAULT 1,
  FOREIGN KEY (game_id) REFERENCES games(game_id)
);

CREATE TABLE IF NOT EXISTS moves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id    TEXT    NOT NULL,
  player_id  TEXT    NOT NULL,
  move       TEXT    NOT NULL,             -- JSON: { pieceIndex, fromProgress, toProgress, diceValue }
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (game_id) REFERENCES games(game_id)
);

CREATE INDEX IF NOT EXISTS idx_players_game   ON players(game_id);
CREATE INDEX IF NOT EXISTS idx_moves_game     ON moves(game_id);
CREATE INDEX IF NOT EXISTS idx_games_status   ON games(status);
CREATE INDEX IF NOT EXISTS idx_games_activity ON games(last_activity);
