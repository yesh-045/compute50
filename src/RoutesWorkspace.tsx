import { ArrowUpRight, ChevronRight, Clock3, Mountain, Route, Tent, Truck, Waves } from 'lucide-react';
import { useState } from 'react';
import './route-outlook.css';
import { RouteMap } from './RouteMap';
import { posts, project, supplies, shipmentQuantity, type RecordEntry, type Scenario } from './model';

const postIcons = [Tent, Waves, Mountain];
const stamp = (value: number | null) => value === null ? '—' : 'H' + String(value).padStart(2, '0');

export function RoutesWorkspace({ scenario, hour, selected, focus, select, review, records, showShipments }: {
  scenario: Scenario; hour: number; selected: number; focus: boolean;
  select: (post: number) => void; review: (post: number, supply: number) => void;
  records: Record<string, RecordEntry>; showShipments: () => void;
}) {
  const foothillClosure = scenario === 'Forecast closure';
  const statusFor = (post: number) => {
    if (post !== 0 || !foothillClosure || hour >= 60) return 'Open';
    return hour < 12 ? 'Closure watch' : 'Closed';
  };
  const site = posts[selected];
  const status = statusFor(selected);
  const SelectedIcon = postIcons[selected];
  const affectedCorridor = selected === 0 && foothillClosure;
  const [surgeView,setSurgeView]=useState(false);
  const [probe,setProbe]=useState<number|null>(null);
  const inspected=probe ?? Math.min(71,hour);
  const exposures = supplies.map((supply, index) => ({
    supply, index,
    routine: project(selected, index, scenario, false, 'routine', hour),
    early: project(selected, index, scenario, false, 'early', hour),
    surge: project(selected, index, scenario, true, 'routine', hour),
  })).sort((a,b)=>b.routine.hours-a.routine.hours || b.surge.hours-a.surge.hours);
  const movements = Object.entries(records).flatMap(([key, record]) => {
    const [post, item] = key.split(':').map(Number);
    return post === selected && record.arrival !== null ? [{ item, record, arrival: record.arrival }] : [];
  }).sort((a,b)=>a.arrival-b.arrival);
  const early = exposures[0].early;
  const routine = exposures[0].routine;
  const nextArrival = early.early ? early.arrival : routine.arrival;
  const availableArrival = nextArrival !== null && nextArrival < 72 && nextArrival >= hour ? stamp(nextArrival) : '—';
  const implication = status === 'Closed'
    ? 'Foothill reopens at H60 in this replay. Compare coverage with the routine H68 arrival.'
    : status === 'Closure watch'
      ? early.early ? 'The road is open now. An early load can reach Foothill by the H12 cutoff.' : 'A truck leaving now misses the H12 closure window. Check what stock will last until access returns.'
      : status === 'Open' && selected === 0 && foothillClosure ? 'Foothill reopened at H60 in this replay.' : 'No active road restriction for this route in the replay.';

  return <div className="routes-workspace">
    <div className="routes-grid">
      <section className="routes-map-panel" aria-label="Regional route map">
        <RouteMap post={selected} scenario={scenario} hour={hour} focus={focus} select={select}/>
        <div className="routes-legend" aria-label="Map legend"><span><i className="route-legend-selected"/> Selected</span><span><i className="route-legend-open"/> Open</span><span><i className="route-legend-watch"/> Forecast watch</span><span><i className="route-legend-closed"/> Closed</span><span><i className="route-legend-regional"/> Simulated corridor</span>{scenario==='Late field report' && <span><i className="route-legend-stale"/> Stale count</span>}{scenario==='Demand surge' && <span><i className="route-legend-demand"/> Demand surge</span>}</div>
      </section>
      <aside className="routes-rail" aria-label="Route selection and details">
        <section className="route-panel"><header><Route size={17}/><h2>Depot routes</h2></header><div className="routes-list">
          {posts.map((post,index)=>{const Icon=postIcons[index];const access=statusFor(index);return <button key={post.name} aria-pressed={index===selected} onClick={()=>select(index)}>
            <span className={'mark tone-'+index}><Icon size={16} strokeWidth={1.75}/></span>
            <span><strong>{post.name}</strong><small>{post.area}</small></span>
            <span className={'route-state '+(access==='Open'?'open':access==='Closed'?'closed':'watch')}>{access}</span><ChevronRight size={14}/>
          </button>;})}
        </div></section>
        <section className="route-panel route-detail"><header><SelectedIcon size={18}/><h2>{site.name}</h2></header>
          <dl><div><dt><Truck size={14}/> Drive time</dt><dd>{8+selected*2} h</dd></div>
            <div><dt><Clock3 size={14}/> Earliest planned arrival</dt><dd>{availableArrival}</dd></div>
            <div><dt>Routine arrival</dt><dd>{stamp(routine.arrival)}</dd></div></dl>
          <p>{implication}</p>
        </section>
      </aside>
    </div>
    <section className="route-outlook" aria-label="Route outlook">
      <header><div><h2>{site.name} outlook</h2><small>72-hour projection · routine delivery</small></div>
        <div className="outlook-mode" aria-label="Demand assumption">{['Typical demand','Surge demand'].map((label,i)=><button key={label} disabled={scenario==='Demand surge' && i===0} aria-pressed={Number(surgeView || scenario==='Demand surge')===i} onClick={()=>setSurgeView(Boolean(i))}>{label}</button>)}</div>
      </header>
      <div className="outlook-grid"><div className="outlook-tracks">
        <div className="outlook-line outlook-axis"><span>Hour</span><div>{[0,12,24,36,48,60,72].map(t=><span key={t}>{t}</span>)}</div><span>Gap</span></div>
        {['Road access',...supplies.map(s=>s.name)].map((name,row)=>{
          const exposure=exposures.find(e=>e.index===row-1);
          const run=surgeView?exposure?.surge:exposure?.routine;
          return <div className="outlook-line" key={name}><strong>{name}</strong><div className="outlook-track">
            {Array.from({length:72},(_,t)=>{
              const gap=run ? run.values[t]+1e-6<run.rate : affectedCorridor && t>=12 && t<60;
              return <i key={t} data-gap={gap} data-road={row===0}/>;
            })}
            <span className="outlook-cursor" style={{left:((inspected+.5)/72*100)+'%'}}/>
            <input type="range" min={0} max={71} aria-label={'Inspect hour for '+name} aria-valuetext={stamp(inspected)} value={inspected} onChange={e=>setProbe(Number(e.target.value))}/>
          </div><b>{run ? run.hours : affectedCorridor ? 48 : 0} h</b></div>;
        })}
        <div className="outlook-key"><span>Available</span><span>Road closed</span><span>Demand exceeds stock</span></div>
      </div><aside><header><strong>{stamp(inspected)} snapshot</strong>{probe!==null&&<button onClick={()=>setProbe(null)}>Follow replay</button>}</header>
        <small>{affectedCorridor && inspected>=12 && inspected<60 ? 'Road closed until H60':'Road open'} · projected opening stock</small>
        {supplies.map((s,i)=>{const line=exposures.find(e=>e.index===i)!;const run=surgeView?line.surge:line.routine;return <button className="outlook-supply" key={s.name} onClick={()=>review(selected,i)} aria-label={'Review '+s.name+' dispatch'}><span>{s.name}</span><b>{Number(run.values[inspected].toFixed(1))} {s.unit}</b><ArrowUpRight size={13}/></button>})}
      </aside></div>
      {movements.length>0 && <footer><Truck size={15}/><span>{movements.map(({item,arrival})=>supplies[item].name+' · '+shipmentQuantity(item)+' '+supplies[item].unit+' · '+stamp(arrival)).join(' / ')}</span><button className="btn" onClick={showShipments}>Shipments</button></footer>}
    </section>
  </div>;
}
