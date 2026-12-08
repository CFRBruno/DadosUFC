/**
 * Revisão do modelo: para cada um dos últimos eventos já realizados, compara a previsão pré-luta
 * (feita só com o passado) com o resultado e escreve, por regras, por que acertou ou errou.
 * A janela anda sozinha: a cada rodada, os 5 eventos mais recentes entram e o mais antigo sai.
 */
import { confidence, FACTOR_LABEL, predictStats, type Model2 } from '../../src/shared/model2';
import type { ModelReview, ReviewEvent, ReviewFight, ReviewPattern } from '../../src/shared/types';
import type { Sample } from './features';
import type { RawFight } from './load';

export const REVIEW_EVENTS = 5;

const pct = (x: number) => `${Math.round(x * 100)}%`;
const METHOD_PT: Record<string, string> = { KO: 'nocaute', SUB: 'finalização', DEC: 'decisão', DQ: 'desclassificação', OTHER: 'outro' };
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

interface Ctx {
  v2: Model2;
  samples: Map<string, Sample>;
  pOos: Map<string, { p: number; mk: boolean }>;
  zOos: Map<string, number>;
  marketOf: (date: string | null, a: string, b: string) => number | null;
  slugOf: Map<string, string>;
}

function topFactors(groups: Record<string, number>, sign: 1 | -1, k: number) {
  return Object.entries(groups)
    .map(([key, v]) => ({ key, v: v * sign }))
    .filter((x) => x.v > 0.05 && FACTOR_LABEL[x.key])
    .sort((x, y) => y.v - x.v)
    .slice(0, k)
    .map((x) => ({ key: x.key, label: FACTOR_LABEL[x.key], w: Math.round(x.v * 100) / 100 }));
}

