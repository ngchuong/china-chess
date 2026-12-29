/**
 * Cờ úp with mixed colours. The two generals start face up on their own squares; the other 30
 * pieces of both colours are shuffled together, face down, over the 30 remaining start squares.
 *
 * - A face-down piece is played by the side whose half it lies on. It moves like the piece that
 *   normally starts on its square, then turns face up and belongs to its real colour.
 * - Face-up advisors and elephants may go anywhere on the board.
 * - A flip can produce an enemy piece that attacks the mover's own general. The mover cannot
 *   foresee this, so the move is legal, and the opponent may then capture the general.
 *
 * Board codes extend those of engine.ts. The sign is the side that plays the piece:
 * ±1..7 face-up, ±9..14 face-down (type of the start square + 7), and ±15 a piece just flipped
 * inside the search, whose identity is unknown.
 */
import { A, C, CO, DD, E, HD, K, MATE, MATE_BOUND, N, notateOn, OD, P, PSV, R, RO, START, type SearchResult, type Side } from './engine';

const DOWN = 7, UNKNOWN = 15, MAXPLY = 48;
/** Value of a certain win when averaging over flips, so a small risk of mate does not outweigh everything. */
const WIN = 2500;
/** Extra worth of a face-down piece to the side that can play it, by start-square type. */
const HOLD = [0, 0, 30, 20, 40, 60, 60, 25];
const ORDER = [0, 100, 20, 20, 40, 90, 45, 10, 0, 25, 25, 25, 25, 25, 25, 15];

/** Everything a player can see. This is all the engine receives, so it cannot peek. */
export interface HiddenView {
  board: number[];
  side: Side;
  /** Identities still face down, sorted, so that their order says nothing about their squares. */
  pool: number[];
  /** Keys of the positions so far, for repetitions. */
  history: string[];
}

export const isHiddenPiece = (p: number) => Math.abs(p) > DOWN;

const HIDDEN_SQ: number[] = [];
START.forEach((p, s) => { if (p && Math.abs(p) !== K) HIDDEN_SQ.push(s); });

let seed = 0x1b873593;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; };
const ZL = new Int32Array(31 * 90), ZH = new Int32Array(31 * 90);
for (let i = 0; i < ZL.length; i++) { ZL[i] = rnd(); ZH[i] = rnd(); }
const SL = rnd(), SH = rnd();

const TTB = 18, TTM = (1 << TTB) - 1;
interface Undo { m: number; p: number; q: number; hL: number; hH: number; sc: number; kR: number; kB: number }

