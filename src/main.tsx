import './decision-room.css';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight, Bandage, Bell, CalendarRange, ChartColumn, CloudRain, Download, Droplets, Lock,
  Map as MapIcon, MoreHorizontal, Mountain, Package, PanelLeft, Plus, Radio, Search, Settings2, Tent, UserRound, Waves,
  SlidersHorizontal, Truck, Warehouse, TriangleAlert,
} from 'lucide-react';
import { OperationsSection } from './Operations';
import { AnalyticsWorkspace } from './AnalyticsWorkspace';
import { AlertsInbox, type OperationsAlert } from './AlertsInbox';
import { ReplayStudio } from './ReplayStudio';
import { ShipmentsWorkspace } from './ShipmentsWorkspace';
import { RoutesWorkspace } from './RoutesWorkspace';
import { CoverageMatrix, CurveChart, StockForecastDots } from './Charts';
import { findLoad, isShort, PlanningContext, posts, requestPlan, roadState, scenarios, supplies, truckUnavailable, type Approved, type Decision, type DeskPlan, type FieldReport, type Projection, type RecordEntry, type Scenario, type TripProgress } from './model';
import { FieldReportsWorkspace, reportApplies, reportNames } from './FieldReportsWorkspace';
import { DeliveryCompany } from './DeliveryCompany';
import { DeliveryDriver } from './DeliveryDriver';
import { IncidentReports, type IncidentAction, type IncidentDraft } from './IncidentReports';
import { incidentKinds, type Drivers, type Incident, type Truck as FleetTruck } from './deliveryOperations';
import './field-reports.css';
import './delivery-operations.css';
import './style.css';

type Page = 'Overview' | 'Alerts' | 'Replay' | 'Dispatch' | 'Routes' | 'Shipments' | 'Analysis' | 'Posts' | 'Depot' | 'Field reports' | 'Driver' | 'Delivery company' | 'Incidents';
const workspaceLinks = { Driver: '#driver', 'Delivery company': '#delivery-company', Incidents: '#incidents' } as const;
function linkedPage(): Page {
  return (Object.keys(workspaceLinks) as (keyof typeof workspaceLinks)[]).find(page => workspaceLinks[page] === location.hash) ?? 'Overview';
}

const stamp = (hour: number | null) => hour === null ? '—' : 'H' + String(hour).padStart(2, '0');
const num = (value: number) => Number(value.toFixed(1)).toString();
const storageKey = 'compute50.workspace.v1';
type Workspace = { scenario: Scenario; hour: number; bookings: Approved[]; reports: FieldReport[];
                   escalations: Record<string, RecordEntry>; protectSurge: boolean; drivers?: Drivers; incidents?: Incident[] };

function readWorkspace(): Partial<Workspace> {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    return saved && scenarios.includes(saved.scenario) ? saved : {};
  } catch { return {}; }
}

