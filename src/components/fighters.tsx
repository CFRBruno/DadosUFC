import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DIVISION_BY_KEY } from '../shared/divisions';
import type { FightEntry, FighterSummary } from '../shared/types';
import { S } from '../shared/types';
import { divisionName, fmtDate, fmtPct, fmtTime, methodText, recordStr } from '../lib/format';
import { Avatar, FighterFlag, Flag, Icon, ResultBadge } from './ui';
import FavButton from './FavButton';
import { useFavorites } from '../lib/favorites';
import { useFighters } from '../lib/data';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function searchFighters(list: FighterSummary[], q: string): FighterSummary[] {
  const n = norm(q.trim());
  if (!n) return list;
  return list
    .map((f) => {
      const name = norm(f.name);
      const nick = norm(f.nickname);
      let score = -1;
      if (name.startsWith(n)) score = 3;
      else if (name.split(' ').some((p) => p.startsWith(n))) score = 2;
      else if (name.includes(n)) score = 1;
      else if (nick.includes(n)) score = 0.5;
      return { f, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || b.f.elo - a.f.elo)
    .map((x) => x.f);
}

export function OfficialChip({ o }: { o: NonNullable<FighterSummary['official']> }) {
  const div = divisionName(o.division);
  return o.pos === 0
    ? <span className="chip chip-gold" title="Ranking oficial do UFC">{o.interim ? 'Campeão interino' : 'Campeão'} · {div}</span>
    : <span className="chip chip-gold-soft" title="Ranking oficial do UFC (Meta UFC Rankings)">#{o.pos} ranking UFC · {div}</span>;
}

export function FighterCard({ f }: { f: FighterSummary }) {
  const isFav = useFavorites().fighters.includes(f.id);
  return (
    <Link to={`/lutador/${f.slug}`} className={`fighter-card ${isFav ? 'is-fav' : ''}`}>
      <FavButton kind="fighters" id={f.id} name={f.name} className="corner" />
      <Avatar name={f.name} id={f.id} />
      <div className="info">
        {f.nickname && <div className="nick">"{f.nickname}"</div>}
        <div className="name"><Flag src={f.flag} country={f.country} /> {f.name}</div>
        <div className="meta">
          <span className="chip chip-record">{recordStr(f.record)}</span>
          <span className="chip">{DIVISION_BY_KEY[f.division]?.short ?? f.division}</span>
          {f.style && f.style !== 'Estreante' && <span className="chip chip-style">{f.style}</span>}
          {f.style === 'Estreante' && <span className="chip chip-red">Estreante</span>}
          {f.upcoming && <span className="chip chip-up">Próxima luta</span>}
        </div>
        <div className="meta card-ranks">
          {f.official && <OfficialChip o={f.official} />}
          {!f.official && f.champ === 'ex' && <span className="chip chip-tag">Ex-campeão</span>}
        </div>
      </div>
      <div className="elo">
        <b>{f.elo}</b>
        <span>Elo</span>
      </div>
    </Link>
  );
}

/** Campo de busca com lista (combobox acessível). */
export function FighterPicker({
  list, onPick, placeholder = 'Buscar lutador…', exclude,
}: { list: FighterSummary[]; onPick: (f: FighterSummary) => void; placeholder?: string; exclude?: string | null }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const listId = useRef(`cb-${Math.random().toString(36).slice(2)}`).current;
  const results = useMemo(() => searchFighters(list, q).filter((f) => f.slug !== exclude).slice(0, 30), [list, q, exclude]);
  const pick = (f: FighterSummary) => {
    onPick(f);
    setQ('');
    setOpen(false);
  };
  return (
    <div className="combo">
      <input
        className="input search"
        style={{ width: '100%' }}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        placeholder={placeholder}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setIdx(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
          else if (e.key === 'Enter' && results[idx]) { e.preventDefault(); pick(results[idx]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && results.length > 0 && (
        <div className="combo-list" role="listbox" id={listId}>
          {results.map((f, i) => (
            <div
              key={f.id}
              role="option"
              aria-selected={i === idx}
              className="combo-item"
              onMouseDown={(e) => { e.preventDefault(); pick(f); }}
              onMouseEnter={() => setIdx(i)}
            >
              <Avatar name={f.name} id={f.id} size="sm" />
              <div style={{ minWidth: 0 }}>
                <div className="n">{f.name}</div>
                <div className="s">{recordStr(f.record)} · {DIVISION_BY_KEY[f.division]?.short} · Elo {f.elo}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Linha de luta no histórico, com estatísticas ao expandir. */
/** papel do lutador na luta segundo a previsão feita antes dela (modelo, com o mercado quando havia linha) */
export function roleOf(p: number): { label: string; tone: 'fav' | 'dog' | 'even' } {
  if (p >= 0.85) return { label: 'Favorito extremo', tone: 'fav' };
  if (p >= 0.65) return { label: 'Favorito', tone: 'fav' };
  if (p >= 0.55) return { label: 'Leve favorito', tone: 'fav' };
  if (p > 0.45) return { label: 'Luta equilibrada', tone: 'even' };
  if (p > 0.35) return { label: 'Leve azarão', tone: 'dog' };
  if (p > 0.15) return { label: 'Azarão', tone: 'dog' };
  return { label: 'Azarão extremo', tone: 'dog' };
}
export function tierOf(pct: number): { label: string; tone: 'elite' | 'forte' | 'medio' | 'fraco' } {
  const top = Math.max(1, Math.round((1 - pct) * 100));
  if (pct >= 0.9) return { label: `Rival de elite · top ${top}%`, tone: 'elite' };
  if (pct >= 0.7) return { label: `Rival forte · top ${top}%`, tone: 'forte' };
  if (pct >= 0.35) return { label: 'Rival mediano', tone: 'medio' };
  return { label: 'Rival abaixo da média', tone: 'fraco' };
}

/** o que dava para saber sobre a luta antes dela: favorito ou azarão, e quem era o rival */
export function FightContext({ f }: { f: FightEntry }) {
  const role = f.pred ? roleOf(f.pred.p) : null;
  const c = f.ctx;
  const tier = c ? tierOf(c.pct) : null;
  const facts: string[] = [];
  if (c) {
    if (c.champ === 'atual') facts.push('Rival era campeão do UFC');
    else if (c.champ === 'ex') facts.push('Rival era ex-campeão do UFC');
    if (c.tf > 0 && c.champ !== 'atual') facts.push(`${c.tf} disputa${c.tf > 1 ? 's' : ''} de cinturão no UFC`);
    else if (c.tf > 0) facts.push(`${c.tf} defesa${c.tf > 1 ? 's' : ''} ou disputa${c.tf > 1 ? 's' : ''} no UFC`);
    if (c.out) facts.push(`${c.out} título${c.out > 1 ? 's' : ''} fora do UFC`);
    facts.push(c.n === 0 ? 'Rival em estreia no UFC' : `${c.n} luta${c.n > 1 ? 's' : ''} do rival no UFC`);
  }
  if (!role && !tier) return null;
  return (
    <div className="ctx-row">
      {role && f.pred && <span className={`ctx-chip role-${role.tone}`} title={`Chance de vitória antes da luta: ${Math.round(f.pred.p * 100)}% (${f.pred.mk ? 'modelo + odds de mercado' : 'modelo'})`}>{role.label} · {Math.round(f.pred.p * 100)}%</span>}
      {tier && <span className={`ctx-chip tier-${tier.tone}`} title="Posição do Elo do rival entre os lutadores em ação nos 2 anos anteriores à luta">{tier.label}</span>}
      {facts.map((t) => <span key={t} className="ctx-chip fact">{t}</span>)}
    </div>
  );
}

export function FightRow({ f, fighterSlug, fighterName }: { f: FightEntry; fighterSlug: string; fighterName: string }) {
  const [open, setOpen] = useState(false);
  const s = f.stats;
  const howShort = f.method === 'DEC' ? 'Decisão' : f.method === 'KO' ? 'KO/TKO' : f.method === 'SUB' ? 'Finalização' : f.method === 'NC' ? 'NC' : f.method;
  return (
    <div className="fight-row">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ResultBadge r={f.result} />
        <div style={{ minWidth: 0 }}>
          <div className="opp">
            <FighterFlag id={f.opponent.id} />{f.opponent.name}{' '}
            {f.title && <span className="chip chip-rank" style={{ marginLeft: 4 }}>{f.interim ? 'Cinturão interino' : 'Cinturão'}</span>}
          </div>
          <div className="ev">{f.event} · {fmtDate(f.date)}</div>
          <FightContext f={f} />
        </div>
        <div className="how">
          {howShort}
          <small>R{f.endRound} · {f.endTime}</small>
        </div>
      </button>
      {open && (
        <div className="details">
          <div className="text-2" style={{ fontSize: 13.5 }}>
            <b style={{ color: 'var(--text)' }}>{methodText(f.method, f.decision, f.detail)}</b> · {divisionName(f.division)} · {f.scheduledRounds} rounds · duração {fmtTime(f.durationSec)}
            {f.referee && <> · árbitro {f.referee}</>}
            <br />
            Cartel antes: {f.recordBefore} (adversário {f.oppRecordBefore}) · Elo {f.eloBefore} → {f.eloAfter} <span className="muted">(adversário {f.oppEloBefore})</span>
          </div>
          {s ? (
            <div className="table-scroll">
              <table className="mini-table">
                <thead>
                  <tr><th></th><th>Golpes sig.</th><th>Precisão</th><th>Golpes totais</th><th>Quedas</th><th>KD</th><th>Fin.</th><th>Controle</th></tr>
                </thead>
                <tbody>
                  {([[fighterName, s.me], [f.opponent.name, s.opp]] as [string, number[]][]).map(([label, line], i) => {
                    return (
                      <tr key={i}>
                        <td style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</td>
                        <td>{line[S.sigL]}/{line[S.sigA]}</td>
                        <td>{line[S.sigA] ? fmtPct(line[S.sigL] / line[S.sigA]) : '—'}</td>
                        <td>{line[S.totL]}/{line[S.totA]}</td>
                        <td>{line[S.tdL]}/{line[S.tdA]}</td>
                        <td>{line[S.kd]}</td>
                        <td>{line[S.sub]}</td>
                        <td>{fmtTime(line[S.ctrl])}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="note">Sem estatísticas detalhadas para esta luta.</div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {s && <Link className="btn btn-ghost" to={`/lutador/${fighterSlug}/luta/${f.id}`}>Round a round</Link>}
            {f.opponent.slug && <Link className="btn btn-ghost" to={`/lutador/${f.opponent.slug}`}>Perfil de {f.opponent.name.split(' ')[0]}</Link>}
            {f.opponent.slug && <Link className="btn btn-ghost" to={`/comparar?a=${fighterSlug}&b=${f.opponent.slug}`}><Icon name="swords" className="arrow" /> Comparar</Link>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Busca rápida (lupa do cabeçalho): abre com Ctrl/⌘+K ou "/", navega com ↑ ↓ e Enter. */
export function QuickSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useFighters();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) { setQ(''); setIdx(0); setTimeout(() => input.current?.focus(), 30); }
  }, [open]);
  const results = useMemo(() => {
    if (!data) return [];
    return (q.trim() ? searchFighters(data, q) : [...data].sort((a, b) => b.elo - a.elo)).slice(0, 8);
  }, [data, q]);
  if (!open) return null;
  const go = (f: FighterSummary) => { onClose(); nav(`/lutador/${f.slug}`); };
  return (
    <div className="qs-wrap" role="dialog" aria-modal="true" aria-label="Buscar lutador">
      <div className="qs-backdrop" onClick={onClose} />
      <div className="qs-panel">
        <div className="qs-input">
          <Icon name="search" />
          <input
            ref={input}
            value={q}
            placeholder="Buscar lutador por nome ou apelido…"
            aria-label="Buscar lutador"
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter' && results[idx]) { e.preventDefault(); go(results[idx]); }
              else if (e.key === 'Escape') onClose();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        {!q.trim() && <div className="qs-hint">Maiores ratings Elo</div>}
        <div className="qs-list" role="listbox">
          {results.map((f, i) => (
            <button key={f.id} role="option" aria-selected={i === idx} className="qs-item" onMouseEnter={() => setIdx(i)} onClick={() => go(f)}>
              <Avatar name={f.name} id={f.id} size="sm" />
              <div className="qs-main">
                <div className="n"><Flag src={f.flag} country={f.country} /> {f.name}{f.nickname ? <em> "{f.nickname}"</em> : null}</div>
                <div className="s">{recordStr(f.record)} · {divisionName(f.division)} · Elo {f.elo}</div>
              </div>
              {f.official && <OfficialChip o={f.official} />}
            </button>
          ))}
          {data && results.length === 0 && <div className="qs-empty">Nenhum lutador encontrado para "{q}".</div>}
        </div>
      </div>
    </div>
  );
}
