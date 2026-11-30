// Rubik's Cube solver — a two-phase search, written from scratch in this session.
//
// Idea (the classic two-phase split, re-derived here): a cube is in the phase-1
// subgroup G1 when every corner and every edge is oriented and the four UD-slice
// edges sit in the UD slice. Phase 1 searches (IDA*) for a short move string that
// reaches G1, guided by pruning tables built by breadth-first search at startup.
// Phase 2 then solves inside G1 using only U/D quarter turns and R/L/F/B half
// turns, again IDA* with its own pruning tables. Several phase-1 solutions are
// tried and the shortest total is kept. All search budgets are node counts, never
// the wall clock, so two runs write identical bytes.
//
// Move numbering: m = face*3 + power, faces U R F D L B, power 0 quarter turn,
// 1 half turn, 2 counter-quarter turn. The six face turns below are the kit's
// published move definitions; the 18 moves are built by composing them.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Six face turns: cp/co for the 8 corners, ep/eo for the 12 edges.
// Corners: URF UFL ULB UBR DFR DLF DBL DRB. Edges: UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

function composeMove(a, b) {
  // Apply a, then b. (c*a)*b: cp''[to] = cp[a.cp[b.cp[to]]].
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: face*3 + power.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  MOVES.push(BASIC[f]);
  MOVES.push(composeMove(BASIC[f], BASIC[f]));
  MOVES.push(composeMove(MOVES[f * 3 + 1], BASIC[f]));
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Apply move m to cubie arrays, returning fresh arrays.
function applyMove(cp, co, ep, eo, m) {
  const M = MOVES[m];
  const ncp = new Array(8); const nco = new Array(8);
  const nep = new Array(12); const neo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = M.cp[to]; ncp[to] = cp[f]; nco[to] = (co[f] + M.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = M.ep[to]; nep[to] = ep[f]; neo[to] = (eo[f] + M.eo[to]) % 2; }
  return [ncp, nco, nep, neo];
}

// ---------- facelet parsing (Kociemba order U R F D L B, as the kit specifies) ----------
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c = s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === c);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    ep[i] = j; eo[i] = o;
  }
  return [cp, co, ep, eo];
}

// ---------- coordinates ----------
// twist: base-3 over the first 7 corner orientations (3^7 = 2187).
// flip: base-2 over the first 11 edge orientations (2^11 = 2048).
// slice: which 4 of the 12 edge slots hold the UD-slice edges (FR FL BL BR), C(12,4) = 495.
// corner perm / edge-8 perm: Lehmer code, 8! = 40320 each.
// slice perm: permutation of the 4 slice edges inside the slice, 4! = 24.
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = [];
for (let n = 0; n <= 12; n++) {
  C.push(new Array(13).fill(0));
  C[n][0] = 1;
  for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
}
const binom = (n, k) => (k < 0 || k > n || n < 0) ? 0 : C[n][k];

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i]; return t; }
function twistToCo(t) {
  const co = new Array(8); let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = Math.floor(t / POW3[6 - i]) % 3; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f |= eo[i] << (10 - i); return f; }
function flipToEo(f) {
  const eo = new Array(12); let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> (10 - i)) & 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function sliceOf(ep) {
  let idx = 0; let k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += binom(i, k + 1); k++; }
  return idx;
}
function sliceToEp(s) {
  // Invert the combinadic: find the 4 positions, largest first.
  const pos = new Array(4); let rest = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= rest) p++;
    pos[k - 1] = p; rest -= binom(p, k);
  }
  const ep = new Array(12); let a = 0; let b = 8;
  for (let i = 0; i < 12; i++) ep[i] = (pos.includes(i)) ? b++ : a++;
  return ep;
}
function permIndex(p) { // Lehmer code over p.length items
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[p.length - 1 - i];
  }
  return idx;
}
function permFromIndex(idx, n) {
  const items = []; for (let i = 0; i < n; i++) items.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const q = Math.floor(idx / f); idx -= q * f; p[i] = items.splice(q, 1)[0]; }
  return p;
}

