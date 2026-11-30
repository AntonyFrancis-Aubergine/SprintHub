import React, { useEffect, useRef, useState } from 'react';
import { fmtDate } from './util.js';

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const fmtTick = (t) => (Number.isInteger(t) ? t : Math.round(t * 10) / 10);

function niceMax(v) {
  if (v <= 0) return 4;
  const step = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(v / 4))).find((s) => s * 4 >= v);
  return Math.ceil(v / step) * step;
}

function Tip({ tip }) {
  if (!tip) return null;
  return <div className="tip" style={{ left: tip.x, top: tip.y }}>{tip.lines.map((l, i) => <div key={i}>{i === 0 ? <b>{l}</b> : l}</div>)}</div>;
}

// Grouped vertical bars. series: [{key,label,color}], rows: [{label, tipTitle, values:{key:number}}]
export function GroupedBars({ rows, series, height = 300, valueLabels = 'last' }) {
  const [ref, W] = useWidth();
  const [tip, setTip] = useState(null);
  const H = height, m = { l: 34, r: 8, t: 18, b: 28 };
  const w = Math.max(0, W - m.l - m.r), h = H - m.t - m.b;
  const max = niceMax(Math.max(1, ...rows.flatMap((r) => series.map((s) => r.values[s.key] || 0))));
  const y = (v) => m.t + h - (v / max) * h;
  const g = rows.length ? w / rows.length : 0;
  const bw = Math.max(4, Math.min(22, (g - 10) / series.length - 2));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const narrow = W < 520;
  return (
    <div className="fig" ref={ref} style={{ height: H }} onMouseLeave={() => setTip(null)}>
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label="Bar chart">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" />
              <text x={m.l - 8} y={y(t) + 4} textAnchor="end">{fmtTick(t)}</text>
            </g>
          ))}
          {rows.map((r, i) => {
            const x0 = m.l + g * i + g / 2 - (series.length * (bw + 2)) / 2;
            return (
              <g key={r.label}>
                {series.map((s, j) => {
                  const v = r.values[s.key] || 0;
                  const x = x0 + j * (bw + 2);
                  return v > 0 ? (
                    <path key={s.key} fill={s.color} d={`M${x},${y(0)}V${y(v) + 3}q0,-3 3,-3h${bw - 6}q3,0 3,3V${y(0)}Z`} />
                  ) : (
                    <line key={s.key} x1={x} x2={x + bw} y1={y(0) - 1} y2={y(0) - 1} stroke={s.color} strokeWidth="2" />
                  );
                })}
                {!narrow && valueLabels === 'last' && (r.values[series.at(-1).key] || 0) > 0 && (
                  <text x={x0 + (series.length - 1) * (bw + 2) + bw / 2} y={y(r.values[series.at(-1).key]) - 6} textAnchor="middle" className="vlabel">
                    {r.values[series.at(-1).key]}
                  </text>
                )}
                {(!narrow || i % 2 === 0 || i === rows.length - 1) && (
                  <text x={m.l + g * i + g / 2} y={H - 8} textAnchor="middle">{narrow ? r.short || r.label : r.label}</text>
                )}
                <rect x={m.l + g * i} y={m.t} width={g} height={h} fill="transparent"
                  onMouseMove={(e) => {
                    const b = ref.current.getBoundingClientRect();
                    setTip({ x: Math.min(e.clientX - b.left + 12, W - 190), y: Math.max(0, e.clientY - b.top - 50), lines: [r.tipTitle || r.label, ...series.map((s) => `${s.label}: ${r.values[s.key] ?? 0}`), ...(r.extra || [])] });
                  }} />
              </g>
            );
          })}
        </svg>
      )}
      <Tip tip={tip} />
    </div>
  );
}

