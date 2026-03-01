'use strict';

/**
 * Pure Ludo game logic — no I/O, no side effects.
 *
 * Board model
 * ───────────
 * Main track  : 52 squares, indexed 0-51 (clockwise).
 * Piece progress (per piece, per player):
 *   0        → in yard
 *   1-52     → on main track (board pos = (startPos + progress - 1) % 52)
 *   53-56    → home column squares 0-3
 *   57       → home position 4 = center (FINISHED)
 *
 * To exit yard a player must roll a 6.
 * To finish, the dice value must move the piece exactly to progress 57
 * (no overshoot).
 */

const COLORS = ['red', 'blue', 'green', 'yellow'];
const PIECES_PER_PLAYER = 4;

// Main-track square each colour's pieces land on when exiting the yard (0-indexed)
const START_SQUARE = { red: 0, blue: 13, green: 26, yellow: 39 };

// Safe squares where pieces cannot be captured (start squares + mid-track safe houses)
const SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/**
 * Visual board position of each HOME COLUMN square [row, col] on the 15x15 grid.
 * 5 squares per color (progress 53=index 0 … progress 57=index 4).
 * Red   → row 7, cols 1-5  (moving right toward center)
 * Blue  → col 7, rows 1-5  (moving down toward center)
 * Green → row 7, cols 13-9 (moving left toward center)
 * Yellow→ col 7, rows 13-9 (moving up toward center)
 */
const HOME_PATH_SQUARES = {
  red:    [[7,1],[7,2],[7,3],[7,4],[7,5]],
  blue:   [[1,7],[2,7],[3,7],[4,7],[5,7]],
  green:  [[7,13],[7,12],[7,11],[7,10],[7,9]],
  yellow: [[13,7],[12,7],[11,7],[10,7],[9,7]]
};

/** Yard positions [row,col] for each player's 4 pieces (for rendering only) */
const YARD_POSITIONS = {
  red:    [[10,10],[10,12],[12,10],[12,12]],  // bottom-right
  blue:   [[1,10],[1,12],[3,10],[3,12]],       // top-right
  green:  [[1,1],[1,3],[3,1],[3,3]],           // top-left
  yellow: [[10,1],[10,3],[12,1],[12,3]]         // bottom-left
};

// Main track squares layed out as [row, col] on the 15×15 board (clockwise from red start)
// generated once at module load via buildTrackMap()
let _trackMap = null; // Map<boardPos, {row,col}>

function buildTrackMap() {
  if (_trackMap) return _trackMap;
  // 52 main-track squares [row,col], clockwise starting at Red's start square.
  // Square 0  = Red start   (6,1)
  // Square 13 = Blue start  (1,8)
  // Square 26 = Green start (8,13)
  // Square 39 = Yellow start(13,6)
  // Safe extra squares: 8=(2,6), 21=(6,12), 34=(12,8), 47=(8,2)
  const path = [
    [6,1],[6,2],[6,3],[6,4],[6,5],             //  0- 4  Red start → right
    [5,6],[4,6],[3,6],[2,6],[1,6],[0,6],       //  5-10  going up
    [0,7],[0,8],                               // 11-12
    [1,8],[2,8],[3,8],[4,8],[5,8],             // 13-17  Blue start=13 → going down
    [6,9],[6,10],[6,11],[6,12],[6,13],[6,14],  // 18-23  going right
    [7,14],[8,14],                             // 24-25
    [8,13],[8,12],[8,11],[8,10],[8,9],         // 26-30  Green start=26 → going left
    [9,8],[10,8],[11,8],[12,8],[13,8],[14,8],  // 31-36  going down
    [14,7],[14,6],                             // 37-38
    [13,6],[12,6],[11,6],[10,6],[9,6],         // 39-43  Yellow start=39 → going up
    [8,5],[8,4],[8,3],[8,2],[8,1],[8,0],       // 44-49  going left
    [7,0],[6,0]                                // 50-51
  ];
  _trackMap = new Map(path.map(([r, c], i) => [i, { row: r, col: c }]));
  return _trackMap;
}
buildTrackMap();

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Returns the 0-51 board square index for a piece given its colour and progress.
 * Returns null if the piece is in yard or in home column.
 */
