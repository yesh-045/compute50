import { useEffect, useState } from 'react';
import { Activity, ArrowUpRight, Boxes, Minus, Maximize, GitBranch, Map, Pause, Play, Plus, RotateCcw, Truck, Zap } from 'lucide-react';
import './replay-editor.css';
import { posts, roadState, supplies, scenarios, usePlan, type Approved, type FieldReport, type Scenario } from './model';
import { reportApplies, reportNames } from './FieldReportsWorkspace';

type Snapshot = { hours: number; posts: number; first: string };
type ReplayProps = {
  bookings: Approved[]; reports: FieldReport[]; scenario: Scenario; hour: number; available: number; stats: Snapshot;
  comparisons: Record<Scenario, Snapshot>;
  setHour: (hour: number) => void; choose: (scenario: Scenario) => void; reset: () => void;
  open: (page: 'Routes' | 'Posts' | 'Analysis' | 'Dispatch' | 'Alerts') => void;
};
const description: Record<Scenario, string> = {
  Normal: 'Open routes and typical demand',
  'Forecast closure': 'Foothill access closes H12–H60',
  'Demand surge': 'Consumption rises to 1.5× typical',
  'Late field report': 'Valley stock count marked stale',
};
const stamp = (hour: number) => 'H' + String(hour).padStart(2, '0');

