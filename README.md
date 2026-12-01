# Sliding Tiles Solver — The Hive Winterfest

A fully client-side solver for **The Hive's Winterfest "Sliding Tiles" puzzle** (the 8×8 sliding
puzzle on the wall in the Winterfest hub). Upload a screenshot of the puzzle — from any angle,
distance, FOV or brightness — and the page tells you the exact sequence of tile taps that
completes it. The hidden tile appears at the **top-right corner** when you finish, exactly like in game.

There is also a **Windows auto-solver** that plays the puzzle for you in game: it captures
the screen, reuses this exact detection + solver pipeline, and taps W/A/S/D with a ~650 ms gap
per move. Toggle it with **F1**, stop it with the same key, quit with **F2**.
Non-technical players can grab the ready-made **`HiveWinterfestSolver.exe`** from the
[releases page](https://github.com/thendeiser/slidingtiles-solver-hive.github.io/releases)
— double-click it, press F1 in game, done (no Python, no installs). See
[`windows/README.md`](windows/README.md) for details.

> 100% of the work happens in your browser: no uploads, no server, no dependencies.
> You can also just download `index.html` + the `.js` files and open them locally.

## How to use

1. **Take a screenshot** of the puzzle in game (the whole board, any viewpoint).
2. Open the page and **drop the screenshot** into the upload box (or paste it with `Ctrl+V`).
   The board is detected automatically and shown as an 8×8 grid with the empty slot marked.
3. Press **Solve it**. Follow the move list one tap at a time — the current move is highlighted
   (row/column + direction), with a live board preview, prev/next buttons, autoplay and a
   "copy all moves" export.

If detection ever struggles with your shot, you can:
- **Adjust corners** — drag the four corners onto the board and it re-analyzes instantly.
- **Fix tiles manually** — click two tiles in the reconstructed board to swap them.

To have the computer do the tapping for you, see the [Windows auto-solver](windows/README.md):
either the one-file exe from the releases page (recommended) or the Python sources in
[`windows/`](windows/) (screen capture + W/A/S/D input, F1 start/stop, mid-run board verification).

## How it works

1. **Board detection** — pixels that look like puzzle artwork (vivid greens, cyans, blues,
   purples, magentas, whites, darks — as opposed to the brick/gold scene around it) form a
   blob; its convex hull gives the board quadrilateral.
2. **Perspective normalization** — the quadrilateral is perspective-warped to a canonical
   512×512 board. Corner positions are then refined by coordinate descent on tile-match quality,
   so the grid lands exactly on the tiles even for tilted views.
3. **Tile classification** — each of the 64 cells is described by brightness-invariant
   chromaticity + pattern features and matched against the reference (solved) artwork with a
   Hungarian assignment. One cell has no matching tile: that is the **empty slot**.
   A few tiles in the artwork look nearly identical; when their order is ambiguous the
   solver picks the arrangement that keeps the board solvable (parity check).
4. **Move search** — a row-by-row greedy solver (pair-BFS tile placement, classic end-of-row and
   endgame maneuvers, final 2×2 search) produces a complete legal move sequence, typically
   500–700 taps for a random scramble. Every solution is verified by replay before being shown.

## Files

| file | role |
| --- | --- |
| `index.html` | the page |
| `app.js` | UI wiring, rendering, move player |
| `pipeline.js` | board detection, warp, tile classification |
| `solver.js` | sliding-puzzle move search (63 tiles + blank) |
| `refgrid0.js` … `refgrid7.js` | quantized solved-board reference grid (64×64, 12-bit color), split into loadable chunks |
| `windows/` | the Windows auto-solver (Python port of the same pipeline + auto-play) |
| `.github/workflows/build-exe.yml` | builds `HiveWinterfestSolver.exe` and publishes it to the releases page on every push |

## Notes

- Tested against close-up, perspective and bright/dark screenshots of the puzzle.
- The reference board was rebuilt from the Winterfest artwork revision (the updated
  completed-puzzle image); the old pixel-identical tile pair is now distinct.
- The site is a plain static page: host it anywhere (GitHub Pages, local disk, …).
- The auto-solver's Python port is validated against `solver.js` move-by-move
  (`windows/selftest.py`) and end-to-end on a simulated board (`windows/simtest.py`).
- Not affiliated with The Hive; fan-made tool for the Winterfest event.