function boardPosFromProgress(color, progress) {
  if (progress <= 0 || progress > 52) return null;
  return (START_SQUARE[color] + progress - 1) % 52;
}

/**
 * Returns { row, col } for the 15×15 CSS-grid of a piece's visual cell.
 */
function visualCell(color, progress) {
  if (progress === 0) return null; // in yard – handled by yard rendering
  if (progress >= 53) {
    const homeIdx = progress - 53; // 0-4
    return HOME_PATH_SQUARES[color][homeIdx] || HOME_PATH_SQUARES[color][4];
  }
  const bp = boardPosFromProgress(color, progress);
  const cell = buildTrackMap().get(bp);
  return cell ? { row: cell.row, col: cell.col } : null;
}

// ── Initial state factory ─────────────────────────────────────────────────────

/**
 * Creates fresh pieces for a player – all in yard.
 */
function createPieces() {
  return Array.from({ length: PIECES_PER_PLAYER }, () => ({ progress: 0 }));
}

/**
 * Creates the full initial game state object.
 */
function createInitialState(gameId, players) {
  return {
    gameId,
    status: 'waiting',           // waiting | active | finished
    currentTurnIndex: 0,         // index into players array
    diceValue: null,             // last rolled dice (1-6), null if not yet rolled
    diceRolled: false,           // true after roll, false after move accepted
    consecutiveSixes: 0,         // track triple-six rule
    players: players.map((p, i) => ({
      playerId: p.playerId,
      name:     p.name,
      color:    p.color,
      slot:     i,
      pieces:   createPieces(),
      finished: false,           // true when all 4 pieces home
      connected:  true
    })),
    winners:      [],            // playerIds in finish order
    lastActivity: Date.now(),
    log:          []             // last N game events for display
  };
}

// ── Dice ──────────────────────────────────────────────────────────────────────

function rollDice() {
  return Math.floor(Math.random() * 6) + 1;
}

// ── Move validation ───────────────────────────────────────────────────────────

/**
 * Returns an array of piece indices the current player can move for the given diceValue.
 * An empty array means no valid moves (turn passes).
 */
function getMovablePieces(state, diceValue) {
  const player    = state.players[state.currentTurnIndex];
  const color     = player.color;
  const movable   = [];

  for (let i = 0; i < PIECES_PER_PLAYER; i++) {
    const piece = player.pieces[i];

    if (piece.progress === 57) continue; // already finished

    // Exit yard only on a 6
    if (piece.progress === 0) {
      if (diceValue === 6) movable.push(i);
      continue;
    }

    const newProgress = piece.progress + diceValue;
    if (newProgress > 57) continue; // overshoot home – invalid

    movable.push(i);
  }

  return movable;
}

// ── State mutation (returns new state, does NOT mutate in place) ──────────────

/**
 * Apply a dice roll to the state.
 * Returns { newState, movable } or throws if invalid.
 */
function applyRoll(state, playerId) {
  if (state.status !== 'active') throw new Error('Game not active');
  const player = state.players[state.currentTurnIndex];
  if (player.playerId !== playerId) throw new Error('Not your turn');
  if (state.diceRolled) throw new Error('Dice already rolled this turn');

  const diceValue = rollDice();
  const newState  = deepClone(state);
  const np        = newState.players[newState.currentTurnIndex];

  newState.diceValue  = diceValue;
  newState.diceRolled = true;
  newState.lastActivity = Date.now();

  // Triple-six rule: third consecutive six = lose turn
  if (diceValue === 6) {
    newState.consecutiveSixes += 1;
    if (newState.consecutiveSixes >= 3) {
      addLog(newState, `${np.name} rolled three 6s! Turn forfeited.`);
      newState.consecutiveSixes = 0;
      advanceTurn(newState);
      return { newState, movable: [], autoAdvanced: true };
    }
  } else {
    newState.consecutiveSixes = 0;
  }

  const movable = getMovablePieces(newState, diceValue);

  if (movable.length === 0) {
    // No valid moves – auto-advance turn
    addLog(newState, `${np.name} rolled ${diceValue} – no moves available.`);
    advanceTurn(newState);
    return { newState, movable: [], autoAdvanced: true };
  }

  addLog(newState, `${np.name} rolled ${diceValue}.`);
  return { newState, movable, autoAdvanced: false };
}

