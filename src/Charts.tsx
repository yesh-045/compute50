import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { posts, project, supplies, type RecordEntry, type Scenario } from './model';

type ChartProps = { post: number; item: number; scenario: Scenario; hour: number; select: (post: number, item: number) => void };

export function CoverageMatrix({post,item,scenario,hour,select,records}: ChartProps & {records: Record<string,RecordEntry>}) {
  const [picked,setPicked]=useState<number|null>(null);
  const period=picked ?? Math.min(11,Math.floor(hour/6));
  const lines=useMemo(()=>posts.flatMap((site,p)=>supplies.map((supply,i)=>{
    const booking=records[p+':'+i];
    const active=booking && booking.hour<=hour && booking.decision!=='escalated' ? booking : undefined;
    const plan=active?.decision==='early'?'early':'routine';
    const forecast=(surge:boolean)=>project(p,i,scenario,surge,plan,active?.hour ?? hour,active?.arrival);
    const base=forecast(false), stress=forecast(true);
    const windows=Array.from({length:12},(_,w)=>{
      const passes=(run:typeof base)=>run.values.slice(w*6,w*6+6).every(stock=>stock+1e-6>=run.rate);
      return !passes(base)?'short':!passes(stress)?'surge':'covered';
    });
    return {site,p,supply,i,windows};
  })),[scenario,hour,records]);
  const visible=lines.filter(line=>line.p===post);
  const covered=visible.reduce((sum,line)=>sum+line.windows.filter(value=>value==='covered').length,0);
  const labels={covered:'Covered',surge:'Surge-only gap',short:'Scenario gap'};
  const h=(t:number)=>'H'+String(t).padStart(2,'0');
  return <section className="card viz-card cv-matrix"><header><h2>Coverage</h2><strong>{covered}<small> / {visible.length*12} windows covered at {posts[post].name}</small></strong></header>
    <p>Each cell checks six hours at one post. Coverage requires enough stock for every hour under both scenario and surge demand.</p>
    <div className="cv-posts" role="group" aria-label="Coverage post">{posts.map((site,p)=><button key={site.name} aria-pressed={p===post} onClick={()=>select(p,item)}>{site.name}</button>)}</div><div className="cv-scroll"><div className="cv-grid"><span>Starting hour</span>{Array.from({length:12},(_,w)=><small key={w}>{w*6}</small>)}
      {visible.map(l=><div className="cv-row" key={l.p+':'+l.i}><span>{l.supply.name}</span>{l.windows.map((state,w)=><button key={w} data-state={state} aria-pressed={post===l.p && item===l.i && period===w} aria-label={l.site.name+', '+l.supply.name+', '+h(w*6)+' to '+h(w*6+5)+', '+labels[state]} onClick={()=>{setPicked(w);select(l.p,l.i);}}/>)}</div>)}
    </div></div><div className="cv-key">{Object.entries(labels).map(([state,label])=><span key={state}><i data-state={state}/>{label}</span>)}</div>
  </section>;
}

