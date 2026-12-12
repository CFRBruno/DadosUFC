// Pipeline de dados do DadosUFC.
//   npm run data            → baixa as fontes e gera public/data/
//   npm run data:offline    → usa os arquivos já baixados em data/raw/

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DIVISION_BY_KEY, divisionLbs, MAIN_DIVISIONS, parseWeightClass, type DivisionKey } from '../../src/shared/divisions';
import { atDate, CONF_HIGH, CONF_LOW, confidence, predictStats, withMarket } from '../../src/shared/model2';
import type {
  RankingRow, TitleFight,
  EventInfo, FightEntry, FighterDetail, FighterSummary, FightPred, MethodBreakdown, EloPeakRow, InfographicsData, Meta, OfficialBoard, StatRank, UpcomingForecast, UpsetFight, TitleReign, UpcomingBout,
} from '../../src/shared/types';
import { S } from '../../src/shared/types';
import { emptyState } from '../../src/shared/model';
import type { ModelParams } from '../../src/shared/types';
import { computePriors, priorsFor, processChronologically } from './build';
import { buildFeatures, currentSnapshot, type Pre } from './features';
import { loadOdds, marketLookup, updateOdds } from './odds';
import { loadStatus, updateStatus } from './status';
import { loadSegments } from './segments';
import { computeProspects } from './prospects';
import { buildReview } from './review';
import { trainModel2, type MethodInfo } from './train';
import { fetchMirror, fetchUpcoming, rawExists, RAW_DIR, type ScrapedEvent } from './fetch';
import { classifyStyle, computeForm, computePercentiles, computeRates, makePercentiler, styleShift, recentStreak, strengthsWeaknesses } from './insights';
import { loadDataset, type RawFight } from './load';
import { fetchWikiPhotos, photoMatcher } from './photos';
import { buildTitleHistory } from './titleHistory';
import { checkHeadshots, countryPt, espnHeadshot, espnPage, espnUpcoming, fetchEspn, fetchEspnRecords, localPhotos, matchEspnIds } from './espn';
import { fetchOfficialRankings } from './rankings';
import { loadScorecards, scorecardLookup, updateScorecards } from './scorecards';
import { buildStory } from '../../src/lib/titleStory';

/** Lutadores que lutaram no UFC a partir desta data entram no site. */
const SCOPE_FROM = '2016-01-01';
/** Quem lutou a partir daqui é "ativo" (filtro da lista e fotos guardadas para a imagem de compartilhamento). */
const ACTIVE_FROM = '2026-01-01';
const OUT = path.resolve('public/data');
const offline = process.argv.includes('--offline');
const today = new Date().toISOString().slice(0, 10);

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const slugify = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const years = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (365.25 * 864e5);
const cm = (inches: number | null) => (inches ? Math.round(inches * 2.54) : null);

