/*
 * solver.js — 8x8 sliding-tile puzzle solver (63 movable tiles + 1 blank).
 * Pure JavaScript, no dependencies. Works as a Node module (module.exports)
 * or as a browser global (window.SlidingSolver).
 *
 * Board model
 *   * Positions 0..63 in row-major order: p = row*8 + col, row 0 = top.
 *   * state[i] = goal-index of the tile occupying position i; -1 marks the blank.
 *   * Tile t's goal position is t itself, for every t except t = 7: tile 7
 *     does not exist, and position 7 (top-right corner) is the blank's goal.
 *
 * Moves
 *   * One move = the blank swaps with an orthogonally adjacent tile.
 *   * Output move object: { from, to, tile, dir }
 *       from : position of the sliding tile BEFORE the move
 *       to   : position of the blank the tile slides INTO (= tile position AFTER)
 *       tile : goal-index of the sliding tile
 *       dir  : direction the TILE moves: "up" | "down" | "left" | "right"
 *
 * Exported API
 *   isSolvable(state) -> boolean   (malformed input yields false)
 *   solve(state)      -> { ok: true, moves: [...] }
 *                     | { ok: false, error: "<message>" }
 *   moveCount(state)  -> number of moves, or -1 if unsolvable/malformed
 *
 * Algorithm (see solve() below)
 *   1. Validate the input and check the solvability invariant
 *      (inversions + blank taxicab distance to position 7 must be even).
 *   2. Vertical flip: (r,c) -> (7-r,c) applied to positions and to tile
 *      values alike. In the flipped frame the blank's goal becomes the
 *      bottom-right corner (position 63) and tile v belongs at position v,
 *      which is the standard row-by-row setup.
 *   3. Greedy row-by-row solve in the flipped frame:
 *        - rows 0..5: place the six leftmost tiles of each row directly
 *          (pair-BFS), then the classic two-tile maneuver for the row's last
 *          pair: A is parked right of its goal, B is parked below its goal,
 *          the blank walks to A's left, and two finishing moves rotate both
 *          tiles into their goals. NOTE: the strictly sequential parking can
 *          dead-end when B sits in the pocket cell (r,6) behind parked A
 *          (B then only oscillates in/out of the pocket). That corner case
 *          (and any other unroutable parking) is recovered by a joint
 *          (blank, A, B) BFS that parks both tiles at once, temporarily
 *          displacing parked tiles if needed.
 *        - rows 6..7 (the remaining 2x8 strip): the mirrored maneuver,
 *          column-pair by column-pair: T is parked below its goal, Bg is
 *          parked right of its goal, the blank walks above T, and two
 *          finishing moves rotate both into place. Same pocket-trap recovery.
 *        - the final 2x2 (3 tiles + blank) is finished with an exhaustive BFS.
 *   4. Flip the move list back to the original frame (positions map back
 *      through the same flip; "up"/"down" swap) and compact away immediate
 *      inverse move pairs.
 */
