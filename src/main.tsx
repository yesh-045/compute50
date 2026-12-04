import './decision-room.css';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight, Bandage, Bell, CalendarRange, ChartColumn, CloudRain, Download, Droplets, Lock,
  Map as MapIcon, MoreHorizontal, Mountain, Package, PanelLeft, Plus, Radio, Search, Settings2, Tent, UserRound, Waves,
  SlidersHorizontal, Truck, Warehouse,
} from 'lucide-react';
import { OperationsMetrics, OperationsSection } from './Operations';
import { AnalyticsWorkspace } from './AnalyticsWorkspace';
import { AlertsInbox, type OperationsAlert } from './AlertsInbox';
import { ReplayStudio } from './ReplayStudio';
import { ShipmentsWorkspace } from './ShipmentsWorkspace';
import { RoutesWorkspace } from './RoutesWorkspace';
import { AccessRibbon, CoverageMatrix, CurveChart, StockForecastDots } from './Charts';
import { posts, project, scenarios, supplies, type Decision, type RecordEntry, type Scenario } from './model';
import './style.css';

type Page = 'Overview' | 'Alerts' | 'Replay' | 'Dispatch' | 'Routes' | 'Shipments' | 'Analysis' | 'Posts' | 'Depot';

const stamp = (hour: number | null) => hour === null ? '—' : 'H' + String(hour).padStart(2, '0');
const num = (value: number) => Number(value.toFixed(1)).toString();

function tally(scenario: Scenario, hour: number) {
  let hours = 0;
  let waiting = 0;
  const risk = new Set<number>();
  for (let p = 0; p < posts.length; p++) {
    for (let i = 0; i < supplies.length; i++) {
      const routine = project(p, i, scenario, false, 'routine', hour);
      hours += routine.hours;
      if (routine.hours > 0) { risk.add(p); waiting++; }
    }
  }
  return { hours, posts: risk.size, waiting };
}

function downloadQueue(rows: ReturnType<typeof makeRows>) {
  const header = ['Post', 'Area', 'Supply', 'Empty hour', 'Gap hours', 'Arrival', 'Unmet', 'Unit'];
  const lines = rows.map((row) => [row.site.name, row.site.area, row.supply.name, stamp(row.routine.first), row.routine.hours, stamp(row.routine.arrival), num(row.routine.unmet), row.supply.unit].join(','));
  const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'monsoon-ready-queue.csv';
  link.click();
  URL.revokeObjectURL(url);
}

type Row = ReturnType<typeof makeRows>[number];
type Brief = Row & { early: ReturnType<typeof project>; saved: number; travel: number; call: string; urgency: number };

function makeRows(scenario: Scenario, hour: number, records: Record<string, RecordEntry>) {
  return posts.flatMap((site, p) => supplies.map((supply, i) => ({
    site, supply, p, i,
    routine: project(p, i, scenario, false, 'routine', hour),
    surge: project(p, i, scenario, true, 'routine', hour),
    entry: records[p + ':' + i],
  }))).sort((a, b) => b.routine.hours - a.routine.hours || b.surge.hours - a.surge.hours);
}

function advise(rows: Row[], scenario: Scenario, hour: number, trucks: number): Brief[] {
  const drafted = rows.map((row) => {
    const early = project(row.p, row.i, scenario, false, 'early', hour);
    return { ...row, early, saved: Math.max(0, row.routine.hours - early.hours), travel: 8 + row.p * 2, call: 'Hold', urgency: 0 };
  });
  const take = new Set(
    drafted
      .filter((row) => !row.entry && row.early.early && row.saved > 0)
      .sort((a, b) => b.saved - a.saved || a.routine.hours - b.routine.hours)
      .slice(0, trucks)
      .map((row) => row.p + ':' + row.i),
  );
  return drafted.map((row) => {
    let call = 'Hold';
    if (row.entry?.decision === 'escalated') call = 'Escalated';
    else if (row.entry?.decision === 'early') call = 'Truck out';
    else if (row.entry) call = 'Routine booked';
    else if (!row.early.early && row.routine.hours > 0) call = 'Road blocks it';
    else if (take.has(row.p + ':' + row.i)) call = 'Ship early';
    else if (row.routine.hours > 0) call = 'Waits for a truck';
    else if (row.surge.hours > 0) call = 'Surge only';
    const urgency = call === 'Ship early' ? 5 : call === 'Road blocks it' ? 4 : call === 'Waits for a truck' ? 3 : call === 'Surge only' ? 2 : call === 'Escalated' ? 2 : 0;
    return { ...row, call, urgency };
  }).sort((a, b) => b.urgency - a.urgency || b.saved - a.saved || b.routine.hours - a.routine.hours);
}

function callClass(call: string) {
  if (call === 'Ship early' || call === 'Truck out') return 'go';
  if (call === 'Road blocks it' || call === 'Escalated') return 'stop';
  if (call === 'Waits for a truck' || call === 'Surge only') return 'wait';
  return 'quiet';
}

function PostMark({ post }: { post: number }) {
  const Icon = [Tent, Waves, Mountain][post];
  return <span className={'mark tone-' + post} aria-hidden="true"><Icon size={17} strokeWidth={1.75}/></span>;
}