async function main() {
  console.log('▶ DadosUFC — pipeline de dados');

  // 1. Fontes ---------------------------------------------------------------
  if (!offline || !(await rawExists('ufc_fight_results.csv'))) {
    console.log('• Baixando lutas concluídas (espelho do UFCStats)…');
    await fetchMirror();
  }
  let upcoming: ScrapedEvent[] = [];
  let upcomingSource = 'nenhuma';
  if (!offline) {
    try {
      console.log('• Buscando próximos eventos no UFCStats…');
      upcoming = await fetchUpcoming();
      await writeFile(path.join(RAW_DIR, 'upcoming.json'), JSON.stringify(upcoming, null, 1));
      upcomingSource = 'UFCStats';
    } catch (e) {
      console.warn(`  ! Não foi possível acessar o UFCStats (${(e as Error).message}).`);
    }
  }
  if (!upcoming.length && (await rawExists('upcoming.json'))) {
    upcoming = JSON.parse(await readFile(path.join(RAW_DIR, 'upcoming.json'), 'utf8'));
    upcomingSource = 'UFCStats (cache)';
  }
  console.log('• Buscando calendário, fotos e países na ESPN…');
  const espn = await fetchEspn(offline, Number(SCOPE_FROM.slice(0, 4)));
  // linhas de mercado: insumo interno do modelo (o site não mostra odds)
  const statusArchive = await loadStatus();
  await updateStatus(statusArchive, offline);
  const segmentOf = await loadSegments(espn, offline);
  const oddsArchive = await loadOdds();
  await updateOdds(oddsArchive, espn, offline);
  const marketOf = marketLookup(oddsArchive);
  const officialRankings = await fetchOfficialRankings(offline);
  if (!upcoming.length) {
    upcoming = espnUpcoming(espn, today);
    if (upcoming.length) upcomingSource = 'ESPN';
  }
  const pairKey = (a: string, b: string) => [norm(a), norm(b)].sort().join('|');
  const knownPairs = new Set(upcoming.flatMap((u) => u.bouts.map((b) => pairKey(b.a.name, b.b.name))));
  try {
    const manual: ScrapedEvent[] = JSON.parse(await readFile('data/manual/upcoming.json', 'utf8')).events ?? [];
    for (const ev of manual) {
      const dup = upcoming.some((u) => norm(u.name) === norm(ev.name)) || ev.bouts.some((b) => knownPairs.has(pairKey(b.a.name, b.b.name)));
      if (!dup) {
        upcoming.push(ev);
        upcomingSource = upcomingSource === 'nenhuma' ? 'manual' : upcomingSource + ' + manual';
      }
    }
  } catch {
    /* sem arquivo manual */
  }

  // 2. Leitura e processamento ---------------------------------------------------
  console.log('• Lendo CSVs…');
  console.log('• Buscando fotos (Wikidata / Wikimedia Commons)…');
  const photoOf = photoMatcher(await fetchWikiPhotos(offline));
  const { bios, fights, events } = await loadDataset();
  console.log(`  ${fights.length} lutas, ${bios.size} lutadores, ${events.size} eventos`);
  const { priors, fiveRoundDecFactor } = computePriors(fights);
  console.log('• Calculando Elo e estados pré-luta…');
  const scArchive = await loadScorecards();
  await updateScorecards(scArchive, fights, offline);
  const scoresOf = scorecardLookup(scArchive);
  const proc = processChronologically(fights, bios, priors, fiveRoundDecFactor);
  // 3. Escopo ------------------------------------------------------------------------
  const fightsBy = new Map<string, RawFight[]>();
  for (const f of fights) {
    for (const s of f.fighters) {
      if (!fightsBy.has(s.id)) fightsBy.set(s.id, []);
      fightsBy.get(s.id)!.push(f);
    }
  }
  const lastDivision = (id: string): DivisionKey => {
    const fs = fightsBy.get(id) ?? [];
    for (let i = fs.length - 1; i >= 0; i--) if (fs[i].division !== 'CW' && fs[i].division !== 'OPEN') return fs[i].division;
    return fs.length ? fs[fs.length - 1].division : 'OPEN';
  };

  // nome → id (prefere quem lutou mais recentemente)
  const idByName = new Map<string, string>();
  for (const f of fights) for (const s of f.fighters) idByName.set(norm(s.name), s.id);
  for (const b of bios.values()) if (!idByName.has(norm(b.name))) idByName.set(norm(b.name), b.id);

  // ESPN ↔ nossos ids (lutadores ativos desde 2024)
  const fightsByDate = new Map<string, [string, string][]>();
  for (const f of fights) {
    if (!fightsByDate.has(f.date)) fightsByDate.set(f.date, []);
    fightsByDate.get(f.date)!.push([f.fighters[0].id, f.fighters[1].id]);
  }
  const active = [...fightsBy.entries()].filter(([, fs]) => fs[fs.length - 1].date >= SCOPE_FROM).map(([id]) => ({ id, name: bios.get(id)?.name ?? id }));
  const espnOf = matchEspnIds(espn, active, (d) => fightsByDate.get(d) ?? []);
  const ourOfEspn = new Map([...espnOf.entries()].map(([k, v]) => [v, k]));

  // cartel fora do UFC: cartel geral da ESPN menos o que o UFC explica (todas as lutas da base)
  const ufcTot = new Map<string, { w: number; l: number; ko: number; sub: number; kl: number; sl: number }>();
  const ufcTitleWins = new Map<string, number>();
  for (const f of fights) {
    if (f.winner == null || f.outcome !== 'W') continue;
    const win = f.fighters[f.winner], lose = f.fighters[1 - f.winner];
    const tw = ufcTot.get(win.id) ?? { w: 0, l: 0, ko: 0, sub: 0, kl: 0, sl: 0 }, tl = ufcTot.get(lose.id) ?? { w: 0, l: 0, ko: 0, sub: 0, kl: 0, sl: 0 };
    tw.w++; tl.l++;
    if (f.method === 'KO') { tw.ko++; tl.kl++; } else if (f.method === 'SUB') { tw.sub++; tl.sl++; }
    ufcTot.set(win.id, tw); ufcTot.set(lose.id, tl);
    if (f.title) ufcTitleWins.set(win.id, (ufcTitleWins.get(win.id) ?? 0) + 1);
  }
  const lastFightOfEspn = new Map<string, string>();
  for (const [oid, eid] of espnOf) { const fs = fightsBy.get(oid); if (fs?.length) lastFightOfEspn.set(eid, fs[fs.length - 1].date); }
  let proRecs = await fetchEspnRecords([...espnOf.values()], lastFightOfEspn, offline);
  /** vitórias em disputa de cinturão fora do UFC (total da ESPN menos as do UFC); null se a ESPN não informou */
  const ufcStatusOf = (id: string) => {
    const nm = bios.get(id)?.name;
    if (!nm) return null;
    const hit = Object.values(statusArchive).filter((e) => idByName.get(norm(e.n)) === id).sort((a, b) => b.d.localeCompare(a.d))[0];
    // quem voltou a lutar depois da data não tem mais o aviso
    const last = lastFightOfEspn.get(espnOf.get(id) ?? '') ?? fightsBy.get(id)?.at(-1)?.date ?? '';
    return hit && hit.d >= last ? { kind: hit.kind, date: hit.d, reason: hit.reason } : null;
  };
  const titlesOutside = (id: string): number | null => {
    const eid = espnOf.get(id);
    const r = eid ? proRecs.get(eid) : undefined;
    return r && r.tw != null ? Math.max(0, r.tw - (ufcTitleWins.get(id) ?? 0)) : null;
  };
  const preOf = (id: string): Pre | null => {
    const eid = espnOf.get(id);
    const r = eid ? proRecs.get(eid) : undefined;
    if (!r) return null;
    const u = ufcTot.get(id) ?? { w: 0, l: 0, ko: 0, sub: 0, kl: 0, sl: 0 };
    const w = Math.max(0, r.w - u.w), l = Math.max(0, r.l - u.l);
    return { n: w + l + r.d, w, l, d: r.d, ko: Math.max(0, r.ko - u.ko), sub: Math.max(0, r.sub - u.sub), kl: Math.max(0, r.kl - u.kl), sl: Math.max(0, r.sl - u.sl) };
  };

  console.log('• Gerando variáveis pré-luta e treinando o modelo…');
  const feat = buildFeatures(fights, bios, priors, '2003-01-01', preOf);
  const methodInfo = new Map<string, MethodInfo>(proc.samples.map((x) => [x.id, x]));
  const trained = trainModel2(feat.samples, feat.samples.map((x) => marketOf(x.date, x.an, x.bn)), methodInfo);
  const model: ModelParams = { version: 2, v2: trained.v2, priors, fiveRoundDecFactor, metrics: trained.metrics };
  // diagnóstico: acerto por nível de confiança (previsões feitas só com o passado)
  {
    const q: { score: number; ok: boolean }[] = [];
    for (const smp of feat.samples) {
      const po = trained.pOos.get(smp.id);
      if (!po || smp.y === 0.5) continue;
      const mk = marketOf(smp.date, smp.an, smp.bn);
      const zs = trained.zOos.get(smp.id);
      const c = confidence(smp.fa, smp.fb, { market: po.mk ? mk : null, pStats: zs == null ? undefined : 1 / (1 + Math.exp(-zs)), p: po.p });
      q.push({ score: c.score, ok: (po.p >= 0.5) === (smp.y === 1) });
    }
    const lv = (x: number) => (x >= CONF_HIGH ? 'alta' : x < CONF_LOW ? 'baixa' : 'neutra');
    const rows = ['alta', 'neutra', 'baixa'].map((k) => { const g = q.filter((x) => lv(x.score) === k); return `${k} ${g.length} lutas (${((g.length / q.length) * 100).toFixed(0)}%) → ${(g.filter((x) => x.ok).length / Math.max(1, g.length) * 100).toFixed(1)}%`; });
    const sorted = [...q].map((x) => x.score).sort((x, y) => x - y);
    model.metrics.byConfidence = (['alta', 'neutra', 'baixa'] as const).map((k) => { const g = q.filter((x) => lv(x.score) === k); return { level: k, n: g.length, accuracy: g.filter((x) => x.ok).length / Math.max(1, g.length) }; });
    console.log(`  Confiança (acerto por nível): ${rows.join(' · ')} | quantis 10/25/50/75/90: ${[0.1, 0.25, 0.5, 0.75, 0.9].map((t) => sorted[Math.floor(t * sorted.length)].toFixed(2)).join(' ')}`);
  }
  const m = model.metrics;
  const pc = (x: number) => (x * 100).toFixed(1) + '%';
  console.log(
    `  Avaliação ano a ano — só estatísticas desde ${m.stats.from.slice(0, 4)} (${m.stats.n} lutas): ${pc(m.stats.accuracy)}, log-loss ${m.stats.logLoss.toFixed(4)}\n` +
      `  ${m.usesMarket ? 'Com mercado' : 'Principal'} desde ${m.testFrom.slice(0, 4)} (${m.testN} lutas): ${pc(m.accuracy)}, log-loss ${m.logLoss.toFixed(4)}` +
      ` · só estatísticas nas mesmas lutas ${pc(m.statsSame.accuracy)}` + (m.marketOnly ? ` · mercado sozinho ${pc(m.marketOnly.accuracy)} (${m.marketOnly.logLoss.toFixed(4)})` : '') + '\n' +
      `  Desde ${m.recent.from.slice(0, 4)} (${m.recent.n} lutas): ${pc(m.recent.accuracy)} (só estatísticas ${pc(m.recent.statsAccuracy)}) · só Elo ${pc(m.eloOnlyAccuracy)} · ` +
      `método ${pc(m.methodAccuracy)} · exato ${pc(m.exactAccuracy)} · pesos mercado/estatísticas ${model.v2.market ? model.v2.market.a.toFixed(3) + ' / ' + model.v2.market.b.toFixed(3) : '—'}`,
  );

  // correções manuais de nacionalidade (a ESPN erra alguns cadastros)
  const countryFix: Record<string, { country: string; flag: string }> = {};
  try {
    const raw = JSON.parse(await readFile('data/manual/countries.json', 'utf8')) as Record<string, { country: string; flag: string }>;
    for (const [k, v] of Object.entries(raw)) if (!k.startsWith('_')) countryFix[norm(k)] = v;
  } catch { /* sem arquivo */ }
  const scope = new Set<string>();
  for (const f of fights) if (f.date >= SCOPE_FROM) f.fighters.forEach((s) => scope.add(s.id));

  // próximos eventos
  const upcomingEvents: EventInfo[] = [];
  // horários previstos de cada trecho do card (ESPN guarda um horário por luta)
  const timesOf = (evId: string): EventInfo['times'] => {
    const e = espn.events.find((x) => 'espn-' + x.id === evId);
    const rows = (e?.competitions ?? []).filter((c) => c.competitors.length === 2 && c.date).map((c) => ({ t: new Date(c.date).toISOString(), seg: segmentOf(c.date.slice(0, 10), c.competitors[0].athlete.displayName, c.competitors[1].athlete.displayName) }));
    if (!rows.length) return undefined;
    const first = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).map((r) => r.t).sort()[0];
    const start = rows.map((r) => r.t).sort()[0];
    const main = first((r) => r.seg === 'main'), prelims = first((r) => r.seg === 'prelims');
    return { start, ...(prelims ? { prelims } : {}), ...(main ? { main } : {}) };
  };
  const nextBout = new Map<string, UpcomingBout>();
  const resolveUp = (p: { name: string; ufcstatsId: string | null; espnId?: string }) => {
    if (p.ufcstatsId && (fightsBy.has(p.ufcstatsId) || bios.has(p.ufcstatsId))) return p.ufcstatsId;
    if (p.espnId && ourOfEspn.has(p.espnId)) return ourOfEspn.get(p.espnId)!;
    return idByName.get(norm(p.name)) ?? (p.ufcstatsId || 'x' + norm(p.name));
  };
  const debutants = new Map<string, string>();
  for (const ev of upcoming.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'))) {
    // evento já realizado só fica aqui enquanto o UFCStats não publicou as lutas (até 10 dias)
    if (ev.date && ev.date < today && (fightsByDate.has(ev.date) || Date.parse(today) - Date.parse(ev.date) > 10 * 864e5)) continue;
    const bouts: UpcomingBout[] = [];
    for (const [order, bt] of ev.bouts.entries()) {
      const wc = parseWeightClass(bt.weightClass || '');
      const ia = resolveUp(bt.a);
      const ib = resolveUp(bt.b);
      if (bt.a.espnId && !espnOf.has(ia)) espnOf.set(ia, bt.a.espnId);
      if (bt.b.espnId && !espnOf.has(ib)) espnOf.set(ib, bt.b.espnId);
      for (const [id, nm] of [[ia, bt.a.name], [ib, bt.b.name]]) {
        scope.add(id);
        if (!fightsBy.has(id)) debutants.set(id, nm);
      }
      const bout: UpcomingBout = {
        eventId: ev.id, event: ev.name, date: ev.date, division: wc.division, title: wc.title,
        rounds: bt.rounds ?? (order === 0 || wc.title ? 5 : 3), order,
        a: { id: ia, name: bt.a.name, slug: null },
        b: { id: ib, name: bt.b.name, slug: null },
      };
      const mk = marketOf(ev.date, bt.a.name, bt.b.name);
      if (mk != null) bout.mk = mk;
      const sg = segmentOf(ev.date, bt.a.name, bt.b.name);
      if (sg) bout.seg = sg;
      bouts.push(bout);
      if (!nextBout.has(ia)) nextBout.set(ia, bout);
      if (!nextBout.has(ib)) nextBout.set(ib, bout);
    }
    upcomingEvents.push({ id: ev.id, name: ev.name, date: ev.date, location: ev.location, upcoming: true, fights: [], bouts, source: (ev as { source?: string }).source, ...(timesOf(ev.id) ? { times: timesOf(ev.id) } : {}), ...(ev.date && ev.date < today ? { concluded: true } : {}) });
  }

  // estreantes (próximos eventos): cartel deles também
  proRecs = await fetchEspnRecords([...espnOf.values()], lastFightOfEspn, offline);
  await writeFile(path.join(RAW_DIR, 'espn-ids.json'), JSON.stringify(Object.fromEntries(espnOf)));
  // slugs
  const slugOf = new Map<string, string>();
  const used = new Map<string, number>();
  const nameOf = (id: string) => bios.get(id)?.name || debutants.get(id) || id;
  for (const id of [...scope].sort()) {
    const base = slugify(nameOf(id)) || id;
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    slugOf.set(id, n === 0 ? base : `${base}-${n + 1}`);
  }
  const ref = (id: string, name: string) => ({ id, name, slug: slugOf.get(id) ?? null });
  for (const ev of upcomingEvents) {
    for (const b of ev.bouts) {
      b.a.slug = slugOf.get(b.a.id!) ?? null;
      b.b.slug = slugOf.get(b.b.id!) ?? null;
    }
  }

  // 4. Detalhes por lutador ------------------------------------------------------------
  console.log(`• Montando ${scope.size} perfis…`);
  const details: FighterDetail[] = [];
  const blankMB = (): MethodBreakdown => ({
    KO: { n: 0, byRound: [0, 0, 0, 0, 0] }, SUB: { n: 0, byRound: [0, 0, 0, 0, 0] },
    DEC: { n: 0, byRound: [0, 0, 0, 0, 0] }, OTHER: { n: 0, byRound: [0, 0, 0, 0, 0] },
  });

  const withHeadshot = await checkHeadshots([...scope].map((id) => espnOf.get(id)).filter((x): x is string => !!x), offline);
  for (const id of scope) {
    const bio = bios.get(id);
    const st = proc.states.get(id) ?? emptyState();
    if (!proc.states.has(id) && bio) {
      st.dob = bio.dob; st.reach = bio.reachIn; st.height = bio.heightIn;
    }
    const raw = fightsBy.get(id) ?? [];
    const entries: FightEntry[] = [];
    const wins = blankMB();
    const losses = blankMB();
    const target = { head: 0, body: 0, leg: 0 };
    const targetAbs = { head: 0, body: 0, leg: 0 };
    const position = { dist: 0, clinch: 0, ground: 0 };
    for (const f of raw) {
      const i = f.fighters[0].id === id ? 0 : 1;
      const o = 1 - i;
      const snap = proc.snapshots.get(f.id)!;
      const result = f.outcome === 'NC' ? 'NC' : f.outcome === 'D' ? 'D' : f.winner === i ? 'W' : 'L';
      if (result === 'W' || result === 'L') {
        const mb = result === 'W' ? wins : losses;
        const key = f.method === 'KO' || f.method === 'SUB' || f.method === 'DEC' ? f.method : 'OTHER';
        mb[key].n++;
        mb[key].byRound[Math.min(4, f.endRound - 1)]++;
      }
      if (f.stats) {
        const me = f.stats[i];
        const op = f.stats[o];
        target.head += me[S.headL]; target.body += me[S.bodyL]; target.leg += me[S.legL];
        targetAbs.head += op[S.headL]; targetAbs.body += op[S.bodyL]; targetAbs.leg += op[S.legL];
        position.dist += me[S.distL]; position.clinch += me[S.clinchL]; position.ground += me[S.groundL];
      }
      const opp = f.fighters[o];
      entries.push({
        id: f.id, date: f.date, event: f.event, eventId: f.eventId, location: f.location,
        division: f.division, title: f.title, interim: f.interim, scheduledRounds: f.scheduledRounds,
        opponent: ref(opp.id, opp.name),
        result, method: f.method, decision: f.decision, detail: f.detail,
        endRound: f.endRound, endTime: f.endTime, durationSec: f.durationSec, referee: f.referee,
        recordBefore: snap.recordBefore[i], oppRecordBefore: snap.recordBefore[o],
        eloBefore: Math.round(snap.eloBefore[i]), eloAfter: Math.round(snap.eloAfter[i]), oppEloBefore: Math.round(snap.eloBefore[o]),
        stats: f.stats ? { me: f.stats[i], opp: f.stats[o], rounds: f.rounds.map((r) => [r[i], r[o]]) } : null,
        ...(() => {
          const sc = f.method === 'DEC' ? scoresOf(f.date, f.fighters[0].name, f.fighters[1].name) : null;
          return sc ? { judges: sc.map((j) => ({ name: j.name, me: i === 0 ? j.a : j.b, opp: i === 0 ? j.b : j.a })) } : {};
        })(),
        ...(() => {
          const po = trained.pOos.get(f.id), mi = methodInfo.get(f.id);
          if (!po || !mi) return {};
          const r4 = (m: { KO: number; SUB: number; DEC: number }) => ({ KO: Math.round(m.KO * 1e4) / 1e4, SUB: Math.round(m.SUB * 1e4) / 1e4, DEC: Math.round(m.DEC * 1e4) / 1e4 });
          const pred: FightPred = { p: Math.round((i === 0 ? po.p : 1 - po.p) * 1e4) / 1e4, mk: po.mk, mine: r4(i === 0 ? mi.sharesA : mi.sharesB), opp: r4(i === 0 ? mi.sharesB : mi.sharesA) };
          return { pred };
        })(),
      });
    }
    entries.reverse(); // mais recente primeiro
    const division = raw.length ? lastDivision(id) : nextBout.get(id)?.division ?? 'OPEN';
    const rates = computeRates(st, entries);
    const age = bio?.dob ? Math.floor(years(bio.dob, today)) : null;
    const streakN = recentStreak(entries);
    const lastRes = entries.find((e) => e.result !== 'NC')?.result;
    const hist = proc.eloHistory.get(id) ?? [];
    details.push({
      id,
      slug: slugOf.get(id)!,
      name: nameOf(id),
      nickname: bio?.nickname ?? '',
      division,
      women: DIVISION_BY_KEY[division]?.women ?? false,
      record: {
        w: st.wins, l: st.losses, d: st.draws,
        nc: entries.filter((e) => e.result === 'NC').length,
      },
      elo: Math.round(st.elo),
      lastFight: entries[0]?.date ?? null,
      age,
      style: '',
      streak: lastRes && streakN ? `${lastRes === 'W' ? 'V' : lastRes === 'L' ? 'D' : 'E'}${streakN}` : '',
      upcoming: nextBout.has(id),
      active: nextBout.has(id) || (entries[0]?.date ?? '') >= ACTIVE_FROM,
      ufcStatus: ufcStatusOf(id),
      prospect: null,
      titlesOutside: titlesOutside(id),
      styleShift: null,
      ...(() => {
        const eid = espnOf.get(id);
        const ath = eid ? espn.athletes.get(eid) : undefined;
        const geo = { country: ath?.country ? countryPt(ath.country) : '', flag: ath?.flag ?? '' };
        const fix = countryFix[norm(nameOf(id))];
        if (fix) { geo.country = fix.country; geo.flag = `https://a.espncdn.com/combiner/i?img=/i/teamlogos/countries/500/${fix.flag}.png&w=40&h=40`; }
        if (eid && withHeadshot.has(eid)) return { ...geo, photo: espnHeadshot(eid), photoPage: espnPage(eid) };
        const ph = photoOf(nameOf(id), bio?.dob ?? null);
        return { ...geo, photo: ph?.url ?? null, photoPage: ph?.page ?? null };
      })(),
      divisions: [...new Set(entries.map((e) => e.division))],
      heightCm: cm(bio?.heightIn ?? null),
      reachCm: cm(bio?.reachIn ?? null),
      stance: bio?.stance ?? '',
      dob: bio?.dob ?? null,
      firstFight: entries.length ? entries[entries.length - 1].date : null,
      eloPeak: hist.length ? Math.max(...hist.map((h) => h[1])) : 1500,
      eloHistory: hist,
      rates,
      percentiles: {},
      statRanks: {},
      titleReigns: [],
      form: computeForm(entries),
      official: null,
      champ: null,
      eloRank: null,
      totals: st,
      wins, losses, target, targetAbs, position,
      styleTags: [], styleText: '', styleWhy: {},
      strengths: [], weaknesses: [],
      fiveRoundFights: entries.filter((e) => e.scheduledRounds === 5).length,
      titleFights: entries.filter((e) => e.title).length,
      fights: entries,
      next: nextBout.get(id) ?? null,
      fv: currentSnapshot(feat.states, id, bio, priorsFor(priors, division), preOf(id)),
      preUfc: (() => { const q = preOf(id); return q ? { w: q.w, l: q.l, d: q.d, ko: q.ko, sub: q.sub, dec: Math.max(0, q.w - q.ko - q.sub) } : null; })(),
    });
  }

  // percentis, estilo, pontos fortes/fracos, ranking Elo
  const ranksOut = new Map<string, Partial<Record<keyof FighterDetail['rates'], StatRank>>>();
  const shiftPct = makePercentiler(details.map((d) => ({ group: d.division, women: d.women, rates: d.rates, st: d.totals })));
  const pcts = computePercentiles(details.map((d) => ({ id: d.id, group: d.division, women: d.women, rates: d.rates, st: d.totals })), ranksOut);
  for (const d of details) {
    d.percentiles = pcts.get(d.id) ?? {};
    d.statRanks = ranksOut.get(d.id) ?? {};
    const s = classifyStyle(d.totals, d.rates, d.percentiles, d.target, d.position);
    d.style = s.style;
    d.styleShift = styleShift([...d.fights].reverse(), d.division, d.women, shiftPct);
    d.styleTags = s.tags;
    d.styleText = s.text;
    d.styleWhy = s.why;
    const sw = strengthsWeaknesses(d.totals, d.rates, d.percentiles, d.fights, DIVISION_BY_KEY[d.division]?.name ?? 'UFC', today, d.age);
    d.strengths = sw.strengths;
    d.weaknesses = sw.weaknesses;
  }
  const prospects = computeProspects(details, today);
  for (const d of details) d.prospect = prospects.get(d.id) ?? null;
  console.log(`  Prospectos: ${prospects.size} · top 12: ${details.filter((d) => d.prospect).sort((a, b) => a.prospect!.rank - b.prospect!.rank).slice(0, 12).map((d) => `${d.name} (${d.prospect!.score})`).join(', ')}`);
  const byDiv = new Map<string, FighterDetail[]>();
  for (const d of details) {
    if (!d.fights.length) continue;
    if (!byDiv.has(d.division)) byDiv.set(d.division, []);
    byDiv.get(d.division)!.push(d);
  }
  for (const list of byDiv.values()) {
    list.sort((a, b) => b.elo - a.elo);
    list.forEach((d, i) => (d.eloRank = { division: i + 1, of: list.length }));
  }

  // 5. Eventos concluídos (desde SCOPE_FROM) -------------------------------------------------
  const pastEvents = new Map<string, EventInfo>();
  for (const f of fights) {
    if (f.date < SCOPE_FROM) continue;
    if (!pastEvents.has(f.eventId)) {
      const ev = events.get(f.eventId)!;
      pastEvents.set(f.eventId, { id: ev.id, name: ev.name, date: ev.date, location: ev.location, upcoming: false, fights: [], bouts: [] });
    }
    pastEvents.get(f.eventId)!.fights.push({
      id: f.id,
      a: ref(f.fighters[0].id, f.fighters[0].name),
      b: ref(f.fighters[1].id, f.fighters[1].name),
      winner: f.winner,
      result: f.outcome,
      method: f.method,
      decision: f.decision,
      detail: f.detail,
      endRound: f.endRound,
      endTime: f.endTime,
      division: f.division,
      title: f.title,
      scheduledRounds: f.scheduledRounds,
      ...(() => { const sg = segmentOf(f.date, f.fighters[0].name, f.fighters[1].name); return sg ? { seg: sg } : {}; })(),
      ...(() => {
        const po = trained.pOos.get(f.id), mi = methodInfo.get(f.id);
        if (!po || !mi) return {};
        const r4 = (m: { KO: number; SUB: number; DEC: number }) => ({ KO: Math.round(m.KO * 1e4) / 1e4, SUB: Math.round(m.SUB * 1e4) / 1e4, DEC: Math.round(m.DEC * 1e4) / 1e4 });
        return { pred: { pA: Math.round(po.p * 1e4) / 1e4, mk: po.mk, shA: r4(mi.sharesA), shB: r4(mi.sharesB) } };
      })(),
    });
  }
  // o CSV traz o card do evento principal para baixo; invertemos p/ main event no topo
  const past = [...pastEvents.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));

  // 6. Escrita -----------------------------------------------------------------------------------
  console.log('• Gravando JSON…');
  await rm(OUT, { recursive: true, force: true });
  await mkdir(path.join(OUT, 'fighters'), { recursive: true });
  const idOfPhoto = (u: string | null) => (u ? /full\/(\d+)\.png/.exec(u)?.[1] : undefined);
  const localSet = await localPhotos(details.filter((d) => d.lastFight && d.lastFight >= '2024-01-01').map((d) => idOfPhoto(d.photo)).filter((x): x is string => !!x), path.join(OUT, 'photos'), offline);
  for (const d of details) { const pid = idOfPhoto(d.photo); if (pid && localSet.has(pid)) d.photoLocal = `photos/${pid}.png`; }
  await writeFile(path.join(OUT, 'model.json'), JSON.stringify(model));
  await writeFile(path.join(OUT, 'events.json'), JSON.stringify({ upcoming: upcomingEvents, past }));
  // versão enxuta (próximos + 2026) para a tela inicial e o comparador, que não precisam de 10 anos de eventos
  await writeFile(path.join(OUT, 'events-recent.json'), JSON.stringify({ upcoming: upcomingEvents, past: past.filter((e) => (e.date ?? '') >= ACTIVE_FROM) }));

  // disputas de cinturão + finais de torneio (histórico completo)
  const titles: TitleFight[] = fights
    .filter((f) => f.title || f.tournament)
    .map((f) => ({
      id: f.id, date: f.date, event: f.event, eventId: f.eventId, division: f.division,
      interim: f.interim, tournament: f.tournament,
      label: f.tournament ? f.weightClassRaw.replace(/\s*tournament\s*title\s*bout/i, '').replace(/^the ultimate fighter|^ultimate fighter/i, 'TUF').replace(/^tuf nations/i, 'TUF Nations')
        .replace(/\s*(women's\s+)?(light heavyweight|heavyweight|middleweight|welterweight|lightweight|featherweight|bantamweight|flyweight|strawweight)\s*$/i, '').trim() : '',
      a: ref(f.fighters[0].id, f.fighters[0].name),
      b: ref(f.fighters[1].id, f.fighters[1].name),
      winner: f.winner, result: f.outcome, method: f.method, decision: f.decision, detail: f.detail,
      endRound: f.endRound, endTime: f.endTime, scheduledRounds: f.scheduledRounds,
      statsSlug: f.stats ? (slugOf.get(f.fighters[0].id) ?? slugOf.get(f.fighters[1].id) ?? null) : null,
    }))
    .reverse();
  await writeFile(path.join(OUT, 'titles.json'), JSON.stringify(titles));

  // linha do tempo dos cinturões
  console.log('• Montando a linha do tempo dos cinturões…');
  const big = (u: string) => u.replace('w=240&h=174', 'w=700&h=508');
  const th = await buildTitleHistory({
    fights,
    slugOf: (id) => slugOf.get(id) ?? null,
    photoById: new Map(details.filter((d) => d.photo).map((d) => [d.id, big(d.photo!)])),
    wikiPhoto: (n) => photoOf(n, null)?.url ?? null,
    offline,
  });
  await writeFile(path.join(OUT, 'title-history.json'), JSON.stringify(th.history));
  console.log(`  ${Object.values(th.history.divisions).reduce((n, d) => n + d.chapters.length, 0)} lutas de cinturão · ${Object.keys(th.history.photos).length} fotos · sem foto: ${th.missingPhotos.length}`);
  await writeFile(path.join('data', 'raw', 'sem-foto-cinturoes.txt'), th.missingPhotos.join('\n'));

  // ranking oficial (Meta UFC Rankings) + passagens por cinturões (dependem do histórico de títulos)
  const detailById = new Map(details.map((d) => [d.id, d]));
  const unmatched: string[] = [];
  for (const e of officialRankings.entries) {
    const d = detailById.get(idByName.get(norm(e.name)) ?? '');
    if (d) d.official = { division: e.division as DivisionKey, pos: e.pos, interim: e.interim };
    else unmatched.push(e.name);
  }
  console.log(`  Ranking oficial (${officialRankings.released ?? 'indisponível'}): ${officialRankings.entries.length - unmatched.length} de ${officialRankings.entries.length} no site${unmatched.length ? ` · fora do escopo ou sem correspondência: ${unmatched.join(', ')}` : ''}`);
  const EN_DIV: Record<string, DivisionKey> = { Heavyweight: 'HW', 'Light Heavyweight': 'LHW', Middleweight: 'MW', Welterweight: 'WW', Lightweight: 'LW', Featherweight: 'FW', Bantamweight: 'BW', Flyweight: 'FLW', "Women's Bantamweight": 'WBW', "Women's Flyweight": 'WFLW', "Women's Strawweight": 'WSW', Strawweight: 'WSW' };
  const boardEntry = (pos: number, name: string, divKey: DivisionKey | null) => {
    const id = idByName.get(norm(name)) ?? null;
    const d = id ? detailById.get(id) : undefined;
    const lbs = (id ? bios.get(id)?.weightLbs : null) ?? (divKey ? divisionLbs(divKey) : null);
    return { pos, name, id: d ? id : null, slug: d?.slug ?? null, lbs };
  };
  const board: OfficialBoard = {
    released: officialRankings.released,
    divisions: MAIN_DIVISIONS.map((dv) => ({
      key: dv.key, name: dv.name, women: dv.women,
      entries: officialRankings.entries.filter((e) => e.division === dv.key).sort((x, y) => x.pos - y.pos).map((e) => boardEntry(e.pos, e.name, dv.key)),
    })).filter((dv) => dv.entries.length),
    p4p: {
      released: officialRankings.p4p.released,
      men: officialRankings.p4p.men.map((e) => { const dk = e.division ? EN_DIV[e.division] ?? null : null; return { ...boardEntry(e.pos, e.name, dk), division: dk }; }),
      women: officialRankings.p4p.women.map((e) => { const dk = e.division ? EN_DIV[e.division] ?? null : null; return { ...boardEntry(e.pos, e.name, dk), division: dk }; }),
    },
  };
  // zebras e favoritos: todas as lutas decididas desde 2015 com a previsão pré-luta
  const upsets: UpsetFight[] = [];
  for (const f of fights) {
    const po = trained.pOos.get(f.id);
    if (!po || f.winner == null || f.outcome !== 'W') continue;
    upsets.push({
      i: f.id, d: f.date, e: f.event, v: f.division, t: f.title,
      a: [f.fighters[0].name, slugOf.get(f.fighters[0].id) ?? null], b: [f.fighters[1].name, slugOf.get(f.fighters[1].id) ?? null],
      w: f.winner as 0 | 1, p: Math.round(po.p * 1e3) / 1e3, m: f.method, mk: po.mk,
    });
  }
  await writeFile(path.join(OUT, 'upsets.json'), JSON.stringify(upsets));
  {
    const review = buildReview(fights, { v2: trained.v2, samples: new Map(feat.samples.map((x) => [x.id, x])), pOos: trained.pOos, zOos: trained.zOos, marketOf, slugOf });
    await writeFile(path.join(OUT, 'model-review.json'), JSON.stringify(review));
    console.log(`  Revisão do modelo: ${review.events.length} eventos, ${review.totals.hits}/${review.totals.n} acertos`);
  }
  // infográficos: métodos por ano, finalizações por categoria e confronto entre estilos (estilo atual de cada lutador)
  {
    const yearly = new Map<number, { n: number; ko: number; sub: number; dec: number; oth: number; sec: number; five: number; w: number }>();
    const divAgg = new Map<string, { n: number; ko: number; sub: number; dec: number }>();
    const STYLES = ['Trocador', 'Wrestler', 'Especialista em jiu-jitsu', 'Grappler', 'Lutador completo'];
    const styleOf = new Map(details.map((d) => [d.id, d.style]));
    const matrix: InfographicsData['matrix'] = {};
    const cell = (div: string, a: string, b: string) => ((matrix[div] ??= {})[a] ??= {})[b] ??= { n: 0, w: 0, ko: 0, sub: 0, dec: 0 };
    for (const f of fights) {
      const y = Number(f.date.slice(0, 4));
      const t = yearly.get(y) ?? { n: 0, ko: 0, sub: 0, dec: 0, oth: 0, sec: 0, five: 0, w: 0 };
      if (f.outcome === 'W') {
        t.n++; t.sec += f.durationSec;
        if (f.method === 'KO') t.ko++; else if (f.method === 'SUB') t.sub++; else if (f.method === 'DEC') t.dec++; else t.oth++;
        if (f.scheduledRounds >= 5) t.five++;
        if (f.women) t.w++;
        yearly.set(y, t);
        if (f.date >= '2016-01-01' && DIVISION_BY_KEY[f.division]) {
          const dv = divAgg.get(f.division) ?? { n: 0, ko: 0, sub: 0, dec: 0 };
          dv.n++; if (f.method === 'KO') dv.ko++; else if (f.method === 'SUB') dv.sub++; else if (f.method === 'DEC') dv.dec++;
          divAgg.set(f.division, dv);
        }
        // estilos (só lutas desde 2016, em que os dois lutadores têm estilo definido)
        const sa = styleOf.get(f.fighters[0].id), sb = styleOf.get(f.fighters[1].id);
        if (f.date >= '2016-01-01' && sa && sb && STYLES.includes(sa) && STYLES.includes(sb) && f.winner != null) {
          const win = f.winner === 0 ? 0 : 1;
          for (const div of ['ALL', f.division]) {
            const c1 = cell(div, sa, sb), c2 = cell(div, sb, sa);
            c1.n++; c2.n++;
            const wc = win === 0 ? c1 : c2;
            wc.w++;
            if (f.method === 'KO') wc.ko++; else if (f.method === 'SUB') wc.sub++; else if (f.method === 'DEC') wc.dec++;
          }
        }
      } else if (f.outcome === 'D' || f.outcome === 'NC') { /* fora das contagens */ }
    }
    const info: InfographicsData = {
      years: [...yearly.entries()].sort((a, b) => a[0] - b[0]).map(([y, t]) => ({ y, n: t.n, ko: t.ko, sub: t.sub, dec: t.dec, oth: t.oth, min: Math.round((t.sec / 60 / Math.max(1, t.n)) * 100) / 100, five: t.five, w: t.w })),
      divisions: [...divAgg.entries()].map(([key, v]) => ({ key: key as DivisionKey, ...v })),
      styles: STYLES,
      matrix,
    };
    await writeFile(path.join(OUT, 'infographics.json'), JSON.stringify(info));
  }

  // pico de Elo de todos os lutadores que já lutaram no UFC
  const eloPeaks: EloPeakRow[] = [];
  for (const [id, hist] of proc.eloHistory) {
    if (!hist.length) continue;
    let peak = hist[0];
    for (const h of hist) if (h[1] > peak[1]) peak = h;
    const fs = fightsBy.get(id) ?? [];
    const last = fs[fs.length - 1];
    const d = detailById.get(id);
    eloPeaks.push({
      i: id, n: bios.get(id)?.name ?? id, s: d?.slug ?? null, p: peak[1], pd: peak[0], c: hist[hist.length - 1][1], f: fs.filter((x) => x.outcome !== 'NC').length || fs.length,
      v: lastDivision(id), y0: Number(fs[0].date.slice(0, 4)), y1: Number(last.date.slice(0, 4)), a: !!d?.active,
    });
  }
  await writeFile(path.join(OUT, 'elo-peaks.json'), JSON.stringify(eloPeaks));

  // previsão das lutas dos próximos eventos
  const forecasts: UpcomingForecast[] = [];
  for (const ev of upcomingEvents) {
    for (const b of ev.bouts) {
      const A = b.a.id ? detailById.get(b.a.id) : undefined, B = b.b.id ? detailById.get(b.b.id) : undefined;
      if (!A || !B || !b.date) continue;
      const when = Date.parse(b.date), lbs = divisionLbs(b.division);
      const st = predictStats(model.v2, atDate(A.fv, when, lbs), atDate(B.fv, when, lbs));
      const pc = withMarket(model.v2, st.z, b.mk ?? null);
      const r3 = (x: number) => Math.round(x * 1e3) / 1e3;
      forecasts.push({ event: { id: ev.id, name: ev.name, date: ev.date }, v: b.division, t: b.title, rounds: b.rounds, a: [b.a.name, A.slug], b: [b.b.name, B.slug], p: r3(pc), ps: r3(st.p), pm: b.mk != null && model.v2.market ? r3(b.mk) : null });
    }
  }
  await writeFile(path.join(OUT, 'upcoming-forecast.json'), JSON.stringify(forecasts));

  await writeFile(path.join(OUT, 'official-rankings.json'), JSON.stringify(board));
  for (const [key, div] of Object.entries(th.history.divisions)) {
    const story = buildStory(div, today);
    const add = (id: string | undefined, rg: TitleReign) => { const d = id ? detailById.get(id) : undefined; if (d) d.titleReigns.push(rg); };
    for (const rg of story.reigns) {
      add(idByName.get(norm(rg.name)), { division: key, divisionName: div.name, kind: 'champion', start: rg.start, end: rg.ongoing ? null : rg.end, def: rg.def, endKind: rg.endKind });
    }
    let lastInterim = '';
    for (const c of div.chapters) {
      if (!c.interim || c.result !== 'W') continue;
      if (c.a.name !== lastInterim) add(c.a.id ?? undefined, { division: key, divisionName: div.name, kind: 'interim', start: c.date, end: null, def: 0, endKind: 'interim' });
      lastInterim = c.a.name;
    }
  }
  for (const d of details) {
    d.titleReigns.sort((x, y) => x.start.localeCompare(y.start));
    const real = d.titleReigns.filter((t) => t.kind === 'champion' && t.division !== 'BMF');
    d.champ = real.some((t) => t.end === null) ? 'atual' : real.length ? 'ex' : null;
  }
  // contexto de cada luta: quem era o adversário na época (nível pelo Elo, títulos, experiência)
  {
    const pts: { t: number; e: number }[] = [];
    for (const f of fights) {
      const s = proc.snapshots.get(f.id);
      if (!s) continue;
      const t = Date.parse(f.date);
      pts.push({ t, e: s.eloBefore[0] }, { t, e: s.eloBefore[1] });
    }
    pts.sort((a, b) => a.t - b.t);
    const lb = (t: number) => { let lo = 0, hi = pts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].t < t) lo = m + 1; else hi = m; } return lo; };
    const WIN = 730 * 864e5;
    const pctAt = (t: number, elo: number) => {
      const a = lb(t - WIN), b = lb(t + 1);
      if (b - a < 50) return null;
      let below = 0;
      for (let k = a; k < b; k++) if (pts[k].e < elo) below++;
      return below / (b - a);
    };
    for (const d of details) {
      for (const x of d.fights) {
        const od = detailById.get(x.opponent.id);
        if (!od) continue;
        const pct = pctAt(Date.parse(x.date), x.oppEloBefore);
        if (pct == null) continue;
        const reigns = od.titleReigns.filter((t) => t.kind === 'champion' && t.division !== 'BMF');
        const at = reigns.some((t) => t.start <= x.date && (t.end == null || t.end >= x.date));
        const before = reigns.some((t) => t.start < x.date);
        x.ctx = {
          pct: Math.round(pct * 100) / 100,
          n: od.fights.filter((y) => y.date < x.date).length,
          champ: at ? 'atual' : before ? 'ex' : null,
          tf: od.fights.filter((y) => y.title && y.date < x.date).length,
          out: od.titlesOutside,
        };
      }
    }
  }

  const summaries: FighterSummary[] = details
    .map(({ id, slug, name, nickname, division, women, record, elo, lastFight, age, style, streak, upcoming, active, photo, photoPage, country, flag, photoLocal, official, champ, ufcStatus, prospect }) => ({
      id, slug, name, nickname, division, women, record, elo, lastFight, age, style, streak, upcoming, active, photo, photoPage, country, flag, photoLocal, official, champ, ufcStatus, prospect,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(path.join(OUT, 'fighters.json'), JSON.stringify(summaries));
  for (const d of details) await writeFile(path.join(OUT, 'fighters', `${d.slug}.json`), JSON.stringify(d));

  // ranking: valores por lutador (só quem já lutou no UFC)
  const rankings: RankingRow[] = details
    .filter((d) => d.fights.length)
    .map((d) => {
      const t = d.totals;
      const r = d.rates;
      const decisive = t.wins + t.losses;
      const firstStreak = d.streak.startsWith('V') ? Number(d.streak.slice(1)) : 0;
      return {
        id: d.id,
        s: {
          age: d.dob ? years(d.dob, today) : null,
          height: d.heightCm, reach: d.reachCm,
          ape: d.heightCm && d.reachCm ? d.reachCm - d.heightCm : null,
          elo: d.elo, eloPeak: d.eloPeak,
          tenure: d.firstFight ? years(d.firstFight, today) : null,
          avgMin: r.avgFightMin || null,
          five: d.fiveRoundFights, titleFights: d.titleFights,
          titleWins: d.fights.filter((f) => f.title && f.result === 'W').length,
          fights: t.fights, wins: t.wins, losses: t.losses,
          koW: t.koW, subW: t.subW, decW: t.decW, fin: t.koW + t.subW,
          winPct: decisive ? t.wins / decisive : null,
          streak: firstStreak,
          slpm: r.slpm, acc: t.sigA ? r.acc : null, sapm: r.sapm, def: t.sigOppA ? r.def : null,
          td: r.td, tdAcc: t.tdA ? r.tdAcc : null, tdDef: t.tdOppA ? r.tdDef : null,
          sub: r.sub, kd: r.kd, kdAbs: r.kdAbs, ctrl: r.ctrl,
          finishRate: t.wins ? r.finishRate : null,
          form3: computeForm(d.fights, 3)?.score ?? null, form5: computeForm(d.fights, 5)?.score ?? null,
          form7: computeForm(d.fights, 7)?.score ?? null, form10: computeForm(d.fights, 10)?.score ?? null,
          minutes: t.time / 60,
        },
      };
    });
  const round4 = (_k: string, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e4) / 1e4 : v);
  await writeFile(path.join(OUT, 'rankings.json'), JSON.stringify(rankings, round4));
  const latest = fights[fights.length - 1];
  const meta: Meta = {
    generatedAt: new Date().toISOString(),
    latestEvent: latest ? { name: latest.event, date: latest.date } : null,
    scopeFrom: SCOPE_FROM,
    fighterCount: details.length,
    activeCount: details.filter((d) => d.active).length,
    fightCount: fights.length,
    model: model.metrics,
    upcomingSource,
    rankingsDate: officialRankings.released,
  };
  await writeFile(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 1));
  console.log(`  ${details.filter((d) => d.photo).length} lutadores com foto · ${titles.filter((t) => !t.tournament).length} disputas de cinturão`);
  console.log(`✔ Pronto: ${details.length} lutadores, ${past.length} eventos em ${SCOPE_FROM.slice(0, 4)}, ${upcomingEvents.length} eventos futuros (${upcomingSource}).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
