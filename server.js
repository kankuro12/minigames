'use strict';

/**
 * MiniGames Server
 * ──────────────────────────────────────────────────────────────────────────────
 * Multi-game platform server with plugin architecture.
 * Games are auto-discovered from the games/ folder.
 * 
 * API Endpoints:
 * ──────────────────────────────────────────────────────────────────────────────
 * GET  /api/games                    - List available game types
 * POST /api/games/:gameType          - Create new game instance
 * GET  /api/games/:gameType/info     - Get game type information
 * GET  /api/game/:id                 - Get game state
 * GET  /api/game/:id/qr              - Get QR code for controller URL
 * POST /api/game/:id/action          - Perform game action (generic)
 */

const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const path       = require('path');
const QRCode     = require('qrcode');
const db         = require('./src/db');
const gm         = require('./src/multiGameManager');
const registry   = require('./src/gameRegistry');

const PORT = process.env.PORT || 3000;

// ── Express ───────────────────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

app.use(express.json());

// ── Static file routes ────────────────────────────────────────────────────────

// Serve game-specific public assets from games/<gameType>/public/
// This handles CSS, JS, and other assets for each game
app.use('/games/:gameType/public', (req, res, next) => {
  const gameType = req.params.gameType;
  const game = registry.getGame(gameType);
  
  if (!game || !game.publicPath) {
    return next();
  }
  
  express.static(game.publicPath)(req, res, next);
});

// Serve game-specific board.html
app.get('/games/:gameType/board', (req, res) => {
  const gameType = req.params.gameType;
  const game = registry.getGame(gameType);
  
  if (!game || !game.publicPath) {
    return res.status(404).send('Game not found');
  }
  
  const boardPath = path.join(game.publicPath, 'board.html');
  if (require('fs').existsSync(boardPath)) {
    res.sendFile(boardPath);
  } else {
    // Fallback to generic board if game doesn't have custom one
    res.sendFile(path.join(__dirname, 'public', 'board.html'));
  }
});

// Serve game-specific controller.html
app.get('/games/:gameType/controller', (req, res) => {
  const gameType = req.params.gameType;
  const game = registry.getGame(gameType);
  
  if (!game || !game.publicPath) {
    return res.status(404).send('Game not found');
  }
  
  const controllerPath = path.join(game.publicPath, 'controller.html');
  if (require('fs').existsSync(controllerPath)) {
    res.sendFile(controllerPath);
  } else {
    // Fallback to generic controller if game doesn't have custom one
    res.sendFile(path.join(__dirname, 'public', 'controller.html'));
  }
});

// Serve main public folder (lobby, shared assets)
app.use(express.static(path.join(__dirname, 'public')));

// ── REST API ──────────────────────────────────────────────────────────────────

/**
 * GET /api/games
 * Returns list of all available game types with metadata.
 */
