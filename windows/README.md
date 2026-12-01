# Windows auto-solver

Automates the Winterfest sliding-tiles puzzle end to end: it captures the
screen, detects the scrambled board with the exact pipeline from the web page
(same mask/blob/hull/perspective-warp/tile-classification code, ported to
numpy), solves it, and presses the movement keys for you.

    W = UP, S = DOWN, A = LEFT, D = RIGHT

Keys are injected as DirectInput-style scan-code events and held ~120 ms
like a real keypress -- exactly the kind of key event Minecraft Bedrock
registers. If the game still misses them, F3 walks the other backends; and
if the board does not change at all while keys are being sent, the solver
notices, says so and switches the backend by itself.

After every move it waits out the tile slide animation (default 650 ms), and
every 8 moves it re-captures the screen and re-classifies the board to make
sure everything still matches the plan; if anything drifted it re-detects and
re-plans automatically. Press F1 to start, F1 again to stop.

## Easy way (no installs, no terminal)

1. Download **`HiveWinterfestSolver.exe`** from the
   [releases page](https://github.com/thendeiser/slidingtiles-solver-hive.github.io/releases)
   (it is built automatically from this code).
2. Double-click it. If Windows SmartScreen shows "Windows protected your PC",
   click **More info → Run anyway** (the exe is simply unsigned).
3. Open the puzzle in game, keep the game window focused, press **F1**.

That's it — no Python, no pip, nothing to install. If a run can't read the
board, the program saves what it saw into `debug_captures/` next to the exe;
attach that PNG to a GitHub issue and it can be diagnosed exactly.

## Developer way (run the sources)

### Setup (once)

1. Install Python 3.9+ from python.org (tick "Add python.exe to PATH").
2. Open a terminal in this folder and install the dependencies:

       pip install -r requirements.txt

3. Optional sanity check of the core (no game needed):

       python selftest.py

### Use

1. Open the puzzle in game and stand where the whole board is clearly visible.
2. Run:

       python auto_solver.py

3. Press **F1**. The program captures the screen, prints the detected board
   (as an 8x8 grid of tile ids with `__` for the empty slot), plans the
   solution, and starts tapping W/A/S/D.
   - **F1** again stops at the next move boundary.
   - **F2** quits the program.
   - Keep the game window **focused** while it plays.

A run typically takes a few seconds to detect + plan, then about 6-10 minutes
of play (500-700 moves at 650 ms each).

## Options

| flag | meaning |
| --- | --- |
| `--delay 650` | ms to wait after each move (the slide animation). Try 500-750. |
| `--verify-every 8` | re-capture and verify the board every N moves (0 = never) |
| `--mon 1` | pin the display to capture (1 = primary, 2+ = further displays; 0 = the whole virtual desktop). Default: automatic -- each display is tried until the board is found |
| `--region x,y,w,h` | capture only this region in virtual-screen pixels (faster, avoids clutter) |
| `--input scan\|pydirect\|keyboard` | key-send backend. Default `scan`: DirectInput-style scan codes -- the kind of key event Minecraft Bedrock actually registers. `pydirect` = the pydirectinput package; `keyboard` = plain virtual-key events |
| `--hold-ms 120` | how long each key is held down (ms). Raise it if the game misses key presses; lower it if one press slides 2 tiles |
| `--invert` | use if tiles move opposite to the key you send |
| `--dry-run` | detect + plan + print, but send no keys |
| `--max-median 4.5` | abort if detection confidence is lower than this |
| `--max-recover 5` | board re-detections allowed during one run |
| `--debug` | save every capture to `debug_captures/` |

Examples:

    python auto_solver.py --delay 700 --verify-every 5
    python auto_solver.py --region 300,150,900,700
    python auto_solver.py --dry-run

## How it works

1. **Capture** — full screen (or `--region`) via mss (built straight from the
   raw BGRA buffer, so the channel order is correct on every mss version),
   downscaled to max 1400 px. On a multi-monitor setup each physical display
   is captured in turn until the board is detected, and the display that
   works is kept for the whole run (mss index 0, the all-monitors virtual
   desktop, is never auto-tried: a capture of it shows every monitor side
   by side, the board shrinks to a fraction of the image and classification
   fails with "confidence too low"). If a capture classifies badly, two
   color variants (a per-channel stretch for washed-out/HDR-style captures,
   and a channel swap) are tried automatically, and the one that works is
   kept for the whole run.
2. **Detect** — the exact pipeline from `pipeline.js`: board-ish pixel mask,
   largest blob, convex hull, corner candidates, perspective warp to a
   canonical 512x512 board, corner refinement by coordinate descent, tile
   classification against the reference artwork by Hungarian assignment. The
   unmatched cell is the empty slot; nearly-identical tiles are resolved with
   a parity check so the board is always solvable.
3. **Solve** — the row-by-row move search from `solver.js` (identical output;
   `selftest.py` cross-checks move lists against the JS when Node is present).
4. **Play** — one key per move with a `--delay` ms gap, skipping nothing:
   the move's direction maps to the key (up -> W, down -> S, left -> A,
   right -> D). Keys go out as scan-code events held `--hold-ms`
   milliseconds, like a real keypress (Bedrock ignores virtual-key taps,
   which is why letters can appear in the game chat while the player never
   moves); if the board does not change while keys are being sent, the
   backend is switched automatically.
