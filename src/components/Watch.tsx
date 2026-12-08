import { setWatched, toggleWatched, useWatched } from '../lib/favorites';
import type { EventFight } from '../shared/types';

const Eye = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12Z" /><circle cx="12" cy="12" r="3.2" /></svg>;

/** "Assisti esta luta" */
export function WatchFight({ id, label }: { id: string; label: string }) {
  const on = id in useWatched();
  return (
    <button type="button" className={`watch-btn ${on ? 'on' : ''}`} aria-pressed={on} title={on ? 'Desmarcar como assistida' : 'Marcar como assistida'} aria-label={`${on ? 'Desmarcar' : 'Marcar'} como assistida: ${label}`}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleWatched(id); }}>
      <Eye />{on ? 'Assisti' : 'Marcar como vista'}
    </button>
  );
}

/** "Assisti o card inteiro": marca/desmarca todas as lutas do evento */
export function WatchCard({ fights }: { fights: EventFight[] }) {
  const w = useWatched();
  const n = fights.filter((f) => f.id in w).length;
  const all = fights.length > 0 && n === fights.length;
  return (
    <button type="button" className={`watch-btn card ${all ? 'on' : n ? 'part' : ''}`} aria-pressed={all}
      onClick={() => setWatched(fights.map((f) => f.id), !all)}>
      <Eye />{all ? 'Card completo assistido' : n ? `${n} de ${fights.length} assistidas · marcar todas` : 'Assisti o card completo'}
    </button>
  );
}