function reviewFight(f: RawFight, c: Ctx): ReviewFight | null {
  const smp = c.samples.get(f.id);
  const po = c.pOos.get(f.id);
  if (!smp || !po || f.winner == null || f.outcome !== 'W') return null;
  const pickA = po.p >= 0.5;
  const pick = pickA ? 0 : 1;
  const pPick = pickA ? po.p : 1 - po.p;
  const hit = pick === f.winner;
  const names = [f.fighters[0].name, f.fighters[1].name];
  const pickName = names[pick], winName = names[f.winner];
  const mkA = po.mk ? c.marketOf(smp.date, smp.an, smp.bn) : null;
  const mkPick = mkA == null ? null : pickA ? mkA : 1 - mkA;
  const zs = c.zOos.get(f.id);
  const sA = zs == null ? null : 1 / (1 + Math.exp(-zs));
  const sPick = sA == null ? null : pickA ? sA : 1 - sA;
  const conf = confidence(smp.fa, smp.fb, { market: mkA, pStats: sA ?? undefined, p: po.p });
  const groups = predictStats(c.v2, smp.fa, smp.fb).groups;
  const sign = pickA ? 1 : -1;
  const pro = topFactors(groups, sign as 1 | -1, 3);
  const con = topFactors(groups, (-sign) as 1 | -1, 2);

  const mth = METHOD_PT[f.method] ?? 'outro';
  const how = f.method === 'DEC'
    ? `por decisão${f.decision === 'U' ? ' unânime' : f.decision === 'S' ? ' dividida' : f.decision === 'M' ? ' majoritária' : ''}`
    : `por ${mth} no ${f.endRound}º round`;
  const nPick = Number(pickA ? smp.fa.n : smp.fb.n) || 0, nOpp = Number(pickA ? smp.fb.n : smp.fa.n) || 0;
  const fa = pickA ? smp.fa : smp.fb, fo = pickA ? smp.fb : smp.fa;
  const layPick = typeof fa.layoff === 'number' ? fa.layoff : null;
  const agePick = typeof fa.age === 'number' ? fa.age : null, ageOpp = typeof fo.age === 'number' ? fo.age : null;

  const parts: string[] = [];
  const tags: string[] = [];
  if (hit) {
    parts.push(`O modelo apontou ${pickName} (${pct(pPick)}) e venceu ${how}.`);
    if (pro.length) parts.push(`O que mais pesou: ${pro.slice(0, 2).map((x) => lower(x.label)).join(' e ')}.`);
    if (mkPick != null && mkPick < 0.47) { parts.push(`Foi contra o mercado, que dava só ${pct(mkPick)} a ele — acerto que o mercado sozinho não teria dado.`); tags.push('contra o mercado'); }
    else if (mkPick != null && mkPick >= 0.65) parts.push(`O mercado concordava (${pct(mkPick)}).`);
    if (pPick < 0.58) { parts.push('Luta equilibrada: acerto apertado, com boa parte de sorte.'); tags.push('equilibrada'); }
    else if (pPick < 0.65 && conf.level === 'baixa') { parts.push('A confiança era baixa; vale tratar este acerto com cautela.'); }
  } else {
    parts.push(`O modelo apontou ${pickName} (${pct(pPick)}), mas ${winName} venceu ${how}.`);
    if (mkPick != null) {
      if (mkPick >= 0.55) { parts.push(`O mercado também favorecia ${pickName} (${pct(mkPick)}): erro compartilhado, típico de zebra.`); tags.push('erro do mercado também'); }
      else if (mkPick < 0.45) { parts.push(`O mercado já dava ${pct(1 - mkPick)} a ${winName}; o modelo contrariou-o por causa de ${lower(pro[0]?.label ?? 'suas estatísticas')} e errou.`); tags.push('mercado estava certo'); }
      else parts.push('O mercado via a luta equilibrada, sem favorito claro.');
    }
    if (pPick < 0.58) { parts.push('Luta equilibrada, perto de cara ou coroa.'); tags.push('equilibrada'); }
    if (pro[0]) parts.push(`O argumento mais forte a favor de ${pickName} era ${lower(pro[0].label)}${pro[1] ? ` (depois, ${lower(pro[1].label)})` : ''}; não se confirmou.`);
    if (con[0]) parts.push(`O que apontava para ${winName}: ${con.map((x) => lower(x.label)).join(' e ')} — o modelo deu menos peso do que o resultado pedia.`);
    if (f.method === 'KO' || f.method === 'SUB') {
      if (f.endRound === 1) { parts.push(`Terminou cedo (${mth} no 1º round): um único golpe ou bote derruba qualquer previsão.`); tags.push('finalização precoce'); }
      else { parts.push(`Terminou por ${mth}: resultados que acabam em finalização são os mais difíceis de prever.`); tags.push('finalização'); }
    } else if (f.method === 'DEC' && (f.decision === 'S' || f.decision === 'M')) {
      parts.push('Decisão não unânime: poderia ter ido para qualquer lado nos cartões.'); tags.push('decisão dividida');
    }
    if (Math.min(nPick, nOpp) <= 2) { parts.push(`Pouca amostra no UFC (${Math.min(nPick, nOpp)} luta${Math.min(nPick, nOpp) === 1 ? '' : 's'} do lutador menos rodado): a incerteza era maior.`); tags.push('pouca amostra'); }
    if (layPick != null && layPick > 540) { parts.push(`${pickName} voltava de ${Math.round(layPick / 30)} meses parado.`); tags.push('retorno após pausa'); }
    if (agePick != null && ageOpp != null && Math.abs(agePick - ageOpp) >= 6 && agePick > ageOpp) { parts.push(`${pickName} era ${Math.round(agePick - ageOpp)} anos mais velho que o rival.`); tags.push('mais velho'); }
    if (conf.level === 'alta') parts.push('A confiança era alta, então este é um erro que merece atenção.');
    else if (conf.level === 'baixa') parts.push('A confiança já era baixa — o modelo avisava que não dava para confiar muito.');
  }
  return {
    id: f.id, a: [names[0], c.slugOf.get(f.fighters[0].id) ?? null], b: [names[1], c.slugOf.get(f.fighters[1].id) ?? null],
    pick: pick as 0 | 1, p: Math.round(pPick * 1e3) / 1e3, winner: f.winner as 0 | 1, hit,
    method: f.method, round: f.endRound, time: f.endTime, title: f.title,
    conf: conf.level, market: mkPick == null ? null : Math.round(mkPick * 1e3) / 1e3,
    stats: sPick == null ? null : Math.round(sPick * 1e3) / 1e3,
    pro: pro.map((x) => x.label), con: con.map((x) => x.label), tags, why: parts.join(' '),
  };
}

