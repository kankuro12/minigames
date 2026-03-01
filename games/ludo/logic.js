'use strict';

/**
 * Ludo Game Logic
 * ──────────────────────────────────────────────────────────────────────────────
 * Implements the game plugin interface for the Ludo board game.
 * 
 * Board model
 * ───────────
 * Main track  : 52 squares, indexed 0-51 (clockwise).
 * Piece progress (per piece, per player):
 *   0        → in yard
 *   1-51     → on main track (board pos = (startPos + progress - 1) % 52)
 *   52-56    → home column squares 0-4
 *   57       → center (FINISHED)
 *
 * Each color's 51st step lands directly adjacent to their home column entry:
 *   Green  p51 → track[50]=[7,0]  → enters home at [7,1]  (going east)
 *   Blue   p51 → track[11]=[0,7]  → enters home at [1,7]  (going south)
 *   Red    p51 → track[24]=[7,14] → enters home at [7,13] (going west)
 *   Yellow p51 → track[37]=[14,7] → enters home at [13,7] (going north)
 *
 * To exit yard a player must roll a 6.
 * To finish, the dice value must move the piece exactly to progress 57
 * (no overshoot).
 */

const GAME_TYPE = 'ludo';
const COLORS = ['red', 'blue', 'green', 'yellow'];
const PIECES_PER_PLAYER = 4;

// Main-track square each colour's pieces land on when exiting the yard (0-indexed)
// Red: bottom-right yard → starts on RIGHT arm (position 26)
// Blue: top-right yard → starts on TOP arm (position 13)  
// Green: top-left yard → starts on LEFT arm (position 0)
// Yellow: bottom-left yard → starts on BOTTOM arm (position 39)
const START_SQUARE = { red: 26, blue: 13, green: 0, yellow: 39 };

// Safe squares where pieces cannot be captured (start squares + mid-track safe houses)
const SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/**
 * Visual board position of each HOME COLUMN square [row, col] on the 15x15 grid.
 * 5 squares per color (progress 53=index 0 … progress 57=index 4).
 * Home paths lead from the outer track INTO the center.
 */
const HOME_PATH_SQUARES = {
  red:    [[7,13],[7,12],[7,11],[7,10],[7,9]],  // enters from right
  blue:   [[1,7],[2,7],[3,7],[4,7],[5,7]],      // enters from top
  green:  [[7,1],[7,2],[7,3],[7,4],[7,5]],      // enters from left
  yellow: [[13,7],[12,7],[11,7],[10,7],[9,7]]   // enters from bottom
};

/** 
 * Yard positions [row,col] for each player's 4 pieces (for rendering only)
 * Red: bottom-right (rows 9-14, cols 9-14)
 * Blue: top-right (rows 0-5, cols 9-14)  
 * Green: top-left (rows 0-5, cols 0-5)
 * Yellow: bottom-left (rows 9-14, cols 0-5)
 */
const YARD_POSITIONS = {
  red:    [[10,10],[10,12],[12,10],[12,12]],  // bottom-right corner
  blue:   [[1,10],[1,12],[3,10],[3,12]],      // top-right corner
  green:  [[1,1],[1,3],[3,1],[3,3]],          // top-left corner
  yellow: [[10,1],[10,3],[12,1],[12,3]]       // bottom-left corner
};

// Main track squares layed out as [row, col] on the 15×15 board
let _trackMap = null;

function buildTrackMap() {
  if (_trackMap) return _trackMap;
  const path = [
    [6,1],[6,2],[6,3],[6,4],[6,5],
    [5,6],[4,6],[3,6],[2,6],[1,6],[0,6],
    [0,7],[0,8],
    [1,8],[2,8],[3,8],[4,8],[5,8],
    [6,9],[6,10],[6,11],[6,12],[6,13],[6,14],
    [7,14],[8,14],
    [8,13],[8,12],[8,11],[8,10],[8,9],
    [9,8],[10,8],[11,8],[12,8],[13,8],[14,8],
    [14,7],[14,6],
    [13,6],[12,6],[11,6],[10,6],[9,6],
    [8,5],[8,4],[8,3],[8,2],[8,1],[8,0],
    [7,0],[6,0]
  ];
  _trackMap = new Map(path.map(([r, c], i) => [i, { row: r, col: c }]));
  return _trackMap;
}
buildTrackMap();

// ── Helpers ───────────────────────────────────────────────────────────────────

function boardPosFromProgress(color, progress) {
  if (progress <= 0 || progress > 51) return null;
  return (START_SQUARE[color] + progress - 1) % 52;
}

