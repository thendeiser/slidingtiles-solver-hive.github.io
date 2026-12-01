#!/usr/bin/env python3
"""
auto_solver.py -- Windows auto-solver for The Hive Winterfest sliding-tiles
puzzle (the 8x8 sliding puzzle on the wall in the Winterfest hub).

It captures the screen, detects the scrambled board with the exact pipeline
from the sibling web page (mask -> blob -> hull -> perspective warp ->
tile classification), solves it, and presses the movement keys for you:

    W = UP, S = DOWN, A = LEFT, D = RIGHT

Keys are sent the way Minecraft Bedrock actually reads them: DirectInput-
style scan codes (not virtual keys -- Bedrock gameplay ignores those, which
is why letters can appear in the game chat while the player never moves),
and every key is genuinely held down ~120 ms like a real keypress instead
of being tapped instantly. If the game still misses keys, F3 walks the
alternative backends; and if the board simply does not change while keys
are being sent, the solver notices and switches the backend by itself.

Multi-monitor setups need no configuration: every display is captured in
turn until the board is detected, and the display that works is kept for the
whole run (--mon pins one display manually, --region crops the capture).

Every move is followed by a short wait (default 650 ms, the tile slide
animation), and every N moves the board is re-captured and re-classified to
confirm the plan still matches the real board; on any divergence it re-detects
and re-plans automatically.

Controls
    F1  start / stop the auto-solver (press once to start, again to stop)
    F2  quit the program
    F3  switch the key backend (scan -> pydirect -> keyboard) if the game
        ignores the keys

Keep the game window focused while it plays.

Setup:  pip install -r requirements.txt   (numpy, scipy, mss, keyboard)
        optional: pip install pydirectinput   (--input pydirect backend)

Usage examples
    python auto_solver.py
    python auto_solver.py --delay 700 --verify-every 5
    python auto_solver.py --dry-run          # detect + plan, no key presses
    python auto_solver.py --hold-ms 200       # if the game misses key presses
    python auto_solver.py --invert            # if tiles move opposite to keys
    python auto_solver.py --region 300,150,900,700 --debug
"""

import argparse
import ctypes
import os
import queue as _queue
import random
import sys
import time

import numpy as np

try:
    import mss
except ImportError:            # only needed when actually running a session
    mss = None

try:
    import keyboard
except ImportError:
    keyboard = None

try:
    import pydirectinput
except ImportError:
    pydirectinput = None

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from detector import Detector, parity_repair       # noqa: E402
from refdata import REF_ROWS                       # noqa: E402
import solver as puzzle_solver                     # noqa: E402

MAXDIM = 1400                 # screenshot processing size, like app.js
KEY_FOR_DIR = {"up": "w", "down": "s", "left": "a", "right": "d"}
INVERT_KEY_FOR_DIR = {"up": "s", "down": "w", "left": "d", "right": "a"}
VERIFY_SETTLE_S = 0.15        # extra settle time before a verification capture

# ------------------------------------------------------------ key backends
# Minecraft Bedrock reads the scan code of a key event (the DirectInput/Raw
# Input route), not the virtual key, so the default backend injects scan
# codes through the Win32 SendInput API -- the same route a physical
# keyboard takes into the game. A virtual-key event, by contrast, is only
# good for text fields: that is exactly why the game chat "typed" the
# letters while the player never moved. Keys are also genuinely HELD for a
# while instead of tapped: a hold of ~120 ms registers as movement the way
# a real keypress does, while an instant tap can go missing entirely.
INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_SCANCODE = 0x0008
SCAN_FOR_KEY = {"w": 0x11, "a": 0x1E, "s": 0x1F, "d": 0x20}
KEY_HOLD_JITTER_MS = 25       # +- random jitter on the hold, human-like

BACKEND_ORDER = ["scan", "pydirect", "keyboard"]
BACKEND_DESC = {
    "scan": "built-in DirectInput-style scan codes",
    "pydirect": "the pydirectinput package, DirectInput events",
    "keyboard": "virtual-key events via the keyboard package",
}