export function ReplayStudio({ bookings, reports, scenario, hour, available, stats, comparisons, setHour, choose, reset, open }: ReplayProps) {
  const plan = usePlan();
  const [playing, setPlaying] = useState(false);
  const [pane,setPane] = useState<'Stock'|'Events'|'Node'>('Stock');
  const [compare,setCompare] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [step, setStep] = useState(0);
  const closed = posts.filter((_, index) => roadState(plan, index, hour) === 'Closed').length;
  const access = closed ? `${closed} ${closed === 1 ? 'road' : 'roads'} closed`
    : posts.some((_, index) => roadState(plan, index, hour) === 'Closure watch') ? 'Closure ahead' : 'Roads open';
  const events = [{ hour: 0, name: 'Scenario starts' }, ...plan.roadWindows.flatMap((windows, post) =>
    windows.flatMap(window => [{ hour: window.start, name: posts[post].name + ' access closes' },
                              { hour: window.end, name: posts[post].name + ' access reopens' }])).filter(event => event.hour <= 72)];
  const currentEvent = events.filter((event) => event.hour <= hour).at(-1);
  const steps = [
    { name: 'Scenario inputs', kind: 'Trigger', value: scenario, icon: Zap, tone: 'source', detail: description[scenario], facts: [['Replay hour', stamp(hour)], ['Last event', currentEvent?.name ?? '—']], target: 'Alerts' as const },
    { name: 'Inventory', kind: 'Stock', value: scenario === 'Late field report' ? '1 stale count' : '9 stock lines', icon: Boxes, tone: 'stock', detail: 'Opening counts and expected deliveries establish the stock available at each post.', facts: [['Posts', '3'], ['Supply types', '3']], target: 'Posts' as const },
    { name: 'Road access', kind: 'Condition', value: access, icon: Map, tone: 'road', detail: 'Check the access timeline and review upcoming delivery windows.', facts: [['Passable routes', (3 - closed) + ' of 3'], ['Current access', access]], target: 'Routes' as const },
    { name: 'Stockout forecast', kind: 'Projection', value: stats.hours + 'h short', icon: Activity, tone: 'forecast', detail: 'Project supply by item and post. Shortage hours count each affected post–item line.', facts: [['First projected gap', stats.first], ['Posts affected', String(stats.posts)]], target: 'Analysis' as const },
    { name: 'Dispatch decision', kind: 'Output', value: available + ' trucks free', icon: Truck, tone: 'output', detail: 'Compare the optimized and routine plans, then approve a load or escalate the shortage.', facts: [['Available trucks', available + ' of 2'], ['Decision', 'Coordinator review']], target: 'Dispatch' as const },
  ];
  const selected = steps[step];
  useEffect(() => {
    if (!playing || hour >= 72) return;
    const timer = window.setTimeout(() => {
      setHour(hour + 1);
      if (hour === 71) setPlaying(false);
    }, 600 / speed);
    return () => window.clearTimeout(timer);
  }, [playing, hour, setHour, speed]);

  function jump(next: number) {
    setPlaying(false);
    setHour(Math.max(0, Math.min(72, next)));
  }

  const lines = posts.flatMap((post,p)=>supplies.map((supply,i)=>{
    const run=plan.lines[p+':'+i].committed;
    const stock=hour<72 ? run.values[hour] : Math.max(0,run.values[71]-run.rates[71]);
    return {post:post.name,p,i,supply,run,stock};
  }));
  const log=[...events, ...reports.map(report => ({hour: report.hour,
    name: `${reportNames[report.kind]} · ${report.target} · ${reportApplies(report) ? report.source : 'review only'}`})),
    ...bookings.flatMap(load => {
      const issue = plan.bookingIssues[load.id];
      if (load.progress) {
        const {departed, delivered, returned} = load.progress;
        return [
          {hour:departed,name:load.vehicle+' departed for '+posts[load.post].name},
          ...(delivered === undefined ? [] : [{hour:delivered,name:load.vehicle+' delivery confirmed'}]),
          ...(returned === undefined ? [] : [{hour:returned,name:load.vehicle+' return confirmed'}]),
          ...(issue ? [{hour:load.hour,name:load.vehicle+' booking needs review'}] : []),
        ];
      }
      return issue ? [{ hour: load.hour, name: load.vehicle + ' booking needs review' }] : [
        { hour: load.departure, name: load.vehicle+' departed for '+posts[load.post].name },
        { hour: load.arrival, name: load.vehicle+' delivered to '+posts[load.post].name },
        { hour: load.returns, name: load.vehicle+' returned to the depot' },
      ];
    }).filter(event => event.hour <= 72)];
  for(const line of lines){
    const {post,supply,run}=line;
    if(run.first!==null) log.push({hour:run.first,name:post+' · '+supply.name+' demand exceeds stock'});
  }
  const elapsed=log.filter(e=>e.hour<=hour).sort((a,b)=>b.hour-a.hour);
  const next=log.filter(e=>e.hour>hour).sort((a,b)=>a.hour-b.hour)[0];
  const positions = [[60,139],[243,60],[243,218],[439,139],[622,139]];
  const links = [
    'M123 171 C175 171 179 92 243 92', 'M123 171 C175 171 179 250 243 250',
    'M306 92 C373 92 372 164 439 164', 'M306 250 C373 250 372 178 439 178',
    'M502 171 H622',
  ];
  return <section className="rx compact-replay">
    <header className="compact-toolbar"><div className="compact-clock"><strong>{stamp(hour)}</strong><span>Simulation hour {hour} of 72<small>H = hours since start</small></span></div>
<select aria-label="Replay scenario" value={scenario} onChange={e=>{setPlaying(false);choose(e.target.value as Scenario);setStep(0);}}>{scenarios.map(name=><option key={name}>{name}</option>)}</select><div className="hour-actions"><button className="btn" title="Rewind to hour zero" aria-label="Rewind to hour zero" onClick={()=>jump(0)}><RotateCcw size={15}/></button>
        <select aria-label="Playback speed" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>{[1,2,4].map(n=><option key={n} value={n}>{n}×</option>)}</select>
        <button className="btn blue" onClick={()=>{if(hour===72)setHour(0);setPlaying(!playing);}}>{playing?<Pause size={15}/>:<Play size={15}/>} {playing?'Pause':hour===72?'Replay':'Run'}</button>
        <button className="btn" disabled={!next} onClick={()=>next&&jump(next.hour)}>Next event</button></div></header>
    <div className="compact-body"><section className="compact-stage"><header className="compact-switch"><GitBranch size={16}/><button aria-pressed={!compare} onClick={()=>setCompare(false)}>Workflow</button><button aria-pressed={compare} onClick={()=>setCompare(true)}>Compare scenarios</button></header>
    {compare ? <section className="replay-comparison ops-section"><header><span className="ico blue"><Activity size={16}/></span><div><h2>Scenario comparison</h2><p>Routine delivery outcome over the 72-hour horizon.</p></div></header>
      <div className="ops-data-scroll"><table className="ops-table"><thead><tr><th>Scenario</th><th>Shortage hours</th><th>Posts affected</th><th>First projected gap</th></tr></thead><tbody>
        {scenarios.map((name)=><tr key={name} data-selected={scenario===name}><th scope="row">{name}</th><td>{comparisons[name].hours} h</td><td>{comparisons[name].posts}</td><td>{comparisons[name].first}</td></tr>)}
      </tbody></table></div>
    </section> : <div className="rx-board">
        <div className="rx-scroll"><svg viewBox="0 0 750 345" style={{width:zoom*100+'%',minWidth:540*zoom}} aria-label="Scenario branches into inventory and road access, then joins at the stockout forecast">
          <g fill="none" stroke="#9aabb6" strokeWidth="1.8">{links.map(path=><path key={path} d={path}/>)}</g>
          {steps.map(({name,value,icon:Icon},i)=>{const [x,y]=positions[i];return <g key={name} transform={'translate('+x+' '+y+')'}>
            <foreignObject x="-48" y="-5" width="160" height="120"><button className={'rx-node n'+i} onClick={()=>{setStep(i);setPane('Node');}} aria-pressed={step===i}>
              <span><Icon size={29} strokeWidth={1.7}/></span><strong>{name}</strong><small>{value}</small></button></foreignObject>
            {i>0&&<circle cx="0" cy="32" r="4" className="rx-port"/>}{i<4&&<circle cx="63" cy="32" r="4" className="rx-port"/>}
          </g>})}
        </svg></div>
        <div className="rx-tools"><button aria-label="Zoom out" disabled={zoom<=0.75} onClick={()=>setZoom(zoom-.25)}><Minus size={14}/></button><output>{zoom*100}%</output><button aria-label="Zoom in" disabled={zoom>=2} onClick={()=>setZoom(zoom+.25)}><Plus size={14}/></button><button aria-label="Reset zoom" onClick={()=>setZoom(1)}><Maximize size={14}/></button></div>
      </div>}</section>
    <aside className="compact-dock"><nav aria-label="Replay details">{(['Stock','Events','Node'] as const).map(tab=><button key={tab} aria-pressed={pane===tab} onClick={()=>setPane(tab)}>{tab}{tab==='Events'&&<small>{elapsed.length}</small>}</button>)}</nav>
    {pane==='Stock'&&<section className="compact-stock"><h3>Stock on hand</h3><div className="ops-data-scroll"><table className="ops-table"><thead><tr><th>Post</th>{supplies.map(s=><th key={s.name}>{s.name}</th>)}</tr></thead><tbody>
        {posts.map((post,p)=><tr key={post.name}><th>{post.name}{lines.some(l=>l.p===p&&l.run.stale)&&<small>Stale count</small>}</th>{lines.filter(l=>l.p===p).map(l=><td key={l.i}><b>{Number(l.stock.toFixed(1))}</b> {l.supply.unit}<meter aria-label={post.name+' '+l.supply.name} min={0} max={Math.max(1,...l.run.values)} value={l.stock}/></td>)}</tr>)}
      </tbody></table></div></section>}
    {pane==='Events'&&<section className="hour-feed"><h3>Event history</h3><ol>{elapsed.map(e=><li key={e.hour+e.name}><time>{stamp(e.hour)}</time>{e.name}</li>)}</ol></section>}
    {pane==='Node'&&<aside className="rx-inspector replay-inspector" aria-label="Selected workflow step">
        <small>Node inspector</small><header><selected.icon size={20}/><h2>{selected.name}</h2></header>
        <p>{selected.detail}</p><dl><div><dt>Output</dt><dd>{selected.value}</dd></div>{selected.facts.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        <button className="btn" onClick={()=>open(selected.target)}>Open {selected.target.toLowerCase()} <ArrowUpRight size={14}/></button>
      </aside>}</aside></div>
    <footer><Truck size={16}/><strong>Next event</strong><span>{next ? stamp(next.hour)+' · '+next.name.replace('received','receives') : 'No further events in this simulation'}</span></footer>
  </section>;
}