function visualCell(color, progress) {
  if (progress === 0) return null;
  if (progress >= 52) {
    const homeIdx = progress - 52; // 0-4 maps to HOME_PATH_SQUARES[color][0-4]
    return HOME_PATH_SQUARES[color][homeIdx] || HOME_PATH_SQUARES[color][4];
  }
  const bp = boardPosFromProgress(color, progress);
  const cell = buildTrackMap().get(bp);
  return cell ? { row: cell.row, col: cell.col } : null;
}

function createPieces() {
  return Array.from({ length: PIECES_PER_PLAYER }, () => ({ progress: 0 }));
}

function rollDice() {
  return Math.floor(Math.random() * 6) + 1;
}

function getMovablePieces(state, diceValue) {
  const player = state.players[state.currentTurnIndex];
  const movable = [];

  for (let i = 0; i < PIECES_PER_PLAYER; i++) {
    const piece = player.pieces[i];
    if (piece.progress === 57) continue;
    if (piece.progress === 0) {
      if (diceValue === 6) movable.push(i);
      continue;
    }
    const newProgress = piece.progress + diceValue;
    if (newProgress > 57) continue;
    movable.push(i);
  }

  return movable;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function addLog(state, msg) {
  state.log.unshift({ msg, ts: Date.now() });
  if (state.log.length > 50) state.log.length = 50;
}

function advanceTurn(state) {
  const total = state.players.length;
  let next = (state.currentTurnIndex + 1) % total;
  let attempts = 0;
  while (state.players[next].finished && attempts < total) {
    next = (next + 1) % total;
    attempts++;
  }
  state.currentTurnIndex = next;
  state.diceRolled = false;
  state.diceValue = null;
  state.consecutiveSixes = 0;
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
    status: 'waiting',
    currentTurnIndex: 0,
    diceValue: null,
    diceRolled: false,
    consecutiveSixes: 0,
    players: [],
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
    colors: COLORS,
    maxPlayers: manifest?.maxPlayers || 4
  };
}

/**
 * Create initial state for a new player.
 * @param {string} color - Assigned color
 * @param {number} slot - Player slot index
 * @param {string} name - Player display name
 * @param {string} playerId - Unique player ID
 * @returns {Object} Player state object
 */
function createPlayerState(color, slot, name, playerId) {
  return {
    playerId,
    name: name || `Player ${slot + 1}`,
    color,
    slot,
    pieces: createPieces(),
    finished: false,
    connected: true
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
    case 'roll':
      return handleRoll(state, playerId);
    
    case 'move':
      return handleMove(state, playerId, action.pieceIndex);
    
    default:
      throw new Error(`Unknown action type: ${type}`);
  }
}

/**
 * Handle dice roll action.
 */
function handleRoll(state, playerId) {
  if (state.status !== 'active') throw new Error('Game not active');
  const player = state.players[state.currentTurnIndex];
  if (player.playerId !== playerId) throw new Error('Not your turn');
  if (state.diceRolled) throw new Error('Dice already rolled this turn');

  const diceValue = rollDice();
  const newState = deepClone(state);
  const np = newState.players[newState.currentTurnIndex];

  newState.diceValue = diceValue;
  newState.diceRolled = true;
  newState.lastActivity = Date.now();

  // Triple-six rule
  if (diceValue === 6) {
    newState.consecutiveSixes += 1;
    if (newState.consecutiveSixes >= 3) {
      addLog(newState, `${np.name} rolled three 6s! Turn forfeited.`);
      newState.consecutiveSixes = 0;
      advanceTurn(newState);
      return { 
        newState, 
        response: { movable: [], autoAdvanced: true, diceValue },
        broadcast: { type: 'dice_rolled', playerId, diceValue, movable: [], autoAdvanced: true }
      };
    }
  } else {
    newState.consecutiveSixes = 0;
  }

  const movable = getMovablePieces(newState, diceValue);

  if (movable.length === 0) {
    addLog(newState, `${np.name} rolled ${diceValue} – no moves available.`);
    advanceTurn(newState);
    return { 
      newState, 
      response: { movable: [], autoAdvanced: true, diceValue },
      broadcast: { type: 'dice_rolled', playerId, diceValue, movable: [], autoAdvanced: true }
    };
  }

  addLog(newState, `${np.name} rolled ${diceValue}.`);
  return { 
    newState, 
    response: { movable, autoAdvanced: false, diceValue },
    broadcast: { type: 'dice_rolled', playerId, diceValue, movable, autoAdvanced: false }
  };
}

/**
 * Handle piece move action.
 */
