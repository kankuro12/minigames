'use strict';

/**
 * BaseGame Interface
 * ──────────────────────────────────────────────────────────────────────────────
 * This file documents the required interface for game logic modules.
 * All games must implement these functions to work with the GameManager.
 * 
 * REQUIRED FUNCTIONS:
 * ──────────────────────────────────────────────────────────────────────────────
 * 
 * 1. createInitialState(gameId, options)
 *    Returns the initial game state object.
 *    @param {string} gameId - Unique game instance ID
 *    @param {Object} options - Game configuration options
 *    @returns {Object} - Initial state with minimal structure:
 *      {
 *        gameId: string,
 *        gameType: string,          // Game type identifier
 *        status: 'waiting'|'active'|'finished'|'paused',
 *        players: Array,            // Player array (can be empty initially)
 *        currentTurnIndex: number,  // Index of current player
 *        winners: Array,            // Winner player IDs in order
 *        lastActivity: number,      // Timestamp
 *        ...gameSpecificState
 *      }
 * 
 * 2. getPlayerSlots(manifest)
 *    Returns available player slot configuration.
 *    @param {Object} manifest - Game manifest
 *    @returns {{ colors: string[], maxPlayers: number }}
 * 
 * 3. handleAction(state, action)
 *    Process a game action and return new state.
 *    @param {Object} state   - Current game state
 *    @param {Object} action  - Action object { type: string, playerId: string, ...payload }
 *    @returns {Object} - { newState: Object, response: Object, broadcast: Object }
 *      - newState:  The updated game state
 *      - response:  Data to send back to the acting player
 *      - broadcast: Data to send to all players in the game
 * 
 * 4. createPlayerState(color, slot, name, playerId)
 *    Create initial state for a new player joining.
 *    @param {string} color    - Assigned color
 *    @param {number} slot     - Player slot index
 *    @param {string} name     - Player display name
 *    @param {string} playerId - Unique player ID
 *    @returns {Object} - Player state object
 * 
 * 5. validateAction(state, action)
 *    (Optional) Validate an action before processing.
 *    @param {Object} state  - Current state
 *    @param {Object} action - Proposed action
 *    @returns {{ valid: boolean, error?: string }}
 * 
 * 6. getPublicState(state)
 *    (Optional) Sanitize state for client transmission.
 *    @param {Object} state - Full game state
 *    @returns {Object} - Public-safe state
 * 
 * ACTION TYPES:
 * ──────────────────────────────────────────────────────────────────────────────
 * Standard action types that games may handle:
 * - 'roll'     : Dice roll (for dice-based games)
 * - 'move'     : Move a piece/token
 * - 'play'     : Play a card/tile
 * - 'pass'     : Skip turn
 * - 'surrender': Forfeit the game
 * - Custom game-specific actions
 * 
 * EXAMPLE IMPLEMENTATION:
 * ──────────────────────────────────────────────────────────────────────────────
 * 
 * module.exports = {
 *   createInitialState(gameId, options) {
 *     return {
 *       gameId,
 *       gameType: 'my-game',
 *       status: 'waiting',
 *       players: [],
 *       currentTurnIndex: 0,
 *       winners: [],
 *       lastActivity: Date.now(),
 *       // ... game-specific fields
 *     };
 *   },
 * 
 *   getPlayerSlots(manifest) {
 *     return {
 *       colors: ['red', 'blue', 'green', 'yellow'],
 *       maxPlayers: manifest.maxPlayers
 *     };
 *   },
 * 
 *   createPlayerState(color, slot, name, playerId) {
 *     return {
 *       playerId,
 *       name,
 *       color,
 *       slot,
 *       score: 0,
 *       connected: true
 *     };
 *   },
 * 
 *   handleAction(state, action) {
 *     switch (action.type) {
 *       case 'move':
 *         // Process move...
 *         return { newState, response: { success: true }, broadcast: { moved: true } };
 *       default:
 *         throw new Error(`Unknown action: ${action.type}`);
 *     }
 *   }
 * };
 */

// This file is for documentation only - no runtime exports needed
module.exports = {
  // Interface documentation
  INTERFACE_VERSION: '1.0.0'
};