export function StockForecastDots({ post, item, scenario, hour }: ChartProps) {
  const [surge, setSurge] = useState(false);
  const [selected, setSelected] = useState(hour);
  const forecast = project(post, item, scenario, surge, 'routine', hour);
  const values = forecast.values;
  const width = 640;
  const height = 248;
  const left = 40;
  const right = 10;
  const top = 14;
  const bottom = 26;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const max = Math.max(8, Math.ceil(Math.max(...values) / 4) * 4);
  const rows = 48;
  const stepX = plotW / 72;
  const stepY = plotH / rows;
  const cursor = Math.min(71, Math.max(0, selected));
  const stock = values[cursor];
  const unit = supplies[item].unit;

  return <section className="card viz-card">
    <div className="viz-head">
      <div>
        <h2>Stock over time</h2>
        <p className="figure"><span>{Number(stock.toFixed(1))}</span><small>{unit} at H{cursor}</small></p>
        <p className="viz-sub">{posts[post].name} · {supplies[item].name} · {Number(forecast.rate.toFixed(1))} {unit}/h{forecast.first !== null ? ' · empty ' + 'H' + String(forecast.first).padStart(2, '0') : ''}</p>
      </div>
      <div className="switch" role="group" aria-label="Demand case">
        <button type="button" aria-pressed={!surge} onClick={() => setSurge(false)}>Typical</button>
        <button type="button" aria-pressed={surge} onClick={() => setSurge(true)}>Surge</button>
      </div>
    </div>
    <svg className="dot-svg" viewBox={`0 0 ${width} ${height}`} role="img" tabIndex={0} aria-label={'Projected stock. ' + Number(stock.toFixed(1)) + ' ' + unit + ' at hour ' + cursor + '.'} onKeyDown={(event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        setSelected((value) => Math.min(71, Math.max(0, value + (event.key === 'ArrowRight' ? 1 : -1))));
      }
    }}>
      {[0, 1, 2, 3, 4].map((mark) => {
        const y = top + (mark * plotH) / 4;
        return <g key={mark}>
          <line x1={left} x2={width - right} y1={y} y2={y} stroke="#ececee" strokeDasharray="1.2 3.2" />
          <text x={left - 8} y={y + 3} textAnchor="end">{Math.round(max * (4 - mark) / 4)}</text>
        </g>;
      })}
      {[0, 12, 24, 36, 48, 60, 72].map((mark) => <text key={mark} x={left + Math.min(71, mark) * stepX + stepX / 2} y={height - 6} textAnchor="middle">H{mark}</text>)}
      <rect x={left + cursor * stepX} y={top} width={stepX} height={plotH} fill="#1c1c1f" opacity="0.04" />
      {values.map((level, h) => {
        const filled = Math.round((level / max) * rows);
        const cx = left + h * stepX + stepX / 2;
        return <g key={h} onPointerEnter={() => setSelected(h)} onClick={() => setSelected(h)}>
          {Array.from({ length: filled }, (_, row) => <circle key={row} cx={cx} cy={top + plotH - (row + 0.55) * stepY} r="1.45" fill="#e5963a" />)}
          <rect x={left + h * stepX} y={top} width={stepX} height={plotH} fill="transparent"><title>{'H' + h + ' · ' + Number(level.toFixed(1)) + ' ' + unit}</title></rect>
        </g>;
      })}
    </svg>
  </section>;
}

