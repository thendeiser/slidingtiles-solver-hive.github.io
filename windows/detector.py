"""
detector.py -- numpy port of the site's pipeline.js detection pipeline for the
The Hive Winterfest 8x8 sliding-tiles puzzle.

Mirrors pipeline.js step by step:
  buildBoardMask -> morphClose -> largestComponent -> componentPoints ->
  convexHull -> quadFromBlob / minAreaRectQuad -> homography -> warpBoard ->
  cellFeatures -> weightedFeatures -> distanceMatrix -> hungarian ->
  classify -> parityRepair -> detectBoard (coordinate-descent corner refinement)

The reference board features are computed from refdata.py exactly like app.js
builds them from refgrid*.js (512x512 canvas, 8px color blocks).
"""

import math

import numpy as np
from scipy import ndimage
from scipy.optimize import linear_sum_assignment

N = 8            # board dimension
HIDDEN = 7       # goal position of the hidden tile == blank goal (top-right)
WARP = 512       # canonical board size used for feature extraction

SUB = 8                     # 8x8 sub-block grid per tile
NC = SUB * SUB * 3          # 192 chroma dims
NP = SUB * SUB              # 64 pattern dims
DUMMY = 1000.0              # dummy-column cost for the empty slot


def jsround(x):
    """JavaScript Math.round: floor(x + 0.5)."""
    return int(math.floor(x + 0.5))


# ---------------------------------------------------------------- mask
def build_board_mask(rgb, step):
    """rgb: (H, W, 3) uint8. Returns bool mask sampled every `step` pixels."""
    sub = rgb[::step, ::step].astype(np.float64)
    r = sub[..., 0]
    g = sub[..., 1]
    b = sub[..., 2]
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    d = mx - mn
    V = mx
    with np.errstate(divide="ignore", invalid="ignore"):
        S = np.where(mx == 0, 0.0, (mx - mn) * 255.0 / mx)
        # hue, JS branch order: mx===r, else mx===g, else mx===b
        hr = 60.0 * (((g - b) / d) % 6.0)
        hg = 60.0 * ((b - r) / d + 2.0)
        hb = 60.0 * ((r - g) / d + 4.0)
    m_r = mx == r
    m_g = (mx == g) & ~m_r
    m_b = ~(m_r | m_g)
    h = np.where(m_r, hr, np.where(m_g, hg, hb))
    h = np.where(d == 0, 0.0, h)           # d === 0 -> h = 0
    h = np.where(h < 0, h + 360.0, h)
    colorful = (h >= 100) & (h <= 340) & (S > 60) & (V > 80)
    white = (S < 40) & (V > 150)
    dark = (V < 55) & (S < 60)
    return colorful | white | dark


def morph_close(mask, k):
    """Binary closing with a square kernel; borders clipped like pipeline.js."""
    rad = max(1, jsround(k / 2))
    size = (2 * rad + 1, 2 * rad + 1)
    m = mask.astype(np.uint8)
    dil = ndimage.maximum_filter(m, size=size, mode="nearest")
    ero = ndimage.minimum_filter(dil, size=size, mode="nearest")
    return ero > 0


# ------------------------------------------------------------ blob/hull
_FOUR = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=bool)


def largest_component(mask):
    """Largest 4-connected component: {area, x0, y0, x1, y1} or None."""
    if not mask.any():
        return None
    labels, n = ndimage.label(mask, structure=_FOUR)
    if n == 0:
        return None
    sizes = np.bincount(labels.ravel())
    best = int(np.argmax(sizes[1:])) + 1
    area = int(sizes[best])
    sl = ndimage.find_objects(labels)[best - 1]
    y0, y1 = int(sl[0].start), int(sl[0].stop - 1)
    x0, x1 = int(sl[1].start), int(sl[1].stop - 1)
    return {"area": area, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "label": best}


def component_points(mask, blob):
    """All grid points of the component reached from the blob bbox centre
    (mirrors pipeline.js componentPoints, including its seed fallback)."""
    cx = (blob["x0"] + blob["x1"]) // 2
    cy = (blob["y0"] + blob["y1"]) // 2
    labels, n = ndimage.label(mask, structure=_FOUR)
    if n == 0:
        return []
    seed = 0
    if labels[cy, cx] != 0:
        seed = labels[cy, cx]
    else:
        for y in range(blob["y0"], blob["y1"] + 1):
            for x in range(blob["x0"], blob["x1"] + 1):
                if labels[y, x] != 0:
                    seed = labels[y, x]
                    break
            if seed:
                break
    if seed == 0:
        return []
    ys, xs = np.nonzero(labels == seed)
    return [(int(x), int(y)) for y, x in zip(ys, xs)]


