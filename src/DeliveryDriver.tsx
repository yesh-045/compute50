import { useState, type FormEvent } from 'react';
import { MapPin, Package, Truck as TruckIcon, TriangleAlert } from 'lucide-react';
import { EmptyState, OperationsSection } from './Operations';
import { fleet, formatHour, shipmentState, shipmentTone, type Drivers, type Truck } from './deliveryOperations';
import { posts, supplies, usePlan, type Approved, type TripProgress } from './model';

export function DeliveryDriver({ bookings, drivers, hour, pending, update, report, route, dispatch }: {
  bookings: Approved[]; drivers: Drivers; hour: number; pending: boolean;
  update: (id: string, progress: TripProgress) => void; report: (load?: Approved, truck?: Truck) => void;
  route: (post: number) => void; dispatch: () => void;
}) {
  const [truck, setTruck] = useState<Truck>(fleet[0]);
  const [selected, setSelected] = useState('');
  const plan = usePlan();
  const loads = bookings.filter(load => load.vehicle === truck).sort((a, b) => a.departure - b.departure);
  const load = loads.find(entry => entry.id === selected) ?? loads.find(entry => entry.progress && entry.progress.returned === undefined)
    ?? loads.find(entry => !entry.progress) ?? loads.at(-1);
  const active = loads.find(entry => entry.progress && entry.progress.returned === undefined);
  const chooseTruck = (truck: Truck) => { setTruck(truck); setSelected(''); };

  return <div className="delivery-columns driver-workspace">
    <OperationsSection title="Assigned loads" icon={TruckIcon}>
      <label className="delivery-label">Vehicle<select aria-label="Vehicle" value={truck} onChange={event => chooseTruck(event.target.value as Truck)}>
        {fleet.map(vehicle => <option key={vehicle} value={vehicle}>{vehicle}{drivers[vehicle] ? ' · ' + drivers[vehicle] : ''}</option>)}
      </select></label>
      {loads.length ? <div className="delivery-list" aria-label="Assigned loads">
        {loads.map(entry => { const status = shipmentState(entry, plan); return <button key={entry.id} className="ops-list-row" aria-pressed={entry.id === load?.id} onClick={() => setSelected(entry.id)}>
          <span><strong>{posts[entry.post].name}</strong><small>{formatHour(entry.departure)} departure</small></span>
          <span className={'tag-call ' + shipmentTone(status)}>{status}</span>
        </button>; })}
      </div> : <EmptyState title="No loads assigned" detail="A coordinator’s approved load appears here under its truck."/>}
      <button className="btn" onClick={() => report(load, truck)}><TriangleAlert size={15}/> {load ? 'Report incident for this load' : 'Report incident'}</button>
    </OperationsSection>
    {load ? <DriverLoad key={load.id} load={load} hour={hour} pending={pending}
      available={!active || active.id === load.id} update={update} route={() => route(load.post)}/>
      : <OperationsSection title="Dispatch handoff" icon={Package} action={{label:'Open dispatch',run:dispatch}}><p>Approve a shipment in Dispatch to give this truck a load.</p></OperationsSection>}
  </div>;
}

function DriverLoad({ load, hour, pending, available, update, route }: {
  load: Approved; hour: number; pending: boolean; available: boolean;
  update: (id: string, progress: TripProgress) => void; route: () => void;
}) {
  const plan = usePlan();
  const progress = load.progress;
  const issue = plan.bookingIssues[load.id];
  const earliest = !progress ? load.departure : progress.delivered === undefined
    ? progress.departed + load.arrival - load.departure : progress.delivered + load.returns - load.arrival;
  const stage = !progress ? 'Record departure' : progress.delivered === undefined ? 'Confirm delivery' : 'Confirm return';
  const status = shipmentState(load, plan);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !available || (!progress && issue) || progress?.returned !== undefined) return;
    const fields = new FormData(event.currentTarget);
    const at = Number(fields.get('eventHour'));
    if (!progress) update(load.id, { departed: at });
    else if (progress.delivered === undefined) {
      const recipient = String(fields.get('recipient')).trim();
      if (!recipient) { event.currentTarget.querySelector<HTMLInputElement>('input[name="recipient"]')?.focus(); return; }
      const received = Object.fromEntries(supplies.filter(item => load.quantities[item.id]).map(item => [item.id, Number(fields.get(item.id))]));
      update(load.id, { ...progress, delivered: at, received, recipient });
    } else update(load.id, { ...progress, returned: at });
  }

  return <OperationsSection title={posts[load.post].name} description={posts[load.post].area + ' · ' + load.vehicle} icon={MapPin} action={{label:'View route',run:route}}>
    <span className={'tag-call ' + shipmentTone(status)}>{status}</span>
    {issue && <p className="notice" role="status">{issue.reason}</p>}
    <dl className="room-fields delivery-timing">
      <div><dt>Departure</dt><dd>{formatHour(progress?.departed ?? load.departure)}</dd></div>
      <div><dt>Delivery</dt><dd>{formatHour(progress?.delivered ?? load.arrival)} {progress?.delivered === undefined && 'planned'}</dd></div>
      <div><dt>Depot return</dt><dd>{formatHour(progress?.returned ?? load.returns)} {progress?.returned === undefined && 'planned'}</dd></div>
    </dl>
    <h3>Manifest</h3>
    <dl className="room-fields">{supplies.filter(item => load.quantities[item.id]).map(item => <div key={item.id}>
      <dt>{item.name} ({item.unit})</dt><dd>{load.quantities[item.id]} booked{progress?.received && ` · ${progress.received[item.id]} received`}</dd>
    </div>)}</dl>
    {progress?.recipient && <p>Received by {progress.recipient}.</p>}
    {progress?.returned === undefined && <form className="delivery-form" key={stage} onSubmit={submit}>
      <label>Actual hour<input name="eventHour" type="number" min={earliest} max={95} defaultValue={Math.min(95, Math.max(hour, earliest))} required/></label>
      {progress && progress.delivered === undefined && <>
        <label>Received by<input name="recipient" required maxLength={80}/></label>
        {supplies.filter(item => load.quantities[item.id]).map(item => <label key={item.id}>{item.name} received ({item.unit})
          <input type="number" name={item.id} min={0} max={load.quantities[item.id]} defaultValue={load.quantities[item.id]} required/>
        </label>)}
      </>}
      {!available && <p>Record the active load’s return before departing with this load.</p>}
      <button className="btn black" disabled={pending || !available || (!progress && !!issue) || earliest > 95}>{stage}</button>
    </form>}
  </OperationsSection>;
}