// ---------- coordinate move tables (built once, by applying moves to coordinates) ----------
const IDCP = [0, 1, 2, 3, 4, 5, 6, 7];
const IDEP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const Z8 = [0, 0, 0, 0, 0, 0, 0, 0];
const Z12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
for (let t = 0; t < 2187; t++) {
  const co = twistToCo(t);
  for (let m = 0; m < 18; m++) { const r = applyMove(IDCP, co, IDEP, Z12, m); twistMove[t * 18 + m] = twistOf(r[1]); }
}
for (let f = 0; f < 2048; f++) {
  const eo = flipToEo(f);
  for (let m = 0; m < 18; m++) { const r = applyMove(IDCP, Z8, IDEP, eo, m); flipMove[f * 18 + m] = flipOf(r[3]); }
}
for (let s = 0; s < 495; s++) {
  const ep = sliceToEp(s);
  for (let m = 0; m < 18; m++) { const r = applyMove(IDCP, Z8, ep, Z12, m); sliceMove[s * 18 + m] = sliceOf(r[2]); }
}
const SLICE_SOLVED = sliceOf(IDEP);

// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const cpMove2 = new Uint16Array(40320 * 10);
const ep8Move2 = new Uint16Array(40320 * 10);
const spMove2 = new Uint8Array(24 * 10);
for (let c = 0; c < 40320; c++) {
  const cp = permFromIndex(c, 8);
  for (let mi = 0; mi < 10; mi++) { const r = applyMove(cp, Z8, IDEP, Z12, P2[mi]); cpMove2[c * 10 + mi] = permIndex(r[0]); }
}
for (let e = 0; e < 40320; e++) {
  const ep8 = permFromIndex(e, 8);
  const ep = ep8.concat([8, 9, 10, 11]);
  for (let mi = 0; mi < 10; mi++) { const r = applyMove(IDCP, Z8, ep, Z12, P2[mi]); ep8Move2[e * 10 + mi] = permIndex(r[2].slice(0, 8)); }
}
for (let s = 0; s < 24; s++) {
  const sp = permFromIndex(s, 4).map((v) => v + 8);
  const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(sp);
  for (let mi = 0; mi < 10; mi++) { const r = applyMove(IDCP, Z8, ep, Z12, P2[mi]); spMove2[s * 10 + mi] = permIndex(r[2].slice(8).map((v) => v - 8)); }
}

// ---------- pruning tables (breadth-first search from the solved state) ----------
function bfsTwistFlip() {
  const tab = new Int8Array(2187 * 2048).fill(-1);
  const q = new Int32Array(2187 * 2048);
  let head = 0, tail = 0;
  tab[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++];
    const d = tab[idx] + 1;
    const t = idx >> 11, f = idx & 2047;
    const bt = t * 18, bf = f * 18;
    for (let m = 0; m < 18; m++) {
      const n = (twistMove[bt + m] << 11) | flipMove[bf + m];
      if (tab[n] < 0) { tab[n] = d; q[tail++] = n; }
    }
  }
  return tab;
}
function bfsSliceTwist() {
  const tab = new Int8Array(495 * 2187).fill(-1);
  const q = new Int32Array(495 * 2187);
  let head = 0, tail = 0;
  const start = SLICE_SOLVED * 2187;
  tab[start] = 0; q[tail++] = start;
  while (head < tail) {
    const idx = q[head++];
    const d = tab[idx] + 1;
    const s = (idx / 2187) | 0, t = idx % 2187;
    const bs = s * 18, bt = t * 18;
    for (let m = 0; m < 18; m++) {
      const n = sliceMove[bs + m] * 2187 + twistMove[bt + m];
      if (tab[n] < 0) { tab[n] = d; q[tail++] = n; }
    }
  }
  return tab;
}
function bfsSliceFlip() {
  const tab = new Int8Array(495 * 2048).fill(-1);
  const q = new Int32Array(495 * 2048);
  let head = 0, tail = 0;
  const start = SLICE_SOLVED * 2048;
  tab[start] = 0; q[tail++] = start;
  while (head < tail) {
    const idx = q[head++];
    const d = tab[idx] + 1;
    const s = idx >> 11, f = idx & 2047;
    const bs = s * 18, bf = f * 18;
    for (let m = 0; m < 18; m++) {
      const n = (sliceMove[bs + m] << 11) | flipMove[bf + m];
      if (tab[n] < 0) { tab[n] = d; q[tail++] = n; }
    }
  }
  return tab;
}
function bfsCornSlice() {
  const tab = new Int8Array(40320 * 24).fill(-1);
  const q = new Int32Array(40320 * 24);
  let head = 0, tail = 0;
  tab[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++];
    const d = tab[idx] + 1;
    const cp = (idx / 24) | 0, sp = idx % 24;
    const bc = cp * 10, bs = sp * 10;
    for (let mi = 0; mi < 10; mi++) {
      const n = cpMove2[bc + mi] * 24 + spMove2[bs + mi];
      if (tab[n] < 0) { tab[n] = d; q[tail++] = n; }
    }
  }
  return tab;
}
function bfsEdgeSlice() {
  const tab = new Int8Array(40320 * 24).fill(-1);
  const q = new Int32Array(40320 * 24);
  let head = 0, tail = 0;
  tab[0] = 0; q[tail++] = 0;
  while (head < tail) {
    const idx = q[head++];
    const d = tab[idx] + 1;
    const ep = (idx / 24) | 0, sp = idx % 24;
    const be = ep * 10, bs = sp * 10;
    for (let mi = 0; mi < 10; mi++) {
      const n = ep8Move2[be + mi] * 24 + spMove2[bs + mi];
      if (tab[n] < 0) { tab[n] = d; q[tail++] = n; }
    }
  }
  return tab;
}

