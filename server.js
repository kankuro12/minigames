'use strict';

const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const path       = require('path');
const QRCode     = require('qrcode');
const db         = require('./src/db');
const gm         = require('./src/gameManager');

const PORT = process.env.PORT || 3000;

// ── Express ───────────────────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── REST API ──────────────────────────────────────────────────────────────────

/**
 * POST /api/game
 * Body: (none)
 * Creates a new game and returns { gameId, qrUrl, qrDataUrl }
 */
app.post('/api/game', async (req, res) => {
  try {
    const { gameId } = gm.createGame(null); // host socket attached later via WS

    const host       = req.headers.host || `localhost:${PORT}`;
    const protocol   = req.headers['x-forwarded-proto'] || 'http';
    const controllerUrl = `${protocol}://${host}/controller.html?gameId=${gameId}`;

    const qrDataUrl = await QRCode.toDataURL(controllerUrl, {
      width: 240, margin: 1, color: { dark: '#2d2d2d', light: '#ffffff' }
    });

    res.json({ gameId, controllerUrl, qrDataUrl });
  } catch (err) {
    console.error('[POST /api/game]', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/game/:id
 * Returns the current public game state (sanitised).
 */
app.get('/api/game/:id', (req, res) => {
  const state = gm.getState(req.params.id);
  if (!state) return res.status(404).json({ error: 'Game not found' });
  res.json(publicState(state));
});

/**
 * GET /api/game/:id/qr
 * Returns a QR code PNG for the controller join URL.
 */
app.get('/api/game/:id/qr', async (req, res) => {
  const host           = req.headers.host || `localhost:${PORT}`;
  const protocol       = req.headers['x-forwarded-proto'] || 'http';
  const controllerUrl  = `${protocol}://${host}/controller.html?gameId=${req.params.id}`;
  try {
    const png = await QRCode.toBuffer(controllerUrl, { width: 300, margin: 2 });
    res.setHeader('Content-Type', 'image/png');
    res.send(png);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Socket.IO ─────────────────────────────────────────────────────────────────
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

gm.setIo(io);

io.on('connection', socket => {
  console.log(`[socket] connected  ${socket.id}`);

  // ── Host (main screen) events ──────────────────────────────────────────────

  /**
   * host_attach { gameId }
   * The main screen re-attaches its socket to an existing game (e.g. page reload).
   */
  socket.on('host_attach', ({ gameId }) => {
    if (!gameId) return;
    const ok = gm.attachHost(gameId, socket.id);
    if (ok) {
      socket.join(gameId);
      const state = gm.getState(gameId);
      socket.emit('state_update', { gameId, state: publicState(state) });
    } else {
      socket.emit('error', { message: 'Game not found' });
    }
  });

  /**
   * start_game { gameId }
   * Host starts the game when enough players have joined.
   */
  socket.on('start_game', ({ gameId }) => {
    try {
      const newState = gm.startGame(gameId, socket.id);
      io.to(gameId).emit('game_started', { gameId, state: publicState(newState) });
      io.to(gameId).emit('state_update',  { gameId, state: publicState(newState) });
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  // ── Controller (phone) events ──────────────────────────────────────────────

  /**
   * join_game { gameId, name, reconnectToken? }
   * A phone joins or reconnects to a game.
   */
  socket.on('join_game', ({ gameId, name, reconnectToken }) => {
    try {
      const { player, state, reconnected } = gm.joinGame(gameId, socket.id, name, reconnectToken);
      socket.join(gameId);

      // Tell the joining controller its assignment
      socket.emit('joined', {
        gameId,
        player:  { playerId: player.playerId, name: player.name, color: player.color, slot: player.slot, playerToken: player.playerToken },
        state:   publicState(state),
        reconnected
      });

      // Broadcast updated state to entire room (main screen + all controllers)
      io.to(gameId).emit('state_update', { gameId, state: publicState(state) });

      console.log(`[join] ${name || 'Player'} joined game ${gameId} as ${player.color}`);
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  /**
   * roll_dice { gameId, playerId }
   */
  socket.on('roll_dice', ({ gameId, playerId }) => {
    try {
      const { state, movable, autoAdvanced } = gm.handleRoll(gameId, playerId);
      io.to(gameId).emit('dice_rolled', {
        gameId,
        playerId,
        diceValue:   state.diceValue,
        movable,
        autoAdvanced,
        state: publicState(state)
      });
      io.to(gameId).emit('state_update', { gameId, state: publicState(state) });
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  /**
   * move_piece { gameId, playerId, pieceIndex }
   */
  socket.on('move_piece', ({ gameId, playerId, pieceIndex }) => {
    try {
      const { state, captured, bonusTurn, gameOver } = gm.handleMove(gameId, playerId, pieceIndex);
      io.to(gameId).emit('piece_moved', {
        gameId,
        playerId,
        pieceIndex,
        captured,
        bonusTurn,
        gameOver,
        state: publicState(state)
      });
      io.to(gameId).emit('state_update', { gameId, state: publicState(state) });

      if (gameOver) {
        io.to(gameId).emit('game_over', {
          gameId,
          winners: state.winners,
          state:   publicState(state)
        });
      }
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  /**
   * request_state { gameId }
   * Any client can request the latest state (e.g. after reconnect).
   */
  socket.on('request_state', ({ gameId }) => {
    const state = gm.getState(gameId);
    if (state) {
      socket.emit('state_update', { gameId, state: publicState(state) });
    } else {
      socket.emit('error', { message: 'Game not found' });
    }
  });

  /**
   * heartbeat { gameId }
   * Phone sends every 30 s to prove it's still alive.
   */
  socket.on('heartbeat', ({ gameId }) => {
    gm.handleHeartbeat(socket.id);
    socket.emit('heartbeat_ack', { ts: Date.now() });
  });

  // ── Chat ───────────────────────────────────────────────────────────────────

  socket.on('chat_message', ({ gameId, playerId, text }) => {
    if (!gameId || !text) return;
    io.to(gameId).emit('chat_message', { playerId, text: String(text).slice(0, 200), ts: Date.now() });
  });

  // ── Disconnect ─────────────────────────────────────────────────────────────

  socket.on('disconnect', () => {
    console.log(`[socket] disconnected ${socket.id}`);
    gm.handleDisconnect(socket.id);
  });
});

// ── Sanitise state before sending to clients ──────────────────────────────────
function publicState(state) {
  if (!state) return null;
  // Return everything — clients need full state for rendering.
  // In production you could strip server-internal fields here.
  return state;
}

// ── Start ─────────────────────────────────────────────────────────────────────
(async () => {
  await db.init();      // initialise sql.js (async WebAssembly load)

  server.listen(PORT, '0.0.0.0', () => {
    gm.startCleanupJob();
    console.log(`\n🎲  Ludo Game Server running`);
    console.log(`   Main screen   →  http://localhost:${PORT}`);
    console.log(`   Controller    →  http://localhost:${PORT}/controller.html`);
    console.log(`   Local network →  http://<your-ip>:${PORT}\n`);
  });
})();
