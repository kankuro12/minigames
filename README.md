# � MiniGames Platform

A **multi-game platform** for local multiplayer games. Players use their phones as controllers while the main game board displays on a big screen (TV/monitor).

## Features

- **Multi-Game Support**: Easily add new games via the plugin system
- **Phone Controllers**: Players join via QR code scan or Game ID
- **Real-time Sync**: Socket.IO for instant game updates
- **Auto-Discovery**: Games are auto-discovered from the `games/` folder
- **Persistent Sessions**: Players can reconnect if disconnected
- **Included Games**: Ludo, Tic Tac Toe (and easy to add more!)

---

## Quick Start

```bash
# Install dependencies
npm install

# Copy the new multi-game server
copy server.new.js server.js

# Start the server
npm start

# Open in browser
# Lobby: http://localhost:3000/lobby.html
# API:   http://localhost:3000/api/games
```

---

## Project Structure

```
minigames/
├── server.js              # Main Express + Socket.IO server
├── server.new.js          # New multi-game server (copy to server.js)
├── package.json
│
├── games/                 # 📦 Game plugins folder (auto-discovered)
│   ├── ludo/
│   │   ├── manifest.json  # Game metadata
│   │   ├── logic.js       # Game logic implementation
│   │   └── public/        # Game-specific assets
│   │
│   └── tictactoe/
│       ├── manifest.json
│       ├── logic.js
│       └── public/
│
├── public/                # Shared frontend assets
│   ├── lobby.html         # Game selection lobby
│   ├── board.html         # Universal board view
│   ├── controller.html    # Universal phone controller
│   ├── css/
│   └── js/
│
├── src/
│   ├── gameRegistry.js    # Auto-discovers games from games/
│   ├── multiGameManager.js # Manages game instances
│   ├── baseGame.js        # Interface documentation
│   ├── db.js              # SQLite persistence
│   └── ludoLogic.js       # Legacy Ludo logic
│
└── db/
    ├── schema.sql
    └── ludo.db            # Auto-created (git-ignored)
```

---

## 🎯 Adding a New Game (Developer Guide)

### Step 1: Create Game Folder

```
games/
└── my-game/
    ├── manifest.json   # Required
    ├── logic.js        # Required
    └── public/         # Optional (game-specific UI assets)
```

### Step 2: Create manifest.json

```json
{
  "id": "my-game",
  "name": "My Awesome Game",
  "version": "1.0.0",
  "description": "A fun multiplayer game!",
  "author": "Your Name",
  "minPlayers": 2,
  "maxPlayers": 4,
  "tags": ["strategy", "quick"],
  "colors": ["red", "blue", "green", "yellow"]
}
```

**Required Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique identifier (must match folder name) |
| `name` | string | Display name |
| `version` | string | Semantic version |
| `minPlayers` | number | Minimum players to start |
| `maxPlayers` | number | Maximum players allowed |

### Step 3: Implement logic.js

```javascript
'use strict';

const GAME_TYPE = 'my-game';

// Required: Create initial game state
function createInitialState(gameId, options = {}) {
  return {
    gameId,
    gameType: GAME_TYPE,
    status: 'waiting',    // waiting | active | finished | paused
    currentTurnIndex: 0,
    players: [],
    winners: [],
    lastActivity: Date.now(),
    log: [],
    // ... your game-specific state
  };
}

// Required: Get player slot configuration
function getPlayerSlots(manifest) {
  return {
    colors: ['red', 'blue', 'green', 'yellow'],
    maxPlayers: manifest?.maxPlayers || 4
  };
}

// Required: Create player state
function createPlayerState(color, slot, name, playerId) {
  return {
    playerId,
    name: name || `Player ${slot + 1}`,
    color,
    slot,
    connected: true
  };
}

// Required: Handle game actions
function handleAction(state, action) {
  const { type, playerId } = action;

  switch (type) {
    case 'move':
      return handleMove(state, playerId, action.data);
    default:
      throw new Error(`Unknown action: ${type}`);
  }
}

function handleMove(state, playerId, moveData) {
  const newState = JSON.parse(JSON.stringify(state));
  // ... your game logic ...
  
  return {
    newState,
    response: { success: true },
    broadcast: { type: 'move_made', playerId }
  };
}

module.exports = {
  createInitialState,
  getPlayerSlots,
  createPlayerState,
  handleAction
};
```

### Step 4: Create Custom Controller UI (Optional)

Create `public/js/controller.js` for custom phone UI:

```javascript
'use strict';

(function() {
  const socket = io({ transports: ['websocket'] });
  
  // Send game actions
  function sendAction(type, payload) {
    socket.emit('game_action', {
      gameId: currentGameId,
      playerId: myPlayerId,
      type,
      ...payload
    });
  }
  
  // Handle events
  socket.on('action_broadcast', (data) => {
    // Update your UI
  });
})();
```

### Step 5: Restart Server

Games are auto-discovered on startup:

```bash
npm start

# Output:
# 🎮  MiniGames Server running
# 📦  Loaded games: ludo, tictactoe, my-game
```

---

## API Reference

### REST Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/games` | List all available games |
| GET | `/api/games/:gameType/info` | Get game type details |
| POST | `/api/games/:gameType` | Create new game instance |
| GET | `/api/game/:id` | Get game state |
| GET | `/api/game/:id/qr` | Get QR code image |
| POST | `/api/game/:id/action` | Perform game action |

### Socket.IO Events

**Client → Server:**
| Event | Payload | Description |
|-------|---------|-------------|
| `join_game` | `{ gameId, name, reconnectToken? }` | Join a game |
| `host_attach` | `{ gameId }` | Attach host socket |
| `start_game` | `{ gameId }` | Start the game |
| `game_action` | `{ gameId, playerId, type, ...payload }` | Generic action |

**Server → Client:**
| Event | Payload | Description |
|-------|---------|-------------|
| `joined` | `{ gameId, gameType, player, state }` | Successfully joined |
| `state_update` | `{ gameId, gameType, state }` | State changed |
| `game_started` | `{ gameId, state }` | Game started |
| `game_over` | `{ gameId, winners, state }` | Game finished |

---

## Playing a Game

1. Open **http://localhost:3000/lobby.html** on the main screen
2. Select a game and click **Create Game**
3. Players scan the **QR code** or enter the **Game ID** on their phones
4. Host clicks **Start Game** when enough players join
5. Play! The main screen shows the board, phones are controllers

---

## Configuration

| Env variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP / WebSocket port |

---

## Migration from Single-Game Ludo

1. Rename `server.js` → `server.old.js`
2. Rename `server.new.js` → `server.js`
3. Restart server

Backwards compatible with existing Ludo socket events.

---

## License

MIT