def convex_hull(points):
    """Andrew monotone chain, identical to pipeline.js (cross <= 0 pops)."""
    pts = sorted(points)
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    lower.pop()
    upper.pop()
    return lower + upper


def quad_from_blob(hull, bbox):
    """Hull points nearest to the bbox corners -> [TL, TR, BR, BL]."""
    targets = [(bbox["x0"], bbox["y0"]), (bbox["x1"], bbox["y0"]),
               (bbox["x1"], bbox["y1"]), (bbox["x0"], bbox["y1"])]
    quad = []
    for tx, ty in targets:
        best = hull[0]
        bd = None
        for p in hull:
            d = (p[0] - tx) * (p[0] - tx) + (p[1] - ty) * (p[1] - ty)
            if bd is None or d < bd:
                bd = d
                best = p
        quad.append([best[0], best[1]])
    return quad


def min_area_rect_quad(hull):
    """Minimum-area oriented rectangle around the hull -> [TL, TR, BR, BL].

    NOTE: pipeline.js labels min(x-y) as "TR" / max(x-y) as "BL", which is
    geometrically backwards in screen coords (y grows downward): min(x-y) is
    the BOTTOM-left corner, max(x-y) the TOP-right. The JS gets away with it
    because that candidate scores so badly it is never selected; an
    auto-player must not rely on that luck, so the labels are fixed here.
    """
    if len(hull) < 3:
        return None
    best = None
    for i in range(len(hull)):
        p1 = hull[i]
        p2 = hull[(i + 1) % len(hull)]
        ex = p2[0] - p1[0]
        ey = p2[1] - p1[1]
        L = math.hypot(ex, ey)
        if L < 1e-9:
            continue
        ex /= L
        ey /= L
        ux, uy = ex, ey
        vx, vy = -ey, ex
        umin = umax = vmin = vmax = None
        for p in hull:
            pu = p[0] * ux + p[1] * uy
            pv = p[0] * vx + p[1] * vy
            umin = pu if umin is None or pu < umin else umin
            umax = pu if umax is None or pu > umax else umax
            vmin = pv if vmin is None or pv < vmin else vmin
            vmax = pv if vmax is None or pv > vmax else vmax
        area = (umax - umin) * (vmax - vmin)
        if best is None or area < best[0]:
            corners = [(umin, vmin), (umax, vmin), (umax, vmax), (umin, vmax)]
            best = (area, [(u * ux + v * vx, u * uy + v * vy) for u, v in corners])
    if best is None:
        return None
    pts = best[1]
    s = [p[0] + p[1] for p in pts]
    dd = [p[0] - p[1] for p in pts]
    tl = pts[int(np.argmin(s))]
    tr = pts[int(np.argmax(dd))]
    br = pts[int(np.argmax(s))]
    bl = pts[int(np.argmin(dd))]
    return [[tl[0], tl[1]], [tr[0], tr[1]], [br[0], br[1]], [bl[0], bl[1]]]


def _normalize_quad_order(quad):
    """Ensure the quad goes TL, TR, BR, BL (positive signed area in y-down
    screen coords); a reversed quad is repaired by swapping TR <-> BL."""
    area = 0.0
    for i in range(4):
        x0, y0 = quad[i]
        x1, y1 = quad[(i + 1) % 4]
        area += x0 * y1 - x1 * y0
    if area < 0:
        quad = [quad[0], quad[3], quad[2], quad[1]]
    return quad


def order_quad(q):
    cx = sum(p[0] for p in q) / 4.0
    cy = sum(p[1] for p in q) / 4.0
    ang = [math.atan2(p[1] - cy, p[0] - cx) for p in q]
    idx = sorted(range(4), key=lambda a: ang[a])
    s = [q[idx[0]], q[idx[1]], q[idx[2]], q[idx[3]]]
    return [s[3], s[0], s[1], s[2]]   # [tl, tr, br, bl]


