import { useState, type FormEvent } from 'react';
import { posts, supplies, type FieldReport, type ReportKind } from './model';

export const reportNames: Record<ReportKind, string> = {
  stock: 'Stock count', demand: 'Hourly demand', inbound: 'Confirmed external delivery',
  closed: 'Road closure', open: 'Road reopening', unavailable: 'Truck unavailable', available: 'Truck restored',
};

export function reportApplies(report: FieldReport) {
  return report.evidence === 'verified' || (report.evidence === 'forecast'
    && ['closed', 'demand', 'unavailable'].includes(report.kind));
}

const stamp = (hour: number) => 'H' + String(hour).padStart(2, '0');
type Weather = { post: string; total: number; peakHour: string; peakRain: number; fetchedAt: string };

async function readWeather(post: typeof posts[number]): Promise<Weather> {
  const [latitude, longitude] = post.point;
  const query = new URLSearchParams({ latitude: latitude.toFixed(1), longitude: longitude.toFixed(1),
    hourly: 'precipitation', forecast_hours: '72', timezone: 'Asia/Kolkata' });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Forecast unavailable');
  const { hourly } = await response.json();
  const hours: string[] = hourly?.time ?? [];
  const rain: (number | null)[] = hourly?.precipitation ?? [];
  if (hours.length !== 72 || rain.length !== hours.length || rain.some(value => typeof value !== 'number' || value < 0)) {
    throw new Error('Incomplete forecast');
  }
  const amounts = rain as number[];
  const peakRain = Math.max(...amounts);
  return { post: post.name, total: amounts.reduce((total, value) => total + value, 0),
    peakHour: hours[amounts.indexOf(peakRain)].replace('T', ' '), peakRain,
    fetchedAt: new Date().toISOString() };
}

