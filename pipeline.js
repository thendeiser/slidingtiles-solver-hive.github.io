/*
 * pipeline.js — pure detection/classification pipeline for The Hive Winterfest
 * 8x8 sliding-tile puzzle, working on plain RGBA pixel buffers.
 * Mirrors the validated Python reference implementation exactly.
 *
 * Exposed as a global `Pipeline` (browser) or module.exports (Node).
 */
(function (root) {
  'use strict';

  const N = 8;            // board dimension
  const HIDDEN = 7;       // goal position of the hidden tile == blank goal (top-right)
  const WARP = 512;       // canonical board size used for feature extraction

  // ---------------------------------------------------------------- mask

  // pixel is "board-ish": vivid green..cyan..blue..purple..magenta, bright white, or dark
  function buildBoardMask(rgba, W, H, step) {
    const mw = Math.ceil(W / step), mh = Math.ceil(H / step);
    const mask = new Uint8Array(mw * mh);
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const p = ((y * step) * W + (x * step)) * 4;
        const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const V = mx;
        const S = mx === 0 ? 0 : (mx - mn) * 255 / mx;   // 0..255 (OpenCV-style)
        let h;
        const d = mx - mn;
        if (d === 0) h = 0;
        else if (mx === r) h = 60 * (((g - b) / d) % 6);
        else if (mx === g) h = 60 * ((b - r) / d + 2);
        else h = 60 * ((r - g) / d + 4);
        if (h < 0) h += 360;
        const colorful = h >= 100 && h <= 340 && S > 60 && V > 80;
        const white = S < 40 && V > 150;
        const dark = V < 55 && S < 60;
        mask[y * mw + x] = (colorful || white || dark) ? 1 : 0;
      }
    }
    return { mask, mw, mh, step };
  }

  // separable binary dilate / erode with square kernel (radius rad)
  function morphOp(mask, mw, mh, rad, dilate) {
    const tmp = new Uint8Array(mw * mh);
    for (let y = 0; y < mh; y++) {           // horizontal pass
      const row = y * mw;
      for (let x = 0; x < mw; x++) {
        let v = dilate ? 0 : 1;
        const a = Math.max(0, x - rad), bx = Math.min(mw - 1, x + rad);
        if (dilate) {
          for (let k = a; k <= bx; k++) if (mask[row + k]) { v = 1; break; }
        } else {
          for (let k = a; k <= bx; k++) if (!mask[row + k]) { v = 0; break; }
        }
        tmp[row + x] = v;
      }
    }
    const out = new Uint8Array(mw * mh);
    for (let x = 0; x < mw; x++) {           // vertical pass
      for (let y = 0; y < mh; y++) {
        let v = dilate ? 0 : 1;
        const a = Math.max(0, y - rad), by = Math.min(mh - 1, y + rad);
        if (dilate) {
          for (let k = a; k <= by; k++) if (tmp[k * mw + x]) { v = 1; break; }
        } else {
          for (let k = a; k <= by; k++) if (!tmp[k * mw + x]) { v = 0; break; }
        }
        out[y * mw + x] = v;
      }
    }
    return out;
  }

  function morphClose(mask, mw, mh, k) {
    const rad = Math.max(1, Math.round(k / 2));
    return morphOp(morphOp(mask, mw, mh, rad, true), mw, mh, rad, false);
  }

  // ------------------------------------------------------------ blob/hull

  function largestComponent(mask, mw, mh) {
    const labels = new Int32Array(mw * mh).fill(-1);
    const queue = new Int32Array(mw * mh);
    let best = null, comp = 0;
    for (let s = 0; s < mask.length; s++) {
      if (mask[s] === 1 && labels[s] === -1) {
        let qh = 0, qt = 0;
        queue[qt++] = s; labels[s] = comp;
        let area = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        while (qh < qt) {
          const p = queue[qh++];
          const y = (p / mw) | 0, x = p - y * mw;
          area++;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          if (x > 0 && mask[p - 1] === 1 && labels[p - 1] === -1) { labels[p - 1] = comp; queue[qt++] = p - 1; }
          if (x < mw - 1 && mask[p + 1] === 1 && labels[p + 1] === -1) { labels[p + 1] = comp; queue[qt++] = p + 1; }
          if (y > 0 && mask[p - mw] === 1 && labels[p - mw] === -1) { labels[p - mw] = comp; queue[qt++] = p - mw; }
          if (y < mh - 1 && mask[p + mw] === 1 && labels[p + mw] === -1) { labels[p + mw] = comp; queue[qt++] = p + mw; }
        }
        const stat = { area, x0, y0, x1, y1, label: comp };
        if (!best || stat.area > best.area) best = stat;
        comp++;
      }
    }
    return best;
  }

  function componentPoints(mask, mw, mh, blob) {
    const cx = ((blob.x0 + blob.x1) / 2) | 0, cy = ((blob.y0 + blob.y1) / 2) | 0;
    const seen = new Uint8Array(mw * mh);
    const queue = new Int32Array(mw * mh);
    let qt = 0;
    const start = cy * mw + cx;
    if (mask[start]) { queue[qt++] = start; seen[start] = 1; }
    else {
      outer:
      for (let y = blob.y0; y <= blob.y1; y++)
        for (let x = blob.x0; x <= blob.x1; x++)
          if (mask[y * mw + x]) { const q = y * mw + x; queue[qt++] = q; seen[q] = 1; break outer; }
    }
    const pts = [];
    let qh = 0;
    while (qh < qt) {
      const p = queue[qh++];
      const y = (p / mw) | 0, x = p - y * mw;
      pts.push([x, y]);
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; queue[qt++] = p - 1; }
      if (x < mw - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; queue[qt++] = p + 1; }
      if (y > 0 && mask[p - mw] && !seen[p - mw]) { seen[p - mw] = 1; queue[qt++] = p - mw; }
      if (y < mh - 1 && mask[p + mw] && !seen[p + mw]) { seen[p + mw] = 1; queue[qt++] = p + mw; }
    }
    return pts;
  }

  function convexHull(points) {
    const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function quadFromBlob(hull, bbox) {
    const targets = [[bbox.x0, bbox.y0], [bbox.x1, bbox.y0], [bbox.x1, bbox.y1], [bbox.x0, bbox.y1]];
    const corners = targets.map(([tx, ty]) => {
      let best = hull[0], bd = Infinity;
      for (const p of hull) {
        const d = (p[0] - tx) * (p[0] - tx) + (p[1] - ty) * (p[1] - ty);
        if (d < bd) { bd = d; best = p; }
      }
      return [best[0], best[1]];
    });
    return corners;   // already TL, TR, BR, BL by construction
  }

  // minimum-area oriented rectangle around the hull -> corners [TL,TR,BR,BL]
  function minAreaRectQuad(hull) {
    if (hull.length < 3) return null;
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const p1 = hull[i], p2 = hull[(i + 1) % hull.length];
      let ex = p2[0] - p1[0], ey = p2[1] - p1[1];
      const L = Math.hypot(ex, ey);
      if (L < 1e-9) continue;
      ex /= L; ey /= L;
      const ux = ex, uy = ey, vx = -ey, vy = ex;
      let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
      for (const p of hull) {
        const pu = p[0] * ux + p[1] * uy;
        const pv = p[0] * vx + p[1] * vy;
        if (pu < umin) umin = pu; if (pu > umax) umax = pu;
        if (pv < vmin) vmin = pv; if (pv > vmax) vmax = pv;
      }
      const area = (umax - umin) * (vmax - vmin);
      if (!best || area < best.area) {
        const cornerUV = [[umin, vmin], [umax, vmin], [umax, vmax], [umin, vmax]];
        best = { area, pts: cornerUV.map(([u, v]) => [u * ux + v * vx, u * uy + v * vy]) };
      }
    }
    if (!best) return null;
    // TL min(x+y), TR min(x-y), BR max(x+y), BL max(x-y)  (valid for tilt < 45°)
    const s = best.pts.map(p => p[0] + p[1]);
    const d = best.pts.map(p => p[0] - p[1]);
    const at = a => a.indexOf(Math.min(...a));
    const atMax = a => a.indexOf(Math.max(...a));
    return [best.pts[at(s)], best.pts[at(d)], best.pts[atMax(s)], best.pts[atMax(d)]];
  }

  function orderQuad(q) {
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
    const cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    const ang = q.map(p => Math.atan2(p[1] - cy, p[0] - cx));
    const idx = [0, 1, 2, 3].sort((a, b) => ang[a] - ang[b]);
    const s = [q[idx[0]], q[idx[1]], q[idx[2]], q[idx[3]]];
    return [s[3], s[0], s[1], s[2]];   // [tl, tr, br, bl]
  }

  // ------------------------------------------------------- homography/warp

  function homography(dst, src) {
    const A = [], rhs = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = dst[i], [u, v] = src[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); rhs.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); rhs.push(v);
    }
    const n = 8;
    const M = A.map((row, i) => [...row, rhs[i]]);
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-12) return null;
      [M[col], M[piv]] = [M[piv], M[col]];
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col] / M[col][col];
        if (f === 0) continue;
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    const h = new Float64Array(9);
    for (let i = 0; i < 8; i++) h[i] = M[i][8] / M[i][i];
    h[8] = 1;
    return h;
  }

  function warpBoard(rgba, W, H, quad, out) {
    out = out || WARP;
    const dst = [[0, 0], [out - 1, 0], [out - 1, out - 1], [0, out - 1]];
    const h = homography(dst, quad);
    if (!h) return null;
    const data = new Uint8ClampedArray(out * out * 4);
    for (let y = 0; y < out; y++) {
      for (let x = 0; x < out; x++) {
        const w = h[6] * x + h[7] * y + 1;
        const u = (h[0] * x + h[1] * y + h[2]) / w;
        const v = (h[3] * x + h[4] * y + h[5]) / w;
        const di = (y * out + x) * 4;
        if (u < -2 || v < -2 || u > W + 1 || v > H + 1) { data[di] = data[di + 1] = data[di + 2] = 0; data[di + 3] = 255; continue; }
        const x0 = Math.floor(u), y0 = Math.floor(v);
        const fx = u - x0, fy = v - y0;
        const xc = Math.min(Math.max(x0, 0), W - 1), yc = Math.min(Math.max(y0, 0), H - 1);
        const xc1 = Math.min(Math.max(x0 + 1, 0), W - 1), yc1 = Math.min(Math.max(y0 + 1, 0), H - 1);
        const i00 = (yc * W + xc) * 4, i10 = (yc * W + xc1) * 4;
        const i01 = (yc1 * W + xc) * 4, i11 = (yc1 * W + xc1) * 4;
        for (let c = 0; c < 3; c++) {
          const top = rgba[i00 + c] * (1 - fx) + rgba[i10 + c] * fx;
          const bot = rgba[i01 + c] * (1 - fx) + rgba[i11 + c] * fx;
          data[di + c] = top * (1 - fy) + bot * fy;
        }
        data[di + 3] = 255;
      }
    }
    return { data, width: out, height: out };
  }

  // ------------------------------------------------------------ features

  const SUB = 8;               // 8x8 sub-block grid per tile (192 chroma + 64 pattern + 1 lum)
  const NC = SUB * SUB * 3;    // 192 chroma dims
  const NP = SUB * SUB;        // 64 pattern dims

  function cellFeatures(warped) {
    const W = warped.width, H = warped.height, d = warped.data;
    const feats = [], means = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const cw = W / N, chh = H / N;
        const x0 = Math.floor(c * cw + cw * 0.15), x1 = Math.floor((c + 1) * cw - cw * 0.15);
        const y0 = Math.floor(r * chh + chh * 0.15), y1 = Math.floor((r + 1) * chh - chh * 0.15);
        const subs = [];
        const ch = y1 - y0, cwid = x1 - x0;
        for (let sr = 0; sr < SUB; sr++) {
          for (let sc = 0; sc < SUB; sc++) {
            const bx0 = y0 + Math.floor(sr * ch / SUB), bx1 = y0 + Math.floor((sr + 1) * ch / SUB);
            const by0 = x0 + Math.floor(sc * cwid / SUB), by1 = x0 + Math.floor((sc + 1) * cwid / SUB);
            let sr2 = 0, sg = 0, sb = 0, cnt = 0;
            for (let yy = bx0; yy < bx1; yy++) {
              for (let xx = by0; xx < by1; xx++) {
                const p = (yy * W + xx) * 4;
                sr2 += d[p]; sg += d[p + 1]; sb += d[p + 2]; cnt++;
              }
            }
            subs.push(cnt ? [sr2 / cnt, sg / cnt, sb / cnt] : [0, 0, 0]);
          }
        }
        const Ls = subs.map(s => (s[0] + s[1] + s[2]) / 3);
        const Lcell = Ls.reduce((a, b) => a + b, 0) / (SUB * SUB);
        const f = [];
        for (let i = 0; i < SUB * SUB; i++) {
          const L = Ls[i] + 1e-6;
          f.push(subs[i][0] / L, subs[i][1] / L, subs[i][2] / L);
        }
        for (let i = 0; i < SUB * SUB; i++) f.push(Ls[i] / (Lcell + 1e-6));
        f.push(Lcell);
        feats.push(f);
        means.push([Lcell, Lcell]);
      }
    }
    return { feats, means };
  }

  function median(arr) {
    const s = arr.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function weightedFeatures(feats) {
    const lums = feats.map(f => f[NC + NP]);
    const med = median(lums);
    const DIM = NC + NP + 1;
    return feats.map(f => {
      const out = new Float64Array(DIM);
      for (let i = 0; i < NC + NP; i++) out[i] = f[i];
      out[NC + NP] = (f[NC + NP] / (med || 1)) * 40.0;
      return out;
    });
  }

  function distanceMatrix(Fa, Fb) {
    const DIM = NC + NP + 1;
    const D = new Float64Array(64 * 64);
    for (let i = 0; i < 64; i++) {
      for (let j = 0; j < 64; j++) {
        let s = 0;
        const a = Fa[i], b = Fb[j];
        for (let k = 0; k < DIM; k++) { const t = a[k] - b[k]; s += t * t; }
        D[i * 64 + j] = Math.sqrt(s);
      }
    }
    return D;
  }

  // ---------------------------------------------------------- hungarian

  // square assignment (e-maxx O(n^3)); cost: Float64Array n*n; returns Int32Array col->row
  function hungarian(cost, n) {
    const INF = 1e18;
    const u = new Float64Array(n + 1), v = new Float64Array(n + 1);
    const p = new Int32Array(n + 1), way = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Float64Array(n + 1).fill(INF);
      const used = new Uint8Array(n + 1);
      let safety = 0;
      do {
        used[j0] = 1;
        const i0 = p[j0];
        let delta = INF, j1 = -1;
        for (let j = 1; j <= n; j++) if (!used[j]) {
          const cur = cost[(i0 - 1) * n + (j - 1)] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        if (j1 === -1) throw new Error('hungarian: no column available');
        for (let j = 0; j <= n; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
          else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0 && ++safety < 4 * n);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const assign = new Int32Array(n);
    for (let j = 1; j <= n; j++) assign[j - 1] = p[j] - 1;
    return assign;
  }

  // ------------------------------------------------------------ matching

  function classify(D) {
    const DUMMY = 1000.0;
    const refs = [];
    for (let i = 0; i < 64; i++) if (i !== HIDDEN) refs.push(i);
    const cost = new Float64Array(64 * 64);
    for (let i = 0; i < 64; i++) {
      for (let k = 0; k < 63; k++) cost[i * 64 + k] = D[i * 64 + refs[k]];
      cost[i * 64 + 63] = DUMMY;
    }
    const assignCol = hungarian(cost, 64);
    const cellToRef = new Int32Array(64).fill(-1);
    let hole = -1;
    for (let col = 0; col < 64; col++) {
      const cell = assignCol[col];
      if (col === 63) hole = cell;
      else cellToRef[cell] = refs[col];
    }
    return { state: cellToRef, hole };
  }

  function inversionCount(state) {
    const s = Array.from(state, t => t === -1 ? HIDDEN : t);
    let inv = 0;
    for (let i = 0; i < 64; i++) for (let j = i + 1; j < 64; j++) if (s[i] > s[j]) inv++;
    return inv;
  }
  function isSolvable(state) {
    const inv = inversionCount(state);
    const b = state.indexOf(-1);
    if (b < 0) return false;
    const tax = (b >> 3) + Math.abs(7 - (b & 7));
    return (inv + tax) % 2 === 0;
  }

  function parityRepair(D, state) {
    const items = [];
    for (let i = 0; i < 64; i++) if (state[i] !== -1) items.push(i);
    let best = null;
    for (let x = 0; x < items.length; x++) {
      for (let y = x + 1; y < items.length; y++) {
        const a = items[x], b = items[y];
        const delta = D[a * 64 + state[b]] + D[b * 64 + state[a]] - D[a * 64 + state[a]] - D[b * 64 + state[b]];
        if (!best || delta < best.delta) best = { a, b, delta };
      }
    }
    return best;
  }

  // ------------------------------------------------------------ detection

  function scoreQuad(rgba, W, H, quad, refFeats, warpSize) {
    const warped = warpBoard(rgba, W, H, quad, warpSize || WARP);
    if (!warped) return null;
    const { feats } = cellFeatures(warped);
    const Fw = weightedFeatures(feats);
    const D = distanceMatrix(Fw, refFeats);
    const { state, hole } = classify(D);
    let cost = 0, maxd = 0, cnt = 0;
    for (let i = 0; i < 64; i++) if (state[i] !== -1) {
      cost += D[i * 64 + state[i]]; cnt++;
      maxd = Math.max(maxd, D[i * 64 + state[i]]);
    }
    return { cost, state, hole, D, maxd };
  }

  function initialQuadCandidates(rgba, W, H, closeK) {
    const step = Math.max(1, Math.floor(Math.max(W, H) / 640));
    const { mask, mw, mh } = buildBoardMask(rgba, W, H, step);
    const m2 = morphClose(mask, mw, mh, Math.max(3, Math.round(closeK / step)));
    const blob = largestComponent(m2, mw, mh);
    if (!blob || blob.area < 0.0008 * mw * mh) return [];
    const pts = componentPoints(m2, mw, mh, blob);
    if (!pts.length) return [];
    const hull = convexHull(pts);
    const s = step;
    const cands = [];
    cands.push(quadFromBlob(hull, blob).map(([x, y]) => [x * s, y * s]));
    const rect = minAreaRectQuad(hull);
    if (rect) cands.push(rect.map(([x, y]) => [x * s, y * s]));
    cands.push([[blob.x0 * s, blob.y0 * s], [blob.x1 * s, blob.y0 * s],
                [blob.x1 * s, blob.y1 * s], [blob.x0 * s, blob.y1 * s]]);
    return cands;
  }

  function detectBoard(rgba, W, H, refFeats, onProgress) {
    const maxDim = Math.max(W, H);
    let best = null;   // {quad, cost}
    if (onProgress) onProgress(0.02, 'looking for the puzzle board…');
    for (const frac of [1 / 60, 1 / 40, 1 / 25]) {
      const k = Math.max(9, Math.round(maxDim * frac));
      for (const quad of initialQuadCandidates(rgba, W, H, k)) {
        const sc = scoreQuad(rgba, W, H, quad, refFeats, 256);
        if (!sc) continue;
        if (!best || sc.cost < best.cost) best = { cost: sc.cost, quad };
      }
    }
    if (!best) return { ok: false, error: 'board-not-found' };

    let quad = best.quad.map(p => [p[0], p[1]]);
    let cur = scoreQuad(rgba, W, H, quad, refFeats, 256);
    let bestEver = { cost: cur.cost, quad: quad.map(p => [p[0], p[1]]) };
    if (onProgress) onProgress(0.12, 'refining corners…');
    let prog = 0.12;
    for (const d of [12, 6, 3, 1.5]) {
      let improved = true, guard = 0;
      while (improved && guard++ < 6) {
        improved = false;
        for (let ci = 0; ci < 4; ci++) {
          for (const axis of [0, 1]) {
            for (const sgn of [-1, 1]) {
              const q2 = quad.map(p => [p[0], p[1]]);
              q2[ci][axis] += sgn * d;
              const sc = scoreQuad(rgba, W, H, q2, refFeats, 256);
              if (sc && sc.cost < cur.cost - 1e-6) {
                quad = q2; cur = sc;
                if (sc.cost < bestEver.cost) bestEver = { cost: sc.cost, quad: q2.map(p => [p[0], p[1]]) };
                improved = true;
              }
            }
          }
        }
        prog = Math.min(0.78, prog + 0.07);
        if (onProgress) onProgress(prog, 'refining corners…');
      }
    }
    if (onProgress) onProgress(0.8, 'classifying tiles…');
    const fin = scoreQuad(rgba, W, H, bestEver.quad, refFeats, WARP);
    if (!fin) return { ok: false, error: 'warp-failed' };
    return { ok: true, quad: bestEver.quad, ...fin };
  }

  const api = {
    buildBoardMask, morphClose, largestComponent, componentPoints, convexHull,
    quadFromBlob, minAreaRectQuad, orderQuad, homography, warpBoard, cellFeatures,
    weightedFeatures, distanceMatrix, hungarian, classify, inversionCount,
    isSolvable, parityRepair, detectBoard, scoreQuad, initialQuadCandidates,
    HIDDEN, WARP,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Pipeline = api;
})(typeof window !== 'undefined' ? window : globalThis);
