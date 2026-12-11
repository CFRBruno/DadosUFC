import { useEffect, useMemo, useRef, useState } from 'react';
import type { FightEntry, MethodBreakdown } from '../shared/types';
import { fmtDate, fmtPct } from '../lib/format';
import { Icon } from './ui';
import { BODY_BODY, BODY_HEAD, BODY_LEG, BODY_NEUTRAL } from './bodyShape';

// ---------------------------------------------------------------------------
// Barra de comparação A × B (estilo "cartel" da referência)
// ---------------------------------------------------------------------------
export function CmpBar({
  label, a, b, fmt, higherIsBetter = true, hint,
}: {
  label: string;
  a: number | null | undefined;
  b: number | null | undefined;
  fmt: (n: number) => string;
  higherIsBetter?: boolean | null;
  hint?: string;
}) {
  const va = a ?? null;
  const vb = b ?? null;
  const total = Math.abs(va ?? 0) + Math.abs(vb ?? 0);
  const share = total > 0 ? Math.abs(va ?? 0) / total : 0.5;
  let lead: 'a' | 'b' | null = null;
  if (va != null && vb != null && va !== vb && higherIsBetter != null) {
    lead = (va > vb) === higherIsBetter ? 'a' : 'b';
  }
  const arrow = (side: 'a' | 'b') =>
    lead == null ? null : <Icon name={lead === side ? 'up' : 'down'} className="arrow" />;
  return (
    <div className="cmp-row">
      <div className="cmp-head">
        <span className={`v ${lead === 'a' ? 'lead' : lead ? 'trail' : ''}`}>
          {arrow('a')}
          {va == null ? '—' : fmt(va)}
        </span>
        <span className="lbl" title={hint}>{label}</span>
        <span className={`v right ${lead === 'b' ? 'lead' : lead ? 'trail' : ''}`}>
          {vb == null ? '—' : fmt(vb)}
          {arrow('b')}
        </span>
      </div>
      <div className="cmp-bar" aria-hidden="true">
        <i className={lead === 'b' ? 'dim' : ''} style={{ width: `${share * 100}%` }} />
        <i className={lead === 'a' ? 'dim' : ''} style={{ width: `${(1 - share) * 100}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Silhueta com distribuição de golpes (cabeça / corpo / pernas)
// ---------------------------------------------------------------------------
export function BodyMap({
  head, body, leg, color, title,
}: { head: number; body: number; leg: number; color: string; title?: string }) {
  const t = head + body + leg;
  const s = t ? { head: head / t, body: body / t, leg: leg / t } : { head: 0, body: 0, leg: 0 };
  const max = Math.max(s.head, s.body, s.leg) || 1;
  // intensidade em 5 níveis, relativa à região mais atingida
  const LEVELS = [0.18, 0.32, 0.5, 0.72, 1];
  const level = (v: number) => (t ? Math.max(0, Math.ceil((v / max) * 5) - 1) : 0);
  const op = (v: number) => LEVELS[level(v)];
  const region = (pts: string[], v: number) =>
    pts.map((p, i) => <polygon key={i} points={p} style={{ fill: color, fillOpacity: op(v) }} />);
  return (
    <div className="body-map">
      <svg viewBox="0 0 100 200" role="img" aria-label={`${title ?? 'Distribuição de golpes'}: cabeça ${fmtPct(s.head)}, corpo ${fmtPct(s.body)}, pernas ${fmtPct(s.leg)}`}>
        {BODY_NEUTRAL.map((p, i) => <polygon key={i} points={p} fill="#1c1c20" />)}
        {region(BODY_HEAD, s.head)}
        {region(BODY_BODY, s.body)}
        {region(BODY_LEG, s.leg)}
      </svg>
      <div>
        <ul>
          <li><i style={{ background: color, opacity: op(s.head) }} /><b>{fmtPct(s.head)}</b> cabeça</li>
          <li><i style={{ background: color, opacity: op(s.body) }} /><b>{fmtPct(s.body)}</b> corpo</li>
          <li><i style={{ background: color, opacity: op(s.leg) }} /><b>{fmtPct(s.leg)}</b> pernas</li>
        </ul>
        <div className="intensity" aria-hidden="true">
          <span>Intensidade</span>
          {LEVELS.map((o) => <i key={o} style={{ background: color, opacity: o }} />)}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Barras horizontais simples (posição dos golpes etc.)
// ---------------------------------------------------------------------------
export function SimpleBars({ rows, color }: { rows: { label: string; value: number }[]; color: string }) {
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  return (
    <div className="pos-bars">
      {rows.map((r) => (
        <div className="row" key={r.label}>
          <span>{r.label}</span>
          <div className="bar"><i style={{ width: `${(r.value / total) * 100}%`, background: color }} /></div>
          <b>{fmtPct(r.value / total)}</b>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Métodos de vitória / derrota (barra empilhada + rounds)
// ---------------------------------------------------------------------------
const METHOD_COLORS = { KO: 'var(--ko)', SUB: 'var(--sub)', DEC: 'var(--dec)', OTHER: '#6b7280' } as const;
const METHOD_NAMES = { KO: 'KO/TKO', SUB: 'Finalização', DEC: 'Decisão', OTHER: 'Outros' } as const;

export function MethodLegend() {
  return (
    <div className="legend">
      {(['KO', 'SUB', 'DEC'] as const).map((k) => (
        <span key={k}><i style={{ background: METHOD_COLORS[k] }} />{METHOD_NAMES[k]}</span>
      ))}
    </div>
  );
}

export function MethodBlock({ title, mb }: { title: string; mb: MethodBreakdown }) {
  const keys = (['KO', 'SUB', 'DEC', 'OTHER'] as const).filter((k) => mb[k].n > 0);
  const total = keys.reduce((s, k) => s + mb[k].n, 0);
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <b style={{ fontSize: 14 }}>{title}</b>
        <span className="note">{total} no UFC</span>
      </div>
      {total === 0 ? (
        <div className="note">Nenhuma.</div>
      ) : (
        <>
          <div className="stack-bar" role="img" aria-label={keys.map((k) => `${METHOD_NAMES[k]}: ${mb[k].n}`).join(', ')}>
            {keys.map((k) => (
              <i key={k} style={{ width: `${(mb[k].n / total) * 100}%`, background: METHOD_COLORS[k] }} title={`${METHOD_NAMES[k]}: ${mb[k].n}`}>
                {mb[k].n / total >= 0.12 ? mb[k].n : ''}
              </i>
            ))}
          </div>
          <div className="table-scroll" style={{ marginTop: 10 }}>
            <table className="mini-table">
              <thead>
                <tr><th>Método</th><th>Total</th><th>R1</th><th>R2</th><th>R3</th><th>R4</th><th>R5</th></tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k}>
                    <td><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: METHOD_COLORS[k], marginRight: 8 }} />{METHOD_NAMES[k]}</td>
                    <td><b>{mb[k].n}</b> <span className="muted">({fmtPct(mb[k].n / total)})</span></td>
                    {mb[k].byRound.map((n, i) => <td key={i} className={n ? '' : 'muted'}>{k === 'DEC' ? (n ? n : '—') : n}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Evolução do Elo (linha com crosshair + tooltip)
// ---------------------------------------------------------------------------
export function EloChart({ history, fights }: { history: [string, number][]; fights: FightEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 220, pl = 44, pr = 14, pt = 14, pb = 26;
  const byDate = useMemo(() => {
    const asc = [...fights].reverse();
    return asc;
  }, [fights]);
  if (history.length < 2) return <div className="note">Poucas lutas para mostrar a evolução.</div>;
  const ys = history.map((h) => h[1]);
  const min = Math.floor((Math.min(...ys, 1500) - 20) / 50) * 50;
  const max = Math.ceil((Math.max(...ys, 1500) + 20) / 50) * 50;
  const t0 = Date.parse(history[0][0]);
  const t1 = Date.parse(history[history.length - 1][0]);
  const x = (d: string) => pl + ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * (W - pl - pr);
  const y = (v: number) => pt + (1 - (v - min) / (max - min)) * (H - pt - pb);
  const path = history.map((h, i) => `${i ? 'L' : 'M'}${x(h[0]).toFixed(1)},${y(h[1]).toFixed(1)}`).join('');
  const ticks: number[] = [];
  const step = max - min > 400 ? 100 : 50;
  for (let v = min; v <= max; v += step) ticks.push(v);
  const years: number[] = [];
  for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++) years.push(yr);
  const yearStep = Math.ceil(years.length / 8);

  const onMove = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0, bd = Infinity;
    history.forEach((h, i) => {
      const d = Math.abs(x(h[0]) - px);
      if (d < bd) { bd = d; best = i; }
    });
    setHover(best);
  };
  const hf = hover != null ? byDate[hover] : null;
  const hp = hover != null ? history[hover] : null;
  return (
    <div className="chart-wrap" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Evolução do rating Elo">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} stroke={v === 1500 ? '#3a3a3a' : '#1f1f1f'} strokeDasharray={v === 1500 ? '4 4' : undefined} />
            <text x={pl - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#7c7c82">{v}</text>
          </g>
        ))}
        {years.filter((_, i) => i % yearStep === 0).map((yr) => {
          const xx = x(`${yr}-01-01`);
          return <text key={yr} x={xx} y={H - 6} textAnchor="middle" fontSize="11" fill="#7c7c82">{yr}</text>;
        })}
        <path d={path} fill="none" stroke="var(--brand)" strokeWidth="2" strokeLinejoin="round" />
        {history.map((h, i) => {
          const f = byDate[i];
          const c = f?.result === 'W' ? 'var(--win)' : f?.result === 'L' ? 'var(--loss)' : '#a1a1aa';
          return <circle key={i} cx={x(h[0])} cy={y(h[1])} r={hover === i ? 5.5 : 3.5} fill={c} stroke="var(--surface)" strokeWidth="2" />;
        })}
        {hp && <line x1={x(hp[0])} x2={x(hp[0])} y1={pt} y2={H - pb} stroke="#555" strokeDasharray="3 3" />}
        <rect x={pl} y={pt} width={W - pl - pr} height={H - pt - pb} fill="transparent" />
      </svg>
      {hp && hf && (
        <div className="chart-tip" style={{ left: `clamp(0px, calc(${(x(hp[0]) / W) * 100}% - 80px), calc(100% - 170px))`, top: 0 }}>
          <div className="note">{fmtDate(hp[0])}</div>
          <b className="tabular">Elo {hp[1]}</b>
          <div style={{ marginTop: 4 }}>
            {hf.result === 'W' ? 'Venceu' : hf.result === 'L' ? 'Perdeu para' : hf.result === 'D' ? 'Empatou com' : 'Sem resultado vs.'} {hf.result === 'W' ? hf.opponent.name : hf.result === 'L' ? hf.opponent.name : hf.opponent.name}
          </div>
        </div>
      )}
      <div className="legend" style={{ marginTop: 8 }}>
        <span><i style={{ background: 'var(--win)', borderRadius: '50%' }} />Vitória</span>
        <span><i style={{ background: 'var(--loss)', borderRadius: '50%' }} />Derrota</span>
        <span className="note">Linha tracejada = 1500 (rating inicial)</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Impacto de cada resultado: resultado menos o esperado (chance pré-luta do modelo, com o mercado quando havia)
// ---------------------------------------------------------------------------
const impactOf = (f: FightEntry): number | null => {
  if (!f.pred || f.result === 'NC') return null;
  return (f.result === 'W' ? 1 : f.result === 'L' ? 0 : 0.5) - f.pred.p;
};
const impactLabel = (v: number) => {
  const a = Math.abs(v);
  const k = a >= 0.7 ? 'muito' : a >= 0.45 ? 'bem' : a >= 0.2 ? 'um pouco' : 'nada';
  if (v >= 0) return k === 'nada' ? 'Vitória esperada' : k === 'muito' ? 'Grande vitória (zebra)' : k === 'bem' ? 'Vitória de peso' : 'Vitória acima do esperado';
  return k === 'nada' ? 'Derrota esperada' : k === 'muito' ? 'Grande derrota (queda de favorito)' : k === 'bem' ? 'Derrota pesada' : 'Derrota acima do esperado';
};

export function ImpactChart({ fights }: { fights: FightEntry[] }) {
  const asc = useMemo(() => [...fights].reverse().filter((f) => f.result !== 'NC'), [fights]);
  const [sel, setSel] = useState<number | null>(null);
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 600);
  useEffect(() => { const on = () => setNarrow(window.innerWidth < 600); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const W = narrow ? 380 : 720, H = narrow ? 260 : 250, pl = 40, pr = 12, pt = 18, pb = 28;
  const withPred = asc.filter((f) => f.pred).length;
  if (asc.length < 2 || withPred < 2) return <div className="note">Poucas lutas com previsão para mostrar o impacto de cada resultado.</div>;
  const mid = pt + (H - pt - pb) / 2, half = (H - pt - pb) / 2 - 10;
  const slot = (W - pl - pr) / asc.length;
  const bw = Math.max(3, Math.min(9, slot * 0.34));
  const cx = (i: number) => pl + slot * (i + 0.5);
  const vals = asc.map(impactOf);
  const yOf = (v: number) => mid - v * half;
  const pick = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setSel(Math.max(0, Math.min(asc.length - 1, Math.floor((px - pl) / slot))));
  };
  const f = sel != null ? asc[sel] : null;
  const v = sel != null ? vals[sel] : null;
  const years: { i: number; y: string }[] = [];
  asc.forEach((x, i) => { const y = x.date.slice(0, 4); if (i === 0 || asc[i - 1].date.slice(0, 4) !== y) years.push({ i, y }); });
  const shownYears: typeof years = [];
  for (const yr of years) { const last = shownYears[shownYears.length - 1]; if (!last || cx(yr.i) - cx(last.i) >= 46) shownYears.push(yr); }
  // destaques: a vitória mais surpreendente e a derrota mais pesada
  let topWin = -1, topLoss = -1;
  vals.forEach((x, i) => { if (x == null) return; if (x > 0.25 && (topWin < 0 || x > (vals[topWin] as number))) topWin = i; if (x < -0.25 && (topLoss < 0 || x < (vals[topLoss] as number))) topLoss = i; });
  const surname = (n: string) => n.split(' ').slice(-1)[0];
  const colorOf = (x: FightEntry) => (x.result === 'W' ? '#34d27b' : x.result === 'L' ? '#f0525a' : '#a1a1aa');
  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', touchAction: 'pan-y' }} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setSel(null)} role="img" aria-label="Peso de cada resultado: vitórias de azarão para cima, derrotas de favorito para baixo">
        <defs>
          <linearGradient id="imp-w" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#34d27b" stopOpacity="0.05" /><stop offset="1" stopColor="#34d27b" stopOpacity="0.95" /></linearGradient>
          <linearGradient id="imp-l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f0525a" stopOpacity="0.05" /><stop offset="1" stopColor="#f0525a" stopOpacity="0.95" /></linearGradient>
          <linearGradient id="imp-d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a1a1aa" stopOpacity="0.05" /><stop offset="1" stopColor="#a1a1aa" stopOpacity="0.8" /></linearGradient>
          <filter id="imp-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="3" /></filter>
        </defs>
        {[1, 0.5, -0.5, -1].map((g) => (
          <g key={g}>
            <line x1={pl} x2={W - pr} y1={yOf(g)} y2={yOf(g)} stroke="#1c1c1c" strokeDasharray="2 5" />
            <text x={pl - 8} y={yOf(g) + 3.5} textAnchor="end" fontSize="10" fill="#5f5f66">{g > 0 ? '+' : '−'}{Math.abs(g) * 100}</text>
          </g>
        ))}
        <line x1={pl} x2={W - pr} y1={mid} y2={mid} stroke="#4a4a4f" strokeWidth="1" />
        <text x={pl - 8} y={mid + 3.5} textAnchor="end" fontSize="10" fill="#8a8a90">0</text>
        {sel != null && <rect x={cx(sel) - slot / 2} y={pt - 6} width={slot} height={H - pt - pb + 12} rx={4} fill="#ffffff" fillOpacity="0.045" />}
        {asc.map((x, i) => {
          const val = vals[i];
          const col = colorOf(x);
          const on = sel === i;
          if (val == null) return <circle key={x.id} cx={cx(i)} cy={mid} r={2.2} fill="none" stroke="#4a4a4f" />;
          const up = val >= 0;
          const tip = yOf(val);
          const h = Math.max(3, Math.abs(tip - mid));
          const big = Math.abs(val) >= 0.6;
          const grad = x.result === 'D' ? 'url(#imp-d)' : up ? 'url(#imp-w)' : 'url(#imp-l)';
          return (
            <g key={x.id} opacity={sel != null && !on ? 0.5 : 1}>
              <rect x={cx(i) - bw / 2} y={up ? mid - h : mid} width={bw} height={h} rx={bw / 2} fill={grad} />
              {big && <circle cx={cx(i)} cy={tip} r={6} fill={col} opacity="0.55" filter="url(#imp-glow)" />}
              <circle cx={cx(i)} cy={tip} r={on ? 4.6 : 3.4} fill={col} stroke="#0b0b0c" strokeWidth="1.5" />
              {x.title && <circle cx={cx(i)} cy={tip} r={on ? 7.4 : 6.2} fill="none" stroke="#f2c94c" strokeWidth="1.3" />}
            </g>
          );
        })}
        {[topWin, topLoss].filter((i) => i >= 0).map((i) => {
          const val = vals[i] as number;
          const tx = Math.max(pl + 24, Math.min(W - pr - 24, cx(i)));
          return <text key={i} x={tx} y={val >= 0 ? yOf(val) - 11 : yOf(val) + 19} textAnchor="middle" fontSize="10.5" fontWeight="600" fill={val >= 0 ? '#86efac' : '#fca5a5'}>{surname(asc[i].opponent.name)}</text>;
        })}
        {shownYears.map(({ i, y }) => <text key={y} x={cx(i)} y={H - 8} textAnchor="middle" fontSize="10.5" fill="#6b6b72">{y}</text>)}
        <rect x={pl} y={pt} width={W - pl - pr} height={H - pt - pb} fill="transparent" />
      </svg>
      <div className="impact-detail" aria-live="polite">
        {f ? (
          <>
            <b>{f.result === 'W' ? 'Venceu' : f.result === 'L' ? 'Perdeu para' : 'Empatou com'} {f.opponent.name}</b>
            <span className="note"> · {fmtDate(f.date)}{f.title ? ' · cinturão' : ''}</span>
            {f.pred && v != null
              ? <div>{impactLabel(v)} · chance pré-luta {fmtPct(f.pred.p, 0)} · impacto <b style={{ color: v >= 0 ? '#34d27b' : '#f0525a' }}>{v >= 0 ? '+' : '−'}{Math.round(Math.abs(v) * 100)}</b></div>
              : <div className="note">Sem previsão para esta luta (anterior a 2015).</div>}
          </>
        ) : <span className="note">Passe o mouse ou toque numa barra para ver a luta.</span>}
      </div>
      <div className="legend" style={{ marginTop: 6 }}>
        <span><i style={{ background: '#34d27b', borderRadius: '50%' }} />Vitória: quanto mais improvável, mais alto</span>
        <span><i style={{ background: '#f0525a', borderRadius: '50%' }} />Derrota: quanto mais favorito, mais fundo</span>
        <span><i style={{ background: 'transparent', border: '1.5px solid #f2c94c', borderRadius: '50%' }} />Cinturão</span>
      </div>
      <p className="note" style={{ marginTop: 6 }}>Impacto = resultado (1 vitória, 0 derrota) menos a chance que o modelo dava antes da luta (com as odds de mercado quando existiam). Vencer como azarão de 20% vale +80; perder como favorito de 85% vale −85; vencer como grande favorito vale pouco.</p>
    </div>
  );
}
