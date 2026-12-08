// Favoritos (lutadores e eventos) e lutas assistidas. Ficam neste aparelho (localStorage) e,
// com login Google, também na nuvem (ver cloud.ts).
import { useSyncExternalStore } from 'react';

export interface MyState {
  fighters: string[];
  events: string[];
  /** lutas assistidas: id da luta → data em que foi marcada (AAAA-MM-DD) */
  watched: Record<string, string>;
}
const KEY = 'dadosufc-favoritos';
const EMPTY: MyState = { fighters: [], events: [], watched: {} };
const clean = (p: Partial<MyState> | null | undefined): MyState => ({
  fighters: Array.isArray(p?.fighters) ? p.fighters.filter((x) => typeof x === 'string') : [],
  events: Array.isArray(p?.events) ? p.events.filter((x) => typeof x === 'string') : [],
  watched: p?.watched && typeof p.watched === 'object' ? Object.fromEntries(Object.entries(p.watched).filter(([, v]) => typeof v === 'string')) : {},
});
let state: MyState = EMPTY;
try { const raw = localStorage.getItem(KEY); if (raw) state = clean(JSON.parse(raw)); } catch { /* sem armazenamento */ }
const subs = new Set<() => void>();
const changeSubs = new Set<(s: MyState) => void>();
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignora */ } };
const notify = () => subs.forEach((f) => f());
/** mudança feita pelo usuário: guarda, avisa a tela e a sincronização com a nuvem */
const commit = (next: MyState) => { state = next; persist(); notify(); changeSubs.forEach((f) => f(state)); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
// atualiza se outra aba mudar
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY && e.newValue) { try { state = clean(JSON.parse(e.newValue)); notify(); } catch { /* ignora */ } } });

export type FavKind = 'fighters' | 'events';
export function toggleFav(kind: FavKind, id: string) {
  const has = state[kind].includes(id);
  commit({ ...state, [kind]: has ? state[kind].filter((x) => x !== id) : [...state[kind], id] });
}
const today = () => new Date().toISOString().slice(0, 10);
/** marca (on) ou desmarca várias lutas de uma vez; as já marcadas mantêm a data original */
export function setWatched(ids: string[], on: boolean) {
  const w = { ...state.watched };
  for (const id of ids) { if (on) w[id] ??= today(); else delete w[id]; }
  commit({ ...state, watched: w });
}
export const toggleWatched = (id: string) => setWatched([id], !(id in state.watched));

export const getMyState = () => state;
/** troca o estado inteiro (vindo da nuvem); `echo` = avisa também a sincronização (para gravar o resultado de uma mescla) */
export function replaceMyState(next: Partial<MyState>, echo = false) { if (echo) commit(clean(next)); else { state = clean(next); persist(); notify(); } }
export function mergeStates(a: MyState, b: MyState): MyState {
  const watched = { ...b.watched };
  for (const [k, v] of Object.entries(a.watched)) watched[k] = !watched[k] || v < watched[k] ? v : watched[k];
  return { fighters: [...new Set([...a.fighters, ...b.fighters])], events: [...new Set([...a.events, ...b.events])], watched };
}
export const onMyChange = (f: (s: MyState) => void) => { changeSubs.add(f); return () => { changeSubs.delete(f); }; };

export const useFavorites = () => useSyncExternalStore(subscribe, () => state);
export const useWatched = () => useFavorites().watched;
