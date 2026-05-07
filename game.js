/* Snake (Vanilla JS + Canvas)
   - Fixed-timestep simulation for grid-accurate logic
   - requestAnimationFrame rendering with interpolation for smoothness
   - Minimal, modular, beginner-friendly code
*/

(() => {
  'use strict';

  // ---------------------------
  // DOM
  // ---------------------------
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });

  const scoreEl = document.getElementById('scoreValue');
  const highScoreEl = document.getElementById('highScoreValue');
  const pauseBtn = document.getElementById('pauseBtn');
  const restartBtn = document.getElementById('restartBtn');

  const overlayEl = document.getElementById('overlay');
  const overlayTitleEl = document.getElementById('overlayTitle');
  const overlayBodyEl = document.getElementById('overlayBody');
  const overlayFooterEl = document.getElementById('overlayFooter');
  const overlayPrimaryBtn = document.getElementById('overlayPrimaryBtn');
  const overlaySecondaryBtn = document.getElementById('overlaySecondaryBtn');

  const touchControlsEl = document.getElementById('touchControls');

  // ---------------------------
  // Helpers
  // ---------------------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  function isTouchLayout() {
    // Not perfect, but good enough for showing the D-pad.
    return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  }

  function keyFromPos(p) {
    return `${p.x},${p.y}`;
  }

  function randomInt(min, maxInclusive) {
    return Math.floor(Math.random() * (maxInclusive - min + 1)) + min;
  }

  // ---------------------------
  // Storage (High Score)
  // ---------------------------
  const STORAGE_KEY = 'snake.highScore.v1';

  const HighScore = {
    get() {
      const raw = localStorage.getItem(STORAGE_KEY);
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    },
    set(n) {
      localStorage.setItem(STORAGE_KEY, String(n));
    },
  };

  // ---------------------------
  // Sound (native, no files)
  // ---------------------------
  class Sound {
    constructor() {
      this.enabled = true;
      this.ctx = null;
      this.master = null;
    }

    _ensure() {
      if (this.ctx) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        this.enabled = false;
        return;
      }
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.06; // subtle by default
      this.master.connect(this.ctx.destination);
    }

    // Browsers require user gesture before audio starts.
    unlock() {
      this._ensure();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
    }

    beep({ freq = 440, dur = 0.06, type = 'square', gain = 0.8 } = {}) {
      if (!this.enabled) return;
      this._ensure();
      if (!this.ctx) return;

      const t0 = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);

      // Fast attack, quick decay to avoid clicks
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(clamp(gain, 0.05, 1), t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      osc.connect(g);
      g.connect(this.master);

      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    eat() {
      this.beep({ freq: 740, dur: 0.07, type: 'square', gain: 0.9 });
      this.beep({ freq: 990, dur: 0.05, type: 'square', gain: 0.7 });
    }

    turn() {
      this.beep({ freq: 260, dur: 0.03, type: 'triangle', gain: 0.4 });
    }

    gameOver() {
      this.beep({ freq: 220, dur: 0.12, type: 'sawtooth', gain: 0.7 });
      this.beep({ freq: 140, dur: 0.16, type: 'sawtooth', gain: 0.7 });
    }
  }

  // ---------------------------
  // Input
  // ---------------------------
  const DIRS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };

  function isOpposite(a, b) {
    return a.x === -b.x && a.y === -b.y;
  }

  class Input {
    constructor(onDirection, onPauseToggle, onStartOrRestart) {
      this.onDirection = onDirection;
      this.onPauseToggle = onPauseToggle;
      this.onStartOrRestart = onStartOrRestart;
      this._boundKeyDown = (e) => this._onKeyDown(e);
      window.addEventListener('keydown', this._boundKeyDown);
    }

    destroy() {
      window.removeEventListener('keydown', this._boundKeyDown);
    }

    _onKeyDown(e) {
      const k = e.key;

      // Prevent page scrolling with arrow keys/space.
      if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight' || k === ' ') {
        e.preventDefault();
      }

      if (k === 'ArrowUp') return this.onDirection('up');
      if (k === 'ArrowDown') return this.onDirection('down');
      if (k === 'ArrowLeft') return this.onDirection('left');
      if (k === 'ArrowRight') return this.onDirection('right');

      if (k === 'p' || k === 'P') return this.onPauseToggle();
      if (k === ' ') return this.onStartOrRestart();
    }
  }

  // ---------------------------
  // Core game objects
  // ---------------------------
  class Snake {
    constructor(startPos, startDir) {
      // segments[0] is head
      this.segments = [startPos];
      this.prevSegments = [startPos]; // for interpolation (render smoothing)
      this.dir = startDir;
      this.nextDir = startDir;
      this.growBy = 0;
    }

    head() {
      return this.segments[0];
    }

    occupies(pos) {
      const k = keyFromPos(pos);
      for (const s of this.segments) {
        if (keyFromPos(s) === k) return true;
      }
      return false;
    }

    setDirection(dirVec) {
      // Prevent instant reverse to keep the game fair.
      if (isOpposite(this.dir, dirVec)) return false;
      this.nextDir = dirVec;
      return true;
    }

    step() {
      // Store previous positions for smooth rendering between steps.
      this.prevSegments = this.segments.map((p) => ({ x: p.x, y: p.y }));

      this.dir = this.nextDir;
      const h = this.head();
      const newHead = { x: h.x + this.dir.x, y: h.y + this.dir.y };
      this.segments.unshift(newHead);

      if (this.growBy > 0) {
        this.growBy -= 1;
      } else {
        this.segments.pop();
      }
    }

    grow(n = 1) {
      this.growBy += n;
    }
  }

  class Food {
    constructor(pos) {
      this.pos = pos;
      this.pulse = 0;
    }

    update(dt) {
      this.pulse = (this.pulse + dt * 3.6) % (Math.PI * 2);
    }
  }

  // ---------------------------
  // Game
  // ---------------------------
  const GameState = Object.freeze({
    start: 'start',
    running: 'running',
    paused: 'paused',
    gameOver: 'gameOver',
  });

  class Game {
    constructor() {
      // Logical grid size. Canvas is resized to fit, but the game stays on this grid.
      this.gridW = 24;
      this.gridH = 24;

      // Simulation timing
      this.baseStepMs = 140; // starting speed
      this.minStepMs = 62;   // max difficulty cap
      this.stepMs = this.baseStepMs;
      this.accumMs = 0;
      this.lastTs = 0;

      // Rendering metrics (computed from canvas size)
      this.cell = 20;
      this.pad = 14; // inner padding inside canvas
      this.boardPx = { x: 0, y: 0, w: 0, h: 0 };

      this.sound = new Sound();
      this.state = GameState.start;
      this.overlayMode = 'start';        // 'start' | 'paused' | 'gameOver' | 'help' | 'hidden'
      this.overlayReturnMode = 'start';  // where to go back after help

      this.score = 0;
      this.highScore = HighScore.get();
      this._syncScoreUI();

      this.snake = null;
      this.food = null;

      // Queue a single direction change per simulation step (classic feel)
      this.pendingDirName = null;

      this._input = new Input(
        (dirName) => this.queueDirection(dirName),
        () => this.togglePause(),
        () => this.startOrRestart()
      );

      this._bindUI();
      this._bindTouchControls();
      this._resizeCanvasToContainer();
      window.addEventListener('resize', () => this._resizeCanvasToContainer());

      this._setOverlayStart();
      this._loop = (ts) => this._frame(ts);
      requestAnimationFrame(this._loop);
    }

    _bindUI() {
      pauseBtn.addEventListener('click', () => {
        this.sound.unlock();
        this.togglePause();
      });
      restartBtn.addEventListener('click', () => {
        this.sound.unlock();
        this.restart();
      });
      overlayPrimaryBtn.addEventListener('click', () => {
        this.sound.unlock();
        if (this.overlayMode === 'help') return this._closeHelp();
        this.startOrRestart();
      });
      overlaySecondaryBtn.addEventListener('click', () => {
        this.sound.unlock();
        if (this.overlayMode === 'help') {
          if (this.overlayReturnMode === 'paused' && overlaySecondaryBtn.textContent === 'Restart') return this.restart();
          return this._closeHelp();
        }
        if (this.overlayMode === 'paused') return this.restart();
        this._showHelp();
      });
    }

    _bindTouchControls() {
      // Simple D-pad buttons (optional)
      if (!touchControlsEl) return;
      touchControlsEl.setAttribute('aria-hidden', isTouchLayout() ? 'false' : 'true');

      const onPad = (e) => {
        const btn = e.target.closest('button[data-dir]');
        if (!btn) return;
        this.sound.unlock();
        const dir = btn.getAttribute('data-dir');
        this.queueDirection(dir);
      };

      touchControlsEl.addEventListener('click', onPad);
      touchControlsEl.addEventListener('touchstart', onPad, { passive: true });

      // Swipe controls (also optional)
      let start = null;
      const onStart = (e) => {
        const t = e.touches ? e.touches[0] : e;
        start = { x: t.clientX, y: t.clientY, t: performance.now() };
      };
      const onEnd = (e) => {
        if (!start) return;
        const t = e.changedTouches ? e.changedTouches[0] : e;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        const dt = performance.now() - start.t;
        start = null;
        if (dt > 450) return;
        const ax = Math.abs(dx);
        const ay = Math.abs(dy);
        if (Math.max(ax, ay) < 30) return;

        this.sound.unlock();
        if (ax > ay) this.queueDirection(dx > 0 ? 'right' : 'left');
        else this.queueDirection(dy > 0 ? 'down' : 'up');
      };

      canvas.addEventListener('touchstart', onStart, { passive: true });
      canvas.addEventListener('touchend', onEnd, { passive: true });
    }

    _resizeCanvasToContainer() {
      // Match internal resolution to displayed size for crisp rendering.
      const wrap = canvas.parentElement;
      if (!wrap) return;

      const rect = wrap.getBoundingClientRect();
      const cssSize = Math.floor(Math.min(rect.width, 860)); // keep reasonable
      const dpr = window.devicePixelRatio || 1;

      canvas.style.width = `${cssSize}px`;
      canvas.style.height = `${cssSize}px`;

      canvas.width = Math.floor(cssSize * dpr);
      canvas.height = Math.floor(cssSize * dpr);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._computeBoardMetrics(cssSize, cssSize);
    }

    _computeBoardMetrics(w, h) {
      const pad = this.pad;
      const usableW = Math.max(1, w - pad * 2);
      const usableH = Math.max(1, h - pad * 2);
      const cell = Math.floor(Math.min(usableW / this.gridW, usableH / this.gridH));
      this.cell = Math.max(10, cell);

      const boardW = this.cell * this.gridW;
      const boardH = this.cell * this.gridH;
      const ox = Math.floor((w - boardW) / 2);
      const oy = Math.floor((h - boardH) / 2);
      this.boardPx = { x: ox, y: oy, w: boardW, h: boardH };
    }

    _syncScoreUI() {
      scoreEl.textContent = String(this.score);
      highScoreEl.textContent = String(this.highScore);
    }

    _setOverlayStart() {
      overlayEl.classList.remove('hidden');
      this.overlayMode = 'start';
      overlayTitleEl.textContent = 'SNAKE';
      overlayBodyEl.innerHTML = `Press <kbd>Space</kbd> to start.<br/>Use arrow keys to move.`;
      overlayFooterEl.textContent = 'Tip: Press P to pause.';
      overlayPrimaryBtn.textContent = 'Start';
      overlaySecondaryBtn.textContent = 'How to play';
    }

    _setOverlayPaused() {
      overlayEl.classList.remove('hidden');
      this.overlayMode = 'paused';
      overlayTitleEl.textContent = 'Paused';
      overlayBodyEl.innerHTML = `Press <kbd>P</kbd> to resume.`;
      overlayFooterEl.textContent = 'You can also press the Pause button.';
      overlayPrimaryBtn.textContent = 'Resume';
      overlaySecondaryBtn.textContent = 'Restart';
    }

    _setOverlayGameOver() {
      overlayEl.classList.remove('hidden');
      this.overlayMode = 'gameOver';
      overlayTitleEl.textContent = 'Game Over';
      overlayBodyEl.innerHTML =
        `Final score: <strong>${this.score}</strong><br/>Press <kbd>Space</kbd> to try again.`;
      overlayFooterEl.textContent = 'Avoid walls and your own tail.';
      overlayPrimaryBtn.textContent = 'Restart';
      overlaySecondaryBtn.textContent = 'How to play';
    }

    _hideOverlay() {
      overlayEl.classList.add('hidden');
      this.overlayMode = 'hidden';
    }

    _showHelp() {
      // Remember what we were showing so "Close" returns to it.
      this.overlayReturnMode = this.overlayMode;
      this.overlayMode = 'help';
      overlayEl.classList.remove('hidden');
      overlayTitleEl.textContent = 'How to play';
      overlayBodyEl.innerHTML = `
        <div style="display:grid; gap:8px;">
          <div><strong>Move</strong>: Arrow keys (or swipe / D-pad on mobile)</div>
          <div><strong>Pause</strong>: <kbd>P</kbd></div>
          <div><strong>Restart</strong>: <kbd>Space</kbd></div>
          <div><strong>Goal</strong>: Eat food to grow. Speed increases with score.</div>
        </div>
      `;
      overlayFooterEl.textContent = 'Good luck.';
      overlayPrimaryBtn.textContent = 'Close';
      overlaySecondaryBtn.textContent = this.overlayReturnMode === 'paused' ? 'Restart' : 'Close';
    }

    _closeHelp() {
      // Return to the overlay that was open before the help panel.
      if (this.overlayReturnMode === 'paused') return this._setOverlayPaused();
      if (this.overlayReturnMode === 'gameOver') return this._setOverlayGameOver();
      if (this.overlayReturnMode === 'start') return this._setOverlayStart();
      // If we came from "hidden" (running), close overlay.
      this._hideOverlay();
    }

    startOrRestart() {
      if (this.state === GameState.running) return;
      if (this.state === GameState.paused) return this.togglePause();
      if (this.state === GameState.start) return this.start();
      if (this.state === GameState.gameOver) return this.restart();
    }

    start() {
      this.restart();
      this.state = GameState.running;
      this._hideOverlay();
    }

    restart() {
      this.score = 0;
      this.stepMs = this.baseStepMs;
      this.accumMs = 0;
      this.pendingDirName = null;
      this._syncScoreUI();

      const startPos = { x: Math.floor(this.gridW / 2), y: Math.floor(this.gridH / 2) };
      this.snake = new Snake(startPos, DIRS.right);
      this.snake.grow(2); // start length feels nicer than 1

      this.food = new Food(this._spawnFoodPos());
      this.state = GameState.start;
      pauseBtn.textContent = 'Pause';
      this._setOverlayStart();
    }

    togglePause() {
      if (this.state === GameState.start || this.state === GameState.gameOver) return;
      if (this.state === GameState.running) {
        this.state = GameState.paused;
        pauseBtn.textContent = 'Resume';
        this._setOverlayPaused();
        return;
      }
      if (this.state === GameState.paused) {
        this.state = GameState.running;
        pauseBtn.textContent = 'Pause';
        this._hideOverlay();
        return;
      }
    }

    queueDirection(dirName) {
      if (!DIRS[dirName]) return;
      if (this.state === GameState.start) {
        this.start();
      }
      if (this.state !== GameState.running) return;

      // Only allow one turn per sim-step, otherwise rapid inputs can feel unfair.
      this.pendingDirName = dirName;
    }

    _spawnFoodPos() {
      // Ensure food never spawns inside the snake.
      const occupied = new Set(this.snake.segments.map(keyFromPos));
      const maxTries = this.gridW * this.gridH * 2;
      for (let i = 0; i < maxTries; i++) {
        const p = { x: randomInt(0, this.gridW - 1), y: randomInt(0, this.gridH - 1) };
        if (!occupied.has(keyFromPos(p))) return p;
      }

      // Fallback (should be rare): scan for any free cell.
      for (let y = 0; y < this.gridH; y++) {
        for (let x = 0; x < this.gridW; x++) {
          const p = { x, y };
          if (!occupied.has(keyFromPos(p))) return p;
        }
      }
      return { x: 0, y: 0 };
    }

    _updateDifficulty() {
      // Speed up gradually as score increases.
      // This curve keeps early levels readable, later levels more challenging.
      const s = this.score;
      const speedUp = Math.floor(s / 4) * 7 + Math.floor(s / 12) * 6;
      this.stepMs = clamp(this.baseStepMs - speedUp, this.minStepMs, this.baseStepMs);
    }

    _frame(ts) {
      if (!this.lastTs) this.lastTs = ts;
      const dtMs = Math.min(60, ts - this.lastTs); // clamp to avoid huge jumps on tab-switch
      this.lastTs = ts;

      // Update "cosmetic" animations even when paused (food pulse etc.)
      if (this.food) this.food.update(dtMs / 1000);

      if (this.state === GameState.running) {
        this.accumMs += dtMs;

        // Run simulation in fixed steps.
        while (this.accumMs >= this.stepMs) {
          this._stepSim();
          this.accumMs -= this.stepMs;
        }
      }

      // Render with interpolation between previous and current sim step.
      const alpha = this.state === GameState.running ? this.accumMs / this.stepMs : 1;
      this._render(clamp(alpha, 0, 1));

      requestAnimationFrame(this._loop);
    }

    _stepSim() {
      if (!this.snake) return;

      // Apply queued direction change (if valid).
      if (this.pendingDirName) {
        const ok = this.snake.setDirection(DIRS[this.pendingDirName]);
        if (ok) this.sound.turn();
        this.pendingDirName = null;
      }

      this.snake.step();

      const head = this.snake.head();

      // Wall collision
      if (head.x < 0 || head.y < 0 || head.x >= this.gridW || head.y >= this.gridH) {
        return this._doGameOver();
      }

      // Self collision (head into any body segment)
      const headKey = keyFromPos(head);
      for (let i = 1; i < this.snake.segments.length; i++) {
        if (keyFromPos(this.snake.segments[i]) === headKey) {
          return this._doGameOver();
        }
      }

      // Food
      if (this.food && head.x === this.food.pos.x && head.y === this.food.pos.y) {
        this.score += 1;
        this.snake.grow(1);
        this._updateDifficulty();
        this.sound.eat();

        if (this.score > this.highScore) {
          this.highScore = this.score;
          HighScore.set(this.highScore);
        }
        this._syncScoreUI();

        this.food.pos = this._spawnFoodPos();
      }
    }

    _doGameOver() {
      this.state = GameState.gameOver;
      pauseBtn.textContent = 'Pause';
      this.sound.gameOver();
      this._setOverlayGameOver();
    }

    _render(alpha) {
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 640;

      // Background fill (alpha:false context -> faster, no blending with page)
      ctx.fillStyle = '#0b0f14';
      ctx.fillRect(0, 0, w, h);

      this._drawBoard(w, h);
      if (!this.snake || !this.food) return;

      this._drawFood(alpha);
      this._drawSnake(alpha);

      // Subtle HUD inside canvas (retro-ish)
      this._drawCanvasHUD();
    }

    _drawBoard(w, h) {
      const b = this.boardPx;

      // Soft vignette
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.62);
      grad.addColorStop(0, 'rgba(102,255,153,0.05)');
      grad.addColorStop(0.35, 'rgba(106,166,255,0.04)');
      grad.addColorStop(1, 'rgba(0,0,0,0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Board background
      ctx.fillStyle = 'rgba(8,12,16,0.75)';
      ctx.fillRect(b.x, b.y, b.w, b.h);

      // Grid (light)
      ctx.strokeStyle = 'rgba(255,255,255,0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < this.gridW; x++) {
        const px = b.x + x * this.cell + 0.5;
        ctx.moveTo(px, b.y);
        ctx.lineTo(px, b.y + b.h);
      }
      for (let y = 1; y < this.gridH; y++) {
        const py = b.y + y * this.cell + 0.5;
        ctx.moveTo(b.x, py);
        ctx.lineTo(b.x + b.w, py);
      }
      ctx.stroke();

      // Border
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
    }

    _cellRect(p, inset = 0) {
      const b = this.boardPx;
      return {
        x: b.x + p.x * this.cell + inset,
        y: b.y + p.y * this.cell + inset,
        w: this.cell - inset * 2,
        h: this.cell - inset * 2,
      };
    }

    _roundRect(x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }

    _drawFood() {
      const p = this.food.pos;
      const r = this._cellRect(p, Math.max(2, Math.floor(this.cell * 0.16)));

      const pulse = 0.5 + 0.5 * Math.sin(this.food.pulse);
      const glow = lerp(0.15, 0.38, pulse);

      // Glow
      ctx.fillStyle = `rgba(255,77,109,${glow})`;
      this._roundRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 8);
      ctx.fill();

      // Core
      const grad = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
      grad.addColorStop(0, 'rgba(255,77,109,0.98)');
      grad.addColorStop(1, 'rgba(255,175,95,0.95)');
      ctx.fillStyle = grad;
      this._roundRect(r.x, r.y, r.w, r.h, 8);
      ctx.fill();
    }

    _drawSnake(alpha) {
      const segs = this.snake.segments;
      const prev = this.snake.prevSegments;

      // Body first, then head on top.
      for (let i = segs.length - 1; i >= 0; i--) {
        const curr = segs[i];
        const prevP = prev[i] || curr;

        // Interpolate segment position between previous and current sim step.
        const x = lerp(prevP.x, curr.x, alpha);
        const y = lerp(prevP.y, curr.y, alpha);
        const rect = this._cellRect({ x, y }, Math.max(1, Math.floor(this.cell * 0.12)));

        const isHead = i === 0;
        const shade = isHead ? 1 : clamp(1 - i * 0.04, 0.55, 0.95);

        const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
        grad.addColorStop(0, `rgba(102,255,153,${0.92 * shade})`);
        grad.addColorStop(1, `rgba(106,166,255,${0.75 * shade})`);
        ctx.fillStyle = grad;
        this._roundRect(rect.x, rect.y, rect.w, rect.h, isHead ? 10 : 8);
        ctx.fill();

        // Head eyes (tiny detail, still minimal)
        if (isHead) this._drawEyes(rect);
      }
    }

    _drawEyes(headRect) {
      const d = this.snake.dir;
      const size = Math.max(2, Math.floor(this.cell * 0.12));
      const inset = Math.floor(this.cell * 0.22);
      const cx = headRect.x + headRect.w / 2;
      const cy = headRect.y + headRect.h / 2;

      // Offset eyes forward slightly in movement direction.
      const fx = d.x * Math.floor(this.cell * 0.08);
      const fy = d.y * Math.floor(this.cell * 0.08);

      // Perpendicular axis
      const px = -d.y;
      const py = d.x;

      const ex1 = cx + fx + px * inset * 0.42;
      const ey1 = cy + fy + py * inset * 0.42;
      const ex2 = cx + fx - px * inset * 0.42;
      const ey2 = cy + fy - py * inset * 0.42;

      ctx.fillStyle = 'rgba(11,15,20,0.85)';
      ctx.beginPath();
      ctx.arc(ex1, ey1, size, 0, Math.PI * 2);
      ctx.arc(ex2, ey2, size, 0, Math.PI * 2);
      ctx.fill();
    }

    _drawCanvasHUD() {
      const b = this.boardPx;
      ctx.save();
      ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono","Courier New", monospace';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText(`SCORE ${this.score}`, b.x + 10, b.y + 18);
      ctx.fillStyle = 'rgba(255,255,255,0.40)';
      ctx.fillText(`SPD ${Math.round(1000 / this.stepMs)}x`, b.x + 10, b.y + 34);
      ctx.restore();
    }
  }

  // ---------------------------
  // Boot
  // ---------------------------
  const game = new Game();

  // Keep touch controls aria state updated on resize/orientation.
  window.addEventListener('resize', () => {
    if (touchControlsEl) touchControlsEl.setAttribute('aria-hidden', isTouchLayout() ? 'false' : 'true');
  });
})();
