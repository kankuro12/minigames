'use strict';

/**
 * Snake Battle Game Logic
 * ──────────────────────────────────────────────────────────────────────────────
 * A multiplayer snake game where players control snakes, eat food to grow longer.
 * Longest snake wins when game ends (collision or time limit).
 * 
 * Supports 1-8 players. Uses real-time tick system managed by gameTickManager.
 */

const GAME_TYPE = 'snake';
const GRID_WIDTH = 40;
const GRID_HEIGHT = 30;
const GAME_DURATION = 60000; // 60 seconds
const TICK_INTERVAL = 150; // ms between moves

const COLORS = ['#22c55e', '#ef4444', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];
const COLOR_NAMES = ['Green', 'Red', 'Blue', 'Orange', 'Purple', 'Pink', 'Cyan', 'Coral'];

const DIRECTIONS = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 }
};
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

// Store active game intervals (managed externally from state)
const gameIntervals = new Map();

// ── Helpers ───────────────────────────────────────────────────────────────────

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function addLog(state, msg) {
  state.log.unshift({ msg, ts: Date.now() });
  if (state.log.length > 50) state.log.length = 50;
}

function getStartPosition(index, gridWidth, gridHeight) {
  const positions = [
    { x: 5, y: 5 },
    { x: gridWidth - 6, y: gridHeight - 6 },
    { x: gridWidth - 6, y: 5 },
    { x: 5, y: gridHeight - 6 },
    { x: Math.floor(gridWidth / 2), y: 5 },
    { x: Math.floor(gridWidth / 2), y: gridHeight - 6 },
    { x: 5, y: Math.floor(gridHeight / 2) },
    { x: gridWidth - 6, y: Math.floor(gridHeight / 2) }
  ];
  return positions[index % positions.length];
}

function getStartDirection(index) {
  const directions = ['right', 'left', 'down', 'up', 'down', 'up', 'right', 'left'];
  return directions[index % directions.length];
}

function spawnFood(state) {
  let attempts = 0;
  while (attempts < 100) {
    const pos = {
      x: Math.floor(Math.random() * state.gridWidth),
      y: Math.floor(Math.random() * state.gridHeight)
    };

    // Check if position is free
    let occupied = false;
    for (const player of state.players) {
      if (player.snake.body.some(seg => seg.x === pos.x && seg.y === pos.y)) {
        occupied = true;
        break;
      }
    }
    if (!occupied && !state.food.some(f => f.x === pos.x && f.y === pos.y)) {
      state.food.push(pos);
      return;
    }
    attempts++;
  }
}

// ── GAME PLUGIN INTERFACE ─────────────────────────────────────────────────────

/**
 * Create initial game state.
 * @param {string} gameId - Unique game instance ID
 * @param {Object} options - Game configuration options
 * @returns {Object} Initial game state
 */
function createInitialState(gameId, options = {}) {
  return {
    gameId,
    gameType: GAME_TYPE,
    status: 'waiting', // waiting, active, finished
    players: [],
    food: [],
    gridWidth: GRID_WIDTH,
    gridHeight: GRID_HEIGHT,
    gameDuration: GAME_DURATION,
    tickInterval: TICK_INTERVAL,
    startTime: null,
    timeRemaining: GAME_DURATION,
    winners: [],
    lastActivity: Date.now(),
    log: []
  };
}

/**
 * Get player slot configuration.
 * @param {Object} manifest - Game manifest
 * @returns {{ colors: string[], maxPlayers: number }}
 */
function getPlayerSlots(manifest) {
  return {
    colors: COLOR_NAMES,
    maxPlayers: manifest?.maxPlayers || 8
  };
}

/**
 * Create initial state for a new player/snake.
 * @param {string} color - Assigned color name
 * @param {number} slot - Player slot index
 * @param {string} name - Player display name
 * @param {string} playerId - Unique player ID
 * @returns {Object} Player state object
 */
function createPlayerState(color, slot, name, playerId) {
  const startPos = getStartPosition(slot, GRID_WIDTH, GRID_HEIGHT);
  return {
    playerId,
    name: name || `Player ${slot + 1}`,
    color,
    colorHex: COLORS[slot % COLORS.length],
    slot,
    ready: false,
    connected: true,
    snake: {
      body: [startPos],
      direction: getStartDirection(slot),
      nextDirection: null,
      alive: true
    }
  };
}

/**
 * Handle a game action.
 * @param {Object} state - Current game state
 * @param {Object} action - Action object { type, playerId, ...payload }
 * @returns {{ newState: Object, response: Object, broadcast: Object }}
 */
function handleAction(state, action) {
  const { type, playerId } = action;

  switch (type) {
    case 'ready':
      return handleReady(state, playerId);
    
    case 'direction':
      return handleDirection(state, playerId, action.direction);
    
    case 'tick':
      return handleTick(state);
    
    default:
      throw new Error(`Unknown action type: ${type}`);
  }
}

/**
 * Handle player ready action.
 */
function handleReady(state, playerId) {
  if (state.status !== 'waiting') {
    throw new Error('Game already started');
  }

  const player = state.players.find(p => p.playerId === playerId);
  if (!player) throw new Error('Player not found');

  const newState = deepClone(state);
  const np = newState.players.find(p => p.playerId === playerId);
  np.ready = true;
  newState.lastActivity = Date.now();

  addLog(newState, `${np.name} is ready!`);

  // Check if all players are ready (need at least 1)
  const allReady = newState.players.length >= 1 && 
                   newState.players.every(p => p.ready);

  if (allReady) {
    newState.status = 'active';
    newState.startTime = Date.now();
    
    // Spawn initial food
    for (let i = 0; i < 5 + newState.players.length; i++) {
      spawnFood(newState);
    }
    
    addLog(newState, 'Game started!');
  }

  return {
    newState,
    response: { success: true },
    broadcast: { type: 'gameState', state: newState }
  };
}