export function FieldReportsWorkspace({ hour, reports, onAdd, onRemove, pending, protectSurge, setProtectSurge }: {
  hour: number; reports: FieldReport[]; pending: boolean;
  onAdd: (report: FieldReport) => void; onRemove: (index: number) => void;
  protectSurge: boolean; setProtectSurge: (value: boolean) => void;
}) {
  const [kind, setKind] = useState<ReportKind>('stock');
  const [message, setMessage] = useState('');
  const [source, setSource] = useState('');
  const [evidence, setEvidence] = useState<FieldReport['evidence']>('unverified');
  const [target, setTarget] = useState(posts[0].name);
  const [weatherPost, setWeatherPost] = useState(0);
  const [weather, setWeather] = useState<Weather>();
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState(false);
  const fleet = kind === 'unavailable' || kind === 'available';
  const supplyReport = kind === 'stock' || kind === 'demand' || kind === 'inbound';

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const effectiveHour = Number(fields.get('hour'));
    const limit = fields.get('until');
    const reportSource = source.trim();
    if (!reportSource || (limit && Number(limit) <= effectiveHour)) {
      setMessage(reportSource ? 'The end hour must be later than the start hour.' : 'Enter a report source.');
      return;
    }
    const report: FieldReport = {
      kind, target, hour: effectiveHour, source: reportSource,
      evidence,
      ...(supplyReport && { item: fields.get('item') as FieldReport['item'],
                           tenths: Math.round(Number(fields.get('quantity')) * 10) }),
      ...(limit && { until: Number(limit) }),
    };
    if (reports.some(previous => JSON.stringify(previous) === JSON.stringify(report))) {
      setMessage('This report is already in the log.');
      return;
    }
    onAdd(report);
    setMessage(reportApplies(report) ? 'Report recorded.' : 'Report recorded for review.');
    form.reset();
    setKind('stock');
    setSource('');
    setEvidence('unverified');
    setTarget(posts[0].name);
  }

  async function fetchWeather() {
    setWeatherLoading(true);
    setWeatherError(false);
    setWeather(undefined);
    try { setWeather(await readWeather(posts[weatherPost])); }
    catch { setWeatherError(true); }
    finally { setWeatherLoading(false); }
  }

  return <div className="field-workspace">
    <section className="card field-panel">
      <h2>Record a report</h2>
      <p>Verified reports update the simulation. Forecast restrictions and demand estimates also affect planning. Other reports stay in the log for review.</p>
      <form className="field-form" onSubmit={submit}>
        <label>Report type<select value={kind} onChange={event => {
          const next = event.target.value as ReportKind;
          const nextFleet = next === 'unavailable' || next === 'available';
          if (nextFleet !== fleet) setTarget(nextFleet ? 'Truck 01' : posts[0].name);
          setKind(next);
        }}>
          {Object.entries(reportNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>{fleet ? 'Vehicle' : 'Post'}<select value={target} onChange={event => setTarget(event.target.value)}>
          {(fleet ? ['Truck 01', 'Truck 02'] : posts.map(post => post.name)).map(name => <option key={name}>{name}</option>)}
        </select></label>
        {supplyReport && <>
          <label>Supply<select name="item">{supplies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>{kind === 'demand' ? 'Units per hour' : 'Quantity'}<input name="quantity" type="number" step={kind === 'inbound' ? 1 : 0.1} min={kind === 'inbound' ? 1 : 0} max={10000} required /></label>
        </>}
        <label>{kind === 'inbound' ? 'Arrival hour' : 'Effective hour'}<input key={hour} name="hour" type="number" min="0" max="71" defaultValue={Math.min(hour, 71)} required /></label>
        {!supplyReport && <label>End hour (optional)<input name="until" type="number" min="1" max="96" /></label>}
        <label>Evidence<select value={evidence} onChange={event => setEvidence(event.target.value as FieldReport['evidence'])}><option value="unverified">Unverified</option><option value="verified">Verified in simulation</option><option value="forecast">Forecast</option></select></label>
        <label>Source<input value={source} onChange={event => setSource(event.target.value)} required maxLength={120} placeholder="Field team or bulletin reference" /></label>
        <div className="field-actions"><button className="btn black" disabled={pending || reports.length >= 48}>Record report</button><span role="status">{message}</span></div>
      </form>
    </section>
    <section className="card field-panel">
      <h2>Regional weather</h2>
      <p>Check modelled rainfall around a post. Record a road restriction separately when you have evidence for that route.</p>
      <div className="field-actions field-weather">
        <label>Forecast location<select value={weatherPost} disabled={weatherLoading} onChange={event => {
          setWeatherPost(Number(event.target.value)); setWeather(undefined); setWeatherError(false);
        }}>{posts.map((post, index) => <option key={post.name} value={index}>{post.name}</option>)}</select></label>
        <button className="btn" disabled={weatherLoading} onClick={fetchWeather}>{weatherLoading ? 'Loading…' : 'Check forecast'}</button>
      </div>
      {weatherError && <p role="status">The weather provider is unavailable. You can still record field reports.</p>}
      {weather && <div className="field-forecast" role="status">
        <p><strong>{weather.total.toFixed(1)} mm over 72 hours</strong><br />Peak hour {weather.peakRain.toFixed(1)} mm · {weather.peakHour} IST<br />Open-Meteo · Retrieved {new Date(weather.fetchedAt).toLocaleString()}</p>
        <button className="btn" onClick={() => {
          setKind('closed'); setTarget(weather.post); setSource('Open-Meteo forecast checked ' + weather.fetchedAt); setEvidence('unverified');
        }}>Use forecast as report source</button>
      </div>}
      <h2>Planning assumptions</h2>
      <label className="field-check"><input type="checkbox" checked={protectSurge} onChange={event => setProtectSurge(event.target.checked)} disabled={pending} /> Plan for 50% higher demand</label>
      <p>Both demand cases are evaluated against the same optimized dispatches.</p>
      <h2>Report log</h2>
      {reports.length === 0 ? <p>No field reports are recorded for this workspace.</p> : <ul className="field-log">
        {reports.map((report, index) => <li key={index}><div>
          <strong>{reportNames[report.kind]} · {report.target}</strong>
          <small>{stamp(report.hour)}{report.until !== undefined && '–' + stamp(report.until)} · {report.source} · {report.evidence}</small>
          <small>{report.item && `${supplies.find(item => item.id === report.item)?.name} · ${report.tenths! / 10} · `}{reportApplies(report) ? 'Used in plan' : 'Review only'}</small>
        </div><button className="btn" aria-label={'Retract report from ' + report.source} disabled={pending} onClick={() => onRemove(index)}>Retract</button></li>)}
      </ul>}
    </section>
  </div>;
}
