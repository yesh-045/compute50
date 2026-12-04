import { useState, type ReactNode } from 'react';
import { Activity, ArrowDownToLine, ChartColumn, Grid2X2, Package, Truck } from 'lucide-react';
import { OperationsMetrics, OperationsSection } from './Operations';
import { CurveChart } from './Charts';
import { posts, supplies, type project } from './model';

type Projection = ReturnType<typeof project>;
type AnalysisLine = { p: number; i: number; routine: Projection; surge: Projection; early: Projection; saved: number; call: string };
const format = (value: number) => Number(value.toFixed(1));
const stamp = (value: number | null) => value === null ? '—' : 'H' + String(value).padStart(2,'0');

export function AnalyticsWorkspace({ lines, hour, post, item, select, forecast, exportData, setHour }: {
  lines: AnalysisLine[]; hour: number; post: number; item: number; select: (post: number, item: number) => void;
  forecast: ReactNode; exportData: () => void; setHour: (hour: number) => void;
}) {
  const [surge, setSurge] = useState(false);
  const total = (field: 'routine'|'surge') => lines.reduce((count,line)=>count+line[field].hours,0);
  const selected = lines.find((line)=>line.p===post && line.i===item);
  const ticks = [0,12,24,36,48,60,72];
  const series = (field: 'routine'|'surge') => Array.from({length:72},(_,h)=>lines.filter((line)=>line[field].values[h]+0.00001<line[field].rate).length);
  const typical = series('routine'), stress = series('surge');
  const y = (value: number) => 147 - value/Math.max(1,lines.length)*128;
  const x = (value: number) => 30 + value/72*520;
  const points = (values: number[]) => values.map((value,h)=>x(h)+','+y(value)).join(' ');
  const byPost = posts.map((site,p)=>({site, lines:lines.filter((line)=>line.p===p)})).filter((entry)=>entry.lines.length);
  const gains = [...lines].filter((line)=>line.early.early && line.saved>0).sort((a,b)=>b.saved-a.saved);
  const exposure = supplies.map((supply,i)=>{
    const group=lines.filter((line)=>line.i===i);
    return {supply, typical:group.reduce((sum,line)=>sum+line.routine.unmet,0), surge:group.reduce((sum,line)=>sum+line.surge.unmet,0)};
  });
  return <div className="analytics-workspace">
    <OperationsMetrics entries={[
      {label:'Routine shortage',value:total('routine')+' h',detail:'Total post–item hours below demand',icon:ChartColumn,tone:'tan'},
      {label:'Surge shortage',value:total('surge')+' h',detail:'Same deliveries under higher consumption',icon:Activity},
      {label:'Priority dispatch savings',value:lines.filter((line)=>line.call==='Ship early').reduce((sum,line)=>sum+line.saved,0)+' h',detail:'Potential savings on prioritized lines',icon:Truck,tone:'green'},
    ]}/>
    <div className="analytics-grid">
      <OperationsSection title="Shortage pressure over time" description="Number of post–item lines with unmet demand each hour." icon={Activity}>
        <div className="curve-key"><span><i />Routine</span><span><i className="dash" />Surge</span></div>
        <svg className="pressure-chart scrub" viewBox="0 0 570 180" role="slider" aria-valuemin={0} aria-valuemax={71} aria-valuenow={Math.min(71, hour)} aria-label={'Hourly shortage pressure. Drag to move the replay hour. Peak routine '+Math.max(0, ...typical)+' lines; peak surge '+Math.max(0, ...stress)+' lines.'} tabIndex={0}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); const box = event.currentTarget.getBoundingClientRect(); const vx = ((event.clientX - box.left) / box.width) * 570; setHour(Math.min(71, Math.max(0, Math.round((vx - 30) / 520 * 72)))); }}
          onPointerMove={(event) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) return; const box = event.currentTarget.getBoundingClientRect(); const vx = ((event.clientX - box.left) / box.width) * 570; setHour(Math.min(71, Math.max(0, Math.round((vx - 30) / 520 * 72)))); }}>
          {[...new Set([0,Math.ceil(lines.length/2),Math.max(1,lines.length)])].map(value=><g key={value}><line x1={x(0)} x2={x(72)} y1={y(value)} y2={y(value)} stroke="#ececf1"/><text x="20" y={y(value)+4} textAnchor="end">{value}</text></g>)}
          <polygon points={x(0)+',147 '+points(typical)+' '+x(71)+',147'} fill="#1c1c1f" opacity=".05"/>
          <polyline points={points(stress)} fill="none" stroke="#1c1c1f" strokeWidth="1.6" strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round"/>
          <polyline points={points(typical)} fill="none" stroke="#1c1c1f" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round"/>
          <line x1={x(hour)} x2={x(hour)} y1="13" y2="150" stroke="#1c1c1f" strokeOpacity="0.28" strokeDasharray="2 3"/>
          {ticks.map(tick=><text key={tick} x={x(tick)} y="170" textAnchor="middle">{stamp(tick)}</text>)}
        </svg>
      </OperationsSection>
      <OperationsSection title="Exposure by post and supply" description="Select a cell to inspect its stock forecast." icon={Grid2X2}>
        <div className="switch analysis-switch"><button aria-pressed={!surge} onClick={()=>setSurge(false)}>Routine</button><button aria-pressed={surge} onClick={()=>setSurge(true)}>Surge</button></div>
        <div className="ops-data-scroll"><table className="ops-table exposure-grid"><thead><tr><th>Post</th>{supplies.map(supply=><th key={supply.name}>{supply.name}</th>)}</tr></thead><tbody>
          {byPost.map(({site,lines:group})=><tr key={site.name}><th scope="row">{site.name}</th>{supplies.map((supply,i)=>{
            const line=group.find(row=>row.i===i);
            const hours=line?.[surge?'surge':'routine'].hours;
            return <td key={supply.name}>{!line ? '—' : <button className={'exposure-cell '+(hours===0?'clear':hours!>=24?'high':'warn')} aria-pressed={line.p===post&&line.i===item} aria-label={site.name+' '+supply.name+' '+hours+' shortage hours'} onClick={()=>select(line.p,line.i)}>{hours} h</button>}</td>;
          })}</tr>)}
        </tbody></table></div>
      </OperationsSection>
    </div>
    <div className="analytics-grid">
      <section aria-label="Selected stock forecast">{forecast}{selected&&<div className="analysis-selection"><span>First routine stockout <b>{stamp(selected.routine.first)}</b></span><span>Routine arrival <b>{stamp(selected.routine.arrival)}</b></span><span>Early arrival <b>{selected.early.early?stamp(selected.early.arrival):'Blocked'}</b></span></div>}</section>
      <OperationsSection title="Delivery impact" description={selected ? posts[selected.p].name + ' · ' + supplies[selected.i].name : 'Select a supply in the exposure grid.'} icon={Truck}>
        {selected && <div className="delivery-impact">
          <div className="delivery-result"><strong>{selected.early.early ? selected.saved + ' h' : 'Blocked'}</strong><span>{selected.early.early ? 'of shortage avoided by leaving now' : 'An early truck misses the road access window'}</span></div>
          <div className="delivery-hours"><span>H00</span><span>H36</span><span>H72</span></div>
          {([['Routine', selected.routine], ['Early', selected.early], ['Routine with surge', selected.surge]] as const).filter(([label])=>label!=='Early' || selected.early.early).map(([label,plan])=><div className="delivery-plan" key={label}>
            <div><b>{label}</b><span>Arrives {stamp(plan.arrival)} · {plan.hours} h short</span></div>
            <div className="delivery-track" role="img" aria-label={label+' hourly coverage, '+plan.hours+' shortage hours'}>
              {plan.values.map((stock,index)=><i key={index} data-short={stock+1e-6<plan.rate} title={stamp(index)+' · '+format(stock)+' '+supplies[selected.i].unit+' on hand'}/>)}
              <span className="delivery-cursor" style={{left:hour/72*100+'%'}}/>
            </div>
          </div>)}
          <div className="delivery-key"><span>Green = covered</span><span>Amber = shortage</span><label>Inspect hour <b>{stamp(hour)}</b><input type="range" min={0} max={72} value={hour} onChange={e=>setHour(Number(e.target.value))}/></label></div>
        </div>}
      </OperationsSection>
    </div>
    <div className="analytics-grid">
      <OperationsSection title="Where the empty hours accumulate" description="Running count of supply-hours already empty, one line per post." icon={Activity}>
        <CurveChart tall hour={hour} onHour={setHour} label="Cumulative empty supply-hours by post. Drag to move the replay hour." series={posts.map((site, p) => {
          const group = lines.filter((line) => line.p === p);
          let running = 0;
          const values = Array.from({ length: 72 }, (_, h) => {
            running += group.filter((line) => line.routine.values[h] + 1e-6 < line.routine.rate).length;
            return running;
          });
          return { id: site.name, values, emphasis: values[71] > 0 };
        })} />
        <div className="curve-axis" aria-hidden="true"><span>H00</span><span>H24</span><span>H48</span><span>H72</span></div>
        <div className="curve-key">{posts.map((site, p) => {
          const hours = lines.filter((line) => line.p === p).reduce((sum, line) => sum + line.routine.hours, 0);
          return <span key={site.name}>{site.name.replace(' Post', '')} <b className={hours ? 'bad' : 'good'}>{hours ? hours + 'h' : 'Clear'}</b></span>;
        })}</div>
      </OperationsSection>
      <OperationsSection title="Where early delivery helps" description="Projected shortage hours avoided per feasible early load." icon={Truck}>
        {gains.length===0 ? <p className="analysis-empty">No feasible early load reduces shortage hours in this selection.</p> : <div className="gain-list">{gains.map((line)=><div key={line.p+':'+line.i}><span>{posts[line.p].name} · {supplies[line.i].name}</span><b>{line.saved} h</b></div>)}</div>}
      </OperationsSection>
    </div>
    <OperationsSection title="Unmet quantities" description="Read each row in its own unit. Kits and litres are kept separate." icon={Package}>
      <div className="ops-data-scroll"><table className="ops-table"><thead><tr><th>Supply</th><th>Routine</th><th>Surge</th><th>Additional under surge</th></tr></thead><tbody>
        {exposure.map(({supply,typical,surge:stress})=><tr key={supply.name}><th scope="row">{supply.name}</th><td>{format(typical)} {supply.unit}</td><td>{format(stress)} {supply.unit}</td><td>{format(stress-typical)} {supply.unit}</td></tr>)}
      </tbody></table></div>
    </OperationsSection>
    <div className="analysis-export"><span>Simulated 72-hour projections · Includes the current filters</span><button className="btn" onClick={exportData}><ArrowDownToLine size={15}/> Download CSV</button></div>
  </div>;
}
