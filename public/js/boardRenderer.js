/**
 * boardRenderer.js
 * Draws the full Ludo board on a <canvas> and updates piece positions.
 * Loaded as a plain script tag (no module system needed).
 */
(function () {
  'use strict';

  // ── Board constants ─────────────────────────────────────────────────────────
  const CELLS = 15;

  const COLORS_CSS = {
    red:    '#ef4444',
    blue:   '#3b82f6',
    green:  '#22c55e',
    yellow: '#eab308'
  };
  const COLORS_BG = {
    red:    '#450a0a',
    blue:   '#172554',
    green:  '#052e16',
    yellow: '#422006'
  };
  const COLORS_HOME = {
    red:    '#fee2e2',
    blue:   '#dbeafe',
    green:  '#dcfce7',
    yellow: '#fef9c3'
  };
  const COLORS_YARD_BG = {
    red:    '#7f1d1d',
    blue:   '#1e3a5f',
    green:  '#14532d',
    yellow: '#713f12'
  };

  // Main track [row,col] for squares 0-51 (must stay in sync with ludoLogic.js)
  const TRACK = [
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

  // Home columns [row,col] per color, index 0=first home square (progress 53)
  const HOME_PATH = {
    red:    [[7,1],[7,2],[7,3],[7,4],[7,5]],
    blue:   [[1,7],[2,7],[3,7],[4,7],[5,7]],
    green:  [[7,13],[7,12],[7,11],[7,10],[7,9]],
    yellow: [[13,7],[12,7],[11,7],[10,7],[9,7]]
  };

  // Yard piece positions [row,col] for the 4 pieces of each color
  const YARD_POS = {
    red:    [[10,10],[10,12],[12,10],[12,12]],
    blue:   [[1,10],[1,12],[3,10],[3,12]],
    green:  [[1,1],[1,3],[3,1],[3,3]],
    yellow: [[10,1],[10,3],[12,1],[12,3]]
  };

  // Safe squares (no capture)
  const SAFE = new Set([0,8,13,21,26,34,39,47]);

  // Start squares per color
  const START_SQ = { red:0, blue:13, green:26, yellow:39 };

  // ── Canvas setup ────────────────────────────────────────────────────────────

  let canvas, ctx, cellSize;

  function init(canvasEl) {
    canvas = canvasEl;
    resize();
    window.addEventListener('resize', () => { resize(); draw(window._ludoState); });
  }

  function resize() {
    const container = canvas.parentElement;
    const size = Math.min(container.clientWidth - 40, container.clientHeight - 40, 680);
    canvas.width  = size;
    canvas.height = size;
    cellSize = size / CELLS;
    ctx = canvas.getContext('2d');
  }

  // ── Drawing helpers ─────────────────────────────────────────────────────────

  function cell(row, col) {
    return { x: col * cellSize, y: row * cellSize, w: cellSize, h: cellSize };
  }

  function fillCell(row, col, color) {
    const { x, y, w, h } = cell(row, col);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }

  function strokeCell(row, col) {
    const { x, y, w, h } = cell(row, col);
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    ctx.lineWidth = .5;
    ctx.strokeRect(x + .25, y + .25, w - .5, h - .5);
  }

  function fillCircle(cx, cy, r, color, stroke) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function cellCenter(row, col) {
    return { cx: col * cellSize + cellSize / 2, cy: row * cellSize + cellSize / 2 };
  }

  // ── Board background ─────────────────────────────────────────────────────

  function drawBackground() {
    // Full board bg
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // ── Corner yard zones ──────────────────────────────────────────────────
    const corners = [
      { r: 0, c: 0,  color: 'green',  rows: 6, cols: 6 },
      { r: 0, c: 9,  color: 'blue',   rows: 6, cols: 6 },
      { r: 9, c: 0,  color: 'yellow', rows: 6, cols: 6 },
      { r: 9, c: 9,  color: 'red',    rows: 6, cols: 6 }
    ];
    for (const { r, c, color, rows, cols } of corners) {
      // Outer background
      ctx.fillStyle = COLORS_YARD_BG[color];
      ctx.fillRect(c * cellSize, r * cellSize, cols * cellSize, rows * cellSize);
      // Inner white yard circle area
      const margin = cellSize * .5;
      const x = c * cellSize + margin;
      const y = r * cellSize + margin;
      const w = cols * cellSize - margin * 2;
      const h = rows * cellSize - margin * 2;
      ctx.fillStyle = 'rgba(255,255,255,.12)';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, cellSize * .4);
      ctx.fill();
    }

    // ── Track squares ──────────────────────────────────────────────────────
    for (let i = 0; i < 52; i++) {
      const [row, col] = TRACK[i];
      fillCell(row, col, '#ffffff');
      strokeCell(row, col);
    }

    // ── Home column squares ────────────────────────────────────────────────
    for (const [color, squares] of Object.entries(HOME_PATH)) {
      for (const [row, col] of squares) {
        fillCell(row, col, COLORS_HOME[color]);
        strokeCell(row, col);
      }
    }

    // ── Start squares (colored) ────────────────────────────────────────────
    for (const [color, sq] of Object.entries(START_SQ)) {
      const [row, col] = TRACK[sq];
      fillCell(row, col, COLORS_CSS[color]);
      strokeCell(row, col);
      // Small star/home icon
      const { cx, cy } = cellCenter(row, col);
      ctx.fillStyle = 'rgba(255,255,255,.6)';
      ctx.font = `${cellSize * .45}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', cx, cy);
    }

    // ── Safe squares (shield) ──────────────────────────────────────────────
    for (const sq of SAFE) {
      if (Object.values(START_SQ).includes(sq)) continue; // already drawn
      const [row, col] = TRACK[sq];
      fillCell(row, col, '#e0e7ff');
      strokeCell(row, col);
      const { cx, cy } = cellCenter(row, col);
      ctx.fillStyle = '#6366f1';
      ctx.font = `${cellSize * .4}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('✦', cx, cy);
    }

    // ── Center finishing area ──────────────────────────────────────────────
    drawCenter();

    // ── Arrow indicators on start exit squares ─────────────────────────────
    const ARROWS = [
      { sq: 0,  dir: 'E' }, // red exits right
      { sq: 13, dir: 'S' }, // blue exits down
      { sq: 26, dir: 'W' }, // green exits left
      { sq: 39, dir: 'N' }  // yellow exits up
    ];
    // (arrows already implied by start square color, skip for cleanliness)
  }

  function drawCenter() {
    const startX = 6 * cellSize;
    const startY = 6 * cellSize;
    const size   = 3 * cellSize;

    // Draw 4 colored triangles meeting at center
    const triangles = [
      { color: COLORS_CSS.blue,   points: [[0,0],[3,0],[1.5,1.5]] }, // top
      { color: COLORS_CSS.green,  points: [[0,0],[0,3],[1.5,1.5]] }, // left
      { color: COLORS_CSS.yellow, points: [[0,3],[3,3],[1.5,1.5]] }, // bottom
      { color: COLORS_CSS.red,    points: [[3,0],[3,3],[1.5,1.5]] }  // right
    ];

    for (const { color, points } of triangles) {
      ctx.beginPath();
      ctx.moveTo(startX + points[0][0] * cellSize, startY + points[0][1] * cellSize);
      ctx.lineTo(startX + points[1][0] * cellSize, startY + points[1][1] * cellSize);
      ctx.lineTo(startX + points[2][0] * cellSize, startY + points[2][1] * cellSize);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }

    // Center star
    const cx = startX + size / 2;
    const cy = startY + size / 2;
    fillCircle(cx, cy, cellSize * .45, 'rgba(0,0,0,.3)');
    fillCircle(cx, cy, cellSize * .38, '#fff');
    ctx.fillStyle = '#374151';
    ctx.font = `bold ${cellSize * .45}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', cx, cy);
  }

  // ── Pieces ───────────────────────────────────────────────────────────────

  function drawPieces(state) {
    if (!state || !state.players) return;

    // Build occupancy map: boardKey -> [{color, pieceIdx}]
    const occupied = new Map();

    for (const player of state.players) {
      const color = player.color;
      for (let i = 0; i < player.pieces.length; i++) {
        const progress = player.pieces[i].progress;
        let key;

        if (progress === 0) {
          const [row, col] = YARD_POS[color][i];
          key = `Y_${row}_${col}`;
        } else if (progress <= 52) {
          const sq  = boardPosFromProgress(color, progress);
          const [row, col] = TRACK[sq];
          key = `T_${row}_${col}`;
        } else if (progress <= 57) {
          const idx = progress - 53;
          const [row, col] = HOME_PATH[color][idx];
          key = `H_${row}_${col}`;
        } else {
          key = `DONE_${color}_${i}`;
        }

        if (!occupied.has(key)) occupied.set(key, []);
        occupied.get(key).push({ color, pieceIdx: i, progress });
      }
    }

    // Draw stacked pieces per cell
    for (const [key, pieces] of occupied.entries()) {
      if (key.startsWith('DONE')) continue;

      let baseRow, baseCol, isYard = false;
      if (key.startsWith('Y_')) {
        const [,r,c] = key.split('_');
        baseRow = +r; baseCol = +c; isYard = true;
      } else if (key.startsWith('T_') || key.startsWith('H_')) {
        const [,r,c] = key.split('_');
        baseRow = +r; baseCol = +c;
      }

      const { cx, cy } = cellCenter(baseRow, baseCol);
      const count = pieces.length;

      if (count === 1) {
        drawPiece(cx, cy, cellSize * .34, pieces[0].color, false);
      } else {
        // Stack: offset pieces slightly
        const offsets = count === 2
          ? [[-0.18,0],[0.18,0]]
          : count === 3
          ? [[-0.2,-0.15],[0.2,-0.15],[0,0.18]]
          : [[-0.18,-0.18],[0.18,-0.18],[-0.18,0.18],[0.18,0.18]];

        for (let k = 0; k < count; k++) {
          const [dx, dy] = offsets[k] || [0, 0];
          drawPiece(cx + dx * cellSize, cy + dy * cellSize, cellSize * .26, pieces[k].color, count > 1);
        }
      }
    }
  }

  function drawPiece(cx, cy, r, color, small) {
    // Shadow
    fillCircle(cx + 1.5, cy + 1.5, r, 'rgba(0,0,0,.35)');
    // Body
    fillCircle(cx, cy, r, COLORS_CSS[color], '#fff');
    // Inner highlight
    fillCircle(cx - r * .25, cy - r * .25, r * .3, 'rgba(255,255,255,.5)');
    // Center dot
    fillCircle(cx, cy, r * .22, 'rgba(0,0,0,.4)');
  }

  // ── Highlights ───────────────────────────────────────────────────────────

  function drawHighlights(movable, state) {
    if (!movable || movable.length === 0 || !state) return;
    const player = state.players[state.currentTurnIndex];
    if (!player) return;

    for (const idx of movable) {
      const progress = player.pieces[idx].progress;
      let row, col;

      if (progress === 0) {
        [row, col] = YARD_POS[player.color][idx];
      } else if (progress <= 52) {
        const sq = boardPosFromProgress(player.color, progress);
        [row, col] = TRACK[sq];
      } else {
        const hi = progress - 53;
        [row, col] = HOME_PATH[player.color][hi];
      }

      const { cx, cy } = cellCenter(row, col);
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * .45, 0, Math.PI * 2);
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  function boardPosFromProgress(color, progress) {
    const starts = { red: 0, blue: 13, green: 26, yellow: 39 };
    return (starts[color] + progress - 1) % 52;
  }

  // ── Public API ────────────────────────────────────────────────────────────

  function draw(state, movable) {
    if (!ctx) return;
    drawBackground();
    drawPieces(state);
    if (movable) drawHighlights(movable, state);
  }

  // Expose on window
  window.BoardRenderer = { init, draw, resize };

})();