export function createHiddenEngine() {
  const board = new Int8Array(90);
  /** Real identity of the piece dealt to each start square. */
  const dealt = Int8Array.from(START);
  let side: Side = 1, kR = 0, kB = 0, hL = 0, hH = 0, sc = 0;
  let st: Undo[] = [];

  // Piece values by code and square. Face-down and unknown entries depend on the pool (setValues).
  const val: Int16Array[] = Array.from({ length: 31 }, (_, i) => (Math.abs(i - 15) <= 7 ? PSV[i - 15 + 7] : new Int16Array(90)));
  /** Expected value left on the board if the piece a side flips is not its own. */
  let restRed = 0, restBlack = 0;

  function load(src: ArrayLike<number>, s: Side) {
    board.set(src); side = s; st = []; hL = s < 0 ? SL : 0; hH = s < 0 ? SH : 0; sc = 0; kR = -1; kB = -1;
    for (let i = 0; i < 90; i++) {
      const p = board[i];
      if (!p) continue;
      hL ^= ZL[(p + 15) * 90 + i]; hH ^= ZH[(p + 15) * 90 + i]; sc += val[p + 15][i];
      if (p === K) kR = i; else if (p === -K) kB = i;
    }
  }
  function reset() { load(START.map(p => (Math.abs(p) > K ? p + Math.sign(p) * DOWN : p)), 1); }

  function shuffleOver(squares: number[]) {
    for (let i = squares.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)), a = squares[i], b = squares[j];
      const x = dealt[a]; dealt[a] = dealt[b]; dealt[b] = x;
    }
  }

  /** Play `m`. `face` is what a face-down mover turns into. */
  function play(m: number, face: number) {
    const f = m & 127, t = m >> 7, p = board[f], q = board[t];
    st.push({ m, p, q, hL, hH, sc, kR, kB });
    const down = p > DOWN || p < -DOWN, np = down ? face : p;
    hL ^= ZL[(p + 15) * 90 + f] ^ ZL[(np + 15) * 90 + t] ^ SL;
    hH ^= ZH[(p + 15) * 90 + f] ^ ZH[(np + 15) * 90 + t] ^ SH;
    if (q) {
      hL ^= ZL[(q + 15) * 90 + t]; hH ^= ZH[(q + 15) * 90 + t]; sc -= val[q + 15][t];
      if (q === K) kR = -1; else if (q === -K) kB = -1;
    }
    sc += val[np + 15][t] - val[p + 15][f];
    if (np === UNKNOWN) sc += restRed; else if (np === -UNKNOWN) sc += restBlack;
    board[t] = np; board[f] = 0;
    if (p === K) kR = t; else if (p === -K) kB = t;
    side = -side as Side;
  }
  /** Play `m` for real, turning a face-down piece into its dealt identity. */
  const make = (m: number) => play(m, dealt[m & 127]);
  /** Play `m` without knowing what a flip gives. */
  const tryMove = (m: number) => play(m, side * UNKNOWN);
  function unmake() {
    const u = st.pop()!;
    board[u.m & 127] = u.p; board[u.m >> 7] = u.q;
    hL = u.hL; hH = u.hH; sc = u.sc; kR = u.kR; kB = u.kB;
    side = -side as Side;
  }

  function gen(out: number[], capOnly: boolean) {
    const s = side;
    const add = (f: number, to: number) => {
      const q = board[to];
      if (q === 0 ? !capOnly : (q > 0) !== (s > 0)) out.push(f | (to << 7));
    };
    for (let f = 0; f < 90; f++) {
      const p = board[f];
      if (p === 0 || (p > 0) !== (s > 0)) continue;
      const abs = p > 0 ? p : -p, down = abs > DOWN, t = down ? abs - DOWN : abs, r = RO[f], c = CO[f];
      if (t === R || t === C) {
        for (let d = 0; d < 8; d += 2) {
          let nr = r + OD[d], nc = c + OD[d + 1], jumped = false;
          while (nr >= 0 && nr < 10 && nc >= 0 && nc < 9) {
            const to = nr * 9 + nc, q = board[to];
            if (q === 0) { if (!jumped && !capOnly) out.push(f | (to << 7)); }
            else if (t === R || jumped) { add(f, to); break; }
            else jumped = true;
            nr += OD[d]; nc += OD[d + 1];
          }
        }
      } else if (t === N) {
        for (let k = 0; k < 32; k += 4) {
          const nr = r + HD[k], nc = c + HD[k + 1];
          if (nr < 0 || nr > 9 || nc < 0 || nc > 8) continue;
          if (board[(r + HD[k + 2]) * 9 + c + HD[k + 3]] === 0) add(f, nr * 9 + nc);
        }
      } else if (t === P) {
        const fr = r - s;
        if (fr >= 0 && fr <= 9) add(f, fr * 9 + c);
        if (s > 0 ? r <= 4 : r >= 5) {
          if (c > 0) add(f, f - 1);
          if (c < 8) add(f, f + 1);
        }
      } else if (t === K || t === A) {
        const dirs = t === K ? OD : DD, palace = t === K || down;
        for (let d = 0; d < 8; d += 2) {
          const nr = r + dirs[d], nc = c + dirs[d + 1];
          if (nr < 0 || nr > 9 || nc < 0 || nc > 8) continue;
          if (palace && (nc < 3 || nc > 5 || (s > 0 ? nr < 7 : nr > 2))) continue;
          add(f, nr * 9 + nc);
        }
      } else if (t === E) {
        for (let d = 0; d < 8; d += 2) {
          const nr = r + 2 * DD[d], nc = c + 2 * DD[d + 1];
          if (nr < 0 || nr > 9 || nc < 0 || nc > 8) continue;
          if (board[(r + DD[d]) * 9 + c + DD[d + 1]] === 0) add(f, nr * 9 + nc);
        }
      } // an unknown piece (t = 8) has no moves
    }
  }

  /** Is side `s`'s general attacked? Includes the "flying general" rule. */
  function attacked(s: number): boolean {
    const k = s > 0 ? kR : kB;
    if (k < 0) return false;
    const kr = RO[k], kc = CO[k], e = -s;
    for (let d = 0; d < 8; d += 2) {
      let r = kr + OD[d], c = kc + OD[d + 1], found = false;
      while (r >= 0 && r < 10 && c >= 0 && c < 9) {
        const q = board[r * 9 + c] * e;
        if (q !== 0) {
          if (!found) {
            if (q === R || q === R + DOWN || (q === K && OD[d + 1] === 0)) return true;
            found = true;
          } else {
            if (q === C || q === C + DOWN) return true;
            break;
          }
        }
        r += OD[d]; c += OD[d + 1];
      }
    }
    // Other face-down pieces are on their own half and too short-ranged to reach the palace.
    for (let i = 0; i < 32; i += 4) {
      const r = kr + HD[i], c = kc + HD[i + 1];
      if (r < 0 || r > 9 || c < 0 || c > 8) continue;
      if (board[r * 9 + c] === e * N && board[(kr + Math.sign(HD[i])) * 9 + kc + Math.sign(HD[i + 1])] === 0) return true;
    }
    for (let d = 0; d < 8; d += 2) {
      const r = kr + DD[d], c = kc + DD[d + 1];
      if (r < 0 || r > 9) continue; // a general is always on files 3-5
      const q = board[r * 9 + c];
      if (q === e * A) return true;
      const r2 = r + DD[d], c2 = c + DD[d + 1];
      if (q === 0 && r2 >= 0 && r2 <= 9 && board[r2 * 9 + c2] === e * E) return true;
    }
    const pr = kr - s;
    if (pr >= 0 && pr <= 9 && board[pr * 9 + kc] === e * P) return true;
    return board[k - 1] === e * P || board[k + 1] === e * P;
  }

  function legalMoves(): number[] {
    const mv: number[] = [], out: number[] = [];
    gen(mv, false);
    for (const m of mv) {
      if (Math.abs(board[m >> 7]) === K) { out.push(m); continue; } // ends the game at once
      tryMove(m);
      if (!attacked(-side)) out.push(m);
      unmake();
    }
    return out;
  }

  const key = () => hL + ':' + hH;

  // ---- search ----
  const ttK = new Int32Array(1 << TTB), ttMv = new Int32Array(1 << TTB), ttS = new Int32Array(1 << TTB);
  const ttD = new Int8Array(1 << TTB), ttF = new Int8Array(1 << TTB);
  const HIST = new Int32Array(90 * 90);
  let nodes = 0, stop = false, deadline = 0;

  function setValues(pool: number[]) {
    let red = 0, black = 0;
    for (const p of pool) { const v = PSV[p + 7][p > 0 ? 58 : 31]; if (v > 0) red += v; else black += v; }
    const n = pool.length || 1;
    red = Math.round(red / n); black = Math.round(black / n);
    for (let t = 2; t <= 7; t++) { val[t + DOWN + 15].fill(red + black + HOLD[t]); val[15 - t - DOWN].fill(red + black - HOLD[t]); }
    val[UNKNOWN + 15].fill(red); restRed = black;
    val[15 - UNKNOWN].fill(black); restBlack = red;
  }
  function timeUp() {
    if ((++nodes & 1023) === 0 && Date.now() > deadline) stop = true;
    return stop;
  }
  const capKey = (m: number) => ORDER[Math.abs(board[m >> 7])] * 128 - ORDER[Math.abs(board[m & 127])];
  function pickNext(mv: number[], ks: Int32Array, i: number) {
    let b = i;
    for (let j = i + 1; j < mv.length; j++) if (ks[j] > ks[b]) b = j;
    const m = mv[b]; mv[b] = mv[i]; mv[i] = m;
    const k = ks[b]; ks[b] = ks[i]; ks[i] = k;
    return m;
  }
  function isRep(): boolean {
    for (let j = st.length - 1; j >= 0; j--) {
      const u = st[j];
      if (u.q || u.p > DOWN || u.p < -DOWN) return false;
      if (((st.length - j) & 1) === 0 && u.hL === hL && u.hH === hH) return true;
    }
    return false;
  }

  function qs(alpha: number, beta: number, ply: number): number {
    if (timeUp()) return 0;
    const inC = attacked(side);
    let best = -MATE + ply;
    if (!inC || ply >= MAXPLY) {
      best = side * sc;
      if (best >= beta || ply >= MAXPLY) return best;
      if (best > alpha) alpha = best;
    }
    const mv: number[] = []; gen(mv, !inC);
    const ks = new Int32Array(mv.length);
    for (let i = 0; i < mv.length; i++) ks[i] = board[mv[i] >> 7] ? capKey(mv[i]) : -1e6;
    for (let i = 0; i < mv.length; i++) {
      tryMove(pickNext(mv, ks, i));
      if (attacked(-side)) { unmake(); continue; }
      const v = -qs(-beta, -alpha, ply + 1);
      unmake();
      if (stop) return 0;
      if (v > best) { best = v; if (v > alpha) alpha = v; if (v >= beta) break; }
    }
    return best;
  }

  /** Alpha-beta. Flips inside the tree become an "unknown" piece with the pool's average value. */
  function ns(depth: number, alpha: number, beta: number, ply: number): number {
    if (isRep()) return 0;
    const inC = attacked(side);
    if (inC && ply < 24) depth++;
    if (depth <= 0 || ply >= MAXPLY) return qs(alpha, beta, ply);
    if (timeUp()) return 0;
    const idx = hL & TTM;
    let ttm = 0;
    if (ttK[idx] === hH) {
      ttm = ttMv[idx];
      if (ttD[idx] >= depth) {
        let s = ttS[idx];
        if (s >= MATE_BOUND) s -= ply; else if (s <= -MATE_BOUND) s += ply;
        const fl = ttF[idx];
        if (fl === 1 || (fl === 2 && s >= beta) || (fl === 3 && s <= alpha)) return s;
      }
    }
    const mv: number[] = []; gen(mv, false);
    const ks = new Int32Array(mv.length);
    for (let i = 0; i < mv.length; i++) {
      const m = mv[i];
      ks[i] = m === ttm ? 1 << 30 : board[m >> 7] ? (1 << 29) + capKey(m) : HIST[(m & 127) * 90 + (m >> 7)];
    }
    let best = -MATE + ply, bm = 0, legal = 0;
    const a0 = alpha;
    for (let i = 0; i < mv.length; i++) {
      const m = pickNext(mv, ks, i), quiet = board[m >> 7] === 0;
      tryMove(m);
      if (attacked(-side)) { unmake(); continue; }
      legal++;
      let v: number;
      if (legal === 1) v = -ns(depth - 1, -beta, -alpha, ply + 1);
      else {
        const red = depth >= 3 && legal > 5 && quiet && !inC && !attacked(side) ? 1 : 0;
        v = -ns(depth - 1 - red, -alpha - 1, -alpha, ply + 1);
        if (!stop && v > alpha && (red || v < beta)) v = -ns(depth - 1, -beta, -alpha, ply + 1);
      }
      unmake();
      if (stop) return 0;
      if (v > best) {
        best = v; bm = m;
        if (v > alpha) alpha = v;
        if (v >= beta) { if (quiet) HIST[(m & 127) * 90 + (m >> 7)] += depth * depth; break; }
      }
    }
    if (!legal) return best; // no legal move loses
    ttK[idx] = hH; ttMv[idx] = bm; ttD[idx] = depth; ttF[idx] = best >= beta ? 2 : best > a0 ? 1 : 3;
    ttS[idx] = best >= MATE_BOUND ? best + ply : best <= -MATE_BOUND ? best - ply : best;
    return best;
  }

  /**
   * Iterative deepening from a public view. At the root a flip is averaged over every identity it
   * can have; `noise` (centipawns) randomizes root choices for weak levels.
   */
  function search(view: HiddenView, maxDepth: number, timeMs: number, noise = 0): SearchResult {
    setValues(view.pool);
    load(view.board, view.side);
    ttK.fill(0); ttD.fill(0); HIST.fill(0);
    const t0 = Date.now();
    deadline = t0 + timeMs; stop = false; nodes = 0;

    const legal = legalMoves();
    if (!legal.length) return { move: 0, score: -MATE, pv: [], depth: 0 };
    const kill = legal.find(m => Math.abs(board[m >> 7]) === K);
    if (kill !== undefined) return { move: kill, score: MATE - 1, pv: [kill], depth: 1 };

    const faces = new Map<number, number>();
    for (const p of view.pool) faces.set(p, (faces.get(p) ?? 0) + 1);
    const seen = new Map<string, number>();
    for (const k of view.history) seen.set(k, (seen.get(k) ?? 0) + 1);

    const flipScore = (m: number, depth: number) => {
      let sum = 0;
      for (const [face, n] of faces) {
        play(m, face);
        // side is now the opponent: if the mover's general hangs, the game is lost.
        const v = attacked(-side) ? -WIN : Math.max(-WIN, Math.min(WIN, -ns(depth, -WIN, WIN, 1)));
        unmake();
        if (stop) return 0;
        sum += v * n;
      }
      return Math.round(sum / view.pool.length);
    };
    const plainScore = (m: number, depth: number, alpha: number) => {
      play(m, 0);
      const times = seen.get(key()) ?? 0;
      let v: number;
      if (times >= 2) v = attacked(side) ? -WIN : 0; // third repetition: perpetual check loses
      else v = -ns(depth, -MATE - 1, -alpha, 1) - times * 60;
      unmake();
      return v;
    };

    let root = legal
      .map(m => ({ m, z: noise ? Math.round((Math.random() * 2 - 1) * noise) : 0, v: capKey(m) }))
      .sort((a, b) => b.v - a.v);
    let best = root[0], score = 0, done = 0;
    for (let d = 1; d <= maxDepth; d++) {
      let top: typeof best | null = null, topV = -MATE - 1;
      for (const x of root) {
        const v = isHiddenPiece(board[x.m & 127]) ? flipScore(x.m, d - 1) : plainScore(x.m, d - 1, topV - x.z);
        if (stop) break;
        x.v = v + x.z;
        if (!top || x.v > topV) { top = x; topV = x.v; }
      }
      // A partial iteration counts: the previous best move is always searched first.
      if (top) { best = top; score = topV - top.z; }
      if (stop) break;
      done = d;
      root.sort((a, b) => b.v - a.v);
      // Averaging a flip costs one search per possible identity, so only the best few go deeper.
      let flips = d < 2 ? Infinity : d === 2 ? 8 : 4;
      root = root.filter(x => x === best || (x.v > topV - 400 && (!isHiddenPiece(board[x.m & 127]) || flips-- > 0)));
      if (root[0] !== best) root = [best, ...root.filter(x => x !== best)];
      if (root.length === 1 || Math.abs(score) >= MATE_BOUND || Date.now() - t0 > timeMs * 0.5) break;
    }
    return { move: best.m, score, pv: [best.m], depth: Math.max(done, 1) };
  }

  const inCheck = () => attacked(side);
  const canTakeKing = () => attacked(-side);
  const kingSq = (s: Side) => (s > 0 ? kR : kB);
  const hiddenSquares = () => HIDDEN_SQ.filter(s => isHiddenPiece(board[s]));

  reset();
  return {
    board, reset, make, unmake, legalMoves, search, key, inCheck, canTakeKing, kingSq,
    /** Shuffle all 30 pieces for a new game. */
    deal() { dealt.set(START); shuffleOver([...HIDDEN_SQ]); reset(); },
    /** Real piece on a square, face down or not. Never pass this to the engine. */
    identity: (sq: number) => (isHiddenPiece(board[sq]) ? dealt[sq] : board[sq]),
    getDeal: () => Int8Array.from(dealt),
    setDeal(d: ArrayLike<number>) { dealt.set(d); reset(); },
    copyDeal(other: { getDeal(): Int8Array }) { dealt.set(other.getDeal()); reset(); },
    setMoves(list: readonly number[]) { reset(); for (const m of list) make(m); },
    /** Set up a position directly (used by tests). */
    load,
    checkedKing: () => (inCheck() ? kingSq(side) : canTakeKing() ? kingSq(-side as Side) : -1),
    view: (history: readonly string[]): HiddenView => ({
      board: Array.from(board), side, history: [...history],
      pool: hiddenSquares().map(s => dealt[s]).sort((a, b) => a - b),
    }),
    notate: (m: number) => notateOn(board.map(p => (isHiddenPiece(p) ? p - Math.sign(p) * DOWN : p)), m),
    get side(): Side { return side; },
  };
}
