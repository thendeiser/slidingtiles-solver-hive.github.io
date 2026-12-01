"""
solver.py -- 8x8 sliding-tile puzzle solver; a faithful Python port of the
site's solver.js (63 movable tiles + 1 blank, blank goal at top-right).

Board model
  * Positions 0..63 in row-major order: p = row*8 + col, row 0 = top.
  * state[i] = goal-index of the tile occupying position i; -1 marks the blank.
  * Tile t's goal position is t itself, for every t except t = 7: tile 7 does
    not exist, and position 7 (top-right corner) is the blank's goal.

Moves
  * One move = the blank swaps with an orthogonally adjacent tile.
  * Move dict: { from, to, tile, dir }
      from : position of the sliding tile BEFORE the move
      to   : position of the blank the tile slides INTO
      tile : goal-index of the sliding tile
      dir  : direction the TILE moves: "up" | "down" | "left" | "right"

Exported API
  is_solvable(state) -> bool
  solve(state)       -> { 'ok': True, 'moves': [...] }
                      | { 'ok': False, 'error': '<message>' }
  move_count(state)  -> number of moves, or -1

The algorithm, structure and tie-breaking order mirror solver.js exactly:
vertical flip -> greedy row-by-row (pair-BFS placements, classic end-of-row
and endgame maneuvers with joint-BFS dead-end recovery, final 2x2 BFS) ->
flip back -> compact inverse pairs -> replay verification.
"""

SIZE = 64       # 8 x 8 board
BLANK = -1      # encoding of the empty slot inside `state`
BLANK_GOAL = 7  # the blank belongs at position 7 (top-right corner)


def _flip_pos(p):
    """Vertical flip of a position: (r, c) -> (7-r, c)."""
    return (7 - (p >> 3)) * 8 + (p & 7)


def _flip_val(v):
    """Vertical flip of a tile value (the blank stays the blank)."""
    return BLANK if v == BLANK else (7 - (v >> 3)) * 8 + (v & 7)


# Orthogonal neighbours of every position, in solver.js order (up, down,
# left, right where they exist) -- BFS tie-breaking must match the JS.
NEIGHBORS = []
for _p in range(SIZE):
    _r, _c = _p >> 3, _p & 7
    _nb = []
    if _r > 0:
        _nb.append(_p - 8)
    if _r < 7:
        _nb.append(_p + 8)
    if _c > 0:
        _nb.append(_p - 1)
    if _c < 7:
        _nb.append(_p + 1)
    NEIGHBORS.append(_nb)


def _tile_dir(from_, to):
    """Direction a TILE travels when sliding from `from` to `to`."""
    if to == from_ - 1:
        return "left"
    if to == from_ + 1:
        return "right"
    if to == from_ - 8:
        return "up"
    if to == from_ + 8:
        return "down"
    return None


# ------------------------------------------------------------------
# Validation
# ------------------------------------------------------------------
def validate(state):
    """None when well-formed, else an error message (mirrors solver.js)."""
    if state is None or len(state) != SIZE:
        return "state must be an array of 64 integers (row-major positions 0..63)"
    blank_count = 0
    seen = [False] * SIZE
    for i in range(SIZE):
        v = state[i]
        if not isinstance(v, int) or isinstance(v, bool):
            return "state[%d] is not an integer: %r" % (i, v)
        if v == BLANK:
            blank_count += 1
            continue
        if v < 0 or v > 63:
            return "state[%d] = %r is outside the range 0..63" % (i, v)
        if v == 7:
            return ("tile 7 does not exist (position 7 is the blank's goal) "
                    "but was found at state[%d]" % i)
        if seen[v]:
            return "tile %d appears more than once" % v
        seen[v] = True
    if blank_count != 1:
        return "state must contain exactly one blank (-1); found %d" % blank_count
    return None


def _find_blank(state):
    for i in range(SIZE):
        if state[i] == BLANK:
            return i
    return -1


def is_goal_state(state):
    """Goal test in the ORIGINAL frame: tile t at t (t != 7), blank at 7."""
    for i in range(SIZE):
        if i == BLANK_GOAL:
            if state[i] != BLANK:
                return False
        elif state[i] != i:
            return False
    return True


