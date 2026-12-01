#!/usr/bin/env python3
"""
selftest.py -- offline validation of the auto-solver's core (no screen needed).

1. Solver: random legal scrambles -> solve -> replay to the goal; if Node.js
   is installed, the move lists are additionally compared move-by-move with the
   original solver.js (they must be identical).
2. Detector: builds a synthetic "screenshot" (scrambled board pasted onto a
   brick-coloured wall, perspective tilt, brightness change, noise) and checks
   that detect_board() recovers exactly the scrambled state.

Run:  python selftest.py
Exit code 0 = all tests passed.
"""

import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from detector import Detector, homography, parity_repair   # noqa: E402
from refdata import REF_ROWS                       # noqa: E402
import solver as puzzle_solver                     # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
# repo root holding solver.js -- the real layout puts windows/ inside the
# repo; a sibling "repo/" checkout is also accepted (dev sandbox).
REPO = os.path.dirname(HERE)          # repo root holding solver.js
if not os.path.exists(os.path.join(REPO, "solver.js")):
    _alt = os.path.join(REPO, "repo")
    if os.path.exists(os.path.join(_alt, "solver.js")):
        REPO = _alt
N_SCRAMBLES = 20


def random_scramble(rng, n_moves=400):
    """Apply random legal blank moves to the goal state."""
    state = list(range(64))
    state[7] = -1
    blank = 7
    for _ in range(n_moves):
        r, c = blank >> 3, blank & 7
        opts = []
        if r > 0:
            opts.append(blank - 8)
        if r < 7:
            opts.append(blank + 8)
        if c > 0:
            opts.append(blank - 1)
        if c < 7:
            opts.append(blank + 1)
        pick = rng.choice(opts)
        state[blank], state[pick] = state[pick], -1
        blank = pick
    return state


def test_solver_with_node(rng):
    print("[solver] testing %d random scrambles..." % N_SCRAMBLES)
    node_solver = os.path.join(REPO, "solver.js")
    have_node = False
    if shutil.which("node") and os.path.exists(node_solver):
        have_node = True
        print("[solver] node.js found -- also cross-checking against solver.js")
        node_solver = node_solver.replace("\\", "/")
    else:
        print("[solver] node.js not found -- replay validation only")

    node_checked = 0
    for t in range(N_SCRAMBLES):
        state = random_scramble(rng)
        res = puzzle_solver.solve(state)
        assert res["ok"], "solver failed on scramble %d: %s" % (t, res["error"])
        # replay the moves to the goal
        sim = list(state)
        for mv in res["moves"]:
            assert sim[mv["to"]] == -1, "illegal move in scramble %d" % t
            sim[mv["to"]] = mv["tile"]
            sim[mv["from"]] = -1
        assert puzzle_solver.is_goal_state(sim), "replay not solved, scramble %d" % t
        if have_node:
            data = json.dumps({"state": state})
            script = ("const S=require(%r);"
                      "const st=JSON.parse(require('fs')"
                      ".readFileSync(0,'utf8')).state;"
                      "const r=S.solve(st);"
                      "process.stdout.write(JSON.stringify(r));" % node_solver)
            out = subprocess.run(["node", "-e", script], input=data,
                                 capture_output=True, text=True,
                                 check=True).stdout
            jres = json.loads(out)
            assert jres["ok"], "solver.js failed on scramble %d" % t
            js_moves = jres["moves"]
            ours = res["moves"]
            assert len(js_moves) == len(ours), (
                "move count differs at scramble %d: js %d vs py %d"
                % (t, len(js_moves), len(ours)))
            for a, b in zip(js_moves, ours):
                assert (a["from"] == b["from"] and a["to"] == b["to"]
                        and a["tile"] == b["tile"] and a["dir"] == b["dir"]), (
                    "move list differs at scramble %d" % t)
            node_checked += 1
    print("[solver] OK -- %d scrambles solved and replay-verified%s"
          % (N_SCRAMBLES,
             (", %d identical to solver.js" % node_checked) if have_node else ""))
    return have_node


def reference_board_image():
    grid = np.zeros((64, 64, 3), dtype=np.uint8)
    for r in range(64):
        row = REF_ROWS[r]
        groups = []
        for tok in row.split(","):
            if "*" in tok:
                grp, n = tok.split("*")
                groups.extend([grp] * int(n))
            else:
                groups.append(tok)
        for c, grp in enumerate(groups):
            grid[r, c] = (int(grp[0], 16) * 17, int(grp[1], 16) * 17,
                          int(grp[2], 16) * 17)
    return np.repeat(np.repeat(grid, 8, axis=0), 8, axis=1)   # 512x512


def render_scrambled_board(state, ref512):
    """Compose the scrambled board as a 512x512 image (hole = dark slot)."""
    out = np.zeros((512, 512, 3), dtype=np.uint8)
    for i in range(64):
        r, c = i >> 3, i & 7
        t = state[i]
        if t == -1:
            out[r * 64:(r + 1) * 64, c * 64:(c + 1) * 64] = (34, 30, 26)
        else:
            tr, tc = t >> 3, t & 7
            out[r * 64:(r + 1) * 64, c * 64:(c + 1) * 64] = \
                ref512[tr * 64:(tr + 1) * 64, tc * 64:(tc + 1) * 64]
    return out