function LineBoard({ lines, onReview, empty = 'Nothing in this cut needs a truck.' }: { lines: Brief[]; onReview: (post: number, item: number) => void; empty?: string }) {
  if (lines.length === 0) return <p className="empty">{empty}</p>;
  return <div className="intel">
    <div className="intel-head"><span>Line</span><span>If you wait</span><span>If a truck leaves now</span><span>If demand rises</span><span>Call</span><span /></div>
    {lines.map((line) => <div className="intel-row" key={line.p + ':' + line.i}>
      <div className="who">
        <PostMark post={line.p}/>
        <span><strong>{line.site.name}</strong><small>{line.supply.name}{line.routine.stale ? ' · stale count' : ''}</small></span>
      </div>
      <div className="cell">
        {line.routine.hours > 0
          ? <><strong>Empty {stamp(line.routine.first)}</strong><small>{line.routine.hours}h short · {num(line.routine.unmet)} {line.supply.unit} unmet</small></>
          : <><strong>Stock holds</strong><small>Typical rate stays covered</small></>}
      </div>
      <div className="cell">
        {line.early.early
          ? <><strong>Arrives {stamp(line.early.arrival)}</strong><small>{line.saved > 0 ? 'Saves ' + line.saved + 'h' : 'No hours saved'} · {line.travel}h drive</small></>
          : <><strong>Misses the window</strong><small>Shut H12–H60 · routine {stamp(line.routine.arrival)}</small></>}
      </div>
      <div className="cell">
        <strong className={line.surge.hours > line.routine.hours ? 'bad' : 'good'}>{line.surge.hours}h short</strong>
        <small>{line.surge.hours > line.routine.hours ? num(line.surge.unmet - line.routine.unmet) + ' ' + line.supply.unit + ' more unmet' : 'Surge does not add a gap'}</small>
      </div>
      <div className="cell">
        <span className={'tag-call ' + callClass(line.call)}><i />{line.call}</span>
        <small>{line.entry ? 'Recorded ' + stamp(line.entry.hour) : line.call === 'Ship early' ? 'Fits a free truck' : line.call === 'Waits for a truck' ? 'Both trucks are spoken for' : line.call === 'Road blocks it' ? 'Escalate or wait for H60' : 'No early run needed'}</small>
      </div>
      <button className="btn" onClick={() => onReview(line.p, line.i)}>Review</button>
    </div>)}
  </div>;
}

function MetricSegments({ count, total, tone, label }: { count: number; total: number; tone: string; label: string }) {
  return <span className={'metric-segments ' + tone} role="img" aria-label={label}>
    {Array.from({ length: total }, (_, index) => <i key={index} className={index < count ? 'filled' : undefined}/>)}
  </span>;
}

const sampleShipments: Record<string, RecordEntry> = {
  '0:0': { decision: 'early', hour: 0, arrival: 8 },
  '0:1': { decision: 'early', hour: 0, arrival: 8 },
  '1:0': { decision: 'routine', hour: 10, arrival: 24 },
  '2:0': { decision: 'routine', hour: 0, arrival: 0 },
  '1:2': { decision: 'escalated', hour: 0, arrival: null },
};