/**
 * Handle direction change action.
 */
function handleDirection(state, playerId, direction) {
  if (state.status !== 'active') {
    return { newState: state, response: { success: false } };
  }

  const player = state.players.find(p => p.playerId === playerId);
  if (!player || !player.snake.alive) {
    return { newState: state, response: { success: false } };
  }

  // Validate direction
  if (!DIRECTIONS[direction]) {
    return { newState: state, response: { success: false } };
  }

  // Can't reverse direction
  if (direction === OPPOSITE[player.snake.direction]) {
    return { newState: state, response: { success: false } };
  }

  const newState = deepClone(state);
  const np = newState.players.find(p => p.playerId === playerId);
  np.snake.nextDirection = direction;
  newState.lastActivity = Date.now();

  return {
    newState,
    response: { success: true },
    broadcast: null // Don't broadcast direction changes, only ticks
  };
}

/**
 * Handle game tick (called periodically by tick manager).
 */
function handleTick(state) {
  if (state.status !== 'active') {
    return { newState: state, response: { success: false }, broadcast: null };
  }

  const newState = deepClone(state);
  newState.lastActivity = Date.now();

  // Update time remaining
  newState.timeRemaining = Math.max(0, 
    newState.gameDuration - (Date.now() - newState.startTime));

  // Move all snakes
  for (const player of newState.players) {
    if (!player.snake.alive) continue;

    const snake = player.snake;

    // Apply queued direction
    if (snake.nextDirection) {
      snake.direction = snake.nextDirection;
      snake.nextDirection = null;
    }

    // Calculate new head position
    const head = snake.body[0];
    const dir = DIRECTIONS[snake.direction];
    const newHead = {
      x: head.x + dir.dx,
      y: head.y + dir.dy
    };

    // Check wall collision
    if (newHead.x < 0 || newHead.x >= newState.gridWidth || 
        newHead.y < 0 || newHead.y >= newState.gridHeight) {
      snake.alive = false;
      addLog(newState, `${player.name} hit the wall!`);
      continue;
    }

    // Check self collision
    if (snake.body.some(seg => seg.x === newHead.x && seg.y === newHead.y)) {
      snake.alive = false;
      addLog(newState, `${player.name} hit themselves!`);
      continue;
    }

    // Check collision with other snakes
    let collision = false;
    for (const other of newState.players) {
      if (other.playerId === player.playerId || !other.snake.alive) continue;
      if (other.snake.body.some(seg => seg.x === newHead.x && seg.y === newHead.y)) {
        collision = true;
        addLog(newState, `${player.name} crashed into ${other.name}!`);
        break;
      }
    }
    if (collision) {
      snake.alive = false;
      continue;
    }

    // Move snake (add new head)
    snake.body.unshift(newHead);

    // Check food collision
    const foodIndex = newState.food.findIndex(f => f.x === newHead.x && f.y === newHead.y);
    if (foodIndex !== -1) {
      // Eat food (don't remove tail)
      newState.food.splice(foodIndex, 1);
      spawnFood(newState);
    } else {
      // Remove tail
      snake.body.pop();
    }
  }

  // Check game over conditions
  const aliveSnakes = newState.players.filter(p => p.snake.alive);
  const timeUp = newState.timeRemaining <= 0;
  const allDead = aliveSnakes.length === 0;
  const oneLeft = newState.players.length > 1 && aliveSnakes.length <= 1;

  if (timeUp || allDead || oneLeft) {
    newState.status = 'finished';
    
    // Determine winner (longest snake)
    let maxLength = 0;
    let winner = null;
    for (const player of newState.players) {
      if (player.snake.body.length > maxLength) {
        maxLength = player.snake.body.length;
        winner = player;
      }
    }
    
    if (winner) {
      newState.winners = [{
        playerId: winner.playerId,
        name: winner.name,
        color: winner.color,
        length: maxLength
      }];
      addLog(newState, `${winner.name} wins with length ${maxLength}!`);
    }
  }

  return {
    newState,
    response: { success: true },
    broadcast: { type: 'gameState', state: newState }
  };
}

/**
 * Start the tick interval for a game.
 * Called by game manager when game becomes active.
 */
function startTicking(gameId, tickCallback) {
  if (gameIntervals.has(gameId)) {
    clearInterval(gameIntervals.get(gameId));
  }
  
  const interval = setInterval(() => {
    tickCallback({ type: 'tick' });
  }, TICK_INTERVAL);
  
  gameIntervals.set(gameId, interval);
}

/**
 * Stop the tick interval for a game.
 */
function stopTicking(gameId) {
  if (gameIntervals.has(gameId)) {
    clearInterval(gameIntervals.get(gameId));
    gameIntervals.delete(gameId);
  }
}

/**
 * Check if game needs ticking (for real-time games).
 */
function needsTicking() {
  return true;
}

/**
 * Get tick interval in ms.
 */
function getTickInterval() {
  return TICK_INTERVAL;
}

// ── MODULE EXPORTS ────────────────────────────────────────────────────────────

module.exports = {
  GAME_TYPE,
  createInitialState,
  getPlayerSlots,
  createPlayerState,
  handleAction,
  startTicking,
  stopTicking,
  needsTicking,
  getTickInterval
};