def make_synthetic_screenshot(nrng, state, ref512):
    """Scene: brick-ish wall, board pasted with perspective tilt, dimmer, noisy."""
    W, H = 900, 720
    # wall: mid-value browns/golds -- excluded by the board mask (hue < 100)
    base = np.array([118, 88, 62], dtype=np.float64)
    noise = nrng.uniform(-18, 18, size=(H, W, 3))
    wall = np.clip(base[None, None, :] + noise, 0, 255)
    # brick pattern shading to be safe (still low-saturation warm hues)
    ys, xs = np.mgrid[0:H, 0:W]
    shade = 12.0 * np.sin(ys / 26.0) * np.cos(xs / 52.0)
    wall = np.clip(wall + shade[:, :, None], 0, 255)
    scene = wall.astype(np.uint8)

    # board quad (mild perspective, not axis-aligned), fully inside the frame
    quad = [(140.0, 80.0), (636.0, 124.0), (580.0, 606.0), (96.0, 544.0)]
    board = render_scrambled_board(state, ref512)

    # map canvas quad -> board 512 coords, then sample bilinear
    board_corners = ((0.0, 0.0), (511.0, 0.0), (511.0, 511.0), (0.0, 511.0))
    h = homography(dst=quad, src=board_corners)
    xs = np.arange(W, dtype=np.float64)
    ys = np.arange(H, dtype=np.float64)
    X, Y = np.meshgrid(xs, ys)
    w = h[6] * X + h[7] * Y + 1.0
    u = (h[0] * X + h[1] * Y + h[2]) / w
    v = (h[3] * X + h[4] * Y + h[5]) / w
    inside = (u >= 0) & (u <= 511) & (v >= 0) & (v <= 511)
    x0 = np.floor(u)
    y0 = np.floor(v)
    fx = (u - x0)[..., None]
    fy = (v - y0)[..., None]
    xc = np.clip(x0, 0, 511).astype(np.intp)
    xc1 = np.clip(x0 + 1, 0, 511).astype(np.intp)
    yc = np.clip(y0, 0, 511).astype(np.intp)
    yc1 = np.clip(y0 + 1, 0, 511).astype(np.intp)
    top = board[yc, xc] * (1 - fx) + board[yc, xc1] * fx
    bot = board[yc1, xc] * (1 - fx) + board[yc1, xc1] * fx
    warped = np.clip(np.rint(top * (1 - fy) + bot * fy), 0, 255)

    brightness = 0.82                                    # dimmer scene
    noise2 = nrng.uniform(-7, 7, size=warped.shape)
    board_px = np.clip(warped * brightness + noise2, 0, 255).astype(np.uint8)
    m = inside & (X < W - 2) & (X > 1) & (Y > 1) & (Y < H - 2)
    scene[m] = board_px[m]
    return scene


def test_detector(rng, detector, nrng):
    print("[detector] building a synthetic tilted screenshot...")
    ref512 = reference_board_image()
    state = random_scramble(rng)
    scene = make_synthetic_screenshot(nrng, state, ref512)

    res = detector.detect_board(scene, on_progress=lambda f, m: print("         %s" % m))
    assert res and res.get("ok"), "detect_board failed: %r" % (res or {}).get("error")
    got = [int(v) for v in res["state"]]
    # parity repair for the duplicate-tile ambiguity, exactly like app.js
    if not puzzle_solver.is_solvable(got):
        rep = parity_repair(res["D"], got)
        assert rep and rep["delta"] < 2.5, "detected state unsolvable"
        got[rep["a"]], got[rep["b"]] = got[rep["b"]], got[rep["a"]]
    assert puzzle_solver.is_solvable(got), "detected state is not solvable"
    # the state must equal the truth (up to the duplicate-tile swap)
    def variants(s):
        out = [tuple(s)]
        for i, j in detector.dup_pairs:
            if i in s and j in s:
                t = list(s)
                pi, pj = t.index(i), t.index(j)
                t[pi], t[pj] = j, i
                out.append(tuple(t))
        return out
    if tuple(got) not in variants(state):
        diffs = sum(1 for a, b in zip(got, state) if a != b)
        raise AssertionError("detector recovered a different board "
                             "(%d cells differ, hole at %d vs %d)"
                             % (diffs, got.index(-1), state.index(-1)))
    # and the solver can solve what was detected
    sol = puzzle_solver.solve(got)
    assert sol["ok"], "solver rejected the detected state"
    print("[detector] OK -- recovered the scrambled board (%d moves to solve)"
          % len(sol["moves"]))


def main():
    rng = random.Random(20261201)
    nrng = np.random.default_rng(20261201)
    detector = Detector()
    detector.load_reference(REF_ROWS)
    print("[setup] reference board loaded; duplicate pairs: %s"
          % (detector.dup_pairs or "none"))
    test_solver_with_node(rng)
    test_detector(rng, detector, nrng)
    print()
    print("ALL TESTS PASSED -- the core pipeline is ready.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
