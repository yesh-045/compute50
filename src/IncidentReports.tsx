import { useState, type FormEvent } from 'react';
import { ClipboardList, TriangleAlert } from 'lucide-react';
import { EmptyState, OperationsSection } from './Operations';
import { fleet, formatHour, incidentKinds, type Drivers, type Incident, type Truck } from './deliveryOperations';
import { posts, type Approved } from './model';

export type IncidentDraft = { bookingId?: string; truck?: Truck };
export type IncidentAction = 'review' | 'restrict' | 'resolve';

export function IncidentReports({ draft, hour, incidents, bookings, drivers, pending, add, act }: {
  draft: IncidentDraft; hour: number; incidents: Incident[]; bookings: Approved[]; drivers: Drivers; pending: boolean;
  add: (incident: Incident) => void; act: (id: string, action: IncidentAction) => void;
}) {
  const [kind, setKind] = useState<Incident['kind']>('road');
  const [bookingId, setBookingId] = useState(draft.bookingId ?? '');
  const [truck, setTruck] = useState<Truck | ''>(draft.truck ?? '');
  const [filter, setFilter] = useState<'Open' | 'Resolved' | 'All'>('Open');
  const [notice, setNotice] = useState('');
  const booking = bookings.find(load => load.id === bookingId);
  const visible = incidents.filter(incident => filter === 'All' || (filter === 'Resolved') === (incident.status === 'Resolved'));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const reporter = String(fields.get('reporter') ?? '').trim();
    const description = String(fields.get('description') ?? '').trim();
    const vehicle = (booking?.vehicle as Truck | undefined) ?? (truck || undefined);
    if (!reporter || !description || (kind === 'vehicle' && !vehicle)) {
      setNotice('Enter a reporter and description, and select a truck for a breakdown.');
      return;
    }
    add({ id: crypto.randomUUID(), kind, severity: fields.get('severity') === 'Urgent' ? 'Urgent' : 'Standard',
      hour: Number(fields.get('hour')), post: booking?.post ?? Number(fields.get('post')), truck: vehicle,
      bookingId: booking?.id, reporter, description, status: 'Reported' });
    form.reset();
    setFilter('Open');
    setNotice('Incident submitted for review.');
  }

  return <div className="delivery-columns incident-workspace">
    <OperationsSection title="Report an incident" icon={TriangleAlert}>
      <form className="delivery-form" onSubmit={submit}>
        <label>Incident type<select value={kind} onChange={event => setKind(event.target.value as Incident['kind'])}>
          {Object.entries(incidentKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Priority<select name="severity"><option>Standard</option><option>Urgent</option></select></label>
        <label>Related load<select value={bookingId} onChange={event => setBookingId(event.target.value)}>
          <option value="">No related load</option>
          {bookings.map(load => <option key={load.id} value={load.id}>{load.vehicle} · {posts[load.post].name} · {formatHour(load.departure)}</option>)}
        </select></label>
        {booking ? <p>At {posts[booking.post].name} · {booking.vehicle}</p> : <>
          <label>Post<select name="post">{posts.map((post, index) => <option key={post.name} value={index}>{post.name}</option>)}</select></label>
          <label>Vehicle<select value={truck} onChange={event => setTruck(event.target.value as Truck | '')} required={kind === 'vehicle'}>
            <option value="">No vehicle selected</option>{fleet.map(vehicle => <option key={vehicle}>{vehicle}</option>)}
          </select></label>
        </>}
        <label>Incident hour<input name="hour" type="number" min={0} max={71} defaultValue={Math.min(hour, 71)} required/></label>
        <label>Reported by<input name="reporter" maxLength={80} defaultValue={truck ? drivers[truck] : undefined} required/></label>
        <label className="delivery-wide">What happened?<textarea name="description" rows={3} maxLength={600} required/></label>
        <button className="btn black">Submit incident</button>
        {notice && <p className="delivery-wide" role="status">{notice}</p>}
      </form>
    </OperationsSection>
    <OperationsSection title="Incident queue" icon={ClipboardList}>
      <div className="switch" role="group" aria-label="Incident status filter">{(['Open', 'Resolved', 'All'] as const).map(value =>
        <button key={value} type="button" aria-pressed={value === filter} onClick={() => setFilter(value)}>{value}</button>)}</div>
      {!visible.length && <EmptyState title={filter === 'Resolved' ? 'No resolved incidents' : 'No incidents in this view'} detail="New incident reports appear here for review."/>}
      <ul className="delivery-incidents">{visible.map(incident => <li key={incident.id}>
        <div className="delivery-row"><strong>{incidentKinds[incident.kind]}</strong><span className={'tag-call ' + (incident.severity === 'Urgent' && incident.status !== 'Resolved' ? 'stop' : 'quiet')}>{incident.status}</span></div>
        <small>{posts[incident.post].name} · {formatHour(incident.hour)} · {incident.reporter}{incident.truck && ` · ${incident.truck}`} · {incident.severity}</small>
        <p>{incident.description}</p>
        {incident.restriction && <small>{incident.status === 'Resolved' ? 'Restriction reviewed and resolved' : 'Restriction sent to planning'}</small>}
        {incident.status !== 'Resolved' && <div className="delivery-actions">
          {incident.status === 'Reported' && <button className="btn" onClick={() => act(incident.id,'review')}>Acknowledge</button>}
          {!incident.restriction && (incident.kind === 'road' || incident.kind === 'vehicle') && <button className="btn black" disabled={pending} onClick={() => act(incident.id,'restrict')}>
            {incident.kind === 'road' ? 'Verify road closure' : 'Confirm truck outage'}</button>}
          <button className="btn" disabled={pending && !!incident.restriction} onClick={() => act(incident.id,'resolve')}>{incident.restriction === 'closed' ? 'Confirm road reopened' : incident.restriction === 'unavailable' ? 'Confirm truck restored' : 'Resolve incident'}</button>
        </div>}
      </li>)}</ul>
    </OperationsSection>
  </div>;
}