function App() {
  const [page, setPage] = useState<Page>('Overview');
  const [scenario, setScenario] = useState<Scenario>('Forecast closure');
  const [hour, setHour] = useState(0);
  const [post, setPost] = useState(0);
  const [item, setItem] = useState(0);
  const [postFilter, setPostFilter] = useState('all');
  const [attention, setAttention] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(false);
  const [mapFocus, setMapFocus] = useState(false);
  const [records, setRecords] = useState<Record<string, RecordEntry>>(sampleShipments);
  const [feedback, setFeedback] = useState('');
  const [seenAlerts, setSeenAlerts] = useState<Set<string>>(() => new Set());

  const navigate = (next: Page) => { setMapFocus(false); setPage(next); setMobile(false); setFeedback(''); setMenu(false); };
  const select = (p: number, i: number) => { setPost(p); setItem(i); setPostFilter(String(p)); setFeedback(''); };
  const rows = makeRows(scenario, hour, records);
  const visible = rows.filter((row) => (postFilter === 'all' || String(row.p) === postFilter) && (!attention || (row.surge.hours > 0 && !row.entry)));
  const pending = rows.filter((row) => row.surge.hours > 0 && !row.entry);
  const available = Math.max(0, 2 - Object.values(records).filter((entry) => entry.arrival !== null && hour < entry.arrival && hour >= entry.hour).length);
  const current = records[post + ':' + item];
  const completed = Object.values(records).filter(({ arrival }) => arrival !== null && arrival <= hour).length;
  const routeClosed = scenario === 'Forecast closure' && hour >= 12 && hour < 60;
  const earlyPlan = project(post, item, scenario, false, 'early', hour);
  const normalPlan = project(post, item, scenario, false, 'routine', hour);
  const now = tally(scenario, hour);
  const base = tally('Normal', hour);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && target && !['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) {
        event.preventDefault();
        document.getElementById('desk-search')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function approve(event: FormEvent, decision: Decision) {
    event.preventDefault();
    if (current || (decision !== 'escalated' && available < 1) || (decision === 'early' && !earlyPlan.early)) return;
    setRecords({
      ...records,
      [post + ':' + item]: {
        decision,
        hour,
        arrival: decision === 'escalated' ? null : decision === 'early' ? earlyPlan.arrival : normalPlan.arrival,
      },
    });
    setFeedback(decision === 'escalated' ? 'Shortage escalated. It stays on the desk until a truck is free.' : 'Dispatch approved for ' + posts[post].name + '.');
  }

  function chooseScenario(next: Scenario) {
    setSeenAlerts(new Set());
    setScenario(next);
    setHour(0);
    setRecords(sampleShipments);
    setFeedback('');
  }

  const groups: { label: string; items: { id: Page; icon: typeof Bell; badge?: number }[] }[] = [
    { label: 'Essentials', items: [
      { id: 'Overview', icon: ChartColumn },
      { id: 'Alerts', icon: Bell, badge: pending.length || undefined },
      { id: 'Replay', icon: Radio },
    ] },
    { label: 'Work', items: [
      { id: 'Dispatch', icon: Package },
      { id: 'Routes', icon: MapIcon },
      { id: 'Shipments', icon: Truck },
    ] },
    { label: 'Measure', items: [{ id: 'Analysis', icon: ChartColumn }] },
    { label: 'Account', items: [
      { id: 'Posts', icon: Warehouse, badge: posts.length },
      { id: 'Depot', icon: Settings2 },
    ] },
  ];
  const q = query.trim().toLowerCase();
  const shown = groups.map((group) => ({ ...group, items: group.items.filter((itemRow) => itemRow.id.toLowerCase().includes(q)) })).filter((group) => group.items.length);
  const delta = (value: number, invert = false) => {
    if (scenario === 'Normal' || value === 0) return <span className="delta">No change</span>;
    const worse = invert ? value < 0 : value > 0;
    return <span className={'delta ' + (worse ? 'bad' : 'good')}>{value > 0 ? '+' : '−'}{Math.abs(value)} vs clear run</span>;
  };

  const filters = <div className="filters">
    <button className="pill" onClick={() => navigate('Replay')}><CalendarRange size={14} strokeWidth={1.75} /> Replay · {stamp(hour)}</button>
    <label className="pill"><SlidersHorizontal size={14} strokeWidth={1.75} />
      <select aria-label="Post" value={postFilter} onChange={(event) => { setPostFilter(event.target.value); if (event.target.value !== 'all') setPost(Number(event.target.value)); }}>
        <option value="all">All posts</option>
        {posts.map((site, index) => <option key={site.name} value={index}>{site.name}</option>)}
      </select>
    </label>
    <div className="switch" role="group" aria-label="Queue filter">
      <button type="button" aria-pressed={!attention} onClick={() => setAttention(false)}>Active</button>
      <button type="button" aria-pressed={attention} onClick={() => setAttention(true)}>Needs action {pending.length > 0 && <i className="live-dot" />}</button>
    </div>
  </div>;

  const actions = <div className="page-head-actions">
    <button className="menu-btn btn" aria-label="Open navigation" onClick={() => setMobile(true)}><PanelLeft size={16} strokeWidth={1.75} /></button>
    {page !== 'Analysis' && <button className="btn" onClick={() => downloadQueue(visible)}><Download size={14} strokeWidth={1.75} /> Export</button>}
    <button className="btn blue" onClick={() => navigate('Replay')}><Plus size={14} strokeWidth={1.75} /> Run scenario</button>
  </div>;

  function head(title: string, extra?: ReactNode) {
    return <div className="page-head"><div className="page-head-left"><h1>{title}</h1>{extra}</div>{actions}</div>;
  }

  const briefs = advise(rows, scenario, hour, available);
  const open = briefs.filter((line) => line.urgency > 0 && (postFilter === 'all' || String(line.p) === postFilter) && (!attention || (line.surge.hours > 0 && !line.entry)));
  const needing = open.filter((line) => !line.entry && line.surge.hours > 0);
  const focus = briefs.find((line) => line.p === post && line.i === item) ?? briefs[0];
  const review = (p: number, i: number) => { select(p, i); navigate('Dispatch'); };
  const routeFor = (p: number) => { setPost(p); navigate('Routes'); setMapFocus(true); };
  const alertLines = open.filter((line) => !line.entry);
  const inbox: OperationsAlert[] = [];
  if (scenario === 'Forecast closure' && hour < 60) {
    inbox.push({
      id: routeClosed ? 'foothill-closure' : 'foothill-forecast',
      category: 'Access', severity: routeClosed ? 'Critical' : 'Watch',
      title: routeClosed ? 'Foothill access closed' : 'Foothill closure forecast',
      detail: routeClosed ? 'The road is closed in the replay until H60. Routine arrival is H68.' : 'Road is open now. An early departure needs to reach the post before H12.',
      timing: routeClosed ? 'Closure confirmed H12' : 'Closure window H12–H60',
      action: { label: 'View route', run: () => routeFor(0) },
    });
  }
  for (const line of alertLines) {
    const routineGap = line.routine.hours > 0;
    const first = routineGap ? line.routine.first : line.surge.first;
    inbox.push({
      id: 'inventory:' + line.p + ':' + line.i + ':' + line.call,
      category: 'Inventory', severity: routineGap ? 'Critical' : 'Watch',
      title: line.site.name + ' · ' + line.supply.name,
      detail: routineGap
        ? line.routine.hours + 'h short and ' + num(line.routine.unmet) + ' ' + line.supply.unit + ' unmet with routine service. ' + line.call + '.'
        : 'Typical demand stays covered. Surge demand leaves ' + line.surge.hours + 'h short.',
      timing: (first !== null && first <= hour ? 'First projected gap ' : 'Projected gap starts ') + stamp(first),
      action: { label: 'Review dispatch', run: () => review(line.p, line.i) },
    });
  }
  for (const [p, site] of posts.entries()) {
    if (!rows.some((line) => line.p === p && line.routine.stale) || (postFilter !== 'all' && Number(postFilter) !== p)) continue;
    inbox.push({ id: 'count:' + p, category: 'Field reports', severity: 'Watch', title: site.name + ' stock count is stale',
      detail: 'Verify the count before relying on the stockout estimate.',
      timing: 'Late field report scenario', action: { label: 'View post inventory', run: () => { setPost(p); navigate('Posts'); } } });
  }
  for (const line of briefs) {
    if ((postFilter !== 'all' && Number(postFilter) !== line.p) || !line.entry) continue;
    const blockedTrip = routeClosed && line.p === 0 && line.entry.arrival !== null && line.entry.arrival > hour;
    if (!blockedTrip && line.entry.decision !== 'escalated') continue;
    inbox.push({ id: 'shipment:' + line.p + ':' + line.i, category: 'Shipments', severity: 'Critical',
      title: (blockedTrip ? 'Approved load under closure' : 'Shortage escalated') + ' · ' + line.site.name,
      detail: blockedTrip ? line.supply.name + ' shipment remains scheduled for ' + stamp(line.entry.arrival) + '. Confirm access before departure.' : line.supply.name + ' is escalated without an assigned shipment.',
      timing: 'Decision recorded ' + stamp(line.entry.hour), action: { label: 'View shipments', run: () => navigate('Shipments') } });
  }
  inbox.sort((a,b) => Number(b.severity === 'Critical') - Number(a.severity === 'Critical'));
  const recordsList = Object.values(records);
  const escalated = recordsList.filter((entry) => entry.decision === 'escalated').length;
  const approved = recordsList.length - escalated;
  const stalePosts = new Set(rows.filter((line) => line.routine.stale).map((line) => line.p)).size;
  const ready = briefs.filter((line) => line.call === 'Ship early');
  const blockedLines = briefs.filter((line) => line.call === 'Road blocks it');
  const waiting = briefs.filter((line) => line.call === 'Waits for a truck');
  return <div className={'shell' + (collapsed ? ' collapsed' : '')}>
    {mobile && <button className="scrim" aria-label="Close navigation" onClick={() => setMobile(false)} />}
    <aside className={'rail' + (mobile ? ' open' : '')}>
      <div className="brand">
        <span className="brand-mark"><CloudRain size={15} strokeWidth={1.75} /></span>
        <strong>Monsoon Ready</strong>
        <button className="icon-btn" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}><PanelLeft size={16} strokeWidth={1.75} /></button>
      </div>
      <label className="search"><Search size={14} strokeWidth={1.75} /><input id="desk-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search sections" /><kbd>/</kbd></label>
      <nav aria-label="Primary">
        {shown.length === 0 && <p className="group-label">No sections</p>}
        {shown.map((group) => <div key={group.label}>
          <div className="group-label">{group.label}</div>
          {group.items.map(({ id, icon: Icon, badge }) => <button key={id} className="nav-btn" aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)} title={id}>
            <Icon size={16} strokeWidth={1.75} /><span className="nav-label">{id}</span>{badge ? <span className="badge">{badge}</span> : null}
          </button>)}
        </div>)}
      </nav>
      <div className="rail-bottom">
        <div className="user-row">
          <span className="avatar" aria-hidden="true"><UserRound size={16} strokeWidth={1.75}/></span>
          <span className="user-copy"><strong>Itanagar desk</strong><small>Duty coordinator</small></span>
          <button className="icon-btn" aria-label="Desk menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal size={16} /></button>
          {menu && <div className="user-menu">
            <button type="button" onClick={() => { setHour(0); setRecords(sampleShipments); setSeenAlerts(new Set()); setFeedback(''); setMenu(false); }}>Reset this replay</button>
          </div>}
        </div>
      </div>
    </aside>
    <main data-full-workspace={page === 'Dispatch' || page === 'Alerts' || undefined} className={'workspace ' + (page === 'Overview' ? 'workspace-overview' : 'workspace-operations')}>
      {page === 'Overview' && <>
        {head('Overview', filters)}
        {routeClosed && <p className="notice"><i /> Foothill route is closed until H60. An early truck only helps if it arrives before H12 or after the road reopens.</p>}
        {scenario === 'Forecast closure' && hour < 12 && <p className="notice watch"><i /> Foothill may close at H12. The road is open in this hour.</p>}
        <div className="lead-grid">
          <article className="card">
            <div className="lead-top"><span className="ico tan"><Package size={15} strokeWidth={1.75} /></span><h2>Dispatches awaiting</h2></div>
            <div className="lead-body">
              <div>
                <p className="figure"><span>{String(pending.length).padStart(2, '0')}</span><small>requests</small></p>
                <p className="hint">{(() => { const firsts = pending.flatMap((row) => row.routine.first === null ? [] : [row.routine.first]); return firsts.length ? 'First empty hour is ' + stamp(Math.min(...firsts)) : pending.length ? 'No line in this cut runs dry' : 'Nothing is waiting on a decision'; })()}</p>
              </div>
              <div className="overview-card-action"><MetricSegments count={pending.length} total={rows.length} tone="tan" label={pending.length + ' requests awaiting review out of ' + rows.length}/>
              <button className="btn black" onClick={() => pending[0] ? (select(pending[0].p, pending[0].i), navigate('Dispatch')) : navigate('Dispatch')}>Open queue</button></div>
            </div>
          </article>
          <article className="card">
            <div className="lead-top"><span className="ico green"><Truck size={15} strokeWidth={1.75} /></span><h2>Trucks free</h2></div>
            <div className="lead-body">
              <div>
                <p className="figure"><span>{String(available).padStart(2, '0')}</span><small>of 2</small></p>
                <p className="hint"><Lock size={13} strokeWidth={1.75} /> Shared fleet for all three posts</p>
              </div>
              <div className="overview-card-action"><span className="fleet-icons" role="img" aria-label={available + ' trucks available out of two'}>{[0,1].map((index)=><i key={index} className={index < available ? 'free' : ''}><Truck size={15} strokeWidth={1.65}/></i>)}</span><button className="btn black" onClick={() => navigate('Depot')}>Fleet</button></div>
            </div>
          </article>
        </div>
        <div className="block">
          <div className="section-label"><h2>Performance</h2></div><p className="viz-note">Routine deliveries over 72 hours. Each supply that falls short at a post counts one uncovered hour for that hour. A post is at risk if any supply falls short. H marks hours since the replay began.</p>
          <div className="stat-grid">
            <article className="card stat">
              <div className="stat-top"><span className="ico blue"><ChartColumn size={15} strokeWidth={1.75} /></span><h2>Hours uncovered</h2></div>
              <p className="figure"><span>{now.hours}</span></p>
              <div className="overview-stat-foot"><p className="delta-row">{delta(now.hours - base.hours)}</p><MetricSegments count={Math.ceil(now.hours / (rows.length * 72) * 16)} total={16} tone="blue" label={now.hours + ' uncovered post–item hours'}/></div>
            </article>
            <article className="card stat">
              <div className="stat-top"><span className="ico tan"><Warehouse size={15} strokeWidth={1.75} /></span><h2>Posts at risk</h2></div>
              <p className="figure"><span>{String(now.posts).padStart(2, '0')}</span></p>
              <div className="overview-stat-foot"><p className="delta-row">{delta(now.posts - base.posts)}</p><MetricSegments count={now.posts} total={posts.length} tone="tan" label={now.posts + ' of ' + posts.length + ' posts at risk'}/></div>
            </article>
            <article className="card stat">
              <div className="stat-top"><span className="ico green"><Radio size={15} strokeWidth={1.75} /></span><h2>First shortage hour</h2></div>
              <p className="figure"><span>{stamp(rows.reduce<number | null>((best, row) => row.routine.first !== null && (best === null || row.routine.first < best) ? row.routine.first : best, null))}</span></p>
              <div className="overview-stat-foot"><p className="delta-row"><span className="delta">{rows.filter((row)=>row.routine.first !== null).sort((a,b)=>(a.routine.first ?? 72)-(b.routine.first ?? 72))[0]?.site.name ?? 'None short'}</span></p><CalendarRange size={15} strokeWidth={1.65} className="overview-calendar"/></div>
            </article>
          </div>
        </div>
        <div className="block viz">
          <CoverageMatrix records={records} post={post} item={item} scenario={scenario} hour={hour} select={(p,i)=>{setPost(p);setItem(i);}} />
          <StockForecastDots post={post} item={item} scenario={scenario} hour={hour} select={select} />
        </div>
        <div className="ops-overview-bottom">
          <section className="priority-desk"><header><h2>Dispatch priorities</h2><span>{needing.length} pending · {available} trucks free</span></header>
            {needing.length ? needing.map((line,index)=><article key={line.p+':'+line.i} className={index===0?'priority-first':''}>
              <PostMark post={line.p}/><div className="priority-name"><small>{line.site.name}</small><strong>{line.supply.name}</strong></div>
              <div className="priority-impact"><b>{line.call}</b><span>{line.routine.first === null ? line.surge.hours+' shortage hours under surge demand' : line.saved>0 ? line.saved+' shortage hours avoidable with an early load' : line.routine.hours+' shortage hours on the routine plan'}</span></div>
              <div className="priority-gap"><small>First shortage</small><strong>{stamp(line.routine.first ?? line.surge.first)}</strong></div>
              <button className={'btn '+(index===0?'black':'')} onClick={()=>review(line.p,line.i)}>Review <ArrowUpRight size={14}/></button>
            </article>):<p>No unreviewed shortage risks in this selection.</p>}
          </section>
          <div className="ops-columns">
            <OperationsSection title="Route watch" description="Access conditions at the current replay hour." icon={MapIcon}>
              {posts.map((site, index) => <button className="ops-list-row" key={site.name} onClick={()=>routeFor(index)}><span className="who"><PostMark post={index}/><span><strong>{site.name}</strong><small>{site.area}</small></span></span><span className={'tag-call ' + (index===0 && routeClosed ? 'stop' : index===0 && scenario==='Forecast closure' && hour<12 ? 'wait' : 'go')}><i/>{index===0 && routeClosed ? 'Closed' : index===0 && scenario==='Forecast closure' && hour<12 ? 'Closure watch' : 'Open'}</span><ArrowUpRight size={14}/></button>)}
            </OperationsSection>
            <OperationsSection title="Shipment snapshot" description="Coordinator decisions recorded in this replay." icon={Truck} action={{label:'Open shipments',run:()=>navigate('Shipments')}}>
              <dl className="ops-facts"><div><dt>Approved</dt><dd>{approved}</dd></div><div><dt>Arrived by this hour</dt><dd>{completed}</dd></div><div><dt>Escalated</dt><dd>{escalated}</dd></div></dl>
            </OperationsSection>
          </div>
        </div>
      </>}

      {page === 'Alerts' && <>
        {head('Alerts', filters)}
        <AlertsInbox alerts={inbox} seen={seenAlerts} toggle={(id) => setSeenAlerts((previous) => {
          const next = new Set(previous);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        })}/>
      </>}

      {page === 'Replay' && <>
        {head('Replay')}
        {(() => {
          const comparisons = Object.fromEntries(scenarios.map((name) => {
            const sample = makeRows(name, hour, {});
            const first = sample.reduce<number | null>((best, line) => line.routine.first !== null && (best === null || line.routine.first < best) ? line.routine.first : best, null);
            return [name, { hours: sample.reduce((sum, line) => sum + line.routine.hours, 0), posts: new Set(sample.filter((line) => line.routine.hours > 0).map((line) => line.p)).size, first: stamp(first) }];
          })) as Parameters<typeof ReplayStudio>[0]['comparisons'];
          return <ReplayStudio records={records} scenario={scenario} hour={hour} available={available} stats={comparisons[scenario]} comparisons={comparisons}
            setHour={setHour} choose={chooseScenario} reset={() => chooseScenario(scenario)} open={navigate}/>;
        })()}
      </>}

      {page === 'Dispatch' && <>
        {head('Dispatch')}
        <section className="decision-room">
          <header className="room-bar"><h2>Dispatch queue</h2><span>{scenario} · {stamp(hour)}</span><strong><Truck size={15}/> {available} / 2 trucks free</strong></header>
          <div className="room-split"><nav className="room-list" aria-label="Supply requests">{briefs.map(row=><button key={row.p+':'+row.i} aria-pressed={post===row.p && item===row.i} onClick={()=>select(row.p,row.i)}><PostMark post={row.p}/><span><b>{row.supply.name}</b><small>{row.site.name}</small></span><em>{row.entry?'Recorded':row.saved ? row.saved+'h gain':row.call}</em></button>)}</nav>
          <article className="room-detail"><small>{posts[post].area} / {posts[post].name}</small><h2>{supplies[item].name}</h2>
          <div className="room-meta"><span>{normalPlan.quantity} {supplies[item].unit} per load</span><span>{8+post*2}h travel</span><button className="link" onClick={()=>{navigate('Routes');setMapFocus(true);}}>View route <ArrowUpRight size={13}/></button></div>
          <h3>Projected stock availability</h3><div className="room-scale"><span>H00</span><span>H36</span><span>H72</span></div>
          {([['Early',earlyPlan],['Routine',normalPlan]] as const).map(([label,plan])=><div className="room-track" key={label}><b>{label}</b><div aria-label={label+' plan: '+plan.hours+' shortage hours'}>{plan.values.map((value,h)=><i key={h} data-short={value+1e-6<plan.rate} title={stamp(h)+' · '+num(value)+' '+supplies[item].unit}/>)}</div></div>)}
          <p className="room-caption">Green covers hourly demand. Amber marks a shortfall.</p>
          <table className="room-table"><thead><tr><th>Plan</th><th>Arrival</th><th>Shortfall</th><th>Unmet demand</th></tr></thead><tbody>{([['Early',earlyPlan],['Routine',normalPlan]] as const).map(([name,plan])=><tr key={name}><th>{name}</th><td>{stamp(plan.arrival)}</td><td>{plan.hours} h</td><td>{num(plan.unmet)} {supplies[item].unit}</td></tr>)}</tbody></table>
          <footer className="room-actions">{([['early','Approve early'],['routine','Book routine'],['escalated','Escalate']] as const).map(([decision,label])=><form key={decision} onSubmit={event=>approve(event,decision)}><button className={'btn '+(decision==='early'?'black':'')} disabled={Boolean(current)||(decision!=='escalated' && !available)||(decision==='early'&&!earlyPlan.early)}>{label}</button></form>)}</footer>
          <p className="room-caption" role="status">{feedback || (current?'Recorded decision · '+current.decision:!available?'Both trucks are committed.':!earlyPlan.early?'Early departure misses the road access window.':focus?.routine.stale?'Stock count is stale.':'')}</p></article></div></section>
      </>}

      {page === 'Routes' && <>
        {head('Routes')}
        <RoutesWorkspace scenario={scenario} hour={hour} selected={post} focus={mapFocus}
          select={(index) => { setPost(index); setMapFocus(true); }} review={review} records={records} showShipments={() => navigate('Shipments')}/>
      </>}

      {page === 'Shipments' && <>
        {head('Shipments')}
        <ShipmentsWorkspace records={records} hour={hour} available={available} review={review} route={routeFor} openDispatch={() => navigate('Dispatch')} setHour={setHour}/>
      </>}

      {page === 'Analysis' && <>
        {head('Analysis', filters)}
        <AnalyticsWorkspace lines={briefs.filter((line)=>visible.some((row)=>row.p===line.p && row.i===line.i))}
          hour={hour} post={post} item={item} select={(p,i)=>{setPost(p);setItem(i);}}
          forecast={<StockForecastDots post={post} item={item} scenario={scenario} hour={hour} select={select}/>}
          setHour={setHour}
          exportData={()=>downloadQueue(visible)}/>
      </>}

      {page === 'Posts' && <>
        {head('Posts')}
        <div className="post-grid">
          {posts.map((site, index) => {
            const lines = briefs.filter((line) => line.p === index);
            const views = lines.map((line) => line.entry && line.entry.decision !== 'escalated' && line.entry.arrival !== null
              ? project(line.p, line.i, scenario, false, line.entry.decision === 'early' ? 'early' : 'routine', line.entry.hour, line.entry.arrival)
              : line.routine);
            const cover = Math.round(views.reduce((sum, view) => sum + (72 - view.hours), 0) / views.length / 72 * 100);
            const short = views.filter((view) => view.hours > 0).length;
            const lowest = views.reduce((best, view, i) => view.values[Math.min(71, hour)] < best.stock ? { i, stock: view.values[Math.min(71, hour)] } : best, { i: 0, stock: views[0].values[Math.min(71, hour)] });
            const access = routeClosed && index === 0 ? 'Closed' : scenario === 'Forecast closure' && index === 0 ? 'Closes H12' : lines.some((line) => line.routine.stale) ? 'Stale count' : 'Open';
            const SiteIcon = [Tent, Waves, Mountain][index];
            const ico = ['tan', 'blue', 'green'][index];
            return <article className={'card dash-post' + (post === index ? ' on' : '')} key={site.name} onClick={() => setPost(index)}>
              <div className="lead-top">
                <span className={'ico ' + ico}><SiteIcon size={16} strokeWidth={1.75} /></span>
                <span><h2>{site.name}</h2><small>{site.area}</small></span>
                <span className={'pill-status ' + (access === 'Closed' ? 'stop' : access === 'Open' ? '' : 'warn')}>{access}</span>
              </div>
              <div className="lead-body">
                <div>
                  <p className="figure"><span>{cover}%</span><small>covered</small></p>
                  <p className="hint">{short ? short + ' supplies run short' : 'All three supplies hold'}</p>
                </div>
                <button className="btn black" onClick={(event) => { event.stopPropagation(); setPost(index); const worst = [...lines].sort((a, b) => b.routine.hours - a.routine.hours)[0]; select(index, worst.i); navigate('Dispatch'); }}>Open</button>
              </div>
              <CurveChart
                hour={hour}
                onHour={setHour}
                label={site.name + ' stock over 72 hours. Drag to move the replay hour.'}
                series={views.map((view, i) => ({ id: lines[i].supply.name, values: view.values, emphasis: view.hours > 0 || i === lowest.i }))}
              />
              <div className="meter-stack">
                {lines.map((line, i) => {
                  const SupplyIcon = [Package, Droplets, Bandage][line.i];
                  const view = views[i];
                  const stock = view.values[Math.min(71, hour)];
                  return <div className="supply-hit" key={line.i}>
                    <span className={'ico ' + ['tan', 'blue', 'green'][line.i]}><SupplyIcon size={14} strokeWidth={1.75} /></span>
                    <span>{line.supply.name === 'Drinking water' ? 'Water' : line.supply.name.replace(' kits', '')}</span>
                    <b className={stock + 1e-6 < view.rate ? 'bad' : 'good'}>{num(stock)} {line.supply.unit}</b>
                  </div>;
                })}
              </div>
              <button className="link" onClick={(event) => { event.stopPropagation(); setPost(index); navigate('Routes'); setMapFocus(true); }}>View on the map <ArrowUpRight size={14} /></button>
            </article>;
          })}
        </div>
        <div className="block">
          <div className="section-label">
            <div>
              <h2>{posts[post].name}</h2>
              <button className="link" onClick={() => { navigate('Routes'); setMapFocus(true); }}>{posts[post].area} <ArrowUpRight size={14} /></button>
            </div>
            <label className="scrub">{stamp(hour)}
              <input type="range" min={0} max={71} value={hour} aria-label="Replay hour" onChange={(event) => setHour(Number(event.target.value))} />
            </label>
          </div>
          <div className="supply-board">
            {briefs.filter((line) => line.p === post).map((line) => {
              const SupplyIcon = [Package, Droplets, Bandage][line.i];
              const view = line.entry && line.entry.decision !== 'escalated' && line.entry.arrival !== null
                ? project(line.p, line.i, scenario, false, line.entry.decision === 'early' ? 'early' : 'routine', line.entry.hour, line.entry.arrival)
                : line.routine;
              return <article className="card supply-tile" key={line.i}>
                <div className="lead-top">
                  <span className={'ico ' + ['tan', 'blue', 'green'][line.i]}><SupplyIcon size={16} strokeWidth={1.75} /></span>
                  <span><h2>{line.supply.name}</h2><small>{line.call}</small></span>
                </div>
                <p className="figure"><span>{num(view.values[Math.min(71, hour)])}</span><small>{line.supply.unit} on hand</small></p>
                <CurveChart
                  hour={hour}
                  onHour={setHour}
                  label={line.supply.name + ' on hand, routine and early. Drag to move the replay hour.'}
                  series={[
                    { id: 'Routine', values: view.values, emphasis: true },
                    ...(line.early.early ? [{ id: 'Early', values: line.early.values, emphasis: true, dash: true }] : []),
                  ]}
                />
                <div className="lead-body">
                  <p className="hint">{view.hours ? 'Empty ' + stamp(view.first) : 'Holds through H72'}</p>
                  <button className="btn" onClick={() => { select(post, line.i); navigate('Dispatch'); }}>Review</button>
                </div>
              </article>;
            })}
          </div>
        </div>
      </>}

      {page === 'Depot' && <>
        {head('Depot')}
        {(() => {
          const windowHours = posts.length * supplies.length * 72;
          const shortHours = briefs.reduce((sum, line) => sum + line.routine.hours, 0);
          const stocked = Math.round((1 - shortHours / windowHours) * 100);
          const liveAt = (p: number, i: number) => {
            const line = briefs.find((entry) => entry.p === p && entry.i === i)!;
            if (!line.entry || line.entry.hour > hour || line.entry.decision === 'escalated' || line.entry.arrival === null) return line.routine;
            return project(line.p, line.i, scenario, false, line.entry.decision === 'early' ? 'early' : 'routine', line.entry.hour, line.entry.arrival);
          };
          const emptyByPost = posts.map((site, p) => {
            const views = supplies.map((_, i) => liveAt(p, i));
            let running = 0;
            const values = Array.from({ length: 72 }, (_, h) => {
              running += views.filter((view) => view.values[h] + 1e-6 < view.rate).length;
              return running;
            });
            const start = views.reduce<number | null>((soonest, view) => view.first === null ? soonest : soonest === null ? view.first : Math.min(soonest, view.first), null);
            return { site, p, values, hours: values[71], start };
          });
          const outbound = Object.entries(records)
            .filter(([, entry]) => entry.decision !== 'escalated' && entry.arrival !== null && entry.hour <= hour && entry.arrival > hour)
            .map(([key, entry]) => ({ p: Number(key.split(':')[0]), i: Number(key.split(':')[1]), entry }));
          const slots = [0, 1].map((slot) => {
            const trip = outbound[slot];
            if (trip) return { slot, mode: 'out' as const, ...trip };
            return { slot, mode: 'next' as const, mission: ready[slot - outbound.length] };
          });
          return <>
            <div className="depot-top">
              <article className="card mix-card">
                <div className="lead-top"><span className="ico green"><ChartColumn size={16} strokeWidth={1.75} /></span><h2>Stocked hours</h2></div>
                <div className="donut-wrap" aria-label={stocked + ' percent of supply-hours are stocked'}>
                  <div className="donut" style={{ background: 'conic-gradient(#1c1c1f ' + stocked + '%, #eadfdc 0)' }} />
                  <div className="donut-label"><strong>{stocked}%</strong><small>stocked</small></div>
                </div>
              </article>
              {slots.map((slot) => {
                const mission = slot.mode === 'next' ? slot.mission : undefined;
                const trip = slot.mode === 'out' ? slot : undefined;
                const title = trip ? posts[trip.p].name : mission ? posts[mission.p].name : 'Truck ' + (slot.slot + 1);
                const detail = trip ? supplies[trip.i].name : mission ? supplies[mission.i].name : 'Waiting at the depot';
                const big = trip ? stamp(trip.entry.arrival) : mission ? mission.saved + 'h' : 'Free';
                const small = trip ? 'back' : mission ? 'saved if it leaves now' : 'no early run queued';
                const SiteIcon = [Tent, Waves, Mountain][trip?.p ?? mission?.p ?? 0];
                return <article className="card truck-card" key={slot.slot}>
                  <div className="lead-top">
                    <span className={'ico ' + (slot.mode === 'out' ? 'tan' : 'green')}><Truck size={16} strokeWidth={1.75} /></span>
                    <span><h2>{slot.mode === 'out' ? 'On the road' : 'Truck ' + (slot.slot + 1)}</h2><small>{slot.mode === 'out' ? 'Out' : mission ? 'Ready to send' : 'Idle'}</small></span>
                  </div>
                  <div className="lead-body">
                    <div>
                      <p className="figure"><span>{big}</span><small>{small}</small></p>
                      <p className="hint"><SiteIcon size={14} strokeWidth={1.75} /> {title} · {detail}</p>
                    </div>
                    <button className="btn black" disabled={!mission} onClick={() => mission && (select(mission.p, mission.i), navigate('Dispatch'))}>Dispatch</button>
                  </div>
                  <span className="hour-strip" style={{ ['--held' as string]: '#1c1c1f' }} aria-hidden="true">
                    {Array.from({ length: 72 }, (_, h) => {
                      const busy = trip && trip.entry.arrival !== null && h >= trip.entry.hour && h < trip.entry.arrival;
                      const proposed = !!mission && h >= hour && h < Math.min(72, hour + mission.travel);
                      return <i key={h} className={busy ? 'busy' : proposed ? 'held' : 'free'} />;
                    })}
                  </span>
                </article>;
              })}
            </div>
            <div className="block">
              <div className="section-label">
                <h2>Stock on the posts</h2>
                <small>{stamp(hour)} · simulation hour</small>
              </div>
              <div className="supply-board">
                {supplies.map((supply, index) => {
                  const lines = posts.map((_, p) => briefs.find((line) => line.p === p && line.i === index)!);
                  const live = lines.map((line) => liveAt(line.p, line.i));
                  const nowStock = live.map((view) => view.values[Math.min(71, hour)]);
                  const worst = nowStock.reduce((best, stock, p) => stock < best.stock ? { p, stock } : best, { p: 0, stock: nowStock[0] });
                  const urgent = [...lines].sort((a, b) => b.urgency - a.urgency)[0];
                  const tone = callClass(urgent.call);
                  const SupplyIcon = [Package, Droplets, Bandage][index];
                  return <article className="card supply-tile" key={supply.name}>
                    <div className="lead-top">
                      <span className={'ico ' + ['tan', 'blue', 'green'][index]}><SupplyIcon size={16} strokeWidth={1.75} /></span>
                      <span><h2>{supply.name}</h2><small>{posts[worst.p].name}</small></span>
                      <em className={'pill-status' + (tone === 'stop' ? ' stop' : tone === 'wait' || tone === 'go' ? ' warn' : '')}>{urgent.call}</em>
                    </div>
                    <p className="figure"><span>{num(worst.stock)}</span><small>{supply.unit} on hand now</small></p>
                    <CurveChart
                      hour={hour}
                      onHour={setHour}
                      label={supply.name + ' on hand across 72 hours. Drag to move the replay hour.'}
                      series={live.map((view, p) => ({ id: posts[p].name, values: view.values, emphasis: p === worst.p || view.values.slice(hour).some((value) => value + 1e-6 < view.rate) }))}
                    />
                    <div className="supply-live">
                      {lines.map((line, p) => {
                        const view = live[p];
                        const stock = nowStock[p];
                        const ahead = view.values.slice(hour).filter((value) => value + 1e-6 < view.rate).length;
                        const note = ahead === 0 ? 'Holds' : view.first !== null && view.first >= hour ? 'Empty ' + stamp(view.first) : ahead + 'h still short';
                        const SiteIcon = [Tent, Waves, Mountain][p];
                        return <button key={line.site.name} type="button" onClick={() => { select(p, index); navigate('Dispatch'); }}>
                          <span className={'ico ' + ['tan', 'blue', 'green'][p]}><SiteIcon size={14} strokeWidth={1.75} /></span>
                          <b>{line.site.name.replace(' Post', '')}<small>{num(stock)} {supply.unit}</small></b>
                          <em className={ahead ? 'bad' : 'good'}>{note}</em>
                        </button>;
                      })}
                    </div>
                  </article>;
                })}
              </div>
            </div>
            <article className="card mix-card block">
              <div className="section-label">
                <h2>Where the empty hours sit</h2>
                <span>{emptyByPost.reduce((sum, entry) => sum + entry.hours, 0)}h uncovered</span>
              </div>
              <CurveChart
                tall
                hour={hour}
                onHour={setHour}
                label="Cumulative empty supply-hours by post. Drag to move the replay hour."
                series={emptyByPost.map((entry) => ({ id: entry.site.name, values: entry.values, emphasis: entry.hours > 0 }))}
              />
              <div className="curve-axis" aria-hidden="true"><span>H00</span><span>H24</span><span>H48</span><span>H72</span></div>
              <div className="empty-board">
                {emptyByPost.map((entry) => {
                  const SiteIcon = [Tent, Waves, Mountain][entry.p];
                  return <button key={entry.site.name} type="button" onClick={() => { setPost(entry.p); navigate('Posts'); }}>
                    <span className={'ico ' + ['tan', 'blue', 'green'][entry.p]}><SiteIcon size={14} strokeWidth={1.75} /></span>
                    <span><strong>{entry.site.name}</strong><small>{entry.start === null ? 'Stock holds the full window' : 'First gap ' + stamp(entry.start)}</small></span>
                    <b className={entry.values[Math.min(71, hour)] ? 'bad' : 'good'}>{entry.values[Math.min(71, hour)] ? entry.values[Math.min(71, hour)] + 'h by ' + stamp(hour) : 'Clear'}</b>
                  </button>;
                })}
              </div>
            </article>
          </>;
        })()}
      </>}

    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
