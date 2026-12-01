#!/usr/bin/env python3
"""
simtest.py -- end-to-end session simulation (no Windows / no game needed).

auto_solver's screen capture and key sending are replaced with a simulated
in-game board: every W/A/S/D key the program "sends" is applied to the
simulated board exactly like the game would (W moves the tile below the blank
up, etc.), and every capture re-renders the board as a synthetic screenshot.
Optionally some key presses are dropped, which forces the mid-run verification
to notice the divergence, re-detect and re-plan -- exercising the recovery
path. A fourth scenario drops every key, which is the "game does not
register the keys" case: the solver must notice the board never changes,
walk the key backends and give up with a clear message instead of looping
forever.

Run:  python simtest.py
Exit code 0 = the sessions behaved as expected.
"""

import os
import random
import sys
import types

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import auto_solver                                   # noqa: E402
from detector import Detector                       # noqa: E402
from refdata import REF_ROWS                        # noqa: E402
from selftest import (random_scramble, reference_board_image,
                      make_synthetic_screenshot)     # noqa: E402

# key -> (tile offset from the blank, slide direction of that tile)
KEY_DELTAS = {
    "w": (+8, "up"),      # tile below the blank slides up
    "s": (-8, "down"),    # tile above the blank slides down
    "a": (+1, "left"),    # tile right of the blank slides left
    "d": (-1, "right"),   # tile left of the blank slides right
}


class VirtualGame(object):
    """The in-game board + key handling semantics (W/S/A/D tile slides)."""

    def __init__(self, state, rng, drop_rate=0.0):
        self.state = list(state)
        self.blank = self.state.index(-1)
        self.rng = rng
        self.drop_rate = drop_rate
        self.keys_received = 0

    def receive_key(self, key):
        self.keys_received += 1
        if self.rng.random() < self.drop_rate:
            return                      # input lost (animation gap, focus...)
        if key not in KEY_DELTAS:
            return
        delta, _ = KEY_DELTAS[key]
        frm = self.blank + delta
        if frm < 0 or frm > 63:
            return
        r, c = self.blank >> 3, self.blank & 7
        if ((key == "w" and r == 7) or (key == "s" and r == 0)
                or (key == "a" and c == 7) or (key == "d" and c == 0)):
            return                      # no tile on that side of the blank
        self.state[self.blank] = self.state[frm]
        self.state[frm] = -1
        self.blank = frm


def run_session(drop_rate, stop_after_keys=None, seed=1234):
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    detector = Detector()
    detector.load_reference(REF_ROWS)
    ref512 = reference_board_image()

    state = random_scramble(rng)
    game = VirtualGame(state, rng, drop_rate=drop_rate)

    def fake_capture(cfg, mon=None):
        scene = make_synthetic_screenshot(nrng, game.state, ref512)
        return scene

    auto_solver.capture_rgb = fake_capture

    def fake_send_move(self, mv):
        keymap = (auto_solver.INVERT_KEY_FOR_DIR if self.cfg.invert
                  else auto_solver.KEY_FOR_DIR)
        game.receive_key(keymap[mv["dir"]])
        if stop_after_keys is not None and game.keys_received >= stop_after_keys:
            test_control.stop = True

    auto_solver.Session.send_move = fake_send_move
    auto_solver.VERIFY_SETTLE_S = 0.0

    cfg = types.SimpleNamespace(
        delay=1, verify_every=8, mon=None, region=None, invert=False,
        dry_run=False, input="scan", max_median=4.5, max_recover=8,
        debug_dir=None, debug_n=0)   # mon=None: default auto display pick
    test_control = types.SimpleNamespace(stop=False)

    session = auto_solver.Session(cfg, detector)
    outcome = session.run(test_control)
    return outcome, game


def main():
    print("[sim] clean run: no dropped inputs, expect the full solve...")
    outcome, game = run_session(drop_rate=0.0)
    print("[sim] outcome: %s (board solved: %s, keys sent: %d)"
          % (outcome, game.state == list(range(64))[:7] + [-1] + list(range(64))[8:],
             game.keys_received))
    assert outcome == "solved", "clean run did not solve: %r" % outcome
    assert game.state[:7] == list(range(7)) and game.state[7] == -1
    assert game.state[8:] == list(range(8, 64))

    print("[sim] flaky run: 0.5%% dropped inputs, expect recoveries...")
    outcome2, game2 = run_session(drop_rate=0.005, seed=99)
    print("[sim] outcome: %s, keys sent: %d" % (outcome2, game2.keys_received))
    assert outcome2 == "solved", "flaky run did not solve: %r" % outcome2
    assert game2.state[:7] == list(range(7)) and game2.state[7] == -1
    assert game2.state[8:] == list(range(8, 64))

    print("[sim] stop test: F1 pressed mid-run, expect a graceful stop...")
    outcome3, game3 = run_session(drop_rate=0.0, stop_after_keys=25, seed=7)
    print("[sim] outcome: %s (keys sent: %d)" % (outcome3, game3.keys_received))
    assert outcome3 == "stopped", "stop test failed: %r" % outcome3

    print("[sim] dead-input run: every key press ignored, expect the solver "
          "to notice, walk the key backends and give up...")
    real_avail = auto_solver.available_backends
    auto_solver.available_backends = lambda: ["scan", "pydirect", "keyboard"]
    try:
        outcome4, game4 = run_session(drop_rate=1.0, seed=11)
    finally:
        auto_solver.available_backends = real_avail
    print("[sim] outcome: %s (keys 'sent': %d)" % (outcome4,
                                                    game4.keys_received))
    assert outcome4 == "failed", ("dead-input run should give up, got %r"
                                  % outcome4)
    assert game4.keys_received >= 24, ("dead-input run should have kept "
                                       "trying across backends")

    print()
    print("SIMULATION PASSED -- detect, play, verify, recovery, F1-stop and "
          "the dead-input give-up all work.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