if sys.platform == "win32":
    _PUL = ctypes.POINTER(ctypes.c_ulong)

    class _KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", ctypes.c_ushort),
                    ("wScan", ctypes.c_ushort),
                    ("dwFlags", ctypes.c_ulong),
                    ("time", ctypes.c_ulong),
                    ("dwExtraInfo", _PUL)]

    class _MOUSEINPUT(ctypes.Structure):
        _fields_ = [("dx", ctypes.c_long),
                    ("dy", ctypes.c_long),
                    ("mouseData", ctypes.c_ulong),
                    ("dwFlags", ctypes.c_ulong),
                    ("time", ctypes.c_ulong),
                    ("dwExtraInfo", _PUL)]

    class _HARDWAREINPUT(ctypes.Structure):
        _fields_ = [("uMsg", ctypes.c_ulong),
                    ("wParamL", ctypes.c_short),
                    ("wParamH", ctypes.c_ushort)]

    class _INPUTUNION(ctypes.Union):
        _fields_ = [("ki", _KEYBDINPUT),
                    ("mi", _MOUSEINPUT),
                    ("hi", _HARDWAREINPUT)]

    class _INPUT(ctypes.Structure):
        _fields_ = [("type", ctypes.c_ulong),
                    ("union", _INPUTUNION)]


def _send_scan_key(key, up):
    """Inject one scan-code key event with the Win32 SendInput API."""
    if sys.platform != "win32":
        raise RuntimeError("the scan key backend needs Windows; use "
                           "--input keyboard on other systems")
    if key not in SCAN_FOR_KEY:
        raise RuntimeError("no scan code mapped for key %r" % key)
    inp = _INPUT(type=INPUT_KEYBOARD)
    ki = inp.union.ki
    ki.wVk = 0
    ki.wScan = SCAN_FOR_KEY[key]
    ki.dwFlags = KEYEVENTF_SCANCODE | (KEYEVENTF_KEYUP if up else 0)
    n = ctypes.windll.user32.SendInput(1, ctypes.byref(inp),
                                       ctypes.sizeof(_INPUT))
    if n != 1:
        raise RuntimeError("SendInput rejected the key event -- something "
                           "is blocking injected input (antivirus?); try "
                           "--input pydirect or --input keyboard")


def available_backends():
    """Key backends usable on this machine, in preference order."""
    usable = {"scan": sys.platform == "win32",
              "pydirect": pydirectinput is not None,
              "keyboard": keyboard is not None}
    return [b for b in BACKEND_ORDER if usable[b]]


def next_backend(current):
    """The backend after `current` (wraps around), or None if there is
    only one usable backend on this machine."""
    avail = available_backends()
    if len(avail) < 2:
        return None
    if current not in avail:
        return avail[0]
    return avail[(avail.index(current) + 1) % len(avail)]


def _log(tag, msg):
    print("[%s] %s" % (tag, msg), flush=True)


# ---------------------------------------------------------------- capture
def _mss_factory():
    """mss.MSS on mss >= 10.2 (no DeprecationWarning), mss.mss otherwise."""
    return getattr(mss, "MSS", None) or mss.mss


def physical_monitors():
    """[(index, monitor), ...] for the real displays, index 1-based.

    mss monitor index 0 is skipped on purpose: it is not a display but the
    virtual desktop spanning ALL displays. A capture of it shows every
    monitor side by side, so a board living on one of them occupies only a
    fraction of the image and shrinks too much to classify; on a
    single-display setup index 1 is the same picture anyway.
    """
    if mss is None:
        return []
    with _mss_factory()() as sct:
        return list(enumerate(sct.monitors[1:], start=1))


def describe_monitor(idx, mon):
    """One-line description of a display for the log (e.g. '#2 (1280x1024 at 1920,0)')."""
    return "#%d (%dx%d at %d,%d)" % (idx, mon["width"], mon["height"],
                                     mon["left"], mon["top"])


