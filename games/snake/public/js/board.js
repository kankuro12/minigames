/**
 * Snake Battle - Board View
 */

const socket = io();

// Get game ID from URL
const params = new URLSearchParams(window.location.search);
const gameId = params.get('gameId');

if (!gameId) {
  document.getElementById('status-text').textContent = 'No game ID provided';
}

// Canvas setup
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

// Game state
let gameState = null;
const CELL_SIZE = 20;

// Colors
const COLORS = {
  background: '#12141a',
  grid: '#1a1d25',
  food: '#fbbf24',
  foodGlow: 'rgba(251, 191, 36, 0.3)'
};

// Initialize canvas size
function initCanvas() {
  if (gameState) {
    canvas.width = gameState.gridWidth * CELL_SIZE;
    canvas.height = gameState.gridHeight * CELL_SIZE;
  } else {
    canvas.width = 800;
    canvas.height = 600;
  }
}

// Draw the game
function draw() {
  if (!gameState) return;

  // Clear canvas
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw grid
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 0.5;
  for (let x = 0; x <= gameState.gridWidth; x++) {
    ctx.beginPath();
    ctx.moveTo(x * CELL_SIZE, 0);
    ctx.lineTo(x * CELL_SIZE, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y <= gameState.gridHeight; y++) {
    ctx.beginPath();
    ctx.moveTo(0, y * CELL_SIZE);
    ctx.lineTo(canvas.width, y * CELL_SIZE);
    ctx.stroke();
  }

  // Draw food
  for (const food of gameState.food) {
    const x = food.x * CELL_SIZE + CELL_SIZE / 2;
    const y = food.y * CELL_SIZE + CELL_SIZE / 2;
    
    // Glow effect
    ctx.fillStyle = COLORS.foodGlow;
    ctx.beginPath();
    ctx.arc(x, y, CELL_SIZE * 0.8, 0, Math.PI * 2);
    ctx.fill();
    
    // Food circle
    ctx.fillStyle = COLORS.food;
    ctx.beginPath();
    ctx.arc(x, y, CELL_SIZE * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw snakes
  for (const player of gameState.players) {
    if (!player || !player.snake) continue;

    const snake = player.snake;
    const color = player.colorHex || player.color;
    const alpha = snake.alive ? 1 : 0.3;

    for (let i = 0; i < snake.body.length; i++) {
      const segment = snake.body[i];
      const x = segment.x * CELL_SIZE;
      const y = segment.y * CELL_SIZE;
      
      // Body segment
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      
      if (i === 0) {
        // Head - larger and rounded
        ctx.beginPath();
        ctx.roundRect(x + 1, y + 1, CELL_SIZE - 2, CELL_SIZE - 2, 6);
        ctx.fill();
        
        // Eyes
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x + CELL_SIZE * 0.35, y + CELL_SIZE * 0.35, 3, 0, Math.PI * 2);
        ctx.arc(x + CELL_SIZE * 0.65, y + CELL_SIZE * 0.35, 3, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.fillStyle = '#000';
        ctx.beginPath();
        ctx.arc(x + CELL_SIZE * 0.35, y + CELL_SIZE * 0.35, 1.5, 0, Math.PI * 2);
        ctx.arc(x + CELL_SIZE * 0.65, y + CELL_SIZE * 0.35, 1.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Body - slightly smaller
        const shrink = Math.min(i * 0.3, 3);
        ctx.beginPath();
        ctx.roundRect(
          x + 2 + shrink / 2, 
          y + 2 + shrink / 2, 
          CELL_SIZE - 4 - shrink, 
          CELL_SIZE - 4 - shrink, 
          4
        );
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}

// Update timer display
function updateTimer() {
  if (!gameState) return;
  
  const timerEl = document.getElementById('timer');
  const seconds = Math.ceil(gameState.timeRemaining / 1000);
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  timerEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
  
  timerEl.classList.remove('warning', 'danger');
  if (seconds <= 10) {
    timerEl.classList.add('danger');
  } else if (seconds <= 30) {
    timerEl.classList.add('warning');
  }
}

// Update players list
function updatePlayers() {
  if (!gameState) return;
  
  const listEl = document.getElementById('players-list');
  const players = gameState.players || [];
  
  if (players.length === 0) {
    listEl.innerHTML = '<div class="waiting">Waiting for players...</div>';
    return;
  }
  
  listEl.innerHTML = players.map(player => {
    const snake = player.snake;
    const length = snake ? snake.body.length : 0;
    const color = player.colorHex || player.color;
    let statusClass = '';
    let statusText = 'Waiting';
    
    if (gameState.status === 'waiting') {
      statusClass = player.ready ? 'ready' : '';
      statusText = player.ready ? 'Ready!' : 'Not ready';
    } else if (gameState.status === 'active') {
      statusClass = snake?.alive ? '' : 'dead';
      statusText = snake?.alive ? 'Playing' : 'Dead';
    } else {
      statusText = 'Finished';
    }
    
    return `
      <div class="player-card" style="border-color: ${color}">
        <div class="player-color" style="background: ${color}"></div>
        <div class="player-info">
          <div class="player-name">${escapeHtml(player.name)}</div>
          <div class="player-status ${statusClass}">${statusText}</div>
        </div>
        <div class="player-score">${length}</div>
      </div>
    `;
  }).join('');
}

// Update status overlay
function updateStatus() {
  const overlay = document.getElementById('status-overlay');
  const text = document.getElementById('status-text');
  
  if (!gameState) {
    overlay.classList.remove('hidden');
    text.textContent = 'Connecting...';
    return;
  }
  
  if (gameState.status === 'waiting') {
    overlay.classList.remove('hidden');
    const players = gameState.players || [];
    const playerCount = players.length;
    const readyCount = players.filter(p => p.ready).length;
    text.textContent = playerCount === 0 
      ? 'Waiting for players to join...'
      : `${readyCount}/${playerCount} players ready`;
  } else if (gameState.status === 'active') {
    overlay.classList.add('hidden');
  } else if (gameState.status === 'finished') {
    overlay.classList.add('hidden');
    showWinner();
  }
}

// Show winner modal
function showWinner() {
  if (!gameState || !gameState.winners || gameState.winners.length === 0) return;
  
  const winner = gameState.winners[0];
  document.getElementById('winner-name').textContent = winner.name;
  document.getElementById('winner-score').textContent = `Snake Length: ${winner.length}`;
  document.getElementById('winner-overlay').classList.add('active');
}

// Load QR code
function loadQR() {
  if (!gameId) return;
  document.getElementById('qr-image').src = `/api/game/${gameId}/qr`;
  document.getElementById('game-id').textContent = gameId;
}

// Escape HTML
function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// Socket events
socket.on('connect', () => {
  console.log('Connected to server');
  if (gameId) {
    socket.emit('joinGame', { gameId, role: 'board' });
  }
});

socket.on('gameState', (state) => {
  console.log('Game state:', state);
  gameState = state;
  
  if (!canvas.width || canvas.width !== state.gridWidth * CELL_SIZE) {
    initCanvas();
  }
  
  draw();
  updateTimer();
  updatePlayers();
  updateStatus();
});

socket.on('error', (err) => {
  console.error('Socket error:', err);
  document.getElementById('status-text').textContent = err.message || 'Connection error';
});

// Initialize
initCanvas();
loadQR();

// Animation loop for smooth updates
function animate() {
  if (gameState && gameState.state === 'playing') {
    updateTimer();
  }
  requestAnimationFrame(animate);
}
animate();