5. **Verify** — every `--verify-every` moves the board is re-read and
   re-classified with the same corners and compared to the expected board
   (near-identical tile swaps are accepted). On any divergence the program
   re-detects, re-solves and continues; if the board reads as solved the run
   ends immediately.

The solver never sends more than one key per animation gap, and every move is
legal on the simulated board before it is sent.

## Troubleshooting

- **Multi-monitor setups** — nothing to configure: every display is scanned
  automatically and the one with the puzzle is kept for the run. `--mon 1` /
  `--mon 2` pins a display manually (0 = the whole virtual desktop across
  all displays -- a capture like that shows every monitor side by side,
  which is exactly what used to make detection fail with
  "confidence too low").
- **Keys do nothing in game** — Minecraft Bedrock only registers scan-code
  key events, not plain virtual keys (letters can even appear in the game
  chat while the player stands still), and it also wants the key held
  briefly rather than tapped. The program now sends scan codes held ~120 ms
  by default and switches the backend by itself if the board does not
  change. If keys are still ignored, press **F3** to walk the backends
  (scan -> pydirect -> keyboard), make sure the Minecraft window is focused
  and no chat / pause menu is open, and try a longer hold (`--hold-ms 200`).
  If one press slides two tiles, shorten it (`--hold-ms 60`).
- **Detection confidence too low** — get closer, center the board, avoid
  extreme angles/brightness; try `--dry-run` to inspect what it sees; a
  `--region` tight around the board helps. When it fails, the program saves
  the capture to `debug_captures/failed_*.png` — attach that to a GitHub
  issue for a precise diagnosis.
- **Colors look washed out in the saved capture** — HDR/Auto-HDR displays can
  hand washed-out captures to the program; it already retries with a color
  stretch automatically, but turning HDR off for the game removes the cause.
- **Tiles move opposite to the keys** — run with `--invert`.
- **It stops mid-run** — check the `[verify]`/`[solve]` log lines: it either
  hit the recovery limit (`--max-recover`) or the re-detection failed
  (something covered the board).
- **F1 does not toggle** — if the game runs elevated (as admin), the global
  hotkey hook needs the terminal (or the exe) to be elevated too.

## Files

| file | role |
| --- | --- |
| `auto_solver.py` | the program: capture, hotkeys, key sending, verify loop |
| `detector.py` | numpy port of `pipeline.js` (detection + classification) |
| `solver.py` | Python port of `solver.js` (move search) |
| `refdata.py` | reference board data (generated by `tools/make_refdata.py`) |
| `selftest.py` | offline validation: solver vs `solver.js`, detector on a synthetic tilted screenshot |
| `simtest.py` | full session simulation: virtual game, dropped-input recovery, F1 stop, dead-input give-up |
| `tools/make_icon.py` | generates `icon.ico` (used by the automated exe build) |
| `requirements.txt` | dependencies |

Note: `detector.py` fixes a latent corner-ordering bug in `pipeline.js`'s
`minAreaRectQuad` (its `min(x-y)`/`max(x-y)` labels are swapped, which can
produce a mirrored board candidate). On the web page that candidate always
scores badly and is never selected, but an auto-player must not rely on that
luck; all candidate quads are also orientation-normalized here.