def is_solvable(state):
    """Parity rule: (inversions + blank taxicab to position 7) must be even."""
    if validate(state) is not None:
        return False
    s = [7 if state[i] == BLANK else state[i] for i in range(SIZE)]
    inv = 0
    for a in range(SIZE):
        sa = s[a]
        for b in range(a + 1, SIZE):
            if sa > s[b]:
                inv += 1
    bp = _find_blank(state)
    tax = (bp >> 3) + abs((bp & 7) - 7)   # |row-0| + |col-7|
    return ((inv + tax) & 1) == 0


class _SolverError(Exception):
    pass


# ==================================================================
# Row-by-row solver operating in the FLIPPED frame (tile v belongs at
# position v; the blank belongs at position 63, bottom-right).
# ==================================================================
class _FlippedSolver(object):
    def __init__(self, board):
        self.board = board                     # list, mutated into the goal
        self.pos = [0] * SIZE                 # pos[v] = current position of tile v
        self.blank_pos = -1
        for i in range(SIZE):
            v = board[i]
            if v == BLANK:
                self.blank_pos = i
            else:
                self.pos[v] = i
        if self.blank_pos < 0:
            raise _SolverError("flipped board has no blank")
        self.blocked = [0] * SIZE             # 1 = solved cell, never disturb
        self.moves = []
        self.phase = "init"

    # Apply one blank step: the blank at `b` swaps with the tile at the
    # adjacent cell `c` (tile slides from c into b; blank ends at c).
    def do_move(self, b, c):
        if _tile_dir(b, c) is None:
            raise _SolverError("internal [%s]: non-adjacent step %d->%d"
                               % (self.phase, b, c))
        t = self.board[c]
        if t == BLANK:
            raise _SolverError("internal [%s]: step into the blank" % self.phase)
        self.board[c] = BLANK
        self.board[b] = t
        self.pos[t] = b
        self.blank_pos = c
        self.moves.append({"from": c, "to": b, "tile": t,
                           "dir": _tile_dir(c, b)})

    # Pair-BFS that drives tile `value` into cell `target` (see solver.js).
    def place_tile(self, value, target, extra_block):
        if self.pos[value] == target:
            return True
        self.phase = "placeTile(tile %d -> %d)" % (value, target)
        visited = [-1] * (SIZE * SIZE)
        start = self.blank_pos * SIZE + self.pos[value]
        visited[start] = start
        queue = [start]
        head = 0
        found = -1
        while head < len(queue):
            cur = queue[head]
            head += 1
            b = cur >> 6
            t = cur & 63
            if t == target:
                found = cur
                break
            for n in NEIGHBORS[b]:
                if self.blocked[n] or n == extra_block:
                    continue
                nt = b if n == t else t
                id_ = n * SIZE + nt
                if visited[id_] == -1:
                    visited[id_] = cur
                    queue.append(id_)
        if found == -1:
            return False
        path = []
        c2 = found
        while c2 != start:
            path.append(c2 >> 6)
            c2 = visited[c2]
        path.append(self.blank_pos)
        path.reverse()
        for i in range(len(path) - 1):
            self.do_move(path[i], path[i + 1])
        if self.pos[value] != target:
            raise _SolverError("internal [%s]: placement verification failed"
                               % self.phase)
        return True

    # Joint BFS over (blank, v1, v2) that parks BOTH tiles at once; the
    # recovery for dead-end parking configurations (see solver.js).
    def place_pair(self, v1, v2, p1, p2):
        if self.pos[v1] == p1 and self.pos[v2] == p2:
            return True
        self.phase = "placePair(%d->%d, %d->%d)" % (v1, p1, v2, p2)
        visited3 = [-1] * (SIZE * SIZE * SIZE)
        start = self.blank_pos * 4096 + self.pos[v1] * 64 + self.pos[v2]
        visited3[start] = start
        queue3 = [start]
        head = 0
        found = -1
        while head < len(queue3):
            cur = queue3[head]
            head += 1
            b = cur >> 12
            a = (cur >> 6) & 63
            t = cur & 63
            if a == p1 and t == p2:
                found = cur
                break
            for n in NEIGHBORS[b]:
                if self.blocked[n]:
                    continue
                na = a
                nt = t
                if n == a:
                    na = b
                elif n == t:
                    nt = b
                if na == nt:
                    continue
                id_ = n * 4096 + na * 64 + nt
                if visited3[id_] == -1:
                    visited3[id_] = cur
                    queue3.append(id_)
        if found == -1:
            return False
        path = []
        c3 = found
        while c3 != start:
            path.append(c3 >> 12)
            c3 = visited3[c3]
        path.append(self.blank_pos)
        path.reverse()
        for i in range(len(path) - 1):
            self.do_move(path[i], path[i + 1])
        if self.pos[v1] != p1 or self.pos[v2] != p2:
            raise _SolverError("internal [%s]: pair verification failed"
                               % self.phase)
        return True

    # Plain BFS that walks the blank to cell `to`, avoiding blocked cells
    # and the two extra cells (tiles parked for a finishing maneuver).
    def walk_blank(self, to, avoid_a, avoid_b):
        if self.blank_pos == to:
            return
        self.phase = "walkBlank(-> %d)" % to
        walk_prev = [-1] * SIZE
        walk_prev[self.blank_pos] = self.blank_pos
        q = [self.blank_pos]
        head = 0
        reached = False
        while head < len(q):
            b = q[head]
            head += 1
            if b == to:
                reached = True
                break
            for n in NEIGHBORS[b]:
                if (self.blocked[n] or n == avoid_a or n == avoid_b
                        or walk_prev[n] != -1):
                    continue
                walk_prev[n] = b
                q.append(n)
        if not reached:
            raise _SolverError("internal [%s]: unreachable" % self.phase)
        path = []
        c2 = to
        while c2 != self.blank_pos:
            path.append(c2)
            c2 = walk_prev[c2]
        path.append(self.blank_pos)
        path.reverse()
        for i in range(len(path) - 1):
            self.do_move(path[i], path[i + 1])

    # ---- phase 1: rows 0..5 ----
    def _solve_rows(self):
        self.phase = "rows"
        for r in range(6):
            for c in range(6):
                target = r * 8 + c
                if not self.place_tile(target, target, -1):
                    raise _SolverError("internal [row %d]: cannot place tile %d"
                                       % (r, target))
                self.blocked[target] = 1

            A = r * 8 + 6               # tile whose goal is (r,6)
            B = r * 8 + 7               # tile whose goal is (r,7)
            pA = r * 8 + 7              # A parks right of its goal
            pB = (r + 1) * 8 + 7        # B parks below its goal
            pWalk = r * 8 + 6           # blank must end up here

            if not self.place_tile(A, pA, -1) or not self.place_tile(B, pB, pA):
                if not self.place_pair(A, B, pA, pB):
                    raise _SolverError("internal [row %d]: cannot park the "
                                        "row's last two tiles" % r)

            self.walk_blank(pWalk, pA, pB)
            if self.pos[A] != pA or self.pos[B] != pB or self.blank_pos != pWalk:
                raise _SolverError("internal [row %d]: maneuver setup failed" % r)

            self.do_move(self.blank_pos, pA)
            self.do_move(self.blank_pos, pB)
            self.blocked[r * 8 + 6] = 1
            self.blocked[r * 8 + 7] = 1
        for p in range(48):
            if self.board[p] != p:
                raise _SolverError("internal: row phase failed at %d" % p)

    # ---- phase 2: bottom 2x8 strip, column-pair by column-pair ----
    def _solve_strip(self):
        self.phase = "strip"
        for c in range(6):
            T = 48 + c                  # goal (6,c)
            Bg = 56 + c                  # goal (7,c)
            pT = 56 + c                  # T parks below its goal, at (7,c)
            pBg = 56 + c + 1             # Bg parks right of its goal
            pWalk = 48 + c               # (6,c): blank must end up here

            if not self.place_tile(T, pT, -1) or not self.place_tile(Bg, pBg, pT):
                if not self.place_pair(T, Bg, pT, pBg):
                    raise _SolverError("internal [strip col %d]: cannot park "
                                        "the column pair" % c)

            self.walk_blank(pWalk, pT, pBg)
            if self.pos[T] != pT or self.pos[Bg] != pBg or self.blank_pos != pWalk:
                raise _SolverError("internal [strip col %d]: maneuver setup "
                                   "failed" % c)

            self.do_move(self.blank_pos, pT)
            self.do_move(self.blank_pos, pBg)
            self.blocked[48 + c] = 1
            self.blocked[56 + c] = 1
        for c in range(6):
            if self.board[48 + c] != 48 + c:
                raise _SolverError("internal: strip phase failed at (6,%d)" % c)
            if self.board[56 + c] != 56 + c:
                raise _SolverError("internal: strip phase failed at (7,%d)" % c)

    # ---- phase 3: final 2x2 via exhaustive BFS ----
    def _solve_final_2x2(self):
        self.phase = "final-2x2"
        CELLS = [54, 55, 62, 63]
        ADJ = {54: [55, 62], 55: [54, 63], 62: [54, 63], 63: [55, 62]}
        goal_key = (54, 55, 62, BLANK)
        start_key = (self.board[54], self.board[55],
                     self.board[62], self.board[63])
        if start_key == goal_key:
            return
        parent = {start_key: None}
        order = [start_key]
        found = False
        qi = 0
        while qi < len(order) and not found:
            key = order[qi]
            qi += 1
            arr = list(key)
            bi = arr.index(BLANK)
            b_cell = CELLS[bi]
            for n in ADJ[b_cell]:
                ni = CELLS.index(n)
                n_arr = list(arr)
                n_arr[bi] = arr[ni]
                n_arr[ni] = BLANK
                nk = tuple(n_arr)
                if nk in parent:
                    continue
                parent[nk] = (key, b_cell, n)
                if nk == goal_key:
                    found = True
                    break
                order.append(nk)
        if not found:
            raise _SolverError("internal [final-2x2]: goal unreachable")
        steps = []
        k = goal_key
        while k != start_key:
            info = parent[k]
            steps.append(info)
            k = info[0]
        steps.reverse()
        for prev_key, b, c in steps:
            self.do_move(b, c)

    def run(self):
        self._solve_rows()
        self._solve_strip()
        self._solve_final_2x2()
        for i in range(63):
            if self.board[i] != i:
                raise _SolverError("internal: not solved at position %d" % i)
        if self.board[63] != BLANK:
            raise _SolverError("internal: blank not at 63")
        return self.moves


