/**
 * Snake Battle - Controller
 */

const socket = io();

// Get game ID from URL
const params = new URLSearchParams(window.location.search);
const gameId = params.get('gameId');

// State
let playerId = null;
let playerInfo = null;
let gameState = null;
let isReady = false;

// Screens
const screens = {
  join: document.getElementById('join-screen'),
  waiting: document.getElementById('waiting-screen'),
  game: document.getElementById('game-screen'),
  dead: document.getElementById('dead-screen'),
  result: document.getElementById('result-screen')
};

// Show a specific screen
function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  if (screens[name]) {
    screens[name].classList.add('active');
  }
}

// Initialize
function init() {
  if (!gameId) {
    alert('No game ID provided');
    return;
  }
  
  document.getElementById('display-game-id').textContent = gameId;
  
  // Join form
  document.getElementById('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('player-name').value.trim();
    if (name) {
      joinGame(name);
    }
  });
  
  // Ready button
  document.getElementById('ready-btn').addEventListener('click', () => {
    if (!isReady) {
      socket.emit('gameAction', { gameId, playerId, action: { type: 'ready' } });
      isReady = true;
      document.getElementById('ready-btn').textContent = 'Waiting...';
      document.getElementById('ready-btn').classList.add('ready');
    }
  });
  
  // D-pad buttons
  document.querySelectorAll('.dpad-btn[data-direction]').forEach(btn => {
    btn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const direction = btn.dataset.direction;
      sendDirection(direction);
    });
    
    btn.addEventListener('click', () => {
      const direction = btn.dataset.direction;
      sendDirection(direction);
    });
  });
  
  // Keyboard controls
  document.addEventListener('keydown', (e) => {
    const keyMap = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      w: 'up',
      s: 'down',
      a: 'left',
      d: 'right'
    };
    
    const direction = keyMap[e.key];
    if (direction) {
      e.preventDefault();
      sendDirection(direction);
    }
  });
}

// Join game
function joinGame(name) {
  socket.emit('joinGame', { 
    gameId, 
    role: 'controller',
    playerName: name 
  });
}

// Send direction
function sendDirection(direction) {
  if (!playerId || !gameState || gameState.status !== 'active') return;
  
  const player = (gameState.players || []).find(p => p.playerId === playerId);
  if (!player || !player.snake || !player.snake.alive) return;
  
  socket.emit('gameAction', { 
    gameId, 
    playerId, 
    action: { type: 'direction', direction } 
  });
}

// Update game HUD
function updateHUD() {
  if (!gameState || !playerId) return;
  
  const player = (gameState.players || []).find(p => p.playerId === playerId);
  if (player && player.snake) {
    document.getElementById('snake-length').textContent = player.snake.body.length;
  }
  
  const seconds = Math.ceil(gameState.timeRemaining / 1000);
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  document.getElementById('time-remaining').textContent = 
    `${mins}:${secs.toString().padStart(2, '0')}`;
}

// Update waiting screen
function updateWaiting() {
  if (!gameState) return;
  
  const players = gameState.players || [];
  const count = players.length;
  const readyCount = players.filter(p => p.ready).length;
  
  document.getElementById('players-waiting').innerHTML = 
    `<span>${readyCount}/${count} players ready</span>`;
}

// Handle game state updates
function handleGameState(state) {
  gameState = state;
  
  if (!playerId) return;
  
  const player = (state.players || []).find(p => p.playerId === playerId);
  const snake = player ? player.snake : null;
  
  if (state.status === 'waiting') {
    updateWaiting();
  } else if (state.status === 'active') {
    updateHUD();
    
    // Check if we died
    if (snake && !snake.alive && screens.game.classList.contains('active')) {
      document.getElementById('final-length').textContent = snake.body.length;
      showScreen('dead');
    }
  } else if (state.status === 'finished') {
    showResult(state);
  }
}

// Show result screen
function showResult(state) {
  const winner = state.winners && state.winners[0];
  if (winner) {
    document.getElementById('winner-name').textContent = winner.name;
    document.getElementById('winner-length').textContent = winner.length;
    
    // Check if we won
    if (winner.playerId === playerId) {
      document.getElementById('result-icon').textContent = '🏆';
      document.getElementById('result-title').textContent = 'You Win!';
    } else {
      document.getElementById('result-icon').textContent = '🎮';
      document.getElementById('result-title').textContent = 'Game Over';
    }
  }
  
  showScreen('result');
}

// Socket events
socket.on('connect', () => {
  console.log('Connected to server');
});

socket.on('joined', (data) => {
  console.log('Joined game:', data);
  playerId = data.playerId;
  playerInfo = data.player;
  
  // Update UI with player info
  document.getElementById('player-display-name').textContent = playerInfo.name;
  document.getElementById('player-color').style.background = playerInfo.colorHex || playerInfo.color;
  
  showScreen('waiting');
});

socket.on('gameState', (state) => {
  handleGameState(state);
  
  // Transition to game screen when game starts
  if (state.status === 'active' && !screens.game.classList.contains('active') && 
      !screens.dead.classList.contains('active')) {
    showScreen('game');
  }
});

socket.on('error', (err) => {
  console.error('Socket error:', err);
  alert(err.message || 'Connection error');
});

// Initialize on load
init();
