import { describe, expect, it } from 'vitest';
import { A, C, E, K, makeMove, moveFrom, moveTo, P, R, START, uciToMove, type Side } from './engine';
import { createHiddenEngine, isHiddenPiece } from './hidden';

const sorted = (a: ArrayLike<number>) => Array.from(a).sort((x, y) => x - y);
const at = (list: [number, number][]) => { const b = new Array<number>(90).fill(0); for (const [s, p] of list) b[s] = p; return b; };

describe('cờ úp', () => {
  it('shuffles both colours together and keeps the generals in place', () => {
    const G = createHiddenEngine();
    let mixed = 0;
    for (let i = 0; i < 20; i++) {
      G.deal();
      const d = G.getDeal();
      expect(sorted(d)).toEqual(sorted(START));
      expect([d[4], d[85], G.board[4], G.board[85]]).toEqual([-K, K, -K, K]);
      if (d.slice(45).some(p => p < 0)) mixed++;
    }
    expect(mixed).toBe(20);
    expect(Array.from(G.board).filter(isHiddenPiece)).toHaveLength(30);
    expect(G.legalMoves()).toHaveLength(44); // moves by start square, as in normal xiangqi
  });

  it('hands a flipped piece to its real colour', () => {
    const G = createHiddenEngine();
    const d = G.getDeal(), m = uciToMove('a3a4');
    const a = moveFrom(m);
    [d[a], d[0]] = [d[0], d[a]]; // a Black chariot lies under Red's edge pawn
    G.setDeal(d);
    const k = G.key();
    G.make(m);
    expect(G.board[moveTo(m)]).toBe(-R);
    expect(G.legalMoves().some(x => moveFrom(x) === moveTo(m))).toBe(true);
    G.unmake();
    expect(G.key()).toBe(k);
    expect(isHiddenPiece(G.board[a])).toBe(true);
  });

  it('lets face-up advisors and elephants leave home and give check', () => {
    const G = createHiddenEngine();
    G.load(at([[85, K], [3, -K], [40, A], [36, E]]), 1);
    const to = (s: number) => G.legalMoves().filter(m => moveFrom(m) === s).map(moveTo).sort((x, y) => x - y);
    expect(to(40)).toEqual([30, 32, 48, 50]);
    expect(to(36)).toEqual([20, 56]);
    G.load(at([[85, K], [3, -K], [13, A]]), -1);
    expect(G.inCheck()).toBe(true);
    G.load(at([[85, K], [3, -K], [23, E]]), -1);
    expect(G.inCheck()).toBe(true);
    G.load(at([[85, K], [3, -K], [23, E], [13, P]]), -1);
    expect(G.inCheck()).toBe(false);
  });

  it('allows capturing a general exposed by a flip, and the engine does so', () => {
    const G = createHiddenEngine();
    // Red's face-down cannon comes to the centre file and turns out to be a Black chariot.
    const d = G.getDeal(), m = uciToMove('b2e2'), f = moveFrom(m);
    [d[f], d[0]] = [d[0], d[f]];
    G.setDeal(d);
    G.make(m);
    expect(G.canTakeKing()).toBe(true);
    expect(G.checkedKing()).toBe(85);
    const kill = makeMove(moveTo(m), 85);
    expect(G.legalMoves()).toContain(kill);
    expect(createHiddenEngine().search(G.view([]), 2, 1000).move).toBe(kill);
    G.make(kill);
    expect(G.kingSq(1)).toBe(-1);
  });

  it('tells the engine which pieces are face down, but not where', () => {
    const G = createHiddenEngine();
    G.deal();
    const a = JSON.stringify(G.view([]));
    const d = G.getDeal();
    [d[0], d[1], d[89]] = [d[1], d[89], d[0]];
    G.setDeal(d);
    expect(JSON.stringify(G.view([]))).toBe(a);
  });

  it('finds a mate in one', () => {
    const G = createHiddenEngine();
    G.load(at([[84, K], [4, -K], [9, R], [80, R], [60, C]]), 1);
    const r = G.search(G.view([]), 3, 2000);
    G.make(r.move);
    expect(G.inCheck()).toBe(true);
    expect(G.legalMoves()).toHaveLength(0);
  });

  it('plays whole games with legal moves and consistent undo', () => {
    const G = createHiddenEngine(), AI = createHiddenEngine();
    for (let g = 0; g < 6; g++) {
      G.deal();
      const start = G.key(), keys = [start];
      let n = 0;
      for (; n < 200; n++) {
        const legal = G.legalMoves();
        if (!legal.length || G.kingSq(G.side as Side) < 0) break;
        const { move } = AI.search(G.view(keys), 2, 20, 40);
        expect(legal).toContain(move);
        G.make(move); keys.push(G.key());
      }
      expect(n).toBeGreaterThan(5);
      while (n--) G.unmake();
      expect(G.key()).toBe(start);
    }
  }, 120000);
});