# ------------------------------------------------------------------
# Compaction: remove immediate inverse move pairs.
# ------------------------------------------------------------------
def _compact(moves):
    changed = True
    while changed:
        changed = False
        out = []
        i = 0
        while i < len(moves):
            if (i + 1 < len(moves)
                    and moves[i]["tile"] == moves[i + 1]["tile"]
                    and moves[i]["from"] == moves[i + 1]["to"]
                    and moves[i]["to"] == moves[i + 1]["from"]):
                i += 2
                changed = True
            else:
                out.append(moves[i])
                i += 1
        moves = out
    return moves


# ------------------------------------------------------------------
# solve(state)
# ------------------------------------------------------------------
def solve(state):
    err = validate(state)
    if err is not None:
        return {"ok": False, "error": err}
    if not is_solvable(state):
        return {"ok": False, "error": "unsolvable"}
    if is_goal_state(state):
        return {"ok": True, "moves": []}

    # Step 1: vertical flip into the standard frame.
    fboard = [0] * SIZE
    for i in range(SIZE):
        fboard[_flip_pos(i)] = _flip_val(state[i])

    # Step 2: row-by-row solve in the flipped frame.
    try:
        fsolver = _FlippedSolver(fboard)
        fmoves = fsolver.run()
    except _SolverError as e:
        return {"ok": False, "error": "internal solver error: %s" % e}

    # Step 3: map the moves back to the original frame.
    moves = []
    for m in fmoves:
        d = m["dir"]
        if d == "up":
            d = "down"
        elif d == "down":
            d = "up"
        moves.append({"from": _flip_pos(m["from"]),
                      "to": _flip_pos(m["to"]),
                      "tile": _flip_val(m["tile"]),
                      "dir": d})

    # Step 4: compaction.
    moves = _compact(moves)

    # Defensive replay of the final move list.
    check = list(state)
    for i in range(len(moves)):
        mv = moves[i]
        if check[mv["to"]] != BLANK:
            return {"ok": False,
                    "error": "internal solver error: verification failed at "
                             "move %d" % i}
        check[mv["to"]] = mv["tile"]
        check[mv["from"]] = BLANK
    if not is_goal_state(check):
        return {"ok": False,
                "error": "internal solver error: verification failed (goal)"}
    return {"ok": True, "moves": moves}


def move_count(state):
    res = solve(state)
    return len(res["moves"]) if res["ok"] else -1
