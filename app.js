/*
 * app.js — UI wiring for the Hive Winterfest Sliding Tiles solver page.
 * Uses: Pipeline (detection), SlidingSolver (move search), REF_ROWS (reference grid chunks).
 */
'use strict';

(function () {
  const P = window.Pipeline;
  const S = window.SlidingSolver;
  const HIDDEN = P.HIDDEN;

  // ------------------------------------------------------------- state
  const st = {
    imgCanvas: null,        // canvas holding the (downscaled) screenshot
    imgW: 0, imgH: 0,
    quad: null,             // detected board corners [tl,tr,br,bl] in image px
    D: null,                // distance matrix from classification
    state: null,            // Int32Array 64 (tile ref at each cell; -1 hole)
    hole: -1,
    repair: null,           // parity repair info
    moves: null,            // solver moves
    cur: 0,                 // current move index (0..moves.length)
    sim: null,              // simulated board while stepping (Int32Array copy)
    simBlank: -1,
    autoplay: null,         // interval
    cornerMode: false,
    editSel: [],            // cells selected for manual swap
    boardImg: null,          // Image of the solved board (from data URI)
  };

  const $ = id => document.getElementById(id);
  const els = {
    dropzone: $('dropzone'), file: $('file'), progress: $('progress'),
    pbarfill: $('pbarfill'), ptext: $('ptext'),
    secResult: $('sec-result'), secSolve: $('sec-solve'),
    cvShot: $('cvShot'), cvBoard: $('cvBoard'), cvPlay: $('cvPlay'),
    stTiles: $('stTiles'), stHole: $('stHole'), stConf: $('stConf'),
    btnSolve: $('btnSolve'), btnCorners: $('btnCorners'), btnNew: $('btnNew'),
    detectNotes: $('detectNotes'),
    mvNum: $('mvNum'), mvText: $('mvText'), mvDir: $('mvDir'),
    mvTotal: $('mvTotal'), mvList: $('mvList'), mvHint: $('mvHint'),
    btnPrev: $('btnPrev'), btnNext: $('btnNext'), btnPlay: $('btnPlay'),
    scrub: $('scrub'), btnCopy: $('btnCopy'), doneNote: $('doneNote'),
  };

  // ------------------------------------------------------------- utils
  function fmtRC(p) { return `row ${(p >> 3) + 1}, column ${(p & 7) + 1}`; }
  const DIR_ARROWS = { left: '←', right: '→', up: '↑', down: '↓' };

  function progress(frac, msg) {
    els.progress.classList.remove('hidden');
    els.pbarfill.style.width = (frac * 100).toFixed(0) + '%';
    if (msg) els.ptext.textContent = msg;
  }

  // ------------------------------------------------------------- upload
  els.dropzone.addEventListener('click', () => els.file.click());
  els.file.addEventListener('change', e => { if (e.target.files[0]) loadFile(e.target.files[0]); });
  ['dragover', 'dragenter'].forEach(ev => els.dropzone.addEventListener(ev, e => {
    e.preventDefault(); els.dropzone.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach(ev => els.dropzone.addEventListener(ev, e => {
    e.preventDefault(); els.dropzone.classList.remove('over');
  }));
  els.dropzone.addEventListener('drop', e => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });
  document.addEventListener('paste', e => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) { loadFile(f); break; }
      }
    }
  });

  function loadFile(file) {
    if (!/^image\/(png|jpeg|webp|bmp)$/.test(file.type) && !/\.(png|jpe?g|webp|bmp)$/i.test(file.name)) {
      note('That file does not look like an image (PNG or JPG).', 'err');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); startPipeline(img); };
    img.onerror = () => { URL.revokeObjectURL(url); note('Could not read that image.', 'err'); };
    img.src = url;
  }

  // draw the screenshot to a processing canvas (max 1400px) and kick off detection
  function startPipeline(img) {
    const MAXDIM = 1400;
    const scale = Math.min(1, MAXDIM / Math.max(img.naturalWidth, img.naturalHeight));
    const W = Math.max(2, Math.round(img.naturalWidth * scale));
    const H = Math.max(2, Math.round(img.naturalHeight * scale));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, W, H);
    st.imgCanvas = c; st.imgW = W; st.imgH = H;
    resetAll();
    // force layout so the progress bar shows before the heavy synchronous work
    progress(0.01, 'reading screenshot…');
    setTimeout(() => detectAuto(), 30);
  }

  function resetAll() {
    st.quad = null; st.D = null; st.state = null; st.hole = -1;
    st.moves = null; st.cur = 0; st.sim = null; st.editSel = [];
    st.cornerMode = false; st.repair = null;
    els.secResult.classList.add('hidden');
    els.secSolve.classList.add('hidden');
    els.detectNotes.innerHTML = '';
    if (st.autoplay) { clearInterval(st.autoplay); st.autoplay = null; }
  }

  function note(text, cls) {
    const d = document.createElement('div');
    d.className = 'note ' + (cls || '');
    d.innerHTML = text;
    els.detectNotes.appendChild(d);
  }

  // ------------------------------------------------------------- detect
  let refFeats = null;   // computed from the reference board image at load

  function detectAuto() {
    if (!refFeats) { fail('The reference data is still loading — try again in a second.'); return; }
    const t0 = performance.now();
    let res;
    try {
      const ctx = st.imgCanvas.getContext('2d', { willReadFrequently: true });
      const data = ctx.getImageData(0, 0, st.imgW, st.imgH).data;
      res = P.detectBoard(data, st.imgW, st.imgH, refFeats, progress);
    } catch (err) {
      fail('Detection crashed: ' + err.message);
      return;
    }
    if (!res || !res.ok) {
      fail('I could not find the puzzle board in this screenshot. Try a closer / clearer shot, ' +
           'or use “Adjust corners” to mark the board manually.');
      return;
    }
    st.quad = res.quad;
    st.D = res.D;
    st.state = Int32Array.from(res.state);
    st.hole = res.hole;
    finishDetection(t0);
  }

  function detectWithQuad(quad, refine) {
    if (!refFeats) { fail('The reference data is still loading — try again in a second.'); return; }
    const ctx = st.imgCanvas.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, st.imgW, st.imgH).data;
    const res = P.scoreQuad(data, st.imgW, st.imgH, quad, refFeats, P.WARP);
    if (!res) { fail('Warp failed for those corners.'); return; }
    st.quad = quad.map(p => [p[0], p[1]]);
    st.D = res.D;
    st.state = Int32Array.from(res.state);
    st.hole = res.hole;
    finishDetection(performance.now());
  }

  function finishDetection(t0) {
    const ms = Math.round(performance.now() - t0);
    progress(1, `board found in ${ms} ms`);
    setTimeout(() => els.progress.classList.add('hidden'), 900);
    els.secResult.classList.remove('hidden');
    els.secSolve.classList.add('hidden');

    // parity repair if needed
    let solvable = P.isSolvable(st.state);
    if (!solvable) {
      const rep = P.parityRepair(st.D, st.state);
      st.repair = rep;
      if (rep && rep.delta < 2.5) {
        const s2 = st.state.slice();
        [s2[rep.a], s2[rep.b]] = [s2[rep.b], s2[rep.a]];
        if (P.isSolvable(s2)) {
          st.state = s2;
          solvable = true;
          note(`Two tiles look identical and were ambiguous; the solver arranged them in the order that ` +
               `makes the board solvable (cells ${fmtRC(rep.a)} / ${fmtRC(rep.b)}).`);
        }
      }
    }

    // stats
    const ds = [];
    for (let i = 0; i < 64; i++) if (st.state[i] !== -1) ds.push(st.D[i * 64 + st.state[i]]);
    ds.sort((a, b) => a - b);
    const med = ds[ds.length >> 1] || 0;
    els.stTiles.textContent = ds.length;
    els.stHole.textContent = fmtRC(st.hole).replace('row ', 'r').replace(', column ', ' c');
    let conf = 'high', cls = 'good';
    if (med > 2.5) { conf = 'medium'; }
    if (med > 4.5) { conf = 'low'; }
    els.stConf.textContent = conf;

    drawShot();
    drawBoard();
    if (med > 4.5) {
      note('Tile matches look weak. The board may be partly misread — verify it against your screenshot ' +
           '(you can click two tiles above to swap them), or re-detect with adjusted corners.', 'warn');
    }
    if (!solvable) {
      note('The detected arrangement is not solvable as-is; some tile must be misread. ' +
           'Please fix the board (click two tiles to swap) and solve again.', 'err');
      els.btnSolve.disabled = true;
    } else {
      els.btnSolve.disabled = false;
    }
    els.secResult.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function fail(msg) {
    els.progress.classList.add('hidden');
    els.secResult.classList.remove('hidden');
    els.secSolve.classList.add('hidden');
    els.detectNotes.innerHTML = '';
    note(msg, 'err');
    st.state = null;
    els.stTiles.textContent = '–'; els.stHole.textContent = '–'; els.stConf.textContent = '–';
    els.btnSolve.disabled = true;
    drawShot();
    els.secResult.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ------------------------------------------------------------- drawing
  function drawShot() {
    const cv = els.cvShot;
    cv.width = st.imgW; cv.height = st.imgH;
    const ctx = cv.getContext('2d');
    ctx.drawImage(st.imgCanvas, 0, 0);
    if (st.quad) {
      ctx.lineWidth = Math.max(2, st.imgW / 400);
      ctx.strokeStyle = '#ffd23f';
      ctx.beginPath();
      ctx.moveTo(st.quad[0][0], st.quad[0][1]);
      for (let i = 1; i < 4; i++) ctx.lineTo(st.quad[i][0], st.quad[i][1]);
      ctx.closePath();
      ctx.stroke();
    }
    if (st.cornerMode) addCornerHandles(cv);
  }

  // board the solver sees + click-to-swap editing
  function drawBoard(highlightCells) {
    const cv = els.cvBoard;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 512, 512);
    if (!st.state) return;
    const board = st.boardImg;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const i = r * 8 + c;
        const t = st.state[i];
        const dx = c * 64, dy = r * 64;
        if (t === -1) {
          ctx.fillStyle = '#05080f';
          ctx.fillRect(dx, dy, 64, 64);
          ctx.strokeStyle = '#3ddc84';
          ctx.lineWidth = 2;
          ctx.strokeRect(dx + 2, dy + 2, 60, 60);
          ctx.fillStyle = '#3ddc84';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('EMPTY', dx + 32, dy + 34);
        } else {
          if (board) {
            const tx = (t & 7) * 64, ty = (t >> 3) * 64;
            ctx.drawImage(board, tx, ty, 64, 64, dx, dy, 64, 64);
          }
          // match-confidence tint
          const d = st.D ? st.D[i * 64 + t] : 0;
          let col = null;
          if (d > 6) col = 'rgba(255,92,108,.45)';
          else if (d > 3.5) col = 'rgba(255,184,76,.30)';
          if (col) { ctx.fillStyle = col; ctx.fillRect(dx, dy, 64, 64); }
        }
        if (highlightCells && highlightCells.includes(i)) {
          ctx.strokeStyle = '#4cc2ff'; ctx.lineWidth = 4;
          ctx.strokeRect(dx + 2, dy + 2, 60, 60);
        }
        if (st.editSel.includes(i)) {
          ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 4;
          ctx.strokeRect(dx + 2, dy + 2, 60, 60);
        }
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1;
    for (let k = 0; k <= 8; k++) {
      ctx.beginPath(); ctx.moveTo(k * 64, 0); ctx.lineTo(k * 64, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * 64); ctx.lineTo(512, k * 64); ctx.stroke();
    }
  }

  // click two tiles to swap
  els.cvBoard.addEventListener('click', e => {
    if (!st.state) return;
    const rect = els.cvBoard.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * 8 | 0;
    const y = (e.clientY - rect.top) / rect.height * 8 | 0;
    const i = y * 8 + x;
    if (i < 0 || i > 63) return;
    st.editSel.push(i);
    if (st.editSel.length === 2) {
      const [a, b] = st.editSel;
      [st.state[a], st.state[b]] = [st.state[b], st.state[a]];
      if (st.state[a] === -1) st.hole = a;
      if (st.state[b] === -1) st.hole = b;
      st.editSel = [];
      const solvable = P.isSolvable(st.state);
      els.btnSolve.disabled = !solvable;
      els.detectNotes.innerHTML = '';
      if (!solvable) {
        note('This arrangement is not solvable — swapping two tiles flips the puzzle parity. ' +
             'Swap another pair (or the same two again) to restore solvability.', 'warn');
      }
    }
    drawBoard();
  });

  // ------------------------------------------------------------- corners
  els.btnCorners.addEventListener('click', () => {
    st.cornerMode = !st.cornerMode;
    els.btnCorners.textContent = st.cornerMode ? 'Stop adjusting' : 'Adjust corners';
    drawShot();
    if (st.cornerMode) {
      if (!st.quad) {  // nothing detected: start with a centered square
        const s = Math.min(st.imgW, st.imgH) * 0.8;
        const cx = st.imgW / 2, cy = st.imgH / 2;
        st.quad = [[cx - s / 2, cy - s / 2], [cx + s / 2, cy - s / 2],
                   [cx + s / 2, cy + s / 2], [cx - s / 2, cy + s / 2]];
      }
      addCornerHandles(els.cvShot);
    }
  });

  function addCornerHandles(cv) {
    document.querySelectorAll('.corner-handle').forEach(h => h.remove());
    if (!st.quad) return;
    const wrap = cv.parentElement;
    st.quad.forEach((p, k) => {
      const h = document.createElement('div');
      h.className = 'corner-handle';
      h.style.left = (p[0] / st.imgW * 100) + '%';
      h.style.top = (p[1] / st.imgH * 100) + '%';
      h.title = 'corner ' + ['top-left', 'top-right', 'bottom-right', 'bottom-left'][k];
      let dragging = false;
      h.addEventListener('pointerdown', ev => {
        dragging = true; h.setPointerCapture(ev.pointerId);
      });
      h.addEventListener('pointermove', ev => {
        if (!dragging) return;
        const r = cv.getBoundingClientRect();
        const x = Math.min(st.imgW, Math.max(0, (ev.clientX - r.left) / r.width * st.imgW));
        const y = Math.min(st.imgH, Math.max(0, (ev.clientY - r.top) / r.height * st.imgH));
        st.quad[k] = [x, y];
        h.style.left = (x / st.imgW * 100) + '%';
        h.style.top = (y / st.imgH * 100) + '%';
      });
      h.addEventListener('pointerup', () => {
        dragging = false;
        note('re-analyzing with the new corners…');
        detectWithQuad(st.quad.map(q => [q[0], q[1]]));
      });
      wrap.appendChild(h);
    });
  }

  // ------------------------------------------------------------- solve
  els.btnSolve.addEventListener('click', () => {
    if (!st.state) return;
    const res = S.solve(Array.from(st.state));
    if (!res.ok) {
      note('Solver failed: ' + res.error, 'err');
      return;
    }
    st.moves = res.moves;
    st.cur = 0;
    st.sim = Int32Array.from(st.state);
    st.simBlank = st.hole;
    buildMoveList();
    els.secSolve.classList.remove('hidden');
    els.mvTotal.textContent = st.moves.length + ' moves';
    els.scrub.max = st.moves.length;
    els.scrub.value = 0;
    els.doneNote.style.display = 'none';
    renderMove();
    els.secSolve.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  function buildMoveList() {
    els.mvList.innerHTML = '';
    st.moves.forEach((m, i) => {
      const d = document.createElement('div');
      d.className = 'mi';
      d.dataset.i = i;
      d.innerHTML = `<span class="idx">${i + 1}.</span>` +
        `<span>tap ${fmtRC(m.from)}</span><span class="d">${DIR_ARROWS[m.dir]}</span>`;
      d.addEventListener('click', () => setMove(i));
      els.mvList.appendChild(d);
    });
  }

  function stepSim(from, to) {
    // tile at 'from' slides into blank at 'to'
    st.simBlank = from;
  }

  function setMove(i) {
    // replay simulation from scratch is O(n); keep incremental both ways
    while (st.cur < i) {
      const m = st.moves[st.cur];
      const t = st.sim[m.from];
      st.sim[m.from] = -1;
      st.sim[m.to] = t;
      st.simBlank = m.from;
      st.cur++;
    }
    while (st.cur > i) {
      st.cur--;
      const m = st.moves[st.cur];
      const t = st.sim[m.to];
      st.sim[m.to] = -1;
      st.sim[m.from] = t;
      st.simBlank = m.to;
    }
    els.scrub.value = i;
    renderMove();
  }

  function renderMove() {
    const n = st.moves.length;
    els.mvNum.textContent = `MOVE ${st.cur} / ${n}`;
    document.querySelectorAll('.mi').forEach((el, idx) => {
      el.classList.toggle('current', idx === st.cur);
      el.classList.toggle('done', idx < st.cur);
    });
    const curEl = els.mvList.querySelector('.mi.current');
    if (curEl) curEl.scrollIntoView({ block: 'nearest' });

    if (st.cur >= n) {
      els.mvText.textContent = 'Puzzle complete!';
      els.mvDir.textContent = '★';
      els.mvHint.textContent = 'The final tile appears in the top-right corner and you collect your reward.';
      els.doneNote.style.display = '';
      drawPlayBoard([], null);
      return;
    }
    const m = st.moves[st.cur];
    els.mvText.textContent = `Tap the tile at ${fmtRC(m.from)}`;
    els.mvDir.textContent = DIR_ARROWS[m.dir];
    els.mvHint.textContent = `It slides ${m.dir} into the empty slot — then come back here for the next step.`;
    drawPlayBoard([m.from], m.to);
  }

  function drawPlayBoard(hl, blankTo) {
    const cv = els.cvPlay;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 512, 512);
    if (!st.sim) return;
    const board = st.boardImg;
    for (let i = 0; i < 64; i++) {
      const t = st.sim[i];
      const dx = (i & 7) * 64, dy = (i >> 3) * 64;
      if (t === -1) {
        ctx.fillStyle = '#05080f';
        ctx.fillRect(dx, dy, 64, 64);
        if (blankTo === i) {  // this is where the tile will land
          ctx.strokeStyle = '#4cc2ff'; ctx.lineWidth = 3;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(dx + 3, dy + 3, 58, 58);
          ctx.setLineDash([]);
        }
        continue;
      }
      if (board) {
        const tx = (t & 7) * 64, ty = (t >> 3) * 64;
        ctx.drawImage(board, tx, ty, 64, 64, dx, dy, 64, 64);
      }
    }
    if (hl && hl.length) {
      const p = hl[0];
      const dx = (p & 7) * 64, dy = (p >> 3) * 64;
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 5;
      ctx.strokeRect(dx + 3, dy + 3, 58, 58);
      const m = st.moves[st.cur];
      if (m) {
        ctx.fillStyle = '#ffd23f';
        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(DIR_ARROWS[m.dir], dx + 32, dy + 38);
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,.2)'; ctx.lineWidth = 1;
    for (let k = 0; k <= 8; k++) {
      ctx.beginPath(); ctx.moveTo(k * 64, 0); ctx.lineTo(k * 64, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * 64); ctx.lineTo(512, k * 64); ctx.stroke();
    }
  }

  els.btnNext.addEventListener('click', () => setMove(Math.min(st.moves.length, st.cur + 1)));
  els.btnPrev.addEventListener('click', () => setMove(Math.max(0, st.cur - 1)));
  els.scrub.addEventListener('input', e => setMove(+e.target.value));
  els.btnPlay.addEventListener('click', () => {
    if (st.autoplay) {
      clearInterval(st.autoplay); st.autoplay = null;
      els.btnPlay.textContent = 'Auto ▶▶';
      return;
    }
    els.btnPlay.textContent = 'Pause ❚❚';
    st.autoplay = setInterval(() => {
      if (st.cur >= st.moves.length) {
        clearInterval(st.autoplay); st.autoplay = null;
        els.btnPlay.textContent = 'Auto ▶▶';
        return;
      }
      setMove(st.cur + 1);
    }, 500);
  });

  els.btnCopy.addEventListener('click', () => {
    const lines = st.moves.map((m, i) =>
      `${(i + 1 + '').padStart(3)}. tap ${fmtRC(m.from)} (${m.dir})`);
    const txt = `Sliding Tiles solution — ${st.moves.length} moves\n` + lines.join('\n') +
      `\nDone: the hidden tile appears at the top-right corner.`;
    navigator.clipboard.writeText(txt).then(() => {
      els.btnCopy.textContent = 'Copied!';
      setTimeout(() => (els.btnCopy.textContent = 'Copy all moves'), 1500);
    }).catch(() => {});
  });

  els.btnNew.addEventListener('click', () => {
    resetAll();
    els.file.click();
  });

  // keyboard shortcuts for stepping
  document.addEventListener('keydown', e => {
    if (!st.moves) return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); setMove(Math.min(st.moves.length, st.cur + 1)); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setMove(Math.max(0, st.cur - 1)); }
  });

  // load the reference grid chunks (refgrid0.js .. refgrid7.js), then build the
  // reference board image and compute reference tile features from it
  // (same feature code path as user images — guaranteed consistency)
  let refChunksPending = true;
  (function loadBoardImage() {
    const NCHUNKS = 8;
    let loaded = 0;
    window.REF_ROWS = [];
    for (let i = 0; i < NCHUNKS; i++) {
      const s = document.createElement('script');
      s.src = 'refgrid' + i + '.js';
      s.onload = () => { if (++loaded === NCHUNKS) buildRef(); };
      s.onerror = () => {
        if (refChunksPending) {
          refChunksPending = false;
          note('Could not load the reference grid chunks (refgrid' + i + '.js). ' +
               'Make sure all site files are present next to index.html.', 'err');
        }
      };
      document.head.appendChild(s);
    }
  })();

  function decodeRLE(row) {
    // "abc*N" = N repeats of 12-bit RGB group "abc"; plain "abc" = single group
    const groups = [];
    for (const tok of row.split(',')) {
      const star = tok.indexOf('*');
      if (star < 0) {
        if (!/^[0-9a-f]{3}$/.test(tok)) return null;
        groups.push(tok);
      } else {
        const grp = tok.slice(0, star);
        const n = parseInt(tok.slice(star + 1), 10);
        if (!/^[0-9a-f]{3}$/.test(grp) || !(n >= 1 && n <= 64)) return null;
        for (let k = 0; k < n; k++) groups.push(grp);
      }
    }
    return groups.length === 64 ? groups.join('') : null;
  }

  function buildRef() {
    refChunksPending = false;
    const G = 64;
    const rows = window.REF_ROWS || [];
    if (rows.length < 64) {
      note('Only ' + rows.length + ' of 64 reference rows loaded — the site files are incomplete. ' +
           'Make sure refgrid0.js … refgrid7.js are present next to index.html.', 'err');
      return;
    }
    const gridRows = [];
    for (let k = 0; k < 64; k++) {
      if (typeof rows[k] !== 'string') {
        note('Reference row ' + (k + 1) + ' is corrupt — re-download the site files.', 'err');
        return;
      }
      const dec = decodeRLE(rows[k]);
      if (!dec) {
        note('Reference row ' + (k + 1) + ' is corrupt — re-download the site files.', 'err');
        return;
      }
      gridRows.push(dec);
    }
    const grid = gridRows.join('');
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const S = 512 / G;
    let i = 0;
    for (let r = 0; r < G; r++) {
      for (let cc = 0; cc < G; cc++) {
        const h = grid.slice(i, i + 3); i += 3;
        ctx.fillStyle = 'rgb(' + (parseInt(h[0], 16) * 17) + ',' +
          (parseInt(h[1], 16) * 17) + ',' + (parseInt(h[2], 16) * 17) + ')';
        ctx.fillRect(cc * S, r * S, S, S);
      }
    }
    st.boardImg = c;   // canvas works as a drawImage() source
    try {
      const id = ctx.getImageData(0, 0, 512, 512);
      const { feats } = P.cellFeatures(id);
      refFeats = P.weightedFeatures(feats);
    } catch (err) {
      console.error('reference feature computation failed', err);
    }
    drawBoard();
  }
})();