// Horizontal paired bars per feature: estimated (track) vs actual (fill).
export function FeatureBars({ features, unit }) {
  const max = Math.max(1, ...features.flatMap((f) => [f.estimated, f.actual]));
  return (
    <div className="fbars">
      {features.map((f) => {
        const over = f.actual > f.estimated && f.estimated > 0;
        return (
          <div className="frow" key={f.name}>
            <div className="fname">
              <b>{f.name}</b>
              <span className="muted small">{f.done}/{f.issues} issues done{f.unestimated ? ` · ${f.unestimated} unestimated` : ''}</span>
            </div>
            <div className="fpair" title={`${f.name}: estimated ${f.estimated} ${unit}, actual ${f.actual} ${unit}`}>
              <div className="fline"><i style={{ width: (f.estimated / max) * 100 + '%', background: 'var(--grey)' }} /><span>{f.estimated}</span></div>
              <div className="fline"><i style={{ width: (f.actual / max) * 100 + '%', background: over ? 'var(--rust)' : 'var(--done)' }} /><span>{f.actual}</span></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ReleaseTimeline({ releases, start, end }) {
  const [ref, W] = useWidth();
  const [tip, setTip] = useState(null);
  const t0 = Date.parse(start), t1 = Math.max(Date.parse(end), ...releases.filter((r) => r.date).map((r) => Date.parse(r.date))) + 4 * 864e5;
  const H = 76, cy = 28, pad = 10;
  const x = (d) => pad + ((Date.parse(d) - t0) / (t1 - t0)) * (W - pad * 2);
  const months = [];
  for (let d = new Date(start); d <= new Date(t1); d.setMonth(d.getMonth() + 1, 1)) months.push(new Date(d.getFullYear(), d.getMonth(), 1));
  const pending = releases.filter((r) => !r.released);
  return (
    <div className="fig" ref={ref} style={{ height: H }} onMouseLeave={() => setTip(null)}>
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label="Release timeline">
          <line x1={pad} x2={W - pad} y1={cy} y2={cy} className="axis" />
          {months.filter((d) => d.getTime() >= t0).map((d) => {
            const xx = pad + ((d.getTime() - t0) / (t1 - t0)) * (W - pad * 2);
            return <g key={d.toISOString()}><line x1={xx} x2={xx} y1={cy - 8} y2={cy + 8} className="grid" /><text x={xx + 4} y={cy + 28}>{d.toLocaleDateString('en-GB', { month: 'short' })}</text></g>;
          })}
          {releases.filter((r) => r.released && r.date).map((r) => (
            <circle key={r.name} cx={x(r.date)} cy={cy} r="7" className="rdot"
              onMouseMove={(e) => { const b = ref.current.getBoundingClientRect(); setTip({ x: Math.min(e.clientX - b.left + 12, W - 240), y: 0, lines: [r.name, fmtDate(r.date, true)] }); }} />
          ))}
          {pending.length > 0 && <circle cx={W - pad - 4} cy={cy} r="7" className="rdot pending" />}
        </svg>
      )}
      <Tip tip={tip} />
    </div>
  );
}

// Stacked area (cumulative flow). series: [{name, values[]}] bottom-to-top, colors: {name: css}
export function StackedArea({ days, series, colors, height = 280 }) {
  const [ref, W] = useWidth();
  const [tip, setTip] = useState(null);
  const H = height, m = { l: 34, r: 8, t: 12, b: 26 };
  const w = Math.max(0, W - m.l - m.r), h = H - m.t - m.b;
  const totals = days.map((_, i) => series.reduce((s, x) => s + x.values[i], 0));
  const max = niceMax(Math.max(1, ...totals));
  const x = (i) => m.l + (days.length > 1 ? (i / (days.length - 1)) * w : 0);
  const y = (v) => m.t + h - (v / max) * h;
  const stacks = [];
  let base = days.map(() => 0);
  for (const s of series) {
    const top = base.map((b, i) => b + s.values[i]);
    stacks.push({ s, base, top });
    base = top;
  }
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const every = Math.max(1, Math.ceil(days.length / (W < 520 ? 4 : 8)));
  return (
    <div className="fig" ref={ref} style={{ height: H }} onMouseLeave={() => setTip(null)}>
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label="Cumulative flow diagram">
          {ticks.map((t) => <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" /><text x={m.l - 8} y={y(t) + 4} textAnchor="end">{fmtTick(t)}</text></g>)}
          {stacks.map(({ s, base: b, top }) => (
            <path key={s.name} fill={colors[s.name]} stroke="var(--card)" strokeWidth="1"
              d={`M${top.map((v, i) => `${x(i)},${y(v)}`).join(' L')} L${b.map((v, i) => `${x(i)},${y(v)}`).reverse().join(' L')} Z`} />
          ))}
          {days.map((d, i) => (i % every === 0 || i === days.length - 1) && <text key={d} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}>{fmtDate(d)}</text>)}
          <rect x={m.l} y={m.t} width={w} height={h} fill="transparent"
            onMouseMove={(e) => {
              const b = ref.current.getBoundingClientRect();
              const i = Math.max(0, Math.min(days.length - 1, Math.round(((e.clientX - b.left - m.l) / w) * (days.length - 1))));
              setTip({ x: Math.min(e.clientX - b.left + 12, W - 180), y: Math.max(0, e.clientY - b.top - 90), lines: [fmtDate(days[i], true), ...series.slice().reverse().map((s) => `${s.name}: ${s.values[i]}`)] });
            }} />
        </svg>
      )}
      <Tip tip={tip} />
    </div>
  );
}

// Cycle-time scatter: x = finish date, y = days, with 50th / 85th percentile lines.
export function CycleScatter({ items, median, p85, start, end, height = 280 }) {
  const [ref, W] = useWidth();
  const [tip, setTip] = useState(null);
  const H = height, m = { l: 34, r: 60, t: 14, b: 26 };
  const w = Math.max(0, W - m.l - m.r), h = H - m.t - m.b;
  const t0 = Date.parse(start), t1 = Math.max(Date.parse(end), t0 + 864e5);
  const max = niceMax(Math.max(1, ...items.map((c) => c.days), p85 || 0));
  const x = (d) => m.l + ((Date.parse(d) - t0) / (t1 - t0)) * w;
  const y = (v) => m.t + h - (v / max) * h;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  return (
    <div className="fig" ref={ref} style={{ height: H }} onMouseLeave={() => setTip(null)}>
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label="Cycle time scatter">
          {ticks.map((t) => <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" /><text x={m.l - 8} y={y(t) + 4} textAnchor="end">{fmtTick(t)}</text></g>)}
          {[[median, '50%'], [p85, '85%']].filter(([v]) => v !== null && v !== undefined).map(([v, l]) => (
            <g key={l}><line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke="var(--ink)" strokeDasharray="4 4" strokeWidth="1" opacity="0.6" /><text x={W - m.r + 6} y={y(v) + 4} className="vlabel">{l} · {v}d</text></g>
          ))}
          {items.map((c) => (
            <circle key={c.key} cx={x(c.done)} cy={y(c.days)} r="5" fill={c.lead ? 'var(--fly)' : 'var(--done)'} stroke="var(--card)" strokeWidth="2"
              onMouseMove={(e) => { const b = ref.current.getBoundingClientRect(); setTip({ x: Math.min(e.clientX - b.left + 12, W - 240), y: Math.max(0, e.clientY - b.top - 60), lines: [c.key, c.summary.slice(0, 50), `${c.days} days · done ${fmtDate(c.done)}${c.lead ? ' (from creation)' : ''}`] }); }} />
          ))}
          <text x={m.l} y={H - 6}>{fmtDate(start)}</text><text x={W - m.r} y={H - 6} textAnchor="end">{fmtDate(end)}</text>
        </svg>
      )}
      <Tip tip={tip} />
    </div>
  );
}
