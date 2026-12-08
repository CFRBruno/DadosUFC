import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import Account from '../components/Account';
import { ErrorBox, Loading } from '../components/ui';
import { useEvents, useFighters, useOfficialBoard } from '../lib/data';
import { useFavorites } from '../lib/favorites';
import { fmtDate, fmtPct } from '../lib/format';
import { computeMine, fmtDuration, type CountRow } from '../lib/myStats';

function Bars({ rows, max, limit = 10 }: { rows: CountRow[]; max?: number; limit?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <p className="note">Ainda sem dados.</p>;
  return (
    <div className="mybars">
      {rows.slice(0, limit).map((r) => (
        <div key={r.key} className="mybar">
          <span className="l">{r.flag && <img className="flag" src={r.flag} alt="" width={16} height={16} loading="lazy" referrerPolicy="no-referrer" />}{r.label}</span>
          <span className="t"><i style={{ width: `${(r.n / top) * 100}%` }} /></span>
          <b>{r.n}</b>
        </div>
      ))}
    </div>
  );
}

/** Painel pessoal: o que você assistiu e o progresso como espectador. */
export default function MyArea() {
  const fav = useFavorites();
  const ev = useEvents();
  const fighters = useFighters();
  const board = useOfficialBoard().data ?? null;
  const m = useMemo(() => (ev.data && fighters.data ? computeMine(ev.data.past, fighters.data, board, fav.watched, fav.fighters) : null), [ev.data, fighters.data, board, fav.watched, fav.fighters]);
  const error = ev.error || fighters.error;
  if (error) return <div className="container"><ErrorBox message={error} /></div>;
  if (!m) return <Loading />;
  const favEvents = fav.events.length;
  return (
    <div className="container">
      <div className="page-head">
        <span className="eyebrow">Só seus</span>
        <h1 style={{ marginTop: 8 }}>Minha <span className="accent">área</span></h1>
        <p>Seu histórico como espectador do UFC: marque as lutas e os cards que você assistiu (botão "Marcar como vista" em cada luta e "Assisti o card completo" em cada evento) e acompanhe seu progresso.</p>
      </div>
      <Account />

      <div className="kpis" style={{ marginTop: 16 }}>
        <div className="kpi"><b>{m.seenN.toLocaleString('pt-BR')}</b><span>lutas assistidas · {fmtPct(m.pct, 1)} das {m.totalFights.toLocaleString('pt-BR')} desde 2016</span></div>
        <div className="kpi"><b>{m.complete}</b><span>cards completos{m.partial ? ` · +${m.partial} parciais` : ''} (de {m.eventsTotal})</span></div>
        <div className="kpi"><b>{m.titles}</b><span>lutas de cinturão assistidas</span></div>
        <div className="kpi"><b>{fmtDuration(m.seconds)}</b><span>de luta assistida (tempo real de cage)</span></div>
        <div className="kpi"><b>{m.streak.cur}</b><span>eventos seguidos até o mais recente (recorde: {m.streak.best})</span></div>
        <div className="kpi"><b>{m.streak.curComplete}</b><span>cards completos seguidos (recorde: {m.streak.bestComplete})</span></div>
        <div className="kpi"><b>{m.countryN}</b><span>nacionalidades diferentes · {m.fightersN} lutadores vistos</span></div>
        <div className="kpi"><b>{m.seenN ? fmtPct(m.finishRate, 0) : '—'}</b><span>das lutas que você viu terminaram antes do gongo</span></div>
      </div>

      {m.seenN === 0 && (
        <div className="empty" style={{ marginTop: 16 }}>
          Você ainda não marcou nenhuma luta. Abra um evento realizado e use <b>"Assisti o card completo"</b> ou marque luta por luta.
          <p style={{ marginTop: 12 }}><Link to="/eventos" className="btn btn-outline">Ver eventos</Link></p>
        </div>
      )}

      {m.seenN > 0 && (
        <>
          <div className="grid-2" style={{ marginTop: 16 }}>
            <div className="panel">
              <div className="panel-title left">Por nacionalidade</div>
              <p className="note" style={{ marginBottom: 10 }}>Cada luta conta uma vez para cada lutador (país do lutador).</p>
              <Bars rows={m.countries} limit={12} />
            </div>
            <div className="panel">
              <div className="panel-title left">Por categoria de peso</div>
              <Bars rows={m.divisions} limit={14} />
            </div>
          </div>

          <div className="grid-2" style={{ marginTop: 16 }}>
            <div className="panel">
              <div className="panel-title left">Cinturões</div>
              <p style={{ marginBottom: 10 }}><b>{m.titles}</b> disputas de título assistidas.</p>
              <Bars rows={m.titleDiv} limit={14} />
            </div>
            <div className="panel">
              <div className="panel-title left">Como as lutas terminaram</div>
              <Bars rows={[{ key: 'KO', label: 'KO/TKO', n: m.method.KO }, { key: 'SUB', label: 'Finalização', n: m.method.SUB }, { key: 'DEC', label: 'Decisão', n: m.method.DEC }, { key: 'o', label: 'Outros', n: m.method.other }].filter((r) => r.n)} />
              <ul className="my-facts">
                <li><b>{m.r1}</b> finalizações no 1º round</li>
                <li><b>{m.five}</b> lutas de 5 rounds</li>
                <li><b>{m.women}</b> lutas femininas</li>
                {m.fastest && <li>Finalização mais rápida que você viu: <b>{m.fastest.f.endRound === 1 ? m.fastest.f.endTime : `R${m.fastest.f.endRound} ${m.fastest.f.endTime}`}</b> — {m.fastest.f.a.name} × {m.fastest.f.b.name}</li>}
                {m.model.n > 0 && <li>O modelo acertou <b>{fmtPct(m.model.hits / m.model.n, 0)}</b> das lutas que você viu ({m.model.hits}/{m.model.n}) · <b>{m.model.upsets}</b> zebras (favorito com 65%+ que perdeu)</li>}
              </ul>
            </div>
          </div>

          <div className="grid-2" style={{ marginTop: 16 }}>
            <div className="panel">
              <div className="panel-title left">Lutas por ano</div>
              <Bars rows={m.years} limit={20} />
            </div>
            <div className="panel">
              <div className="panel-title left">Lutadores que você mais viu</div>
              <div className="mybars">
                {m.topFighters.map((r) => (
                  <div key={r.key} className="mybar">
                    <span className="l">{r.slug ? <Link to={`/lutador/${r.slug}`}>{r.label}</Link> : r.label}</span>
                    <span className="t"><i style={{ width: `${(r.n / m.topFighters[0].n) * 100}%` }} /></span>
                    <b>{r.n}</b>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="panel" style={{ marginTop: 16 }}>
            <div className="panel-title left">Últimas lutas marcadas</div>
            <ul className="my-history">
              {m.history.map(({ f, e, on }) => (
                <li key={f.id}>
                  <span className="d">{fmtDate(on)}</span>
                  <span className="n">{f.winner === 1 ? f.b.name : f.a.name}{f.winner == null ? ` × ${f.b.name}` : ` venceu ${f.winner === 1 ? f.a.name : f.b.name}`}{f.title ? ' · cinturão' : ''}</span>
                  <Link to={`/evento/${e.id}`} className="e">{e.name}</Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel-title left">Ranking oficial × o que você assistiu</div>
        <p className="note" style={{ marginBottom: 12 }}>
          Ranking atual do UFC em cada categoria; o número ao lado do nome é quantas lutas desse atleta você assistiu.
          Você já viu <b>{m.rankedSeen}</b> dos {m.rankedTotal} ranqueados e <b>{m.champsSeen}</b> campeões em ação.
        </p>
        <div className="my-rank">
          {m.rank.map((d) => (
            <div key={d.key} className="my-rank-div">
              <h3>{d.name}</h3>
              <ol>
                {d.entries.map((e) => (
                  <li key={`${d.key}-${e.pos}`} className={e.seen ? 'seen' : ''}>
                    <span className="p">{e.pos === 0 ? 'C' : e.pos}</span>
                    <span className="nm">{e.slug ? <Link to={`/lutador/${e.slug}`}>{e.name}</Link> : e.name}</span>
                    <b title={`${e.seen} luta${e.seen === 1 ? '' : 's'} assistida${e.seen === 1 ? '' : 's'}`}>{e.seen}</b>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel-title left">Favoritos</div>
        <p>{fav.fighters.length} lutador{fav.fighters.length === 1 ? '' : 'es'} e {favEvents} evento{favEvents === 1 ? '' : 's'} favoritado{favEvents === 1 ? '' : 's'}{m.seenN ? ` · você já viu lutar ${m.favSeen} dos seus ${fav.fighters.length} lutadores favoritos` : ''}.</p>
        <p style={{ marginTop: 12 }}><Link to="/favoritos" className="btn btn-outline">Abrir favoritos</Link></p>
      </div>
    </div>
  );
}