# ------------------------------------------------------- homography/warp
def homography(dst, src):
    """Solve for h mapping dst -> src (8 unknowns, h[8]=1). None if singular."""
    A = np.zeros((8, 8), dtype=np.float64)
    rhs = np.zeros(8, dtype=np.float64)
    for i in range(4):
        x, y = dst[i]
        u, v = src[i]
        A[2 * i] = [x, y, 1, 0, 0, 0, -u * x, -u * y]
        rhs[2 * i] = u
        A[2 * i + 1] = [0, 0, 0, x, y, 1, -v * x, -v * y]
        rhs[2 * i + 1] = v
    try:
        sol = np.linalg.solve(A, rhs)
    except np.linalg.LinAlgError:
        return None
    if not np.all(np.isfinite(sol)):
        return None
    return list(sol) + [1.0]


def warp_board(rgb, quad, out):
    """Perspective-warp the board quad to a canonical out x out uint8 image."""
    H, W = rgb.shape[:2]
    dst = ((0.0, 0.0), (out - 1.0, 0.0), (out - 1.0, out - 1.0), (0.0, out - 1.0))
    h = homography(dst, quad)
    if h is None:
        return None
    xs = np.arange(out, dtype=np.float64)
    X, Y = np.meshgrid(xs, xs)
    w = h[6] * X + h[7] * Y + 1.0
    u = (h[0] * X + h[1] * Y + h[2]) / w
    v = (h[3] * X + h[4] * Y + h[5]) / w
    oob = (u < -2) | (v < -2) | (u > W + 1) | (v > H + 1)
    x0 = np.floor(u)
    y0 = np.floor(v)
    fx = u - x0
    fy = v - y0
    xc = np.clip(x0, 0, W - 1).astype(np.intp)
    xc1 = np.clip(x0 + 1, 0, W - 1).astype(np.intp)
    yc = np.clip(y0, 0, H - 1).astype(np.intp)
    yc1 = np.clip(y0 + 1, 0, H - 1).astype(np.intp)
    fx = fx[..., None]
    fy = fy[..., None]
    top = rgb[yc, xc] * (1 - fx) + rgb[yc, xc1] * fx
    bot = rgb[yc1, xc] * (1 - fx) + rgb[yc1, xc1] * fx
    data = top * (1 - fy) + bot * fy
    data[oob] = 0.0
    # Uint8ClampedArray semantics of the JS canvas path
    return np.clip(np.rint(data), 0, 255).astype(np.uint8)


# ------------------------------------------------------------ features
def _label_grid(out):
    """Precompute the (out,out) sub-block label grid used by cellFeatures.

    Label id = cellIndex * 64 + subIndex where cellIndex = r*8+c (row-major)
    and subIndex = sr*8+sc. Pixels outside the 15% margins keep -1.
    """
    labels = np.full((out, out), -1, dtype=np.int64)
    cw = out / float(N)
    for r in range(N):
        for c in range(N):
            x0 = int(math.floor(c * cw + cw * 0.15))
            x1 = int(math.floor((c + 1) * cw - cw * 0.15))
            y0 = int(math.floor(r * cw + cw * 0.15))
            y1 = int(math.floor((r + 1) * cw - cw * 0.15))
            ch = y1 - y0
            cwid = x1 - x0
            for sr in range(SUB):
                for sc in range(SUB):
                    bx0 = y0 + int(math.floor(sr * ch / SUB))
                    bx1 = y0 + int(math.floor((sr + 1) * ch / SUB))
                    by0 = x0 + int(math.floor(sc * cwid / SUB))
                    by1 = x0 + int(math.floor((sc + 1) * cwid / SUB))
                    labels[bx0:bx1, by0:by1] = (r * N + c) * (SUB * SUB) + sr * SUB + sc
    return labels


def weighted_features(feats):
    """Copy with the luminance dim rescaled by the median; mirrors JS."""
    lums = feats[:, NC + NP]
    med = float(np.median(lums))
    out = feats.copy()
    out[:, NC + NP] = (feats[:, NC + NP] / (med if med != 0 else 1.0)) * 40.0
    return out


def distance_matrix(Fa, Fb):
    diff = Fa[:, None, :] - Fb[None, :, :]
    return np.sqrt((diff * diff).sum(axis=-1))


# ---------------------------------------------------------- assignment
def classify(D):
    """Hungarian with a dummy column -> (state list, hole cell)."""
    refs = [i for i in range(64) if i != HIDDEN]
    cost = np.empty((64, 64), dtype=np.float64)
    cost[:, :63] = D[:, refs]
    cost[:, 63] = DUMMY
    row_ind, col_ind = linear_sum_assignment(cost)
    state = [-1] * 64
    hole = -1
    for r, c in zip(row_ind, col_ind):
        if c == 63:
            hole = int(r)
        else:
            state[int(r)] = refs[int(c)]
    return state, hole


