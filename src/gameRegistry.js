'use strict';

/**
 * GameRegistry
 * ──────────────────────────────────────────────────────────────────────────────
 * Auto-discovers and manages game plugins from the games/ folder.
 * Each game must have a manifest.json and logic.js file.
 * 
 * Game Registration API:
 * ──────────────────────────────────────────────────────────────────────────────
 * Developers can add new games by creating a folder in games/ with:
 * 1. manifest.json - Game metadata and configuration
 * 2. logic.js      - Game logic implementation (extends BaseGame)
 * 3. public/       - Static assets (controller.html, board.html, css/, js/)
 */

const fs   = require('fs');
const path = require('path');

const GAMES_DIR = path.join(__dirname, '..', 'games');

// ── Registry store ────────────────────────────────────────────────────────────

const registry = new Map(); // gameType → { manifest, logic, publicPath }

// ── Discovery & Loading ───────────────────────────────────────────────────────

/**
 * Scan the games/ directory and load all valid game plugins.
 * Called once at server startup.
 */
function loadAllGames() {
  if (!fs.existsSync(GAMES_DIR)) {
    fs.mkdirSync(GAMES_DIR, { recursive: true });
    console.log('[GameRegistry] Created games/ directory');
  }

  const entries = fs.readdirSync(GAMES_DIR, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    
    const gameDir = path.join(GAMES_DIR, entry.name);
    
    try {
      loadGame(entry.name, gameDir);
    } catch (err) {
      console.error(`[GameRegistry] Failed to load game "${entry.name}":`, err.message);
    }
  }

  console.log(`[GameRegistry] Loaded ${registry.size} game(s): ${[...registry.keys()].join(', ')}`);
}

/**
 * Load a single game from a directory.
 * @param {string} gameType - The game type identifier (folder name)
 * @param {string} gameDir  - Absolute path to the game directory
 */
function loadGame(gameType, gameDir) {
  const manifestPath = path.join(gameDir, 'manifest.json');
  const logicPath    = path.join(gameDir, 'logic.js');
  const publicPath   = path.join(gameDir, 'public');

  // Validate required files
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json in ${gameDir}`);
  }
  if (!fs.existsSync(logicPath)) {
    throw new Error(`Missing logic.js in ${gameDir}`);
  }

  // Load manifest
  const manifestRaw = fs.readFileSync(manifestPath, 'utf-8');
  const manifest    = JSON.parse(manifestRaw);

  // Validate manifest schema
  validateManifest(manifest, gameType);

  // Load logic module
  const logic = require(logicPath);

  // Validate logic interface
  validateLogicInterface(logic, gameType);

  // Register game
  registry.set(gameType, {
    manifest,
    logic,
    publicPath: fs.existsSync(publicPath) ? publicPath : null,
    dir: gameDir
  });

  console.log(`[GameRegistry] Registered game: ${manifest.name} (${gameType})`);
}

/**
 * Dynamically register a new game at runtime (for hot-loading or API-based registration).
 * @param {string} gameType  - Unique identifier for the game
 * @param {Object} manifest  - Game manifest object
 * @param {Object} logic     - Game logic module
 * @param {string} publicPath - Path to public assets (optional)
 */
function registerGame(gameType, manifest, logic, publicPath = null) {
  validateManifest(manifest, gameType);
  validateLogicInterface(logic, gameType);

  registry.set(gameType, { manifest, logic, publicPath, dir: null });
  console.log(`[GameRegistry] Dynamically registered game: ${manifest.name} (${gameType})`);
}

// ── Validation ────────────────────────────────────────────────────────────────

/**
 * Validate manifest.json schema.
 */
function validateManifest(manifest, gameType) {
  const required = ['id', 'name', 'version', 'minPlayers', 'maxPlayers'];
  
  for (const field of required) {
    if (manifest[field] === undefined) {
      throw new Error(`Missing required field "${field}" in manifest for game: ${gameType}`);
    }
  }

  if (manifest.id !== gameType) {
    console.warn(`[GameRegistry] Warning: manifest.id "${manifest.id}" differs from folder name "${gameType}"`);
  }

  if (typeof manifest.minPlayers !== 'number' || manifest.minPlayers < 1) {
    throw new Error(`Invalid minPlayers in manifest for game: ${gameType}`);
  }

  if (typeof manifest.maxPlayers !== 'number' || manifest.maxPlayers < manifest.minPlayers) {
    throw new Error(`Invalid maxPlayers in manifest for game: ${gameType}`);
  }
}

/**
 * Validate that the logic module implements the required interface.
 */
function validateLogicInterface(logic, gameType) {
  const requiredFunctions = [
    'createInitialState',
    'getPlayerSlots',
    'handleAction'
  ];

  for (const fn of requiredFunctions) {
    if (typeof logic[fn] !== 'function') {
      throw new Error(`Missing required function "${fn}" in logic.js for game: ${gameType}`);
    }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Get a registered game by type.
 * @param {string} gameType
 * @returns {{ manifest: Object, logic: Object, publicPath: string|null } | null}
 */
function getGame(gameType) {
  return registry.get(gameType) || null;
}

/**
 * Get all registered games.
 * @returns {Array<{ gameType: string, manifest: Object }>}
 */
function getAllGames() {
  const games = [];
  for (const [gameType, data] of registry.entries()) {
    games.push({
      gameType,
      manifest: data.manifest,
      publicPath: data.publicPath
    });
  }
  return games;
}

/**
 * Check if a game type exists.
 * @param {string} gameType
 * @returns {boolean}
 */
function hasGame(gameType) {
  return registry.has(gameType);
}

/**
 * Get game logic module.
 * @param {string} gameType
 * @returns {Object|null}
 */
function getGameLogic(gameType) {
  const game = registry.get(gameType);
  return game ? game.logic : null;
}

/**
 * Get game manifest.
 * @param {string} gameType
 * @returns {Object|null}
 */
function getManifest(gameType) {
  const game = registry.get(gameType);
  return game ? game.manifest : null;
}

/**
 * List available game types.
 * @returns {string[]}
 */
function listGameTypes() {
  return [...registry.keys()];
}

/**
 * Get public catalog of games (for client listing).
 * Returns sanitized data safe for public consumption.
 */
function getPublicCatalog() {
  const catalog = [];
  
  for (const [gameType, data] of registry.entries()) {
    const { manifest } = data;
    catalog.push({
      id:          manifest.id,
      name:        manifest.name,
      description: manifest.description || '',
      version:     manifest.version,
      minPlayers:  manifest.minPlayers,
      maxPlayers:  manifest.maxPlayers,
      thumbnail:   manifest.thumbnail || null,
      tags:        manifest.tags || [],
      author:      manifest.author || 'Unknown'
    });
  }

  return catalog;
}

// ── Module exports ────────────────────────────────────────────────────────────

module.exports = {
  loadAllGames,
  loadGame,
  registerGame,
  getGame,
  getAllGames,
  hasGame,
  getGameLogic,
  getManifest,
  listGameTypes,
  getPublicCatalog,
  GAMES_DIR
};