(function (root) {
  'use strict';

  const SIZE = 64;       // 8 x 8 board
  const BLANK = -1;      // encoding of the empty slot inside `state`
  const BLANK_GOAL = 7;  // the blank belongs at position 7 (top-right corner)

  // ------------------------------------------------------------------
  // Geometry helpers
  // ------------------------------------------------------------------

  // Vertical flip of a position: (r,c) -> (7-r,c).
  const flipPos = (p) => (7 - (p >> 3)) * 8 + (p & 7);

  // Vertical flip of a tile value (the blank stays the blank).
  const flipVal = (v) => (v === BLANK) ? BLANK : (7 - (v >> 3)) * 8 + (v & 7);

  // Orthogonal neighbours of every position (up to 4).
  const NEIGHBORS = [];
  for (let p = 0; p < SIZE; p++) {
    const r = p >> 3, c = p & 7, nb = [];
    if (r > 0) nb.push(p - 8);
    if (r < 7) nb.push(p + 8);
    if (c > 0) nb.push(p - 1);
    if (c < 7) nb.push(p + 1);
    NEIGHBORS.push(nb);
  }

  // Direction a TILE travels when sliding from `from` to `to`.
  // `from`/`to` must be orthogonally adjacent cells; otherwise null.
  function tileDir(from, to) {
    if (to === from - 1) return 'left';
    if (to === from + 1) return 'right';
    if (to === from - 8) return 'up';
    if (to === from + 8) return 'down';
    return null;
  }

  // ------------------------------------------------------------------
  // Validation
  // ------------------------------------------------------------------

  // Returns null when the state is well-formed, otherwise an error message.
  // A well-formed state is an array-like of exactly 64 integers containing
  // exactly one -1 (the blank) and the 63 distinct values {0..63} \ {7}.
  function validate(state) {
    if (state === null || typeof state !== 'object' ||
        typeof state.length !== 'number' || state.length !== SIZE) {
      return 'state must be an array of 64 integers (row-major positions 0..63)';
    }
    let blankCount = 0;
    const seen = new Array(SIZE).fill(false);
    for (let i = 0; i < SIZE; i++) {
      const v = state[i];
      if (typeof v !== 'number' || !Number.isInteger(v)) {
        return 'state[' + i + '] is not an integer: ' + String(v);
      }
      if (v === BLANK) { blankCount++; continue; }
      if (v < 0 || v > 63) {
        return 'state[' + i + '] = ' + v + ' is outside the range 0..63';
      }
      if (v === 7) {
        return 'tile 7 does not exist (position 7 is the blank\'s goal) but was found at state[' + i + ']';
      }
      if (seen[v]) return 'tile ' + v + ' appears more than once';
      seen[v] = true;
    }
    if (blankCount !== 1) {
      return 'state must contain exactly one blank (-1); found ' + blankCount;
    }
    return null;
  }

  function findBlank(state) {
    for (let i = 0; i < SIZE; i++) if (state[i] === BLANK) return i;
    return -1;
  }

  // Goal test in the ORIGINAL frame: tile t at position t (t != 7), blank at 7.
  function isGoalState(state) {
    for (let i = 0; i < SIZE; i++) {
      if (i === BLANK_GOAL) {
        if (state[i] !== BLANK) return false;
      } else if (state[i] !== i) {
        return false;
      }
    }
    return true;
  }

  // ------------------------------------------------------------------
  // Solvability (parity rule)
  // ------------------------------------------------------------------
  // Build the 64-item sequence s[i] = state[i] (blank replaced by 7), count
  // its inversions, add the taxicab distance of the blank from position 7,
  // and require the sum to be even. (inv + tax) mod 2 is invariant under
  // every legal move and equals 0 at the goal, hence the rule.
  function isSolvable(state) {
    if (validate(state) !== null) return false; // malformed -> not solvable
    const s = new Array(SIZE);
    for (let i = 0; i < SIZE; i++) s[i] = (state[i] === BLANK) ? 7 : state[i];
    let inv = 0;
    for (let a = 0; a < SIZE; a++) {
      const sa = s[a];
      for (let b = a + 1; b < SIZE; b++) if (sa > s[b]) inv++;
    }
    const bp = findBlank(state);
    const tax = (bp >> 3) + Math.abs((bp & 7) - 7); // |row-0| + |col-7|
    return ((inv + tax) & 1) === 0;
  }

  // ==================================================================
  // Row-by-row solver operating in the FLIPPED frame.
  // ==================================================================
  // In this frame tile v (v = 0..62) belongs at position v and the blank
  // belongs at position 63 (bottom-right). `board` is mutated into that
  // goal; the emitted move list (flipped-frame coordinates) is returned.
  function solveFlipped(board) {
    // pos[v] = current position of tile v; blank tracked separately.
    const pos = new Int32Array(SIZE);
    let blankPos = -1;
    for (let i = 0; i < SIZE; i++) {
      const v = board[i];
      if (v === BLANK) blankPos = i; else pos[v] = i;
    }
    if (blankPos < 0) throw new Error('flipped board has no blank');

    const blocked = new Uint8Array(SIZE); // 1 = solved cell, never disturb
    const moves = [];
    let phase = 'init'; // only used to label internal error messages

    // Apply one blank step: the blank at `b` swaps with the tile at the
    // adjacent cell `c`. The tile slides from c into b; blank ends at c.
    function doMove(b, c) {
      if (tileDir(b, c) === null) {
        throw new Error('internal [' + phase + ']: non-adjacent step ' + b + '->' + c);
      }
      const t = board[c];
      if (t === BLANK) throw new Error('internal [' + phase + ']: step into the blank');
      board[c] = BLANK;
      board[b] = t;
      pos[t] = b;
      blankPos = c;
      moves.push({ from: c, to: b, tile: t, dir: tileDir(c, b) });
    }

    // BFS scratch buffers (pair-BFS state id = blankPos * 64 + tilePos).
    const visited = new Int32Array(SIZE * SIZE); // parent state id, -1 = unvisited
    const bfsQueue = new Int32Array(SIZE * SIZE);
    const walkPrev = new Int32Array(SIZE);

    // --------------------------------------------------------------
    // placeTile(value, target, extraBlock):
    //   Pair-BFS that drives tile `value` into cell `target`.
    //   State = (blank position, tracked tile position). A blank step onto
    //   the tracked tile's cell slides that tile into the blank's old cell.
    //   Blank may not enter blocked cells nor `extraBlock` (an optional
    //   single extra forbidden cell, used to protect a tile that was already
    //   parked at its maneuver spot). Goal states: tracked tile on target
    //   (BFS's last step guarantees the blank ends adjacent to the target).
    //   If the tile already sits on target, no moves are needed.
    //   Returns true on success, false when no route exists (the board is
    //   left untouched in that case, so callers may fall back).
    // --------------------------------------------------------------
    function placeTile(value, target, extraBlock) {
      if (pos[value] === target) return true; // already parked

      phase = 'placeTile(tile ' + value + ' -> ' + target + ')';
      visited.fill(-1);
      const start = blankPos * SIZE + pos[value];
      visited[start] = start; // parent of the start is itself (marker)
      let head = 0, tail = 0;
      bfsQueue[tail++] = start;
      let found = -1;

      while (head < tail) {
        const cur = bfsQueue[head++];
        const b = cur >> 6;      // blank position of this state
        const t = cur & 63;      // tracked tile position
        if (t === target) { found = cur; break; }
        const nbrs = NEIGHBORS[b];
        for (let k = 0; k < nbrs.length; k++) {
          const n = nbrs[k];
          if (blocked[n] || n === extraBlock) continue;
          // Blank steps onto n; if n holds the tracked tile, that tile
          // slides into the blank's old cell b.
          const nt = (n === t) ? b : t;
          const id = n * SIZE + nt;
          if (visited[id] === -1) {
            visited[id] = cur;
            bfsQueue[tail++] = id;
          }
        }
      }
      if (found === -1) return false; // no route (dead-end configuration)

      // Reconstruct the blank's walk (sequence of blank positions) and
      // execute it on the live board.
      const path = [];
      for (let c2 = found; c2 !== start; c2 = visited[c2]) path.push(c2 >> 6);
      path.push(blankPos);
      path.reverse();
      for (let i = 0; i + 1 < path.length; i++) doMove(path[i], path[i + 1]);

      if (pos[value] !== target) {
        throw new Error('internal [' + phase + ']: placement verification failed');
      }
      return true;
    }

    // --------------------------------------------------------------
    // placePair(v1, v2, p1, p2):
    //   Joint BFS over (blank position, v1 position, v2 position) that parks
    //   BOTH tiles at once: v1 at p1 and v2 at p2. Used as the recovery for
    //   the classic dead-end of the sequential maneuver: after v1 is parked,
    //   the cell next to v1's parking spot can become a dead-end pocket and
    //   v2 may sit in it (it can then only oscillate in and out while v1
    //   stays parked). The joint BFS may temporarily displace v1 and hence
    //   always finds a route (verified exhaustively for the tightest
    //   regions). Returns true on success, false if the goal is unreachable.
    // --------------------------------------------------------------
    let visited3 = null;  // lazily allocated joint-BFS scratch (1 MB each)
    let queue3 = null;

    function placePair(v1, v2, p1, p2) {
      if (pos[v1] === p1 && pos[v2] === p2) return true; // both already parked
      if (visited3 === null) {
        visited3 = new Int32Array(SIZE * SIZE * SIZE); // parent id, -1 = unvisited
        queue3 = new Int32Array(SIZE * SIZE * SIZE);
      }
      phase = 'placePair(' + v1 + '->' + p1 + ', ' + v2 + '->' + p2 + ')';
      visited3.fill(-1);
      // State id = blank * 4096 + pos(v1) * 64 + pos(v2).
      const start = blankPos * 4096 + pos[v1] * 64 + pos[v2];
      visited3[start] = start;
      let head = 0, tail = 0;
      queue3[tail++] = start;
      let found = -1;

      while (head < tail) {
        const cur = queue3[head++];
        const b = cur >> 12;          // blank position
        const a = (cur >> 6) & 63;    // v1 position
        const t = cur & 63;           // v2 position
        if (a === p1 && t === p2) { found = cur; break; }
        const nbrs = NEIGHBORS[b];
        for (let k = 0; k < nbrs.length; k++) {
          const n = nbrs[k];
          if (blocked[n]) continue;
          let na = a, nt = t;
          if (n === a) na = b;        // blank bumps v1: v1 slides into b
          else if (n === t) nt = b;   // blank bumps v2: v2 slides into b
          if (na === nt) continue;    // both cannot slide into b
          const id = n * 4096 + na * 64 + nt;
          if (visited3[id] === -1) {
            visited3[id] = cur;
            queue3[tail++] = id;
          }
        }
      }
      if (found === -1) return false;

      // Reconstruct the blank's walk and execute it on the live board.
      const path = [];
      for (let c3 = found; c3 !== start; c3 = visited3[c3]) path.push(c3 >> 12);
      path.push(blankPos);
      path.reverse();
      for (let i = 0; i + 1 < path.length; i++) doMove(path[i], path[i + 1]);

      if (pos[v1] !== p1 || pos[v2] !== p2) {
        throw new Error('internal [' + phase + ']: pair verification failed');
      }
      return true;
    }

    // --------------------------------------------------------------
    // walkBlank(to, avoidA, avoidB):
    //   Plain BFS that walks the blank to cell `to`, avoiding blocked cells
    //   and the two extra cells `avoidA` / `avoidB` (e.g. the two tiles
    //   already parked for a finishing maneuver). Each step = one move.
    // --------------------------------------------------------------
    function walkBlank(to, avoidA, avoidB) {
      if (blankPos === to) return;
      phase = 'walkBlank(-> ' + to + ')';
      walkPrev.fill(-1);
      walkPrev[blankPos] = blankPos;
      const q = new Int32Array(SIZE);
      let head = 0, tail = 0;
      q[tail++] = blankPos;
      let reached = false;
      while (head < tail) {
        const b = q[head++];
        if (b === to) { reached = true; break; }
        const nbrs = NEIGHBORS[b];
        for (let k = 0; k < nbrs.length; k++) {
          const n = nbrs[k];
          if (blocked[n] || n === avoidA || n === avoidB || walkPrev[n] !== -1) continue;
          walkPrev[n] = b;
          q[tail++] = n;
        }
      }
      if (!reached) throw new Error('internal [' + phase + ']: unreachable');
      const path = [];
      for (let c2 = to; c2 !== blankPos; c2 = walkPrev[c2]) path.push(c2);
      path.push(blankPos);
      path.reverse();
      for (let i = 0; i + 1 < path.length; i++) doMove(path[i], path[i + 1]);
    }

    // ================= Phase 1: rows 0..5 =================
    // For each of the top six rows: place the six leftmost tiles directly,
    // then handle the row's last two tiles (A = goal (r,6), B = goal (r,7))
    // with the classic rotation maneuver.
    phase = 'rows';
    for (let r = 0; r < 6; r++) {
      // Six plain placements (tile v's goal position is v itself).
      for (let c = 0; c < 6; c++) {
        const target = r * 8 + c;
        if (!placeTile(target, target, -1)) {
          throw new Error('internal [row ' + r + ']: cannot place tile ' + target);
        }
        blocked[target] = 1;
      }

      // Last two tiles of row r.
      const A = r * 8 + 6;              // tile whose goal is (r,6)
      const B = r * 8 + 7;              // tile whose goal is (r,7)
      const pA = r * 8 + 7;             // A parks right of its goal
      const pB = (r + 1) * 8 + 7;       // B parks below its goal
      const pWalk = r * 8 + 6;          // blank must end up here

      // 1) Park A at (r,7) and B at (r+1,7). While parking B, treat A's
      //    cell as blocked so A is not displaced. If B sits in the dead-end
      //    pocket (r,6) behind parked A (or either placement otherwise has
      //    no route), recover with the joint (blank, A, B) BFS placePair.
      if (!placeTile(A, pA, -1) || !placeTile(B, pB, pA)) {
        if (!placePair(A, B, pA, pB)) {
          throw new Error('internal [row ' + r + ']: cannot park the row\'s last two tiles');
        }
      }

      // 2) Walk the blank to (r,6) without passing through A or B.
      walkBlank(pWalk, pA, pB);

      if (pos[A] !== pA || pos[B] !== pB || blankPos !== pWalk) {
        throw new Error('internal [row ' + r + ']: maneuver setup failed');
      }

      // 3) Two finishing moves: blank steps right (A slides left into its
      //    goal), then blank steps down (B slides up into its goal).
      doMove(blankPos, pA);
      doMove(blankPos, pB);

      blocked[r * 8 + 6] = 1;
      blocked[r * 8 + 7] = 1;
    }
    // Verify rows 0..5 are fully solved (defensive).
    for (let p = 0; p < 48; p++) {
      if (board[p] !== p) throw new Error('internal: row phase failed at ' + p);
    }

    // ================= Phase 2: bottom 2x8 strip =================
    // Rows 6..7 remain. Solve them column-pair by column-pair:
    // T = tile with goal (6,c), Bg = tile with goal (7,c).
    phase = 'strip';
    for (let c = 0; c < 6; c++) {
      const T = 48 + c;                 // goal (6,c)
      const Bg = 56 + c;                // goal (7,c)
      const pT = 56 + c;                // T parks below its goal, at (7,c)
      const pBg = 56 + c + 1;           // Bg parks right of its goal, at (7,c+1)
      const pWalk = 48 + c;             // (6,c): blank must end up here

      // 1) Park T at (7,c) and Bg at (7,c+1). While parking Bg, treat T's
      //    cell as blocked so T is not displaced. If Bg sits in the dead-end
      //    pocket (6,c) behind parked T (or either placement otherwise has
      //    no route), recover with the joint (blank, T, Bg) BFS placePair.
      if (!placeTile(T, pT, -1) || !placeTile(Bg, pBg, pT)) {
        if (!placePair(T, Bg, pT, pBg)) {
          throw new Error('internal [strip col ' + c + ']: cannot park the column pair');
        }
      }

      // 2) Walk the blank to (6,c) without passing through T or Bg.
      walkBlank(pWalk, pT, pBg);

      if (pos[T] !== pT || pos[Bg] !== pBg || blankPos !== pWalk) {
        throw new Error('internal [strip col ' + c + ']: maneuver setup failed');
      }

      // 3) Two finishing moves: blank steps down (T slides up into its
      //    goal), then blank steps right (Bg slides left into its goal).
      doMove(blankPos, pT);
      doMove(blankPos, pBg);

      blocked[48 + c] = 1; // (6,c)
      blocked[56 + c] = 1; // (7,c)
    }
    // Verify the strip (everything except the final 2x2).
    for (let c = 0; c < 6; c++) {
      if (board[48 + c] !== 48 + c) throw new Error('internal: strip phase failed at (6,' + c + ')');
      if (board[56 + c] !== 56 + c) throw new Error('internal: strip phase failed at (7,' + c + ')');
    }

    // ================= Phase 3: final 2x2 =================
    // Cells (6,6)=54, (6,7)=55, (7,6)=62, (7,7)=63 hold tiles 54, 55, 62
    // and the blank. Exhaustive BFS (at most 12 reachable states) to reach
    // tile 54@54, tile 55@55, tile 62@62, blank@63.
    phase = 'final-2x2';
    (function solveFinal2x2() {
      const CELLS = [54, 55, 62, 63];
      const ADJ = { 54: [55, 62], 55: [54, 63], 62: [54, 63], 63: [55, 62] };
      const goalKey = [54, 55, 62, BLANK].join(',');
      const startKey = [board[54], board[55], board[62], board[63]].join(',');
      if (startKey === goalKey) return; // already solved

      // BFS over arrangements of the four cells. parent maps each reached
      // state to { prev, b, c }: the blank stepped b -> c to produce it.
      const parent = new Map();
      parent.set(startKey, null);
      const order = [startKey];
      let found = false;
      for (let qi = 0; qi < order.length && !found; qi++) {
        const key = order[qi];
        const arr = key.split(',').map(Number);
        const bi = arr.indexOf(BLANK);      // index of blank within CELLS
        const bCell = CELLS[bi];
        const nbrs = ADJ[bCell];
        for (let z = 0; z < nbrs.length && !found; z++) {
          const n = nbrs[z];
          const ni = CELLS.indexOf(n);
          const nArr = arr.slice();
          nArr[bi] = arr[ni];               // tile at n slides into bCell
          nArr[ni] = BLANK;                  // blank ends at n
          const nk = nArr.join(',');
          if (parent.has(nk)) continue;
          parent.set(nk, { prev: key, b: bCell, c: n });
          if (nk === goalKey) found = true;
          else order.push(nk);
        }
      }
      if (!found) throw new Error('internal [final-2x2]: goal unreachable');

      // Reconstruct the blank steps and execute them.
      const steps = [];
      for (let k = goalKey; k !== startKey;) {
        const info = parent.get(k);
        steps.push(info);
        k = info.prev;
      }
      steps.reverse();
      for (let i = 0; i < steps.length; i++) doMove(steps[i].b, steps[i].c);
    })();

    // Final verification in the flipped frame (defensive).
    for (let i = 0; i < 63; i++) {
      if (board[i] !== i) throw new Error('internal: not solved at position ' + i);
    }
    if (board[63] !== BLANK) throw new Error('internal: blank not at 63');

    return moves;
  }

  // ------------------------------------------------------------------
  // Compaction: remove immediate inverse pairs (a move followed by its
  // exact inverse — the same tile sliding straight back). Repeat until
  // none remain. Removing such an adjacent pair is always sound because
  // the pair has no net effect on the board.
  // ------------------------------------------------------------------
  function compact(moves) {
    let list = moves;
    let changed = true;
    while (changed) {
      changed = false;
      const out = [];
      let i = 0;
      while (i < list.length) {
        if (i + 1 < list.length &&
            list[i].tile === list[i + 1].tile &&
            list[i].from === list[i + 1].to &&
            list[i].to === list[i + 1].from) {
          i += 2; // drop the mutually-inverse pair
          changed = true;
        } else {
          out.push(list[i]);
          i++;
        }
      }
      list = out;
    }
    return list;
  }

  // ------------------------------------------------------------------
  // solve(state)
  // ------------------------------------------------------------------
  function solve(state) {
    const err = validate(state);
    if (err !== null) return { ok: false, error: err };
    if (!isSolvable(state)) return { ok: false, error: 'unsolvable' };
    if (isGoalState(state)) return { ok: true, moves: [] };

    // ---- Step 1: vertical flip into the standard frame ----
    // The tile at original position i (value v) moves to flipped position
    // flipPos(i) with flipped value flipVal(v). The blank's goal becomes
    // position 63 (bottom-right), so the standard row-by-row solver applies.
    const fboard = new Array(SIZE);
    for (let i = 0; i < SIZE; i++) fboard[flipPos(i)] = flipVal(state[i]);

    // ---- Step 2: row-by-row solve in the flipped frame ----
    let fmoves;
    try {
      fmoves = solveFlipped(fboard);
    } catch (e) {
      return { ok: false, error: 'internal solver error: ' + (e && e.message ? e.message : e) };
    }

    // ---- Step 3: map the moves back to the original frame ----
    // Positions map back through the same flip; "up"/"down" swap.
    let moves = fmoves.map(function (m) {
      const dir = (m.dir === 'up') ? 'down' : (m.dir === 'down') ? 'up' : m.dir;
      return {
        from: flipPos(m.from),
        to: flipPos(m.to),
        tile: flipVal(m.tile),
        dir: dir
      };
    });

    // ---- Step 4: compaction ----
    moves = compact(moves);

    // Defensive replay of the final move list (never expected to fail).
    const check = new Array(SIZE);
    for (let i = 0; i < SIZE; i++) check[i] = state[i];
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      if (check[mv.to] !== BLANK) {
        return { ok: false, error: 'internal solver error: verification failed at move ' + i };
      }
      check[mv.to] = mv.tile;
      check[mv.from] = BLANK;
    }
    if (!isGoalState(check)) {
      return { ok: false, error: 'internal solver error: verification failed (goal)' };
    }

    return { ok: true, moves: moves };
  }

  // ------------------------------------------------------------------
  // moveCount(state): convenience wrapper.
  // ------------------------------------------------------------------
  function moveCount(state) {
    const res = solve(state);
    return res.ok ? res.moves.length : -1;
  }

  // ------------------------------------------------------------------
  // Export: Node module or browser global.
  // ------------------------------------------------------------------
  const SlidingSolver = {
    isSolvable: isSolvable,
    solve: solve,
    moveCount: moveCount
  };

  if (typeof module !== 'undefined' && module.exports !== undefined) {
    module.exports = SlidingSolver;
  } else {
    root.SlidingSolver = SlidingSolver;
  }

})(typeof window !== 'undefined' ? window : globalThis);