app.get('/api/games', (req, res) => {
  try {
    const catalog = registry.getPublicCatalog();
    res.json({ games: catalog });
  } catch (err) {
    console.error('[GET /api/games]', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/games/:gameType/info
 * Returns detailed info about a specific game type.
 */
app.get('/api/games/:gameType/info', (req, res) => {
  try {
    const gameType = req.params.gameType;
    const manifest = registry.getManifest(gameType);
    
    if (!manifest) {
      return res.status(404).json({ error: 'Game type not found' });
    }
    
    res.json({
      gameType,
      ...manifest,
      endpoints: {
        createGame: `POST /api/games/${gameType}`,
        board: `/games/${gameType}/board`,
        controller: `/games/${gameType}/controller`
      }
    });
  } catch (err) {
    console.error('[GET /api/games/:gameType/info]', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/games/:gameType
 * Creates a new game instance of the specified type.
 * Body: { options?: Object }
 * Returns: { gameId, gameType, controllerUrl, boardUrl, qrDataUrl }
 */
app.post('/api/games/:gameType', async (req, res) => {
  try {
    const gameType = req.params.gameType;
    const options = req.body.options || {};
    
    if (!registry.hasGame(gameType)) {
      return res.status(404).json({ error: `Unknown game type: ${gameType}` });
    }

    const { gameId } = gm.createGame(gameType, null, options);

    const host = req.headers.host || `localhost:${PORT}`;
    const protocol = req.headers['x-forwarded-proto'] || 'http';
    
    // Controller and board URLs point directly to game-specific HTML files
    const controllerUrl = `${protocol}://${host}/games/${gameType}/controller?gameId=${gameId}`;
    const boardUrl = `${protocol}://${host}/games/${gameType}/board?gameId=${gameId}`;

    const qrDataUrl = await QRCode.toDataURL(controllerUrl, {
      width: 240, margin: 1, color: { dark: '#2d2d2d', light: '#ffffff' }
    });

    res.json({ 
      gameId, 
      gameType,
      controllerUrl, 
      boardUrl,
      qrDataUrl 
    });
  } catch (err) {
    console.error('[POST /api/games/:gameType]', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/game (Legacy - defaults to ludo)
 * Creates a new Ludo game for backwards compatibility.
 */
app.post('/api/game', async (req, res) => {
  try {
    const gameType = req.body.gameType || 'ludo';
    const options = req.body.options || {};
    
    if (!registry.hasGame(gameType)) {
      return res.status(404).json({ error: `Unknown game type: ${gameType}` });
    }

    const { gameId } = gm.createGame(gameType, null, options);

    const host = req.headers.host || `localhost:${PORT}`;
    const protocol = req.headers['x-forwarded-proto'] || 'http';
    const controllerUrl = `${protocol}://${host}/games/${gameType}/controller?gameId=${gameId}`;
    const boardUrl = `${protocol}://${host}/games/${gameType}/board?gameId=${gameId}`;

    const qrDataUrl = await QRCode.toDataURL(controllerUrl, {
      width: 240, margin: 1, color: { dark: '#2d2d2d', light: '#ffffff' }
    });

    res.json({ gameId, gameType, controllerUrl, boardUrl, qrDataUrl });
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
  const info = gm.getGameInfo(req.params.id);
  if (!info) return res.status(404).json({ error: 'Game not found' });
  
  res.json({
    gameId: info.gameId,
    gameType: info.gameType,
    state: publicState(info.state),
    manifest: info.manifest ? {
      name: info.manifest.name,
      minPlayers: info.manifest.minPlayers,
      maxPlayers: info.manifest.maxPlayers
    } : null
  });
});

/**
 * GET /api/game/:id/qr
 * Returns a QR code PNG for the controller join URL.
 */
app.get('/api/game/:id/qr', async (req, res) => {
  const info = gm.getGameInfo(req.params.id);
  if (!info) return res.status(404).json({ error: 'Game not found' });

  const host = req.headers.host || `localhost:${PORT}`;
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const controllerUrl = `${protocol}://${host}/games/${info.gameType}/controller?gameId=${req.params.id}`;
  
  try {
    const png = await QRCode.toBuffer(controllerUrl, { width: 300, margin: 2 });
    res.setHeader('Content-Type', 'image/png');
    res.send(png);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/game/:id/action
 * Generic action endpoint for any game type.
 * Body: { type: string, playerId: string, ...payload }
 */
app.post('/api/game/:id/action', (req, res) => {
  try {
    const { state, response, broadcast, gameOver } = gm.handleAction(req.params.id, req.body);
    res.json({ success: true, response, gameOver });
  } catch (err) {
    res.status(400).json({ error: err.message });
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
   * The main screen attaches its socket to an existing game.
   */
  socket.on('host_attach', ({ gameId }) => {
    if (!gameId) return;
    
    const result = gm.attachHost(gameId, socket.id);
    if (result) {
      socket.join(gameId);
      socket.emit('state_update', { 
        gameId, 
        gameType: result.gameType,
        state: publicState(result.state) 
      });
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
      const info = gm.getGameInfo(gameId);
      
      io.to(gameId).emit('game_started', { 
        gameId, 
        gameType: info.gameType,
        state: publicState(newState) 
      });
      io.to(gameId).emit('state_update', { 
        gameId, 
        gameType: info.gameType,
        state: publicState(newState) 
      });
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  // ── Controller (phone) events ──────────────────────────────────────────────

  /**
   * get_available_colors { gameId }
   * Get available colors for a game before joining.
   */
  socket.on('get_available_colors', ({ gameId }) => {
    try {
      const result = gm.getAvailableColors(gameId);
      if (result) {
        socket.emit('available_colors', { gameId, takenColors: result.takenColors });
      } else {
        socket.emit('available_colors', { gameId, takenColors: [] });
      }
    } catch (err) {
      socket.emit('available_colors', { gameId, takenColors: [] });
    }
  });

  /**
   * join_game { gameId, name, reconnectToken?, preferredColor? }
   * A phone joins or reconnects to a game.
   */
  socket.on('join_game', ({ gameId, name, reconnectToken, preferredColor }) => {
    try {
      const { player, state, reconnected, gameType } = gm.joinGame(gameId, socket.id, name, reconnectToken, preferredColor);
      socket.join(gameId);

      socket.emit('joined', {
        gameId,
        gameType,
        player: { 
          playerId: player.playerId, 
          name: player.name, 
          color: player.color, 
          slot: player.slot, 
          playerToken: player.playerToken 
        },
        state: publicState(state),
        reconnected
      });

      io.to(gameId).emit('state_update', { gameId, gameType, state: publicState(state) });

      console.log(`[join] ${name || 'Player'} joined game ${gameId} (${gameType}) as ${player.color}`);
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  /**
   * game_action { gameId, playerId, type, ...payload }
   * Generic action handler for any game type.
   */
  socket.on('game_action', ({ gameId, playerId, type, ...payload }) => {
    try {
      const action = { type, playerId, ...payload };
      const { state, response, broadcast, gameOver } = gm.handleAction(gameId, action);
      const info = gm.getGameInfo(gameId);

      // Send response to acting player
      socket.emit('action_response', { gameId, ...response });

      // Broadcast to all players
      if (broadcast) {
        io.to(gameId).emit(broadcast.type || 'action_broadcast', {
          gameId,
          gameType: info.gameType,
          ...broadcast,
          state: publicState(state)
        });
      }

      // Always send state update
      io.to(gameId).emit('state_update', { 
        gameId, 
        gameType: info.gameType,
        state: publicState(state) 
      });

      if (gameOver) {
        io.to(gameId).emit('game_over', {
          gameId,
          gameType: info.gameType,
          winners: state.winners,
          state: publicState(state)
        });
      }
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  // ── Legacy Ludo-specific events (for backwards compatibility) ──────────────

  /**
   * roll_dice { gameId, playerId }
   */
  socket.on('roll_dice', ({ gameId, playerId }) => {
    try {
      const { state, response, broadcast, gameOver } = gm.handleAction(gameId, { 
        type: 'roll', 
        playerId 
      });
      const info = gm.getGameInfo(gameId);

      io.to(gameId).emit('dice_rolled', {
        gameId,
        playerId,
        diceValue: state.diceValue,
        movable: response.movable,
        autoAdvanced: response.autoAdvanced,
        state: publicState(state)
      });
      io.to(gameId).emit('state_update', { 
        gameId, 
        gameType: info.gameType,
        state: publicState(state) 
      });
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  /**
   * move_piece { gameId, playerId, pieceIndex }
   */
  socket.on('move_piece', ({ gameId, playerId, pieceIndex }) => {
    try {
      const { state, response, broadcast, gameOver } = gm.handleAction(gameId, { 
        type: 'move', 
        playerId, 
        pieceIndex 
      });
      const info = gm.getGameInfo(gameId);

      io.to(gameId).emit('piece_moved', {
        gameId,
        playerId,
        pieceIndex,
        captured: response.captured,
        bonusTurn: response.bonusTurn,
        gameOver,
        state: publicState(state)
      });
      io.to(gameId).emit('state_update', { 
        gameId, 
        gameType: info.gameType,
        state: publicState(state) 
      });

      if (gameOver) {
        io.to(gameId).emit('game_over', {
          gameId,
          gameType: info.gameType,
          winners: state.winners,
          state: publicState(state)
        });
      }
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  /**
   * request_state { gameId }
   */
  socket.on('request_state', ({ gameId }) => {
    const info = gm.getGameInfo(gameId);
    if (info) {
      socket.emit('state_update', { 
        gameId, 
        gameType: info.gameType,
        state: publicState(info.state) 
      });
    } else {
      socket.emit('error', { message: 'Game not found' });
    }
  });

  /**
   * heartbeat { gameId }
   */
  socket.on('heartbeat', ({ gameId }) => {
    gm.handleHeartbeat(socket.id);
    socket.emit('heartbeat_ack', { ts: Date.now() });
  });

  // ── Chat ───────────────────────────────────────────────────────────────────

  socket.on('chat_message', ({ gameId, playerId, text }) => {
    if (!gameId || !text) return;
    io.to(gameId).emit('chat_message', { 
      playerId, 
      text: String(text).slice(0, 200), 
      ts: Date.now() 
    });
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
  return state;
}

// ── Start ─────────────────────────────────────────────────────────────────────

(async () => {
  // Load game registry
  registry.loadAllGames();

  // Initialize database
  await db.init();

  server.listen(PORT, '0.0.0.0', () => {
    gm.startCleanupJob();
    
    const gameTypes = registry.listGameTypes();
    
    console.log(`\n🎮  MiniGames Server running`);
    console.log(`   Lobby         →  http://localhost:${PORT}`);
    console.log(`   API           →  http://localhost:${PORT}/api/games`);
    console.log(`   Local network →  http://<your-ip>:${PORT}`);
    console.log(`\n📦  Loaded games: ${gameTypes.join(', ') || 'none'}\n`);
  });
})();
