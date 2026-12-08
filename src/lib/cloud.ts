// Login com Google + sincronização (Firestore) dos favoritos e lutas assistidas.
// O Firebase só é carregado quando existe configuração (firebaseConfig.ts) — sem ela, nada muda no site.
import { useSyncExternalStore } from 'react';
import { firebaseConfig } from '../firebaseConfig';
import { getMyState, mergeStates, onMyChange, replaceMyState, type MyState } from './favorites';

export interface CloudUser { uid: string; name: string; email: string; photo: string | null }
export interface CloudState { enabled: boolean; ready: boolean; user: CloudUser | null; sync: 'idle' | 'saving' | 'saved' | 'error'; error: string | null }
let cs: CloudState = { enabled: !!firebaseConfig, ready: !firebaseConfig, user: null, sync: 'idle', error: null };
const subs = new Set<() => void>();
const set = (p: Partial<CloudState>) => { cs = { ...cs, ...p }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useCloud = () => useSyncExternalStore(subscribe, () => cs);

type Fb = { auth: import('firebase/auth').Auth; db: import('firebase/firestore').Firestore; A: typeof import('firebase/auth'); F: typeof import('firebase/firestore') };
let fb: Promise<Fb> | null = null;
const load = () => (fb ??= (async () => {
  const [{ initializeApp }, A, F] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
  const app = initializeApp(firebaseConfig!);
  return { auth: A.getAuth(app), db: F.getFirestore(app), A, F };
})());

let unsubDoc: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastSent = '';
const payload = (s: MyState) => ({ fighters: s.fighters, events: s.events, watched: s.watched });

async function push(uid: string) {
  const { db, F } = await load();
  const s = getMyState();
  const body = JSON.stringify(payload(s));
  if (body === lastSent) { set({ sync: 'saved' }); return; }
  set({ sync: 'saving' });
  try {
    await F.setDoc(F.doc(db, 'users', uid), { ...payload(s), updatedAt: F.serverTimestamp() });
    lastSent = body;
    set({ sync: 'saved', error: null });
  } catch (e) {
    if ((e as { code?: string }).code === 'permission-denied') { await denied(); return; }
    set({ sync: 'error', error: (e as Error).message });
  }
}

/** conta que não é a autorizada pelas regras do Firestore: sai e avisa */
async function denied() {
  const { auth, A } = await load();
  unsubDoc?.(); unsubDoc = null;
  await A.signOut(auth);
  set({ user: null, ready: true, sync: 'idle', error: 'Esta conta não tem acesso. O login é restrito ao dono do site.' });
}

async function attach(u: { uid: string; displayName: string | null; email: string | null; photoURL: string | null }) {
  const { db, F } = await load();
  set({ user: { uid: u.uid, name: u.displayName ?? u.email ?? 'Você', email: u.email ?? '', photo: u.photoURL }, ready: true, sync: 'saving' });
  const ref = F.doc(db, 'users', u.uid);
  try {
    // primeiro acesso neste aparelho: junta o que existe aqui com o que está na nuvem
    const snap = await F.getDoc(ref);
    const remote = snap.exists() ? (snap.data() as Partial<MyState>) : null;
    const merged = mergeStates(getMyState(), { fighters: remote?.fighters ?? [], events: remote?.events ?? [], watched: remote?.watched ?? {} });
    replaceMyState(merged);
    lastSent = '';
    await push(u.uid);
  } catch (e) {
    if ((e as { code?: string }).code === 'permission-denied') { await denied(); return; }
    set({ sync: 'error', error: (e as Error).message });
  }
  unsubDoc?.();
  unsubDoc = F.onSnapshot(ref, (s) => {
    if (s.metadata.hasPendingWrites || !s.exists()) return;
    const d = s.data() as Partial<MyState>;
    const incoming: MyState = { fighters: d.fighters ?? [], events: d.events ?? [], watched: d.watched ?? {} };
    if (JSON.stringify(payload(incoming)) === JSON.stringify(payload(getMyState()))) return;
    lastSent = JSON.stringify(payload(incoming));
    replaceMyState(incoming); // alteração feita em outro aparelho
  });
}

if (firebaseConfig && typeof window !== 'undefined') {
  load().then(({ auth, A }) => {
    A.onAuthStateChanged(auth, (u) => {
      if (u) void attach(u);
      else { unsubDoc?.(); unsubDoc = null; set({ user: null, ready: true, sync: 'idle' }); }
    });
    void A.getRedirectResult(auth).catch((e) => set({ error: (e as Error).message }));
  }).catch((e) => set({ ready: true, error: (e as Error).message }));
  onMyChange(() => {
    if (!cs.user) return;
    if (timer) clearTimeout(timer);
    set({ sync: 'saving' });
    timer = setTimeout(() => void push(cs.user!.uid), 800);
  });
}

export async function signInGoogle() {
  if (!firebaseConfig) return;
  const { auth, A } = await load();
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { await A.signInWithPopup(auth, provider); }
  catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') await A.signInWithRedirect(auth, provider);
    else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') set({ error: (e as Error).message });
  }
}
export async function signOutGoogle() {
  if (!firebaseConfig) return;
  const { auth, A } = await load();
  await A.signOut(auth);
}
