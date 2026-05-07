# Snake (Vanilla JS)

A fully playable classic Snake game built with **only** Vanilla JavaScript, HTML, and CSS. Rendering uses **HTML5 Canvas** and a **fixed-timestep** game loop for consistent gameplay with smooth animation.

## Features

- Canvas-rendered grid Snake
- Start screen, pause/resume, game over screen
- Arrow key controls + prevents instant reverse
- Food spawns only on empty cells
- Score + high score saved in `localStorage`
- Increasing speed as score increases
- Optional touch controls (D-pad + swipe) on mobile/touch layouts
- Lightweight native sound effects (Web Audio API; no external files)

## How to run locally

Because browsers restrict some features when opening files directly, run a tiny local server.

### Option A: Python (if installed)

From the `snake-vanilla/` folder:

```bash
python -m http.server 5500
```

Then open `http://localhost:5500`.

### Option B: Node (if installed)

```bash
npx serve .
```

## Controls

- Move: Arrow keys
- Pause/Resume: `P` or the Pause button
- Start/Restart: `Space` or Restart button

## Project structure

```
snake-vanilla/
  index.html
  styles.css
  game.js
  README.md
```

## Notes on the game loop (high-level)

The game uses `requestAnimationFrame` for rendering. Movement logic runs in **fixed time steps** (e.g. ~140ms at level 1) using an accumulator:

- Each animation frame, elapsed time is added to an accumulator.
- While the accumulator exceeds `stepMs`, the simulation advances one grid step.
- Rendering interpolates between the previous and current positions so motion feels smooth.