def capture_rgb(cfg, mon=None):
    """Full-screen (or --region) capture -> (H, W, 3) uint8 RGB array.

    `mon` is the mss monitor index to grab for full-screen captures (1 =
    primary display, 2+ = further displays); it defaults to cfg.mon, and
    finally to the primary display, so index 0 (the all-displays virtual
    desktop) is only ever used when --mon 0 asks for it explicitly.

    The conversion is built straight from the raw 4-byte-per-pixel BGRA
    buffer (``shot.raw``), the documented and stable layout on every mss
    version; ``shot.rgb`` has been documented inconsistently (RGB vs BGR)
    across mss releases, so it is not used here.
    """
    if mss is None:
        raise RuntimeError("the 'mss' package is missing -- pip install -r "
                           "requirements.txt")
    with _mss_factory()() as sct:
        if cfg.region:
            x, y, w, h = cfg.region
            monitor = {"left": x, "top": y, "width": w, "height": h}
        else:
            idx = mon if mon is not None else cfg.mon
            monitor = sct.monitors[idx if idx is not None else 1]
        shot = sct.grab(monitor)
        if cfg.debug_dir:
            path = os.path.join(cfg.debug_dir, "capture_%03d.png" % cfg.debug_n)
            cfg.debug_n += 1
            try:
                os.makedirs(cfg.debug_dir, exist_ok=True)
                mss.tools.to_png(shot.rgb, shot.size, output=path)
            except Exception:
                pass
        w, h = shot.width, shot.height
        arr = np.frombuffer(shot.raw, dtype=np.uint8)
        if arr.size == 4 * w * h:                 # BGRA (Windows GDI backend)
            bgr = arr.reshape(h, w, 4)[:, :, :3]
            return np.ascontiguousarray(bgr[:, :, ::-1])      # -> RGB
        if arr.size == 3 * w * h:                 # RGB backend fallback
            return np.ascontiguousarray(arr.reshape(h, w, 3))
        raise RuntimeError("capture buffer has %d bytes; expected %d or %d"
                           % (arr.size, 4 * w * h, 3 * w * h))


