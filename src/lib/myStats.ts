// Estatísticas pessoais: o que o usuário assistiu, cruzado com os dados do site.
import { modelHit, modelFavorite } from './hits';
import { DIVISION_BY_KEY } from '../shared/divisions';
import type { EventFight, EventInfo, FighterSummary, OfficialBoard } from '../shared/types';

export const fightSeconds = (f: EventFight) => {
  const m = /^(\d+):(\d{2})$/.exec(f.endTime ?? '');
  return Math.max(0, (f.endRound - 1) * 300 + (m ? Number(m[1]) * 60 + Number(m[2]) : 0));
};
const isFinish = (f: EventFight) => f.result === 'W' && (f.method === 'KO' || f.method === 'SUB');

export interface Seen { f: EventFight; e: EventInfo; on: string }
export interface CountRow { key: string; label: string; n: number; flag?: string }

export function computeMine(past: EventInfo[], fighters: FighterSummary[], board: OfficialBoard | null, watched: Record<string, string>, favFighters: string[]) {
  const byId = new Map(fighters.map((f) => [f.id, f]));
  const events = past.filter((e) => e.fights.length).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const totalFights = events.reduce((s, e) => s + e.fights.length, 0);
  const seen: Seen[] = [];
  for (const e of events) for (const f of e.fights) if (f.id in watched) seen.push({ f, e, on: watched[f.id] });

  // eventos: completos / parciais / sequência
  const per = events.map((e) => ({ e, n: e.fights.filter((f) => f.id in watched).length }));
  const complete = per.filter((x) => x.n === x.e.fights.length).length;
  const partial = per.filter((x) => x.n > 0 && x.n < x.e.fights.length).length;
  let cur = 0, best = 0, run = 0;
  for (const x of per) { if (x.n > 0) { run++; best = Math.max(best, run); } else run = 0; }
  for (let i = per.length - 1; i >= 0 && per[i].n > 0; i--) cur++;
  let curComplete = 0, bestComplete = 0;
  { let r = 0; for (const x of per) { if (x.n === x.e.fights.length) { r++; bestComplete = Math.max(bestComplete, r); } else r = 0; } for (let i = per.length - 1; i >= 0 && per[i].n === per[i].e.fights.length; i--) curComplete++; }

  const count = (rows: Map<string, CountRow>, key: string, label: string, flag?: string) => { const r = rows.get(key) ?? { key, label, n: 0, flag }; r.n++; rows.set(key, r); };
  const country = new Map<string, CountRow>(), division = new Map<string, CountRow>(), year = new Map<string, CountRow>(), fighterCount = new Map<string, CountRow & { slug: string; id: string }>();
  const method = { KO: 0, SUB: 0, DEC: 0, other: 0 };
  let titles = 0, five = 0, r1 = 0, seconds = 0, hits = 0, hitN = 0, upsets = 0, women = 0;
  const titleDiv = new Map<string, CountRow>();
  let fastest: Seen | null = null;
  for (const s of seen) {
    const { f } = s;
    for (const side of [f.a, f.b]) {
      const info = byId.get(side.id);
      count(country, info?.country || 'Sem país', info?.country || 'Sem país', info?.flag || undefined);
      const r = fighterCount.get(side.id) ?? { key: side.id, id: side.id, slug: side.slug ?? '', label: side.name, n: 0 };
      r.n++; fighterCount.set(side.id, r);
    }
    count(division, f.division, DIVISION_BY_KEY[f.division]?.name ?? f.division);
    count(year, (s.e.date ?? '').slice(0, 4), (s.e.date ?? '').slice(0, 4));
    if (f.method === 'KO') method.KO++; else if (f.method === 'SUB') method.SUB++; else if (f.method === 'DEC') method.DEC++; else method.other++;
    if (f.title) { titles++; count(titleDiv, f.division, DIVISION_BY_KEY[f.division]?.name ?? f.division); }
    if (f.scheduledRounds === 5) five++;
    if (isFinish(f) && f.endRound === 1) r1++;
    if (isFinish(f) && (!fastest || fightSeconds(f) < fightSeconds(fastest.f))) fastest = s;
    if (DIVISION_BY_KEY[f.division]?.women) women++;
    seconds += fightSeconds(f);
    const h = modelHit(f);
    if (h != null) { hitN++; if (h) hits++; const fav = modelFavorite(f); if (!h && fav && fav.p >= 0.65) upsets++; }
  }
  const sorted = (m: Map<string, CountRow>) => [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));

  // ranking oficial com a contagem de lutas assistidas de cada lutador
  const rank = (board?.divisions ?? []).map((d) => ({
    key: d.key, name: d.name, women: d.women,
    entries: d.entries.map((en) => ({ ...en, seen: en.id ? fighterCount.get(en.id)?.n ?? 0 : 0 })),
  }));
  const rankedTotal = rank.reduce((s, d) => s + d.entries.length, 0);
  const rankedSeen = rank.reduce((s, d) => s + d.entries.filter((e) => e.seen > 0).length, 0);
  const champsSeen = rank.reduce((s, d) => s + (d.entries[0]?.seen ? 1 : 0), 0);

  const history = [...seen].sort((a, b) => (b.on.localeCompare(a.on)) || (b.e.date ?? '').localeCompare(a.e.date ?? '')).slice(0, 12);
  const countries = sorted(country);
  return {
    totalFights, seen, seenN: seen.length, pct: totalFights ? seen.length / totalFights : 0,
    eventsTotal: events.length, eventsSeen: per.filter((x) => x.n > 0).length, complete, partial,
    streak: { cur, best, curComplete, bestComplete },
    titles, titleDiv: sorted(titleDiv), five, r1, women, seconds, method,
    finishRate: seen.length ? (method.KO + method.SUB) / seen.length : 0,
    model: { n: hitN, hits, upsets }, fastest,
    countries, countryN: countries.filter((c) => c.key !== 'Sem país').length,
    divisions: sorted(division), years: [...year.values()].sort((a, b) => a.key.localeCompare(b.key)),
    topFighters: [...fighterCount.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, 10),
    fightersN: fighterCount.size, favSeen: favFighters.filter((id) => fighterCount.has(id)).length,
    rank, rankedTotal, rankedSeen, champsSeen, history,
  };
}
export type Mine = ReturnType<typeof computeMine>;

export const fmtDuration = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
};
