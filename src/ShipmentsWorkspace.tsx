import { useState } from 'react';
import { ArrowUpRight, Bandage, ChartColumn, Droplets, Mountain, Package, Tent, Truck, Waves } from 'lucide-react';
import { CurveChart } from './Charts';
import { posts, supplies, truckUnavailable, usePlan, type Approved, type RecordEntry } from './model';

const filters = ['All', 'Scheduled', 'In transit', 'Arrived', 'Escalated', 'Needs review'] as const;
type MovementStatus = Exclude<typeof filters[number], 'All'>;
const stamp = (hour: number | null) => hour === null ? '—' : 'H' + String(hour).padStart(2, '0');
const siteIcons = [Tent, Waves, Mountain];
const supplyIcons = [Package, Droplets, Bandage];
const tones = ['tan', 'blue', 'green'];

export function ShipmentsWorkspace({ records, bookings, hour, available, review, route, openDispatch, setHour, release }: {
  records: Record<string, RecordEntry>; bookings: Approved[]; hour: number; available: number;
  review: (post: number, supply: number) => void; route: (post: number) => void; openDispatch: () => void;
  setHour: (hour: number) => void; release: (id: string) => void;
}) {
  const plan = usePlan();
  const [filter, setFilter] = useState<typeof filters[number]>('All');
  const movements = Object.entries(records).map(([id, record]) => {
    const [post, item] = id.split(':').map(Number);
    const travel = record.load ? record.load.arrival - record.load.departure : 0;
    const arrival = record.arrival;
    const progress = record.load?.progress;
    const departure = progress?.departed ?? record.load?.departure ?? null;
    const issue = record.load && plan.bookingIssues[record.load.id];
    const delivered = progress ? progress.delivered !== undefined && progress.delivered <= hour : arrival !== null && hour >= arrival;
    const status: MovementStatus = issue ? 'Needs review' : arrival === null ? 'Escalated' : delivered ? 'Arrived' : departure !== null && hour < departure ? 'Scheduled' : 'In transit';
    const remaining = Array.from({ length: 72 }, (_, h) => {
      if (departure === null || arrival === null || issue?.arrivalAtRisk) return 0;
      if (h < departure) return travel;
      if (h >= arrival) return 0;
      return arrival - h;
    });
    return { id, post, item, record, arrival, departure, travel, status, remaining, issue };
  }).sort((a, b) => (a.arrival ?? 99) - (b.arrival ?? 99) || a.post - b.post);
  const visible = filter === 'All' ? movements : movements.filter((movement) => movement.status === filter);
  const count = (status: MovementStatus) => movements.filter((movement) => movement.status === status).length;
  const busy = Array.from({ length: 72 }, (_, h) => Object.keys(plan.fleetWindows).filter(truck => truckUnavailable(plan, bookings, truck, h)).length);
  const slots = ['Truck 01', 'Truck 02'].map((truck) => {
    const movementsForTruck = movements.filter((movement) => movement.record.load?.vehicle === truck);
    return movementsForTruck.find(({ issue }) => issue)
      ?? movementsForTruck.find(({ record }) => {
        const load = record.load!;
        return load.progress ? load.progress.departed <= hour && (load.progress.returned === undefined || hour < load.progress.returned)
          : load.departure <= hour && hour < load.returns;
      })
      ?? movementsForTruck.find(({ status }) => status === 'Scheduled');
  });

  return <div className="ship-desk">
    {bookings.filter(load => plan.bookingIssues[load.id]).map(load => <div className="notice" key={load.id}>
      <strong>{load.vehicle} · {posts[load.post].name}</strong> {plan.bookingIssues[load.id].reason}
      {!load.progress && hour <= load.departure
        ? <button className="btn" onClick={() => release(load.id)}>Release undeparted load</button>
        : <span> Confirm the truck’s status with the field team before reassigning it.</span>}
    </div>)}
    <div className="ship-counts">
      {(['Scheduled', 'In transit', 'Arrived', 'Escalated'] as const).map((title) => {
        const on = filter === title;
        return <button key={title} type="button" className={'card ship-count' + (on ? ' on' : '')} aria-pressed={on} onClick={() => setFilter(on ? 'All' : title)}>
          <span className="lead-top"><span className={'ico ' + (title === 'Escalated' ? 'tan' : title === 'Arrived' ? 'green' : 'blue')}><Truck size={16} strokeWidth={1.75} /></span><h2>{title}</h2></span>
          <p className="figure"><span>{String(count(title)).padStart(2, '0')}</span><small>{count(title) === 1 ? 'supply line' : 'supply lines'}</small></p>
        </button>;
      })}
    </div>

    <div className="depot-top block">
      <article className="card mix-card">
        <div className="lead-top"><span className="ico green"><ChartColumn size={16} strokeWidth={1.75} /></span><h2>Trucks unavailable</h2></div>
        <p className="figure"><span>{2 - available}</span><small>of 2 · {available} free</small></p>
        <CurveChart hour={hour} onHour={setHour} label="Unavailable trucks across 72 hours. Drag to move the replay hour." series={[{ id: 'Unavailable', values: busy, emphasis: true }]} />
      </article>
      {slots.map((trip, slot) => {
        const SiteIcon = siteIcons[trip?.post ?? 0];
        const title = trip ? posts[trip.post].name : 'Truck ' + (slot + 1);
        const detail = trip ? supplies[trip.item].name : 'Waiting at the depot';
        const returning = trip?.status === 'Arrived';
        const unavailable = truckUnavailable(plan, bookings, 'Truck 0' + (slot + 1), hour);
        const big = !trip ? unavailable ? 'Unavailable' : 'Free' : trip.issue ? 'Review' : returning ? stamp(trip.record.load!.returns) : trip.status === 'In transit' ? stamp(trip.arrival) : stamp(trip.departure);
        const small = !trip ? 'no load assigned' : trip.issue ? 'approval on hold' : returning ? 'planned depot return' : trip.status === 'In transit' ? 'expected arrival' : 'leaves';
        return <article className="card truck-card" key={slot}>
          <div className="lead-top">
            <span className={'ico ' + (trip?.status === 'In transit' ? 'tan' : 'green')}><Truck size={16} strokeWidth={1.75} /></span>
            <span><h2>{trip?.record.load?.vehicle ?? 'Truck 0' + (slot + 1)}</h2><small>{returning ? 'Returning' : trip ? trip.status : 'Idle'}</small></span>
          </div>
          <div className="lead-body">
            <div>
              <p className="figure"><span>{big}</span><small>{small}</small></p>
              <p className="hint"><SiteIcon size={14} strokeWidth={1.75} /> {title} · {detail}</p>
            </div>
            <button className="btn black" onClick={() => trip ? review(trip.post, trip.item) : openDispatch()}>{trip ? 'Review' : 'Dispatch'}</button>
          </div>
          {trip && <CurveChart hour={hour} onHour={setHour} label={title + ' hours of drive remaining'} series={[{ id: title, values: trip.remaining, emphasis: true }]} />}
        </article>;
      })}
    </div>

    <div className="block">
      <div className="section-label">
        <h2>Loads</h2>
        <label className="scrub">{stamp(hour)}
          <input type="range" min={0} max={71} value={hour} aria-label="Replay hour" onChange={(event) => setHour(Number(event.target.value))} />
        </label>
      </div>
      <div className="switch ship-switch" role="group" aria-label="Shipment status">
        {filters.map((name) => <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
      </div>
      {visible.length === 0 ? <article className="card supply-tile ship-empty">
        <div className="lead-top"><span className="ico tan"><Package size={16} strokeWidth={1.75} /></span><h2>{movements.length ? 'Nothing in this cut' : 'Depot is clear'}</h2></div>
        <p className="hint">{movements.length ? 'Another status still has loads.' : 'Approve a load in Dispatch and it shows up here with a drive curve.'}</p>
        <button className="btn black" onClick={openDispatch}>Open dispatch</button>
      </article> : <div className="supply-board">
        {visible.map((movement) => {
          const SiteIcon = siteIcons[movement.post];
          const SupplyIcon = supplyIcons[movement.item];
          const pill = movement.status === 'Escalated' || movement.issue ? ' stop' : movement.status === 'Scheduled' || movement.status === 'In transit' ? ' warn' : '';
          const now = movement.remaining[Math.min(71, hour)];
          return <article className="card supply-tile" key={movement.id}>
            <div className="lead-top">
              <span className={'ico ' + tones[movement.post]}><SiteIcon size={16} strokeWidth={1.75} /></span>
              <span><h2>{posts[movement.post].name}</h2><small>{supplies[movement.item].name}</small></span>
              <em className={'pill-status' + pill}>{movement.status}</em>
            </div>
            <p className="figure"><span>{movement.issue ? 'Held' : movement.status === 'Escalated' ? 'Held' : movement.status === 'Arrived' ? 'In' : now + 'h'}</span><small>{movement.issue ? 'needs review' : movement.status === 'Escalated' ? 'no truck' : movement.status === 'Arrived' ? 'at the post' : movement.status === 'Scheduled' ? 'until it leaves' : 'of drive left'}</small></p>
            {!movement.issue && <CurveChart hour={hour} onHour={setHour} label={posts[movement.post].name + ' ' + supplies[movement.item].name + ' drive remaining'} series={[{ id: movement.id, values: movement.remaining, emphasis: movement.status !== 'Escalated' }]} />}
            <div className="lead-body">
              <p className="hint"><SupplyIcon size={14} strokeWidth={1.75} /> {movement.status === 'Escalated' ? 'Escalated ' + stamp(movement.record.hour) : movement.record.quantity + ' ' + supplies[movement.item].unit + ' · ' + stamp(movement.departure) + '–' + stamp(movement.arrival)}</p>
              <button className="btn" onClick={() => review(movement.post, movement.item)}>Review</button>
            </div>
            <button className="link" onClick={() => route(movement.post)}>View on the map <ArrowUpRight size={14} /></button>
          </article>;
        })}
      </div>}
    </div>
  </div>;
}