function handleMove(state, playerId, pieceIndex) {
  if (state.status !== 'active') throw new Error('Game not active');
  const player = state.players[state.currentTurnIndex];
  if (player.playerId !== playerId) throw new Error('Not your turn');
  if (!state.diceRolled) throw new Error('Roll dice first');

  const movable = getMovablePieces(state, state.diceValue);
  if (!movable.includes(pieceIndex)) throw new Error('Invalid piece selection');

  const newState = deepClone(state);
  const np = newState.players[newState.currentTurnIndex];
  const piece = np.pieces[pieceIndex];
  const diceValue = newState.diceValue;

  const fromProgress = piece.progress;
  const toProgress = piece.progress + diceValue;

  piece.progress = toProgress;
  newState.lastActivity = Date.now();
  newState.diceRolled = false;
  newState.diceValue = null;

  let captured = false;
  let bonusTurn = false;
  let gameOver = false;

  // Exit yard move
  if (fromProgress === 0) {
    addLog(newState, `${np.name} moved piece ${pieceIndex + 1} out of yard.`);
    bonusTurn = true;
  } else if (toProgress === 57) {
    addLog(newState, `${np.name}'s piece ${pieceIndex + 1} reached home! 🎉`);
    bonusTurn = true;
    const allHome = np.pieces.every(p => p.progress === 57);
    if (allHome) {
      np.finished = true;
      newState.winners.push(np.playerId);
      addLog(newState, `${np.name} finished! 🏆`);
      const activePlayers = newState.players.filter(p => !p.finished);
      if (activePlayers.length <= 1) {
        if (activePlayers.length === 1) newState.winners.push(activePlayers[0].playerId);
        newState.status = 'finished';
        gameOver = true;
        addLog(newState, 'Game over!');
      }
    }
  } else if (toProgress <= 51) {
    const targetBoardPos = boardPosFromProgress(np.color, toProgress);
    if (!SAFE_SQUARES.has(targetBoardPos)) {
      for (let pi = 0; pi < newState.players.length; pi++) {
        if (pi === newState.currentTurnIndex) continue;
        const opponent = newState.players[pi];
        for (const op of opponent.pieces) {
          if (op.progress === 0 || op.progress > 51) continue;
          const opBoardPos = boardPosFromProgress(opponent.color, op.progress);
          if (opBoardPos === targetBoardPos) {
            op.progress = 0;
            captured = true;
            addLog(newState, `${np.name} captured ${opponent.name}'s piece! It returns to yard.`);
          }
        }
      }
    }
    if (!captured) {
      addLog(newState, `${np.name} moved piece ${pieceIndex + 1} to square ${targetBoardPos}.`);
    }
  }

  // Bonus turn on 6 or special events
  const hasBonusTurn = (diceValue === 6 || bonusTurn) && !gameOver;
  if (hasBonusTurn) {
    addLog(newState, `${np.name} gets another turn!`);
  } else if (!gameOver) {
    advanceTurn(newState);
  }

  return { 
    newState, 
    response: { captured, bonusTurn: hasBonusTurn, gameOver },
    broadcast: { 
      type: 'piece_moved', 
      playerId, 
      pieceIndex, 
      captured, 
      bonusTurn: hasBonusTurn, 
      gameOver 
    }
  };
}

/**
 * Validate action before processing (optional).
 */
function validateAction(state, action) {
  const { type, playerId } = action;
  
  if (state.status !== 'active' && type !== 'start') {
    return { valid: false, error: 'Game not active' };
  }

  const currentPlayer = state.players[state.currentTurnIndex];
  if (currentPlayer?.playerId !== playerId) {
    return { valid: false, error: 'Not your turn' };
  }

  switch (type) {
    case 'roll':
      if (state.diceRolled) {
        return { valid: false, error: 'Dice already rolled' };
      }
      break;
    case 'move':
      if (!state.diceRolled) {
        return { valid: false, error: 'Must roll dice first' };
      }
      const movable = getMovablePieces(state, state.diceValue);
      if (!movable.includes(action.pieceIndex)) {
        return { valid: false, error: 'Invalid piece selection' };
      }
      break;
  }

  return { valid: true };
}

/**
 * Get public state (sanitize for clients).
 */
function getPublicState(state) {
  return state; // Ludo shares full state with clients
}

// ── Module exports ────────────────────────────────────────────────────────────

module.exports = {
  // Game interface (required)
  createInitialState,
  getPlayerSlots,
  createPlayerState,
  handleAction,
  
  // Optional interface
  validateAction,
  getPublicState,
  
  // Game-specific exports (for rendering)
  COLORS,
  PIECES_PER_PLAYER,
  START_SQUARE,
  SAFE_SQUARES,
  HOME_PATH_SQUARES,
  YARD_POSITIONS,
  boardPosFromProgress,
  visualCell,
  buildTrackMap,
  getMovablePieces
};