const twistFlipPrun = bfsTwistFlip();
const sliceTwistPrun = bfsSliceTwist();
const sliceFlipPrun = bfsSliceFlip();
const cornSlicePrun = bfsCornSlice();
const edgeSlicePrun = bfsEdgeSlice();

// ---------- search ----------
// Budgets are node counts, never wall time, so runs are byte-identical.
// Strategy: enumerate a large, diverse pool of phase-1 solutions (cheap),
// rank them by the lower bound d1 + phase-2 heuristic, and spend the
// phase-2 budget on the most promising ones first, with a per-call cap so
// one bad state cannot starve the cube. Short totals need a phase-1 state
// whose phase-2 distance is unusually small, so the pool must be big.
const N1_PER_LEVEL = 2000;       // phase-1 solutions collected per depth level
const CANDIDATE_MAX = 6000;     // phase-1 states kept per cube
const P1_BUDGET = 20000000;      // phase-1 enumeration nodes per cube
const P2_CALL_BUDGET = 200000;  // nodes per single phase-2 search
const P2_TOTAL_BUDGET = 60000000; // phase-2 nodes per cube
const P1_MAX_DEPTH = 13;
const P2_MAX_DEPTH = 18;

let p1Nodes = 0;
let p2Nodes = 0;
let p1Abort = false;
let p2Abort = false;
let p2CallStart = 0;