def inversion_count(state):
    s = [HIDDEN if t == -1 else t for t in state]
    inv = 0
    for i in range(64):
        for j in range(i + 1, 64):
            if s[i] > s[j]:
                inv += 1
    return inv


def is_solvable(state):
    inv = inversion_count(state)
    b = state.index(-1)
    tax = (b >> 3) + abs(7 - (b & 7))
    return (inv + tax) % 2 == 0


def parity_repair(D, state):
    items = [i for i in range(64) if state[i] != -1]
    best = None
    for x in range(len(items)):
        for y in range(x + 1, len(items)):
            a = items[x]
            b = items[y]
            delta = D[a][state[b]] + D[b][state[a]] - D[a][state[a]] - D[b][state[b]]
            if best is None or delta < best["delta"]:
                best = {"a": a, "b": b, "delta": delta}
    return best


# ------------------------------------------------------------ scoring
class Detector(object):
    """Holds the reference features and runs detect/score on live images."""

    def __init__(self):
        self._grids = {}
        self._sel = {}
        self._counts = {}
        self.ref_feats = None
        self.dup_pairs = []
        self.ambig_pairs = []

    # -- reference -------------------------------------------------
    def load_reference(self, ref_rows):
        grid = np.zeros((64, 64, 3), dtype=np.uint8)
        for r in range(64):
            groups = _decode_rle(ref_rows[r])
            for c, grp in enumerate(groups):
                grid[r, c] = (int(grp[0], 16) * 17, int(grp[1], 16) * 17,
                              int(grp[2], 16) * 17)
        # 512x512 board image: each 12-bit group becomes an 8x8 px block
        img = np.repeat(np.repeat(grid, 8, axis=0), 8, axis=1)
        feats = self.cell_features(img)
        self.ref_feats = weighted_features(feats)
        # pixel-identical duplicate tiles (order ambiguous at classification)
        D = distance_matrix(self.ref_feats, self.ref_feats)
        for i in range(64):
            for j in range(i + 1, 64):
                if i == HIDDEN or j == HIDDEN:
                    continue
                if D[i, j] < 1e-9:
                    self.dup_pairs.append((i, j))
                elif D[i, j] < 2.5:
                    # near-identical: interchangeable when re-reading the
                    # board (same tolerance as the parity repair)
                    self.ambig_pairs.append((i, j))
        self.ambig_pairs = self.dup_pairs + self.ambig_pairs
        return self.ref_feats

    # -- features --------------------------------------------------
    def _grid(self, out):
        if out not in self._grids:
            labels = _label_grid(out)
            self._grids[out] = labels
            flat = labels.ravel()
            sel = flat >= 0
            self._sel[out] = sel
            self._counts[out] = np.bincount(flat[sel], minlength=64 * 64)
        return self._grids[out]

    def cell_features(self, warped):
        S = warped.shape[0]
        labels = self._grid(S)
        sel = self._sel[S]
        counts = self._counts[S]
        pix = warped.reshape(-1, 3).astype(np.float64)
        lab = labels.ravel()[sel]
        sums = np.zeros((64 * 64, 3), dtype=np.float64)
        for ch in range(3):
            sums[:, ch] = np.bincount(lab, weights=pix[sel][:, ch], minlength=64 * 64)
        means = sums / counts[:, None]
        means = means.reshape(64, 64, 3)
        Ls = means.mean(axis=2)
        Lcell = Ls.mean(axis=1)
        chroma = np.stack([means[..., 0], means[..., 1], means[..., 2]], axis=-1)
        chroma = chroma / (Ls[..., None] + 1e-6)
        pattern = Ls / (Lcell[:, None] + 1e-6)
        return np.concatenate([chroma.reshape(64, NC),
                               pattern,
                               Lcell[:, None]], axis=1)

    # -- scoring ----------------------------------------------------
    def score_quad(self, rgb, quad, warp_size=None):
        warp_size = warp_size or WARP
        warped = warp_board(rgb, quad, warp_size)
        if warped is None:
            return None
        feats = self.cell_features(warped)
        Fw = weighted_features(feats)
        D = distance_matrix(Fw, self.ref_feats)
        state, hole = classify(D)
        cost = 0.0
        maxd = 0.0
        for i in range(64):
            if state[i] != -1:
                cost += D[i, state[i]]
                maxd = max(maxd, D[i, state[i]])
        return {"cost": cost, "state": state, "hole": hole, "D": D, "maxd": maxd}

    # -- candidates -------------------------------------------------
    def initial_quad_candidates(self, rgb, close_k):
        H, W = rgb.shape[:2]
        step = max(1, int(max(W, H) / 640))
        mask = build_board_mask(rgb, step)
        m2 = morph_close(mask, max(3, jsround(close_k / step)))
        blob = largest_component(m2)
        if not blob or blob["area"] < 0.0008 * m2.size:
            return []
        pts = component_points(m2, blob)
        if not pts:
            return []
        hull = convex_hull(pts)
        s = step
        cands = []
        cands.append(_normalize_quad_order(
            [[x * s, y * s] for x, y in quad_from_blob(hull, blob)]))
        rect = min_area_rect_quad(hull)
        if rect:
            cands.append(_normalize_quad_order(
                [[x * s, y * s] for x, y in rect]))
        cands.append(_normalize_quad_order(
            [[blob["x0"] * s, blob["y0"] * s],
             [blob["x1"] * s, blob["y0"] * s],
             [blob["x1"] * s, blob["y1"] * s],
             [blob["x0"] * s, blob["y1"] * s]]))
        return cands

    # -- full detection --------------------------------------------
    def detect_board(self, rgb, on_progress=None):
        H, W = rgb.shape[:2]
        maxdim = max(W, H)
        best = None
        if on_progress:
            on_progress(0.02, "looking for the puzzle board...")
        for frac in (1 / 60, 1 / 40, 1 / 25):
            k = max(9, jsround(maxdim * frac))
            for quad in self.initial_quad_candidates(rgb, k):
                sc = self.score_quad(rgb, quad, 256)
                if sc is None:
                    continue
                if best is None or sc["cost"] < best["cost"]:
                    best = {"cost": sc["cost"], "quad": quad}
        if best is None:
            return {"ok": False, "error": "board-not-found"}

        quad = [list(p) for p in best["quad"]]
        cur = self.score_quad(rgb, quad, 256)
        best_ever = {"cost": cur["cost"], "quad": [list(p) for p in quad]}
        if on_progress:
            on_progress(0.12, "refining corners...")
        prog = 0.12
        for d in (12, 6, 3, 1.5):
            improved = True
            guard = 0
            while improved and guard < 6:
                improved = False
                guard += 1
                for ci in range(4):
                    for axis in (0, 1):
                        for sgn in (-1, 1):
                            q2 = [list(p) for p in quad]
                            q2[ci][axis] += sgn * d
                            sc = self.score_quad(rgb, q2, 256)
                            if sc is not None and sc["cost"] < cur["cost"] - 1e-6:
                                quad = q2
                                cur = sc
                                if sc["cost"] < best_ever["cost"]:
                                    best_ever = {"cost": sc["cost"],
                                                 "quad": [list(p) for p in q2]}
                                improved = True
                prog = min(0.78, prog + 0.07)
                if on_progress:
                    on_progress(prog, "refining corners...")
        if on_progress:
            on_progress(0.8, "classifying tiles...")
        fin = self.score_quad(rgb, best_ever["quad"], WARP)
        if fin is None:
            return {"ok": False, "error": "warp-failed"}
        result = {"ok": True, "quad": best_ever["quad"]}
        result.update(fin)
        return result


def _decode_rle(row):
    """'abc*N' = N repeats of 12-bit RGB group 'abc'; must yield 64 groups."""
    groups = []
    for tok in row.split(","):
        star = tok.find("*")
        if star < 0:
            if len(tok) != 3 or any(ch not in "0123456789abcdef" for ch in tok):
                raise ValueError("bad reference group %r" % tok)
            groups.append(tok)
        else:
            grp = tok[:star]
            n = int(tok[star + 1:])
            if len(grp) != 3 or any(ch not in "0123456789abcdef" for ch in grp):
                raise ValueError("bad reference group %r" % tok)
            if not (1 <= n <= 64):
                raise ValueError("bad reference repeat %r" % tok)
            groups.extend([grp] * n)
    if len(groups) != 64:
        raise ValueError("reference row does not decode to 64 groups")
    return groups