/**
 * Apply a piece move. Returns { newState, captured, bonusTurn, gameOver }.
 */
function applyMove(state, playerId, pieceIndex) {
  if (state.status !== 'active') throw new Error('Game not active');
  const player = state.players[state.currentTurnIndex];
  if (player.playerId !== playerId) throw new Error('Not your turn');
  if (!state.diceRolled) throw new Error('Roll dice first');

  const movable = getMovablePieces(state, state.diceValue);
  if (!movable.includes(pieceIndex)) throw new Error('Invalid piece selection');

  const newState = deepClone(state);
  const np       = newState.players[newState.currentTurnIndex];
  const piece    = np.pieces[pieceIndex];
  const diceValue = newState.diceValue;

  const fromProgress = piece.progress;
  const toProgress   = piece.progress + diceValue;

  piece.progress = toProgress;
  newState.lastActivity = Date.now();
  newState.diceRolled   = false;
  newState.diceValue    = null;

  let captured   = false;
  let bonusTurn  = false;
  let gameOver   = false;

  // Exit yard move
  if (fromProgress === 0) {
    addLog(newState, `${np.name} moved piece ${pieceIndex + 1} out of yard.`);
    bonusTurn = true; // getting a piece out earns a bonus turn
  } else if (toProgress === 57) {
    // Piece reached home
    addLog(newState, `${np.name}'s piece ${pieceIndex + 1} reached home! 🎉`);
    bonusTurn = true;
    // Check if player finished all pieces
    const allHome = np.pieces.every(p => p.progress === 57);
    if (allHome) {
      np.finished = true;
      newState.winners.push(np.playerId);
      addLog(newState, `${np.name} finished! 🏆`);
      // Check game over (only one player remaining or all finished)
      const activePlayers = newState.players.filter(p => !p.finished);
      if (activePlayers.length <= 1) {
        // Push last player as final "winner" position
        if (activePlayers.length === 1) newState.winners.push(activePlayers[0].playerId);
        newState.status = 'finished';
        gameOver = true;
        addLog(newState, 'Game over!');
      }
    }
  } else if (toProgress <= 52) {
    // On main track — check for capture
    const targetBoardPos = boardPosFromProgress(np.color, toProgress);
    if (!SAFE_SQUARES.has(targetBoardPos)) {
      for (let pi = 0; pi < newState.players.length; pi++) {
        if (pi === newState.currentTurnIndex) continue;
        const opponent = newState.players[pi];
        for (const op of opponent.pieces) {
          if (op.progress === 0 || op.progress > 52) continue;
          const opBoardPos = boardPosFromProgress(opponent.color, op.progress);
          if (opBoardPos === targetBoardPos) {
            op.progress = 0; // send back to yard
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

  // Bonus turn on 6 (or yard exit or piece home)
  if ((diceValue === 6 || bonusTurn) && !gameOver) {
    // Player keeps their turn (diceRolled already reset)
    addLog(newState, `${np.name} gets another turn!`);
    // Do NOT call advanceTurn
  } else if (!gameOver) {
    advanceTurn(newState);
  }

  return { newState, captured, bonusTurn: (diceValue === 6 || bonusTurn) && !gameOver, gameOver };
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function advanceTurn(state) {
  const total = state.players.length;
  let next    = (state.currentTurnIndex + 1) % total;
  // Skip finished players
  let attempts = 0;
  while (state.players[next].finished && attempts < total) {
    next = (next + 1) % total;
    attempts++;
  }
  state.currentTurnIndex = next;
  state.diceRolled       = false;
  state.diceValue        = null;
  state.consecutiveSixes = 0;
}

function addLog(state, msg) {
  state.log.unshift({ msg, ts: Date.now() });
  if (state.log.length > 50) state.log.length = 50;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// ── Public API ────────────────────────────────────────────────────────────────

module.exports = {
  COLORS,
  PIECES_PER_PLAYER,
  START_SQUARE,
  SAFE_SQUARES,
  HOME_PATH_SQUARES,
  YARD_POSITIONS,
  createInitialState,
  createPieces,
  rollDice,
  getMovablePieces,
  applyRoll,
  applyMove,
  boardPosFromProgress,
  visualCell,
  buildTrackMap
};