def downscale(img, max_dim=MAXDIM):
    """Box-mean downscale to at most max_dim on the long side (area average,
    like a browser downscaling a screenshot onto a processing canvas)."""
    H, W = img.shape[:2]
    scale = min(1.0, max_dim / float(max(W, H)))
    if scale >= 1.0:
        return img
    W2 = max(2, int(round(W * scale)))
    H2 = max(2, int(round(H * scale)))
    imgf = img.astype(np.float64)
    cs = np.cumsum(np.cumsum(imgf, axis=0), axis=1)  # integral image
    cs = np.pad(cs, ((1, 0), (1, 0), (0, 0)))       # zero row/col up front
    xs = np.minimum(np.arange(W2 + 1) * W // W2, W)  # bin edges (inclusive)
    ys = np.minimum(np.arange(H2 + 1) * H // H2, H)
    xs = np.maximum.accumulate(xs)
    ys = np.maximum.accumulate(ys)
    sums = (cs[ys][:, xs][1:, 1:] - cs[ys][:, xs][:-1, 1:]
            - cs[ys][:, xs][1:, :-1] + cs[ys][:, xs][:-1, :-1])
    counts = np.outer(ys[1:] - ys[:-1], xs[1:] - xs[:-1]).astype(np.float64)
    return np.clip(np.rint(sums / counts[:, :, None]), 0, 255).astype(np.uint8)


# ------------------------------------------------------- color variants
# Some setups hand the program a washed-out (HDR-mapped) or channel-swapped
# capture; if the plain capture classifies badly, these variants are tried
# and the one that works is kept for the rest of the run.
def channel_stretch(img):
    """Per-channel 1/99 percentile stretch: restores the punchy colors of a
    washed-out / HDR-mapped / dim capture; a healthy capture is unchanged."""
    out = img.astype(np.float64)
    for ch in range(3):
        lo, hi = np.percentile(img[..., ch], [1.0, 99.0])
        if hi - lo < 1.0:
            continue
        out[..., ch] = (out[..., ch] - float(lo)) * 255.0 / float(hi - lo)
    return np.clip(out, 0, 255).astype(np.uint8)


COLOR_VARIANTS = [
    (None, "as captured"),
    ("stretch", "channel-stretched"),
    ("bgr", "channel-swapped (BGR)"),
]


def apply_color_fix(img, fix):
    if fix == "stretch":
        return channel_stretch(img)
    if fix == "bgr":
        return np.ascontiguousarray(img[:, :, ::-1])
    return img


# ---------------------------------------------------------------- helpers
def apply_move(sim, mv):
    """Slide the tile in the simulated board (in place)."""
    sim[mv["from"]] = -1
    sim[mv["to"]] = mv["tile"]


def print_board(state):
    """ASCII rendering of the detected board (__ = empty slot)."""
    print("     detected board (numbers = tile id, __ = empty slot):")
    for r in range(8):
        cells = []
        for c in range(8):
            v = state[r * 8 + c]
            cells.append("__" if v < 0 else "%02d" % v)
        print("      " + " ".join(cells))
    hole = state.index(-1)
    _log("board", "empty slot at row %d, column %d"
         % (hole // 8 + 1, hole % 8 + 1))


def equivalents(state, dup_pairs):
    """A state and its duplicate-tile-swap variants (the two pixel-identical
    tiles are interchangeable, so classification may report them swapped)."""
    out = [tuple(state)]
    for i, j in dup_pairs:
        if i in state and j in state:
            s = list(state)
            pi = s.index(i)
            pj = s.index(j)
            s[pi], s[pj] = j, i
            out.append(tuple(s))
    return out


def boards_agree(actual, expected, dup_pairs):
    return tuple(actual) in equivalents(expected, dup_pairs)


def goal_state():
    g = list(range(64))
    g[7] = -1
    return g


def state_is_goal(actual, dup_pairs):
    return tuple(actual) in equivalents(goal_state(), dup_pairs)


def sleep_interruptible(seconds, control):
    end = time.time() + seconds
    while time.time() < end:
        if control.stop:
            return
        time.sleep(0.02)


# ---------------------------------------------------------------- session
class Session(object):
    """One F1-triggered run: capture -> detect -> solve -> play."""

    def __init__(self, cfg, detector):
        self.cfg = cfg
        self.det = detector
        self.quad = None
        self.moves = []
        self.start_state = None     # state the current move list solves from
        self.color_fix = None       # capture variant detection settled on
        self.mon = cfg.mon          # display detection settled on (None=auto)
        # near-identical tiles: interchangeable when re-reading the board
        self.dup_pairs = detector.ambig_pairs
        self.stalls = 0           # key sends that changed nothing on screen

    # -- capture + detect -----------------------------------------
    def grab(self):
        img = downscale(capture_rgb(self.cfg, self.mon))
        return apply_color_fix(img, self.color_fix)

    def detect_full(self, img, why="detection"):
        t0 = time.time()
        res = self.det.detect_board(img, on_progress=lambda f, m: _log("detect", m))
        if not res or not res.get("ok"):
            _log("detect", "%s failed: %s" % (why, (res or {}).get("error", "unknown")))
            return None
        state = [int(v) for v in res["state"]]
        D = res["D"]
        # parity repair, exactly like app.js finishDetection()
        if not puzzle_solver.is_solvable(state):
            rep = parity_repair(D, state)
            if rep and rep["delta"] < 2.5:
                s2 = list(state)
                s2[rep["a"]], s2[rep["b"]] = s2[rep["b"]], s2[rep["a"]]
                if puzzle_solver.is_solvable(s2):
                    _log("detect", "two tiles look identical and were ambiguous; "
                         "arranged in the solvable order (cells r%dc%d / r%dc%d)"
                         % (rep["a"] // 8 + 1, rep["a"] % 8 + 1,
                            rep["b"] // 8 + 1, rep["b"] % 8 + 1))
                    state = s2
        # confidence from the median tile-match distance
        ds = sorted(D[i][state[i]] for i in range(64) if state[i] != -1)
        med = ds[len(ds) >> 1] if ds else 0.0
        _log("detect", "%s done in %.1f s (cost %.2f, median match %.2f)"
             % (why, time.time() - t0, res["cost"], med))
        if med > self.cfg.max_median:
            _log("detect", "confidence too low (median match %.2f > %.2f) -- "
                 "get closer to the board or clear the view, then press F1 again"
                 % (med, self.cfg.max_median))
            return {"state": state, "hole": int(res["hole"]),
                    "quad": res["quad"], "D": D, "median": med, "low": True}
        if med > 2.5:
            _log("detect", "warning: medium confidence (median match %.2f) -- "
                 "watch the first few moves" % med)
        return {"state": state, "hole": int(res["hole"]), "quad": res["quad"],
                "D": D, "median": med, "low": False}

    # -- adaptive capture -------------------------------------------
    def _monitors_to_try(self):
        """(index, monitor) pairs to capture this pass, best display first.

        An explicit --mon (or --region) means exactly that one view, as
        before. In the default auto mode every physical display is tried in
        turn -- the display the board was found on earlier first -- so the
        game window may sit on any monitor and still be found. The
        all-displays virtual desktop (mss index 0) is never auto-tried: a
        capture of it shows every monitor side by side and the board
        occupies only a fraction of the image.
        """
        if self.cfg.region or self.cfg.mon is not None:
            return [(self.cfg.mon if self.cfg.mon is not None else 1, None)]
        try:
            mons = physical_monitors()
        except Exception:
            mons = []
        if not mons:
            mons = [(1, None)]        # nothing enumerable: assume the primary
        if self.mon is not None:
            kept = [m for m in mons if m[0] == self.mon]
            if kept:
                return kept + [m for m in mons if m[0] != self.mon]
        return mons

    def detect_adaptive(self, why="detection"):
        """Capture and classify the board. If the plain capture misses the
        confidence threshold, retry with color variants (channel stretch /
        channel swap); the variant that works is remembered so later
        verification captures are preprocessed the same way. With the default
        automatic display selection each physical display is tried the same
        way until the board is confidently detected, and the display that
        works is remembered too. When all of them fail, the best capture is
        saved to debug_captures/ so the shot the program saw can be
        inspected (or attached to a GitHub issue)."""
        _log("capture", "reading the screen...")
        scan = self.cfg.mon is None and not self.cfg.region
        best = None
        best_raw = None
        fallback_raw = None
        for mon, mon_info in self._monitors_to_try():
            if scan:
                _log("capture", "trying display %s..."
                     % (describe_monitor(mon, mon_info) if mon_info
                        else "#%d" % mon))
            raw = downscale(capture_rgb(self.cfg, mon))
            if fallback_raw is None:
                fallback_raw = raw
            best_here = None
            for fix, label in COLOR_VARIANTS:
                tag = why if fix is None else "%s [%s]" % (why, label)
                det = self.detect_full(apply_color_fix(raw, fix), tag)
                if det is None:            # structural failure (no board found)
                    continue
                det["fix"] = fix
                det["mon"] = mon
                if not det["low"]:         # good enough -- stop here
                    best_here = det
                    break
                if best_here is None or det["median"] < best_here["median"]:
                    best_here = det
            if best_here is None:
                continue                  # no board on this display either
            if best is None or best_here["median"] < best["median"]:
                best, best_raw = best_here, raw
            if not best_here["low"]:
                # confident detection: lock onto this display and stop scanning
                if scan and self.mon != mon:
                    _log("capture", "board found on display %s -- keeping it "
                         "for the rest of the run"
                         % (describe_monitor(mon, mon_info) if mon_info
                            else "#%d" % mon))
                self.mon = mon
                self.color_fix = best_here["fix"]
                return best_here
        # every display failed, or only low-confidence boards everywhere
        if best is not None:
            if best["mon"] != self.mon:
                self.mon = best["mon"]   # best guess if a later pass retries
            self.color_fix = best["fix"]
        path = self.dump_image(best_raw if best_raw is not None
                               else fallback_raw, "failed")
        if path:
            _log("detect", "saved what the program saw to %s -- open it "
                 "to check the view, or attach it to a GitHub issue"
                 % path)
        return None

    def dump_image(self, img, tag):
        """Save an RGB uint8 array as a PNG into the debug folder."""
        try:
            d = self.cfg.debug_dir or "debug_captures"
            os.makedirs(d, exist_ok=True)
            n = getattr(self.cfg, "debug_n", 0)
            self.cfg.debug_n = n + 1
            path = os.path.join(d, "%s_%03d.png" % (tag, n))
            if mss is None:
                return None
            mss.tools.to_png(np.ascontiguousarray(img).tobytes(),
                             (img.shape[1], img.shape[0]), output=path)
            return path
        except Exception:
            return None

    # -- session lifecycle -----------------------------------------
    def bootstrap(self):
        det = self.detect_adaptive("detection")
        if det is None:
            return False
        self.quad = det["quad"]
        state = det["state"]
        print_board(state)
        if puzzle_solver.is_goal_state(state):
            _log("solve", "board is already solved")
            return False
        res = puzzle_solver.solve(state)
        if not res["ok"]:
            _log("solve", "solver failed: %s" % res["error"])
            return False
        self.moves = res["moves"]
        self.start_state = state
        est = len(self.moves) * self.cfg.delay / 1000.0
        _log("solve", "plan: %d moves, about %.1f min at %d ms/move"
             % (len(self.moves), est / 60.0, self.cfg.delay))
        return True

    # -- verification ----------------------------------------------
    def expected_after(self, upto_index):
        """The board we expect after moves[0..upto_index] were applied."""
        sim = list(self.start_state)
        for mv in self.moves[:upto_index + 1]:
            apply_move(sim, mv)
        return sim

    def verify(self, expected):
        """Re-capture and classify with the SAME quad; compare to the
        simulated board. Returns 'match' | 'solved' | 'diverged'."""
        time.sleep(VERIFY_SETTLE_S)
        img = self.grab()
        res = self.det.score_quad(img, self.quad)
        if res is None:
            return "diverged"
        state2 = [int(v) for v in res["state"]]
        if state_is_goal(state2, self.dup_pairs):
            return "solved"
        if boards_agree(state2, expected, self.dup_pairs):
            return "match"
        return "diverged"

    # -- recovery ----------------------------------------------------
    def recover(self):
        """Full re-detection + re-solve from the current on-screen board."""
        _log("verify", "re-detecting the board...")
        det = self.detect_adaptive("re-detection")
        if det is None:
            return "failed"
        self.quad = det["quad"]
        state = det["state"]
        if puzzle_solver.is_goal_state(state):
            return "solved"
        res = puzzle_solver.solve(state)
        if not res["ok"]:
            _log("solve", "solver failed: %s" % res["error"])
            return "failed"
        self.moves = res["moves"]
        self.start_state = state
        _log("solve", "new plan: %d moves" % len(self.moves))
        return "ok"

    # -- playing -----------------------------------------------------
    def send_move(self, mv):
        keymap = INVERT_KEY_FOR_DIR if self.cfg.invert else KEY_FOR_DIR
        key = keymap[mv["dir"]]
        if self.cfg.dry_run:
            return
        self.press_key(key)

    def press_key(self, key):
        """Press and release `key`, holding it for a human-like moment.

        A real keypress is held ~100-150 ms, and Minecraft Bedrock needs
        that much to register movement; an instant virtual-key tap is the
        "keys show up in chat but the player never moves" failure mode.
        Every backend presses the same way: scan codes and pydirectinput
        send what the game reads, keyboard is kept as a last resort.
        """
        hold = self.cfg.hold_ms / 1000.0 + random.uniform(
            -KEY_HOLD_JITTER_MS, KEY_HOLD_JITTER_MS) / 1000.0
        hold = max(0.02, hold)
        backend = self.cfg.input
        if backend == "scan":
            _send_scan_key(key, up=False)
            time.sleep(hold)
            _send_scan_key(key, up=True)
        elif backend == "pydirect":
            if pydirectinput is None:
                raise RuntimeError("--input pydirect needs the pydirectinput "
                                   "package: pip install pydirectinput")
            pydirectinput.PAUSE = 0        # we do our own waiting
            pydirectinput.keyDown(key)
            time.sleep(hold)
            pydirectinput.keyUp(key)
        else:
            if keyboard is None:
                raise RuntimeError("the 'keyboard' package is missing -- "
                                   "pip install -r requirements.txt")
            keyboard.keyDown(key)
            time.sleep(hold)
            keyboard.keyUp(key)

    def stalled(self, plan_state, sent):
        """True if the on-screen board is still the one this segment
        started from although `sent` keys were sent -- the game is not
        registering the keys at all (Bedrock ignores virtual-key events,
        and some setups block injected scan codes too: it happens)."""
        return (sent > 0
                and boards_agree(list(self.start_state), plan_state,
                                 self.dup_pairs))

    def switch_backend_on_stall(self, sent):
        """Keys are not reaching the game: log it, cycle to the next key
        backend and keep playing. Returns False when every backend was
        already tried and the keys still do not register."""
        self.stalls += 1
        avail = available_backends()
        _log("play", "the board did not change after %d key(s) -- the game "
             "is not registering them" % sent)
        if self.stalls >= len(avail):
            _log("play", "keys are not reaching the game on any backend "
                 "(%s) -- stopping. Make sure the Minecraft window is "
                 "focused, that you are in game (no chat or pause menu "
                 "open), then press F1 to try again" % ", ".join(avail))
            return False
        nxt = next_backend(self.cfg.input)
        if nxt is None:
            _log("play", "no other key backend is available -- stopping; "
                 "check that the Minecraft window is focused")
            return False
        self.cfg.input = nxt
        _log("play", "switching the key backend to %s (%s) and continuing"
             % (nxt, BACKEND_DESC.get(nxt, "key backend")))
        return True

    def play(self, control):
        verify_every = self.cfg.verify_every
        recoveries = 0
        moves_done = 0
        while True:
            plan_state = tuple(self.start_state)   # board this segment starts
            sent_since_plan = 0                     # keys sent on this plan
            n = len(self.moves)
            broke = False
            for i, mv in enumerate(self.moves):
                if control.stop:
                    _log("play", "stopped by F1")
                    return "stopped"
                self.send_move(mv)
                moves_done += 1
                sent_since_plan += 1
                sleep_interruptible(self.cfg.delay / 1000.0, control)
                if control.stop:
                    _log("play", "stopped by F1")
                    return "stopped"
                if verify_every and (i + 1) % verify_every == 0:
                    expected = self.expected_after(i)
                    outcome = self.verify(expected)
                    _on_verify(outcome, i + 1, n, moves_done)
                    if outcome == "solved":
                        return "solved"
                    if outcome == "diverged":
                        rec = self.recover()
                        if rec == "solved":
                            return "solved"
                        if rec != "ok":
                            return "failed"
                        if self.stalled(plan_state, sent_since_plan):
                            # nothing moved: the game is ignoring the keys
                            if not self.switch_backend_on_stall(
                                    sent_since_plan):
                                return "failed"
                        recoveries += 1
                        if recoveries > self.cfg.max_recover:
                            _log("play", "too many recoveries -- stopping")
                            return "failed"
                        broke = True
                        break          # restart on the new move list
            if broke:
                continue
            # move list exhausted: confirm the board is the goal state
            outcome = self.verify(goal_state())
            if outcome in ("match", "solved"):
                return "solved"
            # something drifted after the last move: recover and continue
            rec = self.recover()
            if rec == "solved":
                return "solved"
            if rec != "ok":
                return "failed"
            if self.stalled(plan_state, sent_since_plan):
                # the whole move list was sent and nothing moved at all
                if not self.switch_backend_on_stall(sent_since_plan):
                    return "failed"
            recoveries += 1
            if recoveries > self.cfg.max_recover:
                _log("play", "too many recoveries -- stopping")
                return "failed"
            if not self.moves:          # recovered to an already-solved board
                return "solved"

    def run(self, control):
        if not self.bootstrap():
            return "failed"
        if self.cfg.dry_run:
            _log("play", "dry run: first 10 moves: %s"
                 % ", ".join("%s(%s)" % (m["dir"][0].upper(), m["tile"])
                             for m in self.moves[:10]))
            _log("play", "dry run complete -- no keys were sent")
            return "dry-run"
        _log("play", "playing %d moves (F1 to stop)..." % len(self.moves))
        return self.play(control)


def _on_verify(outcome, idx, n, moves_done):
    if outcome == "match":
        _log("verify", "move %d/%d: board matches the plan (%d sent)"
             % (idx, n, moves_done))
    elif outcome == "solved":
        _log("verify", "move %d/%d: board is SOLVED (%d sent)"
             % (idx, n, moves_done))
    else:
        _log("verify", "move %d/%d: board changed -- re-detecting (%d sent)"
             % (idx, n, moves_done))


# ---------------------------------------------------------------- control
class Control(object):
    def __init__(self):
        self.stop = False        # session should stop at the next move
        self.session_alive = False
        self.quit = False


def main():
    parser = argparse.ArgumentParser(
        description="Auto-solver for The Hive Winterfest sliding-tiles puzzle.")
    parser.add_argument("--delay", type=int, default=650,
                        help="ms to wait after each move (default 650; the "
                             "tile slide animation). Recommended 500-750.")
    parser.add_argument("--verify-every", type=int, default=8,
                        help="re-capture and verify the board every N moves "
                             "(0 = never; default 8)")
    parser.add_argument("--mon", type=int, default=None,
                        help="capture this display only (mss monitor index: "
                             "1 = primary, 2+ = further displays; 0 = the "
                             "whole virtual desktop spanning all displays). "
                             "Default: automatic -- every display is tried "
                             "until the board is found, so the game window "
                             "may be on any monitor")
    parser.add_argument("--region", default=None,
                        help="capture only this region: 'x,y,width,height' in "
                             "virtual-screen pixels (left/top measured from "
                             "the primary display's top-left corner)")
    parser.add_argument("--invert", action="store_true",
                        help="invert the key mapping (if tiles move opposite "
                             "to the direction of the key)")
    parser.add_argument("--dry-run", action="store_true",
                        help="detect and plan, but do not send any keys")
    parser.add_argument("--input", choices=["scan", "pydirect", "keyboard"],
                        default="scan",
                        help="method used to send W/A/S/D: scan = "
                             "DirectInput-style scan codes via SendInput "
                             "(default; the kind of key event Minecraft "
                             "Bedrock actually registers), pydirect = the "
                             "pydirectinput package (also scan codes), "
                             "keyboard = plain virtual-key events (mostly "
                             "ignored by game input)")
    parser.add_argument("--hold-ms", type=int, default=120,
                        help="how long each key is held down, in ms (default "
                             "120, a human-like keypress; Bedrock ignores "
                             "instant taps). Raise it if the game misses "
                             "keys, lower it if one press slides 2 tiles")
    parser.add_argument("--max-median", type=float, default=4.5,
                        help="abort if the median tile-match distance exceeds "
                             "this (default 4.5)")
    parser.add_argument("--max-recover", type=int, default=5,
                        help="maximum board re-detections during one run "
                             "(default 5)")
    parser.add_argument("--debug", action="store_true",
                        help="save captures to ./debug_captures/")
    cfg = parser.parse_args()
    if cfg.region:
        try:
            cfg.region = [int(v) for v in cfg.region.split(",")]
            assert len(cfg.region) == 4
        except Exception:
            parser.error("--region must be 'x,y,width,height'")
    cfg.debug_dir = "debug_captures" if cfg.debug else None
    cfg.debug_n = 0

    print(__doc__.strip().split("\n\n")[0].split("\n", 1)[1].strip())
    print()
    _log("setup", "loading the reference board...")
    detector = Detector()
    detector.load_reference(REF_ROWS)
    _log("setup", "reference board loaded (%d tile(s), duplicate pair(s): %s; "
         "%d near-identical pair(s) are swapped-to-solvable on read)"
         % (64 - 1, detector.dup_pairs or "none", len(detector.ambig_pairs)))
    if mss is None:
        _log("setup", "the 'mss' package is missing -- pip install -r "
             "requirements.txt")
        return 1
    if keyboard is None:
        _log("setup", "the 'keyboard' package is missing -- pip install -r "
             "requirements.txt")
        return 1
    if cfg.input not in available_backends():
        # e.g. "scan" on a non-Windows dev machine: use a backend that can
        # actually send keys here (the scan backend needs Windows)
        cfg.input = available_backends()[-1]

    control = Control()
    commands = _queue.Queue()

    def on_f1():
        if control.session_alive:
            if not control.stop:
                control.stop = True
                _log("f1", "stop requested -- stopping after this move...")
        else:
            commands.put("toggle")
            _log("f1", "start requested")

    def on_f2():
        control.stop = True
        control.quit = True
        commands.put("quit")
        _log("f2", "quitting...")

    def on_f3():
        """Cycle the key backend (some games ignore some kinds of events)."""
        nxt = next_backend(cfg.input)
        if nxt is None:
            _log("f3", "no other key backend available on this machine")
            return
        cfg.input = nxt
        _log("f3", "key backend switched to %s (%s)"
             % (nxt, BACKEND_DESC.get(nxt, "")))

    keyboard.add_hotkey("f1", on_f1, suppress=False)
    keyboard.add_hotkey("f2", on_f2, suppress=False)
    keyboard.add_hotkey("f3", on_f3, suppress=False)

    print()
    print("  F1 : start / stop the auto-solver")
    print("  F2 : quit the program")
    print("  F3 : switch key backend (scan -> pydirect -> keyboard)")
    if cfg.region:
        capture_desc = "region %s" % cfg.region
    elif cfg.mon is None:
        capture_desc = "display auto (the one with the board is picked at F1)"
    else:
        capture_desc = "monitor %d" % cfg.mon
    print("  keys: %s (each held ~%d ms), delay %d ms/move, verify every %s "
          "move(s), %s%s"
          % (cfg.input, cfg.hold_ms, cfg.delay, cfg.verify_every or "no",
             "DRY RUN, " if cfg.dry_run else "", capture_desc))
    print()
    _log("main", "waiting for F1... (open the puzzle in game first; keep the "
         "game window focused while it plays)")

    while True:
        cmd = commands.get()
        if cmd == "quit":
            break
        if cmd == "toggle":
            control.session_alive = True
            control.stop = False
            session = Session(cfg, detector)
            try:
                outcome = session.run(control)
                if outcome == "solved":
                    _log("done", "PUZZLE COMPLETE -- the hidden tile is now in "
                         "the top-right corner")
                elif outcome == "stopped":
                    _log("done", "paused; press F1 to run again")
                elif outcome == "dry-run":
                    pass
                else:
                    _log("done", "run ended without solving; press F1 to try "
                         "again (get the whole board clearly in view)")
            except Exception as exc:                     # keep the loop alive
                _log("error", "%s: %s" % (type(exc).__name__, exc))
            control.session_alive = False
            control.stop = False
    _log("main", "bye")
    return 0


if __name__ == "__main__":
    sys.exit(main())