export function CurveChart({ series, hour, label, tall = false, onHour }: {
  series: { id: string; values: number[]; emphasis: boolean; dash?: boolean }[];
  hour: number;
  label: string;
  tall?: boolean;
  onHour?: (hour: number) => void;
}) {
  const w = 320;
  const h = tall ? 150 : 88;
  const pad = 8;
  const max = Math.max(1, ...series.flatMap((line) => line.values));
  const x = (index: number) => pad + (index / 71) * (w - pad * 2);
  const y = (value: number) => h - pad - (value / max) * (h - pad * 2);
  const segment = (values: number[], from: number, to: number) => {
    let d = '';
    for (let i = from; i <= to; i++) d += (i === from ? 'M' : 'L') + x(i).toFixed(1) + ',' + y(values[i]).toFixed(1);
    return d;
  };
  const cursor = Math.min(71, Math.max(0, hour));
  const lead = series.filter((line) => line.emphasis && !line.dash).sort((a, b) => b.values[71] - a.values[71])[0] ?? series[0];
  const read = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!onHour) return;
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = box.width ? (event.clientX - box.left) / box.width : 0;
    onHour(Math.min(71, Math.max(0, Math.round(ratio * 71))));
  };
  return <svg
    className={(tall ? 'curve tall' : 'curve') + (onHour ? ' scrub' : '')}
    viewBox={'0 0 ' + w + ' ' + h}
    role={onHour ? 'slider' : 'img'}
    aria-label={label}
    aria-valuemin={onHour ? 0 : undefined}
    aria-valuemax={onHour ? 71 : undefined}
    aria-valuenow={onHour ? cursor : undefined}
    aria-valuetext={onHour ? 'H' + String(cursor).padStart(2, '0') : undefined}
    tabIndex={onHour ? 0 : undefined}
    onPointerDown={(event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); read(event); }}
    onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) read(event); }}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (!onHour) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') { event.preventDefault(); onHour(Math.min(71, cursor + 1)); }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') { event.preventDefault(); onHour(Math.max(0, cursor - 1)); }
    }}
  >
    {[0.33, 0.66].map((step) => <line key={step} x1={pad} x2={w - pad} y1={y(max * step)} y2={y(max * step)} stroke="#ececf1" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
    {lead && <path d={segment(lead.values, 0, cursor) + 'L' + x(cursor).toFixed(1) + ',' + y(0).toFixed(1) + 'L' + x(0).toFixed(1) + ',' + y(0).toFixed(1) + 'Z'} fill="#1c1c1f" opacity="0.06" />}
    {series.map((line) => <g key={line.id}>
      <path d={segment(line.values, cursor, 71)} fill="none" stroke={line.emphasis ? '#1c1c1f' : '#c8c8cf'} strokeOpacity="0.28" strokeWidth={line.emphasis ? 1.75 : 1.15} strokeDasharray={line.dash ? '5 4' : '3 3'} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <path d={segment(line.values, 0, cursor)} fill="none" stroke={line.emphasis ? '#1c1c1f' : '#c8c8cf'} strokeWidth={line.emphasis ? 1.75 : 1.15} strokeDasharray={line.dash ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </g>)}
    <line x1={x(cursor)} x2={x(cursor)} y1={pad} y2={h - pad} stroke="#1c1c1f" strokeOpacity="0.45" vectorEffect="non-scaling-stroke" />
    {lead && <circle cx={x(cursor)} cy={y(lead.values[cursor])} r="3.4" fill="#fff" stroke="#1c1c1f" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />}
  </svg>;
}

export function GapBars({ scenario, hour }: { scenario: Scenario; hour: number }) {
  const rows = posts.flatMap((site, p) => supplies.map((supply, i) => {
    const routine = project(p, i, scenario, false, 'routine', hour);
    const surge = project(p, i, scenario, true, 'routine', hour);
    return { name: site.name.replace(' Post', '') + ' · ' + supply.name, typical: routine.hours, surge: surge.hours };
  }));
  const max = Math.max(8, ...rows.flatMap((row) => [row.typical, row.surge]));
  return <section className="card analysis-card">
    <header className="card-head">
      <h2>Hours without stock</h2>
      <span className="inline-key"><i className="blue" /> Typical <i className="orange" /> Surge</span>
    </header>
    <div className="gap-list">
      {rows.map((row) => <div className="gap-row" key={row.name}>
        <span>{row.name}</span>
        <span className="gap-tracks">
          <i style={{ width: (row.typical / max) * 100 + '%' }} />
          <i className="surge" style={{ width: (row.surge / max) * 100 + '%' }} />
        </span>
        <b>{row.surge}h</b>
      </div>)}
    </div>
  </section>;
}

export function AccessRibbon({ scenario, hour }: { scenario: Scenario; hour: number }) {
  const closed = scenario === 'Forecast closure';
  const stale = scenario === 'Late field report';
  const tracks = [
    { name: 'Foothill', detail: closed ? 'Shut H12–H60' : 'Open', paint: closed ? 'linear-gradient(90deg,#cfe8dc 0 16.6%,#e7a39b 16.6% 83.3%,#cfe8dc 83.3%)' : '#cfe8dc' },
    { name: 'Valley', detail: stale ? 'Stale count' : 'Open', paint: stale ? '#f3ddb0' : '#cfe8dc' },
    { name: 'Ridge', detail: 'Open', paint: '#cfe8dc' },
  ];
  return <section className="card analysis-card">
    <header className="card-head">
      <h2>Road window</h2>
      <span className="viz-sub">Cursor at H{String(hour).padStart(2, '0')}</span>
    </header>
    <div className="tracks">
      {tracks.map((track) => <div className="track-row" key={track.name}>
        <span><b>{track.name}</b><small>{track.detail}</small></span>
        <span className="track"><i style={{ background: track.paint }} /><em style={{ left: (hour / 72) * 100 + '%' }} /></span>
      </div>)}
    </div>
    <p className="viz-note">Green is passable. Red is a verified closure. The mark is the replay hour.</p>
  </section>;
}
