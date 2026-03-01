'use strict';

/**
 * Tic Tac Toe Game Logic
 * ──────────────────────────────────────────────────────────────────────────────
 * A simple example game to demonstrate the multi-game plugin architecture.
 * 
 * Board model: 3x3 grid, cells indexed 0-8 (left to right, top to bottom)
 * Players: X (first) and O (second)
 */

const GAME_TYPE = 'tictactoe';
const COLORS = ['X', 'O'];
const GRID_SIZE = 3;

// Win patterns (indices that form winning lines)
const WIN_PATTERNS = [
  [0, 1, 2], // top row
  [3, 4, 5], // middle row
  [6, 7, 8], // bottom row
  [0, 3, 6], // left column
  [1, 4, 7], // middle column
  [2, 5, 8], // right column
  [0, 4, 8], // diagonal top-left to bottom-right
  [2, 4, 6]  // diagonal top-right to bottom-left
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function addLog(state, msg) {
  state.log.unshift({ msg, ts: Date.now() });
  if (state.log.length > 50) state.log.length = 50;
}

function checkWinner(board) {
  for (const pattern of WIN_PATTERNS) {
    const [a, b, c] = pattern;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], pattern };
    }
  }
  return null;
}

function isBoardFull(board) {
  return board.every(cell => cell !== null);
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
    players: [],
    board: Array(9).fill(null), // 3x3 grid, null = empty
    winners: [],
    winningPattern: null,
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
    maxPlayers: 2
  };
}

/**
 * Create initial state for a new player.
 * @param {string} color - Assigned symbol (X or O)
 * @param {number} slot - Player slot index
 * @param {string} name - Player display name
 * @param {string} playerId - Unique player ID
 * @returns {Object} Player state object
 */
function createPlayerState(color, slot, name, playerId) {
  return {
    playerId,
    name: name || `Player ${slot + 1}`,
    color,       // 'X' or 'O'
    slot,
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
    case 'place':
      return handlePlace(state, playerId, action.cellIndex);
    
    default:
      throw new Error(`Unknown action type: ${type}`);
  }
}

/**
 * Handle place action (player places their mark on a cell).
 */
function handlePlace(state, playerId, cellIndex) {
  if (state.status !== 'active') throw new Error('Game not active');
  
  const currentPlayer = state.players[state.currentTurnIndex];
  if (currentPlayer.playerId !== playerId) throw new Error('Not your turn');
  
  if (cellIndex < 0 || cellIndex > 8) throw new Error('Invalid cell index');
  if (state.board[cellIndex] !== null) throw new Error('Cell already occupied');

  const newState = deepClone(state);
  const np = newState.players[newState.currentTurnIndex];

  // Place the mark
  newState.board[cellIndex] = np.color;
  newState.lastActivity = Date.now();

  const row = Math.floor(cellIndex / 3) + 1;
  const col = (cellIndex % 3) + 1;
  addLog(newState, `${np.name} (${np.color}) placed at row ${row}, col ${col}`);

  // Check for winner
  const winResult = checkWinner(newState.board);
  let gameOver = false;
  let isDraw = false;

  if (winResult) {
    gameOver = true;
    newState.status = 'finished';
    newState.winners = [np.playerId];
    newState.winningPattern = winResult.pattern;
    addLog(newState, `${np.name} wins! 🎉`);
  } else if (isBoardFull(newState.board)) {
    gameOver = true;
    isDraw = true;
    newState.status = 'finished';
    addLog(newState, "It's a draw! 🤝");
  } else {
    // Next player's turn
    newState.currentTurnIndex = (newState.currentTurnIndex + 1) % 2;
    const nextPlayer = newState.players[newState.currentTurnIndex];
    addLog(newState, `${nextPlayer.name}'s turn (${nextPlayer.color})`);
  }

  return {
    newState,
    response: { 
      cellIndex, 
      gameOver, 
      isDraw,
      winningPattern: newState.winningPattern 
    },
    broadcast: {
      type: 'cell_placed',
      playerId,
      cellIndex,
      symbol: np.color,
      gameOver,
      isDraw,
      winningPattern: newState.winningPattern
    }
  };
}

/**
 * Validate action before processing (optional).
 */
function validateAction(state, action) {
  const { type, playerId, cellIndex } = action;

  if (state.status !== 'active') {
    return { valid: false, error: 'Game not active' };
  }

  const currentPlayer = state.players[state.currentTurnIndex];
  if (currentPlayer?.playerId !== playerId) {
    return { valid: false, error: 'Not your turn' };
  }

  if (type === 'place') {
    if (cellIndex < 0 || cellIndex > 8) {
      return { valid: false, error: 'Invalid cell' };
    }
    if (state.board[cellIndex] !== null) {
      return { valid: false, error: 'Cell already taken' };
    }
  }

  return { valid: true };
}

/**
 * Get public state (sanitize for clients).
 */
function getPublicState(state) {
  return state; // TicTacToe shares full state
}

/**
 * Get valid moves for current player.
 */
function getValidMoves(state) {
  if (state.status !== 'active') return [];
  return state.board
    .map((cell, index) => cell === null ? index : -1)
    .filter(index => index !== -1);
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
  
  // Game-specific exports
  COLORS,
  GRID_SIZE,
  WIN_PATTERNS,
  getValidMoves,
  checkWinner,
  isBoardFull
};