function p1h(t, f, s) {
  const a = twistFlipPrun[t * 2048 + f];
  const b = sliceTwistPrun[s * 2187 + t];
  const c = sliceFlipPrun[s * 2048 + f];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function p2h(cp, ep, sp) {
  const a = cornSlicePrun[cp * 24 + sp];
  const b = edgeSlicePrun[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase-1 DFS: enumerate solutions of exactly `limit` moves, trying moves in
// the given order. onFound(path) is called per solution; it returns true to
// stop enumerating.
function p1dfs(depth, limit, t, f, s, prevFace, path, order, onFound) {
  if (p1Abort) return false;
  if (++p1Nodes > P1_BUDGET) { p1Abort = true; return false; }
  if (depth === limit) {
    if (t === 0 && f === 0 && s === SLICE_SOLVED) return onFound(path);
    return false;
  }
  if (depth + p1h(t, f, s) > limit) return false;
  for (let oi = 0; oi < 18; oi++) {
    const m = order[oi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    path.push(m);
    const stop = p1dfs(depth + 1, limit,
      twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m],
      face, path, order, onFound);
    path.pop();
    if (stop || p1Abort) return stop;
  }
  return false;
}

// Phase-2 DFS: find a solution of at most `limit` moves from (cp, ep, sp).
// Returns the move list (indices into P2) or null.
function p2dfs(depth, limit, cp, ep, sp, prevFace, path) {
  if (p2Abort) return null;
  if (++p2Nodes > P2_TOTAL_BUDGET || p2Nodes - p2CallStart > P2_CALL_BUDGET) { p2Abort = true; return null; }
  if (depth === limit) {
    if (cp === 0 && ep === 0 && sp === 0) return path.slice();
    return null;
  }
  if (depth + p2h(cp, ep, sp) > limit) return null;
  for (let mi = 0; mi < 10; mi++) {
    const face = (P2[mi] / 3) | 0;
    if (face === prevFace) continue;
    path.push(mi);
    const r = p2dfs(depth + 1, limit,
      cpMove2[cp * 10 + mi], ep8Move2[ep * 10 + mi], spMove2[sp * 10 + mi],
      face, path);
    path.pop();
    if (r !== null || p2Abort) return r;
  }
  return null;
}

function p2Search(cp, ep, sp, cap) {
  const h = p2h(cp, ep, sp);
  p2CallStart = p2Nodes;
  p2Abort = false;
  for (let lim = h; lim <= cap; lim++) {
    const r = p2dfs(0, lim, cp, ep, sp, -1, []);
    if (r !== null) return r.map((mi) => P2[mi]);
    if (p2Abort) return null;
  }
  return null;
}

// Replay a phase-1 move list from the initial cube; return phase-2 coordinates.
function p2Coords(cp0, co0, ep0, eo0, path) {
  let cp = cp0, co = co0, ep = ep0, eo = eo0;
  for (const m of path) { const r = applyMove(cp, co, ep, eo, m); cp = r[0]; co = r[1]; ep = r[2]; eo = r[3]; }
  return [permIndex(cp), permIndex(ep.slice(0, 8)), permIndex(ep.slice(8).map((v) => v - 8))];
}

function collectCandidates(cp0, co0, ep0, eo0, t0, f0, s0, h0, cands) {
  // Several rotations of the move order, so the enumerated solutions spread
  // over the search tree instead of clustering behind one first move.
  for (let rot = 0; rot < 18; rot += 6) {
    const order = [];
    for (let i = 0; i < 18; i++) order.push((rot + i) % 18);
    for (let d1 = h0; d1 <= P1_MAX_DEPTH; d1++) {
      if (cands.size >= CANDIDATE_MAX) return;
      if (p1Abort || p1Nodes > P1_BUDGET) return;
      let found = 0;
      p1dfs(0, d1, t0, f0, s0, -1, [], order, (path) => {
        found++;
        const [cpI, epI, spI] = p2Coords(cp0, co0, ep0, eo0, path);
        const key = (cpI * 40320 + epI) * 24 + spI;
        if (!cands.has(key)) cands.set(key, { d1, moves: path.slice(), cpI, epI, spI, h2: p2h(cpI, epI, spI) });
        return found >= N1_PER_LEVEL || p1Abort || cands.size >= CANDIDATE_MAX;
      });
    }
  }
}

function solveCube(cp0, co0, ep0, eo0) {
  const t0 = twistOf(co0), f0 = flipOf(eo0), s0 = sliceOf(ep0);
  const h0 = p1h(t0, f0, s0);
  p1Nodes = 0; p2Nodes = 0; p1Abort = false; p2Abort = false;
  const cands = new Map();
  collectCandidates(cp0, co0, ep0, eo0, t0, f0, s0, h0, cands);
  const list = [...cands.values()].sort((a, b) => (a.d1 + a.h2) - (b.d1 + b.h2) || a.d1 - b.d1);
  let best = null;
  for (const c of list) {
    if (best !== null && best.len <= 14) break; // already a perfect score
    if (best !== null && c.d1 + c.h2 >= best.len) break; // sorted: no later one can improve
    if (p2Nodes > P2_TOTAL_BUDGET) break;
    const cap = best === null ? 16 : Math.min(P2_MAX_DEPTH, best.len - c.d1 - 1);
    if (cap < c.h2) continue;
    const p2 = p2Search(c.cpI, c.epI, c.spI, cap);
    if (p2 !== null) {
      const total = c.d1 + p2.length;
      if (best === null || total < best.len) best = { len: total, moves: c.moves.concat(p2) };
    }
  }
  // Fallback: nothing found yet — go deeper in phase 1 with a bigger phase-2 cap.
  if (best === null) {
    p1Nodes = 0; p2Nodes = 0; p1Abort = false;
    const cands2 = new Map();
    for (let d1 = h0; d1 <= 14; d1++) {
      if (cands2.size >= 40) break;
      if (p1Abort) break;
      let found = 0;
      p1dfs(0, d1, t0, f0, s0, -1, [], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (path) => {
        found++;
        const [cpI, epI, spI] = p2Coords(cp0, co0, ep0, eo0, path);
        const key = (cpI * 40320 + epI) * 24 + spI;
        if (!cands2.has(key)) cands2.set(key, { d1, moves: path.slice(), cpI, epI, spI, h2: p2h(cpI, epI, spI) });
        return found >= 20 || p1Abort || cands2.size >= 40;
      });
    }
    const list2 = [...cands2.values()].sort((a, b) => (a.d1 + a.h2) - (b.d1 + b.h2));
    for (const c of list2) {
      if (p2Nodes > P2_TOTAL_BUDGET) break;
      const p2 = p2Search(c.cpI, c.epI, c.spI, P2_MAX_DEPTH);
      if (p2 !== null) { best = { len: c.d1 + p2.length, moves: c.moves.concat(p2) }; break; }
    }
  }
  return best === null ? [] : best.moves;
}

// ---------- run ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const [cp, co, ep, eo] = fromFacelets(facelets);
  const moves = solveCube(cp, co, ep, eo);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
