import { useEffect } from 'react';
import { useGame } from '../game/useGame';
import { MoveList } from './MoveList';

/** First/previous/next/last buttons, plus the arrow, Home and End keys. */
export function ReplayNav() {
  const g = useGame();
  const N = g.moves.length, i = g.ri;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, number> = { ArrowLeft: g.ri - 1, ArrowRight: g.ri + 1, Home: 0, End: g.moves.length };
      if (!(e.key in map)) return;
      e.preventDefault();
      g.goTo(map[e.key]);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [g]);

  return (
    <div className="nav">
      <button type="button" className="btn" aria-label="Về đầu ván" disabled={i === 0} onClick={() => g.goTo(0)}>⏮</button>
      <button type="button" className="btn" aria-label="Nước trước" disabled={i === 0} onClick={() => g.goTo(i - 1)}>◀</button>
      <button type="button" className="btn" aria-label="Nước sau" disabled={i >= N} onClick={() => g.goTo(i + 1)}>▶</button>
      <button type="button" className="btn" aria-label="Cuối ván" disabled={i >= N} onClick={() => g.goTo(N)}>⏭</button>
    </div>
  );
}

/** Steps through a finished cờ úp game; there is no scoring in this mode. */
export function ReplayPanel() {
  const g = useGame();
  return (
    <>
      <div className="result">
        <b>{g.resultTitle}</b>
        <span>{g.result?.reason} · nước {g.ri}/{g.moves.length}</span>
      </div>
      <ReplayNav />
      <MoveList clickable />
      <button type="button" className="btn primary" onClick={() => g.newGame()}>Ván mới</button>
    </>
  );
}