function tally(rows: Row[]) {
  const gaps = rows.filter((line) => line.routine.hours > 0);
  return { hours: gaps.reduce((sum, line) => sum + line.routine.hours, 0),
           posts: new Set(gaps.map((line) => line.p)).size };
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
type Brief = Row & { early: Projection; saved: number; travel: number; call: string; urgency: number };

function makeRows(plan: DeskPlan, records: Record<string, RecordEntry>) {
  return posts.flatMap((site, p) => supplies.map((supply, i) => ({
    site, supply, p, i,
    routine: plan.lines[p + ':' + i].routine,
    surge: plan.lines[p + ':' + i].surge,
    entry: records[p + ':' + i],
  }))).sort((a, b) => b.routine.hours - a.routine.hours || b.surge.hours - a.surge.hours);
}

function advise(rows: Row[], plan: DeskPlan): Brief[] {
  return rows.map((row) => {
    const early = plan.lines[row.p + ':' + row.i].optimized;
    const load = findLoad(plan.optimized, row.p, row.i);
    const saved = Math.max(0, row.routine.hours - early.hours);
    let call = 'Hold';
    if (row.entry?.decision === 'escalated') call = 'Escalated';
    else if (load && saved > 0) call = 'Ship early';
    else if (row.entry?.decision === 'early') call = 'Approved';
    else if (row.entry) call = 'Routine booked';
    else if (load) call = 'Recommended';
    else if (plan.nextArrival[row.p] === null && row.routine.hours > 0) call = 'No feasible trip';
    else if (row.routine.hours > 0) call = 'Uncovered';
    else if (row.surge.hours > 0) call = 'Surge only';
    const urgency = ['Ship early', 'No feasible trip', 'Uncovered', 'Recommended', 'Surge only', 'Escalated'].indexOf(call);
    return { ...row, early, saved, travel: load ? load.arrival - load.departure : 0, call,
             urgency: urgency < 0 ? 0 : 6 - urgency };
  }).sort((a, b) => b.urgency - a.urgency || b.saved - a.saved || b.routine.hours - a.routine.hours);
}

function callClass(call: string) {
  if (['Ship early', 'Approved', 'Recommended'].includes(call)) return 'go';
  if (call === 'No feasible trip' || call === 'Escalated') return 'stop';
  if (call === 'Uncovered' || call === 'Surge only') return 'wait';
  return 'quiet';
}

function PostMark({ post }: { post: number }) {
  const Icon = [Tent, Waves, Mountain][post];
  return <span className={'mark tone-' + post} aria-hidden="true"><Icon size={17} strokeWidth={1.75}/></span>;
}

function LineBoard({ lines, onReview, empty = 'Nothing in this cut needs a truck.' }: { lines: Brief[]; onReview: (post: number, item: number) => void; empty?: string }) {
  if (lines.length === 0) return <p className="empty">{empty}</p>;
  return <div className="intel">
    <div className="intel-head"><span>Line</span><span>Routine</span><span>Optimized</span><span>If demand rises</span><span>Call</span><span /></div>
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
        {line.early.arrival !== null
          ? <><strong>Arrives {stamp(line.early.arrival)}</strong><small>{line.early.quantity} {line.supply.unit} · {line.saved > 0 ? 'Saves ' + line.saved + 'h' : line.early.hours + 'h short'}</small></>
          : <><strong>No load planned</strong><small>{line.early.hours}h short</small></>}
      </div>
      <div className="cell">
        <strong className={line.surge.hours > line.routine.hours ? 'bad' : 'good'}>{line.surge.hours}h short</strong>
        <small>{line.surge.hours > line.routine.hours ? num(line.surge.unmet - line.routine.unmet) + ' ' + line.supply.unit + ' more unmet' : 'Surge does not add a gap'}</small>
      </div>
      <div className="cell">
        <span className={'tag-call ' + callClass(line.call)}><i />{line.call}</span>
        <small>{line.entry ? 'Recorded ' + stamp(line.entry.hour) : line.travel > 0 ? line.travel + 'h drive' : ''}</small>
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

function App() {
  const [saved] = useState(readWorkspace);
  const [page, setPage] = useState<Page>(linkedPage);
  const [scenario, setScenario] = useState<Scenario>(saved.scenario ?? 'Forecast closure');
  const [hour, setHour] = useState(saved.hour ?? 0);
  const [post, setPost] = useState(0);
  const [item, setItem] = useState(0);
  const [postFilter, setPostFilter] = useState('all');
  const [attention, setAttention] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(false);
  const [mapFocus, setMapFocus] = useState(false);
  const [bookings, setBookings] = useState<Approved[]>(saved.bookings ?? []);
  const [escalations, setEscalations] = useState<Record<string, RecordEntry>>(saved.escalations ?? {});
  const [reports, setReports] = useState<FieldReport[]>(saved.reports ?? []);
  const [protectSurge, setProtectSurge] = useState(saved.protectSurge ?? false);
  const [drivers, setDrivers] = useState<Drivers>(saved.drivers ?? {});
  const [incidents, setIncidents] = useState<Incident[]>(saved.incidents ?? []);
  const [incidentDraft, setIncidentDraft] = useState<IncidentDraft>({});
  const [response, setResponse] = useState<{ scenario: Scenario; hour: number; bookings: Approved[];
    reports: FieldReport[]; protectSurge: boolean; plan: DeskPlan }>();
  const [planError, setPlanError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [seenAlerts, setSeenAlerts] = useState<Set<string>>(() => new Set());
  const solveHour = page === 'Replay' || (page === 'Shipments' && !bookings.some(load => load.progress)) ? 0 : hour;

  const navigate = (next: Page) => {
    const hash = workspaceLinks[next as keyof typeof workspaceLinks] ?? '';
    if (location.hash !== hash) history.pushState(null, '', hash || location.pathname + location.search);
    setMapFocus(false); setPage(next); setMobile(false); setFeedback(''); setMenu(false);
  };
  const select = (p: number, i: number) => { setPost(p); setItem(i); setPostFilter(String(p)); setFeedback(''); };
  const resetWorkspace = () => { setHour(0); setBookings([]); setReports([]); setEscalations({}); setProtectSurge(false); setDrivers({}); setIncidents([]); setFeedback(''); setSeenAlerts(new Set()); };

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify({ scenario, hour, bookings, reports, escalations, protectSurge, drivers, incidents } satisfies Workspace)); }
    catch { /* The current tab can still run the simulation. */ }
  }, [scenario, hour, bookings, reports, escalations, protectSurge, drivers, incidents]);

  useEffect(() => {
    const onLink = () => { setPage(linkedPage()); setMobile(false); };
    const sync = (event: StorageEvent) => {
      if (event.key !== storageKey || !event.newValue) return;
      const next = readWorkspace();
      if (next.scenario === undefined) return;
      setScenario(next.scenario); setHour(next.hour ?? 0); setBookings(next.bookings ?? []);
      setEscalations(next.escalations ?? {}); setReports(next.reports ?? []); setProtectSurge(next.protectSurge ?? false);
      setDrivers(next.drivers ?? {}); setIncidents(next.incidents ?? []);
    };
    window.addEventListener('hashchange', onLink);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('hashchange', onLink); window.removeEventListener('storage', sync); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setPlanError('');
    const timer = window.setTimeout(() => {
      requestPlan(scenario, solveHour, bookings, reports, protectSurge, controller.signal)
        .then((plan) => {
          if (!controller.signal.aborted) setResponse({ scenario, hour: solveHour, bookings, reports, protectSurge, plan });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setPlanError(error instanceof Error ? error.message : 'Dispatch plan unavailable.');
        });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scenario, solveHour, bookings, reports, protectSurge, attempt]);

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

  const plan = response?.scenario === scenario ? response.plan : undefined;
  if (!plan || !response) return <main className="workspace workspace-operations"><section className="card data-block" aria-live="polite">
    <h1>Monsoon Ready</h1><p>{planError || 'Generating the dispatch plan…'}</p>
    {planError && <button className="btn" onClick={() => setAttempt(attempt + 1)}>Retry planning</button>}
    {planError && <button className="btn" onClick={resetWorkspace}>Reset saved workspace</button>}
  </section></main>;

  const updating = response.hour !== solveHour || response.bookings !== bookings || response.reports !== reports
    || response.protectSurge !== protectSurge;
  const records = { ...escalations };
  const shipmentRecords = { ...escalations };
  for (const load of bookings) {
    supplies.forEach(({ id }, index) => {
      const quantity = load.quantities[id];
      if (!quantity) return;
      const key = load.post + ':' + index;
      const entry = { decision: load.decision, hour: load.hour, arrival: load.progress?.delivered ?? load.arrival,
                      load, quantity: load.progress?.received?.[id] ?? quantity };
      shipmentRecords[key + ':' + load.id] = entry;
      records[key] ??= entry;
    });
  }
  const rows = makeRows(plan, records);
  const visible = rows.filter((row) => (postFilter === 'all' || String(row.p) === postFilter) && (!attention || (row.surge.hours > 0 && !row.entry)));
  const pending = rows.filter((row) => row.surge.hours > 0 && !row.entry);
  const available = Object.keys(plan.fleetWindows).filter(truck => !truckUnavailable(plan, bookings, truck, hour)).length;
  const current = records[post + ':' + item];
  const completed = bookings.filter(({ id, arrival, progress }) => progress ? progress.delivered !== undefined && progress.delivered <= hour
    : arrival <= hour && !plan.bookingIssues[id]?.arrivalAtRisk).length;
  const earlyPlan = plan.lines[post + ':' + item].optimized;
  const normalPlan = plan.lines[post + ':' + item].routine;
  const proposedLoad = findLoad(plan.optimized, post, item);
  const routineLoad = findLoad(plan.routine, post, item);
  const now = tally(rows);
  const optimizedHours = Object.values(plan.lines).reduce((sum, line) => sum + line.optimized.hours, 0);
  const base = plan.comparisons.Normal;

  function approve(event: FormEvent, decision: Decision) {
    event.preventDefault();
    if (updating) return;
    if (decision === 'escalated') {
      if (current?.decision === 'escalated') return;
      setEscalations({ ...escalations, [post + ':' + item]: { decision, hour, arrival: null } });
      setFeedback('Shortage escalated for ' + posts[post].name + '.');
      return;
    }
    const load = decision === 'early' ? proposedLoad : routineLoad;
    if (!load) return;
    setEscalations(Object.fromEntries(Object.entries(escalations).filter(([key]) => {
      const [p, i] = key.split(':').map(Number);
      return p !== load.post || !load.quantities[supplies[i].id];
    })));
    setBookings([...bookings, { ...load, decision, hour }]);
    setFeedback(load.vehicle + ' booked for ' + posts[post].name + ' at ' + stamp(load.departure) + '.');
  }

  function chooseScenario(next: Scenario) {
    setSeenAlerts(new Set());
    setScenario(next);
    setHour(0);
    setBookings([]);
    setEscalations({});
    setFeedback('');
  }

  function updateProgress(id: string, progress: TripProgress) {
    if (updating || planError) return;
    setBookings(bookings.map(load => load.id === id ? { ...load, progress } : load));
    setHour(Math.min(72,Math.max(hour, progress.returned ?? progress.delivered ?? progress.departed)));
  }

  function incidentAction(id: string, action: IncidentAction) {
    const incident = incidents.find(entry => entry.id === id);
    if (!incident || incident.status === 'Resolved' || (updating && action !== 'review')) return;
    const restriction = incident.kind === 'road' ? 'closed' : incident.kind === 'vehicle' && incident.truck ? 'unavailable' : undefined;
    const target = incident.kind === 'road' ? posts[incident.post].name : incident.truck;
    const reportSource = `Incident ${id}`;
    let report: FieldReport | undefined;
    if (action === 'restrict' && restriction && target && !incident.restriction) {
      report = {kind: restriction, target, hour: incident.hour, evidence:'verified', source:reportSource};
    } else if (action === 'resolve' && incident.restriction && target) {
      const end = Math.max(hour, incident.hour);
      setReports(reports.flatMap(entry => entry.source !== reportSource ? [entry]
        : end > entry.hour ? [{ ...entry, until:end }] : []));
    }
    if (report && reports.length >= 48) { setFeedback('Retract a field report to make room before changing this restriction.'); return; }
    if (report) setReports([...reports, report]);
    setIncidents(incidents.map(entry => entry.id === id ? { ...entry,
      status: action === 'resolve' ? 'Resolved' : 'In review',
      restriction: action === 'restrict' && report ? restriction : entry.restriction } : entry));
  }

  const groups: { label: string; items: { id: Page; icon: typeof Bell; badge?: number }[] }[] = [
    { label: 'Essentials', items: [
      { id: 'Overview', icon: ChartColumn },
      { id: 'Alerts', icon: Bell, badge: pending.length || undefined },
      { id: 'Field reports', icon: Radio },
      { id: 'Replay', icon: Radio },
    ] },
    { label: 'Work', items: [
      { id: 'Dispatch', icon: Package },
      { id: 'Routes', icon: MapIcon },
      { id: 'Shipments', icon: Truck },
      { id: 'Driver', icon: Truck },
      { id: 'Delivery company', icon: Warehouse },
      { id: 'Incidents', icon: TriangleAlert, badge: incidents.filter(entry => entry.status !== 'Resolved').length || undefined },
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
    {!(page in workspaceLinks) && page !== 'Analysis' && page !== 'Field reports' && <button className="btn" onClick={() => downloadQueue(visible)}><Download size={14} strokeWidth={1.75} /> Export</button>}
    {!(page in workspaceLinks) && <button className="btn blue" onClick={() => navigate('Replay')}><Plus size={14} strokeWidth={1.75} /> Run scenario</button>}
  </div>;

  function head(title: string, extra?: ReactNode) {
    return <div className="page-head"><div className="page-head-left"><h1>{title}</h1>{extra}</div>{actions}</div>;
  }

  const briefs = advise(rows, plan);
  const open = briefs.filter((line) => line.urgency > 0 && (postFilter === 'all' || String(line.p) === postFilter) && (!attention || (line.surge.hours > 0 && !line.entry)));
  const needing = open.filter((line) => !line.entry && line.surge.hours > 0);
  const focus = briefs.find((line) => line.p === post && line.i === item) ?? briefs[0];
  const review = (p: number, i: number) => { select(p, i); navigate('Dispatch'); };
  const routeFor = (p: number) => { setPost(p); navigate('Routes'); setMapFocus(true); };
  const alertLines = open.filter((line) => !line.entry);
  const inbox: OperationsAlert[] = [];
  for (const incident of incidents) {
    if (incident.status === 'Resolved') continue;
    inbox.push({id:'incident:' + incident.id, category:'Field reports', severity:incident.severity === 'Urgent' ? 'Critical' : 'Watch',
      title:incidentKinds[incident.kind] + ' · ' + posts[incident.post].name, detail:incident.description, timing:stamp(incident.hour),
      action:{label:'Review incident',run:() => navigate('Incidents')}});
  }
  for (const [p, site] of posts.entries()) {
    const window = plan.roadWindows[p].find(window => window.end > hour && window.start < 72);
    if (!window) continue;
    const closed = window.start <= hour;
    inbox.push({ id: `access:${p}:${window.start}:${window.end}:${closed}`, category: 'Access', severity: closed ? 'Critical' : 'Watch',
      title: site.name + (closed ? ' access closed' : ' closure ahead'),
      detail: 'The planner checks both directions of the access road against this restriction.',
      timing: `${stamp(window.start)}–${stamp(window.end)}`, action: { label: 'View route', run: () => routeFor(p) } });
  }
  for (const load of bookings) {
    const issue = plan.bookingIssues[load.id];
    if (issue) inbox.push({ id: 'at-risk:' + load.id, category: 'Shipments', severity: 'Critical',
      title: load.vehicle + ' needs review', detail: issue.reason,
      timing: 'Booked for ' + stamp(load.departure), action: { label: 'Review shipment', run: () => navigate('Shipments') } });
  }
  reports.forEach((report, index) => {
    if (!reportApplies(report)) inbox.push({ id: 'report:' + index + ':' + report.source, category: 'Field reports', severity: 'Watch',
      title: reportNames[report.kind] + ' needs verification', detail: report.target + ' · ' + report.source,
      timing: stamp(report.hour), action: { label: 'View report log', run: () => navigate('Field reports') } });
  });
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
      timing: 'Count freshness', action: { label: 'Record stock count', run: () => navigate('Field reports') } });
  }
  for (const line of briefs) {
    if ((postFilter !== 'all' && Number(postFilter) !== line.p) || !line.entry) continue;
    if (line.entry.decision !== 'escalated') continue;
    inbox.push({ id: 'shipment:' + line.p + ':' + line.i, category: 'Shipments', severity: 'Critical',
      title: 'Shortage escalated · ' + line.site.name,
      detail: line.supply.name + ' needs a coordinator review.',
      timing: 'Decision recorded ' + stamp(line.entry.hour), action: { label: 'View shipments', run: () => navigate('Shipments') } });
  }
  inbox.sort((a,b) => Number(b.severity === 'Critical') - Number(a.severity === 'Critical'));
  const recordsList = Object.values(records);
  const escalated = recordsList.filter((entry) => entry.decision === 'escalated').length;
  const approved = bookings.length;
  const stalePosts = new Set(rows.filter((line) => line.routine.stale).map((line) => line.p)).size;
  return <PlanningContext.Provider value={plan}><div className={'shell' + (collapsed ? ' collapsed' : '')}>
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
            <button type="button" onClick={() => { resetWorkspace(); setMenu(false); }}>Reset workspace</button>
          </div>}
        </div>
      </div>
    </aside>
    <main data-full-workspace={page === 'Dispatch' || page === 'Alerts' || undefined} className={'workspace ' + (page === 'Overview' ? 'workspace-overview' : 'workspace-operations')}>
      {(updating || planError) && <p className="notice" role="status">{planError || 'Updating dispatch plan…'} {planError && <button className="btn" onClick={() => setAttempt(attempt + 1)}>Retry</button>}</p>}
      {page === 'Overview' && <>
        {head('Overview', filters)}
        {bookings.some(load => plan.bookingIssues[load.id]) && <p className="notice" role="status"><i /> An approved shipment needs review. <button className="btn" onClick={() => navigate('Shipments')}>Review shipments</button></p>}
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
          <div className="section-label"><h2>Performance</h2></div><p className="viz-note">The optimized plan leaves {optimizedHours} uncovered post–item hours under scenario demand. {plan.protectedSurge && 'The planner prioritized surge demand. '}The cards below show routine dispatch.</p>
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
          <CoverageMatrix post={post} item={item} scenario={scenario} hour={hour} select={(p,i)=>{setPost(p);setItem(i);}} />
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
              {posts.map((site, index) => { const state = roadState(plan, index, hour); return <button className="ops-list-row" key={site.name} onClick={()=>routeFor(index)}><span className="who"><PostMark post={index}/><span><strong>{site.name}</strong><small>{site.area}</small></span></span><span className={'tag-call ' + (state === 'Closed' ? 'stop' : state === 'Closure watch' ? 'wait' : 'go')}><i/>{state}</span><ArrowUpRight size={14}/></button>; })}
            </OperationsSection>
            <OperationsSection title="Shipment snapshot" description="Coordinator decisions recorded in this replay." icon={Truck} action={{label:'Open shipments',run:()=>navigate('Shipments')}}>
              <dl className="ops-facts"><div><dt>Approved</dt><dd>{approved}</dd></div><div><dt>Arrived by this hour</dt><dd>{completed}</dd></div><div><dt>Escalated</dt><dd>{escalated}</dd></div></dl>
            </OperationsSection>
          </div>
        </div>
      </>}

      {page === 'Field reports' && <>{head('Field reports')}<FieldReportsWorkspace hour={hour} reports={reports}
        onAdd={report => setReports([...reports, report])} onRemove={index => setReports(reports.filter((_, i) => i !== index))}
        pending={updating && !planError} protectSurge={protectSurge} setProtectSurge={setProtectSurge}/></>}

      {page === 'Driver' && <>{head('Driver')}<DeliveryDriver bookings={bookings} drivers={drivers} hour={hour} pending={updating || !!planError}
        update={updateProgress} route={routeFor} dispatch={() => navigate('Dispatch')} report={(load, truck) => {
          setIncidentDraft({ bookingId:load?.id, truck:(load?.vehicle as FleetTruck | undefined) ?? truck }); navigate('Incidents');
        }}/></>}

      {page === 'Delivery company' && <>{head('Delivery company')}<DeliveryCompany bookings={bookings} drivers={drivers} incidents={incidents} hour={hour}
        assign={(truck, driver) => setDrivers({...drivers,[truck]:driver})} dispatch={() => navigate('Dispatch')}
        reviewIncidents={() => navigate('Incidents')} shipments={() => navigate('Shipments')}/></>}

      {page === 'Incidents' && <>{head('Incidents')}{feedback && <p className="notice" role="status">{feedback}</p>}
        <IncidentReports draft={incidentDraft} hour={hour} incidents={incidents} bookings={bookings} drivers={drivers}
          pending={updating || !!planError} add={incident => setIncidents([incident,...incidents])} act={incidentAction}/></>}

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
            const comparison = plan.comparisons[name];
            return [name, { ...comparison, first: stamp(comparison.first) }];
          })) as Parameters<typeof ReplayStudio>[0]['comparisons'];
          return <ReplayStudio bookings={bookings} reports={reports} scenario={scenario} hour={hour} available={available} stats={comparisons[scenario]} comparisons={comparisons}
            setHour={setHour} choose={chooseScenario} reset={() => chooseScenario(scenario)} open={navigate}/>;
        })()}
      </>}

      {page === 'Dispatch' && <>
        {head('Dispatch')}
        <section className="decision-room">
          <header className="room-bar"><h2>Dispatch queue</h2><span>{scenario} · {stamp(hour)}</span><strong><Truck size={15}/> {available} / 2 trucks free</strong></header>
          <div className="room-split"><nav className="room-list" aria-label="Supply requests">{briefs.map(row=><button key={row.p+':'+row.i} aria-pressed={post===row.p && item===row.i} onClick={()=>select(row.p,row.i)}><PostMark post={row.p}/><span><b>{row.supply.name}</b><small>{row.site.name}</small></span><em>{row.entry?'Recorded':row.saved ? row.saved+'h gain':row.call}</em></button>)}</nav>
          <article className="room-detail"><small>{posts[post].area} / {posts[post].name}</small><h2>{supplies[item].name}</h2>
          <div className="room-meta">{proposedLoad && <><span>{proposedLoad.vehicle} · {stamp(proposedLoad.departure)}–{stamp(proposedLoad.returns)}</span><span>{Object.entries(proposedLoad.quantities).map(([id, quantity]) => { const supply = supplies.find((row) => row.id === id)!; return quantity + ' ' + supply.unit + ' ' + supply.name.toLowerCase(); }).join(' · ')}</span></>}<button className="link" onClick={()=>{navigate('Routes');setMapFocus(true);}}>View route <ArrowUpRight size={13}/></button></div>
          <h3>Projected stock availability</h3><div className="room-scale"><span>H00</span><span>H36</span><span>H72</span></div>
          {([['Optimized',earlyPlan],['Routine',normalPlan]] as const).map(([label,plan])=><div className="room-track" key={label}><b>{label}</b><div aria-label={label+' plan: '+plan.hours+' shortage hours'}>{plan.values.map((value,h)=><i key={h} data-short={isShort(plan,h)} title={stamp(h)+' · '+num(value)+' '+supplies[item].unit}/>)}</div></div>)}
          <p className="room-caption">Green covers hourly demand. Amber marks a shortfall.</p>
          <table className="room-table"><thead><tr><th>Plan</th><th>First arrival</th><th>Shortfall</th><th>Unmet demand</th></tr></thead><tbody>{([['Optimized',earlyPlan],['Routine',normalPlan]] as const).map(([name,plan])=><tr key={name}><th>{name}</th><td>{stamp(plan.arrival)}</td><td>{plan.hours} h</td><td>{num(plan.unmet)} {supplies[item].unit}</td></tr>)}</tbody></table>
          <footer className="room-actions">{([['early','Approve optimized load'],['routine','Book routine load'],['escalated','Escalate']] as const).map(([decision,label])=><form key={decision} onSubmit={event=>approve(event,decision)}><button className={'btn '+(decision==='early'?'black':'')} disabled={updating || !!planError || (decision==='escalated' ? current?.decision === 'escalated' : !(decision==='early' ? proposedLoad : routineLoad))}>{label}</button></form>)}</footer>
          <p className="room-caption" role="status">{feedback || (focus?.routine.stale ? 'Stock count is stale.' : !proposedLoad ? 'No additional load in the optimized plan.' : '')}</p></article></div></section>
      </>}

      {page === 'Routes' && <>
        {head('Routes')}
        <RoutesWorkspace scenario={scenario} hour={hour} selected={post} focus={mapFocus}
          select={(index) => { setPost(index); setMapFocus(true); }} review={review} records={shipmentRecords} showShipments={() => navigate('Shipments')}/>
      </>}

      {page === 'Shipments' && <>
        {head('Shipments')}
        <ShipmentsWorkspace records={shipmentRecords} bookings={bookings} hour={hour} available={available} review={review} route={routeFor} openDispatch={() => navigate('Dispatch')} setHour={setHour}
          release={id => { if (!updating) setBookings(bookings.filter(load => load.id !== id || load.progress)); }}/>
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
            const views = lines.map((line) => plan.lines[line.p + ':' + line.i].committed);
            const cover = Math.round(views.reduce((sum, view) => sum + (72 - view.hours), 0) / views.length / 72 * 100);
            const short = views.filter((view) => view.hours > 0).length;
            const lowest = views.reduce((best, view, i) => view.values[Math.min(71, hour)] < best.stock ? { i, stock: view.values[Math.min(71, hour)] } : best, { i: 0, stock: views[0].values[Math.min(71, hour)] });
            const state = roadState(plan, index, hour);
            const access = state === 'Open' && lines.some(line => line.routine.stale) ? 'Stale count' : state;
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
                    <b className={isShort(view, Math.min(hour, 71)) ? 'bad' : 'good'}>{num(stock)} {line.supply.unit}</b>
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
              const view = plan.lines[line.p + ':' + line.i].committed;
              return <article className="card supply-tile" key={line.i}>
                <div className="lead-top">
                  <span className={'ico ' + ['tan', 'blue', 'green'][line.i]}><SupplyIcon size={16} strokeWidth={1.75} /></span>
                  <span><h2>{line.supply.name}</h2><small>{line.call}</small></span>
                </div>
                <p className="figure"><span>{num(view.values[Math.min(71, hour)])}</span><small>{line.supply.unit} on hand</small></p>
                <CurveChart
                  hour={hour}
                  onHour={setHour}
                  label={line.supply.name + ' on hand with approved and optimized loads. Drag to move the replay hour.'}
                  series={[
                    { id: 'Approved', values: view.values, emphasis: true },
                    { id: 'Optimized', values: line.early.values, emphasis: true, dash: true },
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
          const shortHours = Object.values(plan.lines).reduce((sum, line) => sum + line.committed.hours, 0);
          const stocked = Math.round((1 - shortHours / windowHours) * 100);
          const liveAt = (p: number, i: number) => plan.lines[p + ':' + i].committed;
          const emptyByPost = posts.map((site, p) => {
            const views = supplies.map((_, i) => liveAt(p, i));
            let running = 0;
            const values = Array.from({ length: 72 }, (_, h) => {
              running += views.filter(view => isShort(view, h)).length;
              return running;
            });
            const start = views.reduce<number | null>((soonest, view) => view.first === null ? soonest : soonest === null ? view.first : Math.min(soonest, view.first), null);
            return { site, p, values, hours: values[71], start };
          });
          const slots = ['Truck 01', 'Truck 02'].map((truck) => ({
            truck,
            booked: bookings.find((load) => load.vehicle === truck && load.departure <= hour && hour < load.returns)
              ?? bookings.filter((load) => load.vehicle === truck && hour < load.departure).sort((a, b) => a.departure - b.departure)[0],
            proposed: plan.optimized.find((load) => load.vehicle === truck),
          }));
          return <>
            <div className="depot-top">
              <article className="card mix-card">
                <div className="lead-top"><span className="ico green"><ChartColumn size={16} strokeWidth={1.75} /></span><h2>Stocked hours</h2></div>
                <div className="donut-wrap" aria-label={stocked + ' percent of supply-hours are stocked'}>
                  <div className="donut" style={{ background: 'conic-gradient(#1c1c1f ' + stocked + '%, #eadfdc 0)' }} />
                  <div className="donut-label"><strong>{stocked}%</strong><small>stocked</small></div>
                </div>
              </article>
              {slots.map(({truck, booked, proposed}) => {
                const load = booked ?? proposed;
                const active = booked && booked.departure <= hour;
                const title = load ? posts[load.post].name : 'Waiting at the depot';
                const itemIndex = supplies.findIndex(({id}) => !!load?.quantities[id]);
                const unavailable = truckUnavailable(plan, bookings, truck, hour);
                const issue = booked && plan.bookingIssues[booked.id];
                const big = issue ? 'Review' : active ? stamp(booked.returns) : unavailable ? 'Unavailable' : load ? stamp(load.departure) : 'Free';
                const small = issue ? 'approval on hold' : active ? 'back at depot' : load && !unavailable ? 'departs' : '';
                const SiteIcon = [Tent, Waves, Mountain][load?.post ?? 0];
                return <article className="card truck-card" key={truck}>
                  <div className="lead-top">
                    <span className={'ico ' + (active ? 'tan' : 'green')}><Truck size={16} strokeWidth={1.75} /></span>
                    <span><h2>{truck}</h2><small>{issue ? 'Needs review' : active ? 'Out' : unavailable ? 'Unavailable' : booked ? 'Booked' : proposed ? 'Proposed' : 'Idle'}</small></span>
                  </div>
                  <div className="lead-body">
                    <div>
                      <p className="figure"><span>{big}</span><small>{small}</small></p>
                      <p className="hint"><SiteIcon size={14} strokeWidth={1.75} /> {title}</p>
                    </div>
                    <button className="btn black" disabled={!load} onClick={() => load && review(load.post, itemIndex)}>Review</button>
                  </div>
                  <span className="hour-strip" style={{ ['--held' as string]: '#1c1c1f' }} aria-hidden="true">
                    {Array.from({ length: 72 }, (_, h) => {
                      const busy = truckUnavailable(plan, bookings, truck, h);
                      const held = proposed && proposed.departure <= h && h < proposed.returns;
                      return <i key={h} className={busy ? 'busy' : held ? 'held' : 'free'} />;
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
                    <p className="hint">{plan.depotStock[supply.id]} {supply.unit} unallocated at depot</p>
                    <CurveChart
                      hour={hour}
                      onHour={setHour}
                      label={supply.name + ' on hand across 72 hours. Drag to move the replay hour.'}
                      series={live.map((view, p) => ({ id: posts[p].name, values: view.values, emphasis: p === worst.p || view.values.some((_, h) => h >= hour && isShort(view, h)) }))}
                    />
                    <div className="supply-live">
                      {lines.map((line, p) => {
                        const view = live[p];
                        const stock = nowStock[p];
                        const ahead = view.values.filter((_, h) => h >= hour && isShort(view, h)).length;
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
  </div></PlanningContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<App />);