export function buildReview(fights: RawFight[], c: Ctx, now = new Date().toISOString().slice(0, 10)): ModelReview {
  const byEvent = new Map<string, RawFight[]>();
  for (const f of fights) {
    if (f.date > now) continue;
    if (!byEvent.has(f.eventId)) byEvent.set(f.eventId, []);
    byEvent.get(f.eventId)!.push(f);
  }
  const evs = [...byEvent.entries()]
    .map(([id, fs]) => ({ id, fs, date: fs[0].date, name: fs[0].event }))
    .sort((x, y) => (x.date < y.date ? 1 : -1));
  const events: ReviewEvent[] = [];
  for (const e of evs) {
    const rf = e.fs.map((f) => reviewFight(f, c)).filter((x): x is ReviewFight => x != null);
    if (!rf.length || rf.length < Math.ceil(e.fs.length / 2)) continue; // evento ainda incompleto
    rf.sort((x, y) => Number(y.title) - Number(x.title));
    const hits = rf.filter((x) => x.hit).length;
    const exp = rf.reduce((s, x) => s + x.p, 0);
    const worst = rf.filter((x) => !x.hit).sort((x, y) => y.p - x.p)[0];
    const best = rf.filter((x) => x.hit).sort((x, y) => x.p - y.p)[0];
    const nm = (x: ReviewFight, i: 0 | 1) => x[i === 0 ? 'a' : 'b'][0];
    const bits = [`Acertou ${hits} de ${rf.length} (${pct(hits / rf.length)}); o esperado pelas próprias probabilidades era ${exp.toFixed(1).replace('.', ',')}.`];
    if (worst) bits.push(`Maior erro: ${nm(worst, worst.pick)} (${pct(worst.p)}) perdeu para ${nm(worst, worst.winner)}.`);
    if (best && best.p < 0.6) bits.push(`Melhor acerto contra a maré: ${nm(best, best.pick)} (${pct(best.p)}).`);
    events.push({ id: e.id, name: e.name, date: e.date, n: rf.length, hits, expected: Math.round(exp * 100) / 100, summary: bits.join(' '), fights: rf });
    if (events.length === REVIEW_EVENTS) break;
  }

  const all = events.flatMap((e) => e.fights);
  const misses = all.filter((x) => !x.hit);
  const hits = all.length - misses.length;
  const expected = all.reduce((s, x) => s + x.p, 0);
  const patterns: ReviewPattern[] = [];
  const small = 'Amostra pequena: trate como pista, não como conclusão.';

  const calib = all.length ? hits / all.length - expected / all.length : 0;
  if (all.length >= 20) {
    patterns.push({
      kind: 'info', title: 'Calibração',
      text: `Nestes ${events.length} eventos o modelo acertou ${hits} de ${all.length} (${pct(hits / all.length)}) contra ${expected.toFixed(1).replace('.', ',')} esperados. ${Math.abs(calib) < 0.05 ? 'Está em linha com o que ele diz saber.' : calib < 0 ? 'Ficou abaixo do esperado — os últimos eventos tiveram mais zebras que o normal ou o modelo está otimista demais.' : 'Ficou acima do esperado.'}`,
    });
  }
  const lv = (l: string) => { const g = all.filter((x) => x.conf === l); return { n: g.length, ok: g.filter((x) => x.hit).length }; };
  const alta = lv('alta'), baixa = lv('baixa'), neut = lv('neutra');
  if (alta.n + baixa.n >= 8) {
    patterns.push({
      kind: 'info', title: 'Confiança funcionou?',
      text: `Confiança alta: ${alta.ok}/${alta.n}; neutra: ${neut.ok}/${neut.n}; baixa: ${baixa.ok}/${baixa.n}. ${alta.n && baixa.n && alta.ok / alta.n > baixa.ok / baixa.n ? 'A ordem esperada se manteve (mais confiança, mais acerto).' : 'A ordem esperada não se manteve nesta janela — pode ser ruído ou sinal de que o indicador de confiança precisa de ajuste.'}`,
    });
  }
  const withMk = all.filter((x) => x.market != null);
  if (withMk.length >= 15) {
    const disagree = withMk.filter((x) => (x.market as number) < 0.5);
    const dHit = disagree.filter((x) => x.hit).length;
    if (disagree.length >= 3) {
      patterns.push({
        kind: dHit / disagree.length > 0.5 ? 'info' : 'idea', title: 'Quando o modelo contraria o mercado',
        text: `Em ${disagree.length} lutas o modelo escolheu o lado que o mercado considerava azarão; acertou ${dHit}. ${dHit / disagree.length > 0.5 ? 'As discordâncias renderam.' : dHit / disagree.length === 0.5 ? 'Empate técnico: nas discordâncias o modelo não foi melhor nem pior que o mercado.' : 'Ideia a testar: exigir mais evidência estatística antes de contrariar o mercado (reduzir o peso das estatísticas quando a linha é forte). ' + small}`,
      });
    }
  }
  if (misses.length >= 3) {
    const cnt = new Map<string, number>();
    for (const x of misses) if (x.pro[0]) cnt.set(x.pro[0], (cnt.get(x.pro[0]) ?? 0) + 1);
    const top = [...cnt.entries()].sort((x, y) => y[1] - x[1]).filter((x) => x[1] >= 2)[0];
    if (top) {
      const asTop = all.filter((x) => x.pro[0] === top[0]);
      patterns.push({
        kind: 'idea', title: `Fator que mais enganou: ${lower(top[0])}`,
        text: `Em ${top[1]} dos ${misses.length} erros, “${lower(top[0])}” era o principal argumento a favor do lutador derrotado. Como principal argumento, esse fator apareceu em ${asTop.length} lutas e acertou ${asTop.filter((x) => x.hit).length}. Ideia a testar: verificar se ele está superestimado em determinados perfis (por exemplo, lutadores com poucas lutas ou voltando de pausa). ${small}`,
      });
    }
    const fin = misses.filter((x) => x.method === 'KO' || x.method === 'SUB');
    if (fin.length / misses.length >= 0.5 && fin.length >= 3) {
      const early = fin.filter((x) => x.round === 1).length;
      patterns.push({
        kind: 'idea', title: 'Erros terminam em finalização',
        text: `${fin.length} dos ${misses.length} erros (${pct(fin.length / misses.length)}) acabaram em nocaute ou finalização${early ? `, ${early} no 1º round` : ''}. Resultados curtos pesam mais contra o modelo porque não dão tempo de o lado superior em estatísticas se impor. Ideia a testar: dar mais peso a poder de nocaute, queixo e jogo de finalização quando os dois lutadores têm esse perfil. ${small}`,
      });
    }
    const few = misses.filter((x) => x.tags.includes('pouca amostra')).length;
    if (few >= 2) patterns.push({ kind: 'idea', title: 'Lutadores com poucas lutas', text: `${few} erros envolveram um lutador com 2 lutas ou menos no UFC. A confiança do modelo já cai nesses casos, mas talvez devesse cair mais, ou o cartel fora do UFC deveria pesar mais. ${small}` });
    const pause = misses.filter((x) => x.tags.includes('retorno após pausa')).length;
    if (pause >= 2) patterns.push({ kind: 'idea', title: 'Retorno após longa pausa', text: `${pause} erros foram em lutadores escolhidos que voltavam de mais de 18 meses parados. Ideia a testar: penalizar mais a ferrugem. ${small}` });
    const split = misses.filter((x) => x.tags.includes('decisão dividida')).length;
    if (split >= 2) patterns.push({ kind: 'info', title: 'Decisões apertadas', text: `${split} erros vieram de decisões não unânimes — resultado que nenhum modelo de estatísticas controla.` });
  }
  const fav = all.filter((x) => x.p >= 0.7);
  if (fav.length >= 6) {
    const lost = fav.filter((x) => !x.hit);
    patterns.push({ kind: 'info', title: 'Favoritos fortes (70%+)', text: `Venceram ${fav.length - lost.length} de ${fav.length}${lost.length ? ` (perdas: ${lost.map((x) => x[x.pick === 0 ? 'a' : 'b'][0]).join(', ')})` : ''}.` });
  }
  return {
    updated: now,
    window: events.length,
    totals: { n: all.length, hits, expected: Math.round(expected * 100) / 100 },
    note: 'Revisão automática por regras (sem IA generativa), refeita a cada rodada com os 5 eventos mais recentes. As previsões são as feitas antes de cada luta, só com o passado; a decomposição por fator usa o modelo atual. Cinco eventos são uma amostra pequena: use como fonte de hipóteses, não de conclusões.',
    events,
    patterns,
  };
}
