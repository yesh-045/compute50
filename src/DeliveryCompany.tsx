import { useState } from 'react';
import { ClipboardList, Package, Truck as TruckIcon, TriangleAlert } from 'lucide-react';
import { EmptyState, OperationsMetrics, OperationsSection } from './Operations';
import { fleet, formatHour, incidentKinds, shipmentState, shipmentTone, type Drivers, type Incident, type Truck } from './deliveryOperations';
import { posts, supplies, truckUnavailable, usePlan, type Approved } from './model';

export function DeliveryCompany({ bookings, incidents, drivers, hour, assign, dispatch, reviewIncidents, shipments }: {
  bookings: Approved[]; incidents: Incident[]; drivers: Drivers; hour: number; assign: (truck: Truck, driver: string) => void;
  dispatch: () => void; reviewIncidents: () => void; shipments: () => void;
}) {
  const plan = usePlan();
  const [filter, setFilter] = useState('All loads');
  const open = incidents.filter(incident => incident.status !== 'Resolved');
  const active = bookings.filter(load => load.progress && load.progress.returned === undefined).length;
  const free = fleet.filter(truck => !truckUnavailable(plan, bookings, truck, hour)).length;
  const visible = bookings.filter(load => filter === 'All loads' || shipmentState(load, plan) === filter);

  return <div className="delivery-company">
    <OperationsMetrics entries={[
      {label:'Trucks available',value:free,detail:`${fleet.length} trucks in the fleet`,icon:TruckIcon,tone:'green'},
      {label:'Active trips',value:active,detail:'Driver departure recorded',icon:Package},
      {label:'Open incidents',value:open.length,detail:'Awaiting resolution',icon:TriangleAlert,tone:'tan'},
    ]}/>
    <div className="delivery-columns">
      <OperationsSection title="Fleet and drivers" icon={TruckIcon}>
        <ul className="delivery-incidents">{fleet.map(truck => <li key={truck}>
          <div className="delivery-row"><strong>{truck}</strong><span>{truckUnavailable(plan, bookings, truck, hour) ? 'Unavailable' : 'Available'}</span></div>
          <form className="delivery-assign" onSubmit={event => {
            event.preventDefault(); assign(truck, String(new FormData(event.currentTarget).get('name') ?? '').trim());
          }}>
            <label className="delivery-label">Assigned driver<input name="name" key={drivers[truck]} defaultValue={drivers[truck]} maxLength={80}/></label>
            <button className="btn" aria-label={'Save driver for ' + truck}>Save</button>
          </form>
          <small role="status">{drivers[truck] ? 'Assigned to ' + drivers[truck] : 'No driver assigned'}</small>
        </li>)}</ul>
      </OperationsSection>
      <OperationsSection title="Incident watch" icon={TriangleAlert} action={{label:'Review incidents',run:reviewIncidents}}>
        {open.length ? <ul className="delivery-incidents">{open.map(incident => <li key={incident.id}>
          <strong>{incidentKinds[incident.kind]} · {posts[incident.post].name}</strong>
          <small>{incident.severity} · {incident.status} · {formatHour(incident.hour)}</small>
        </li>)}</ul> : <EmptyState title="No open incidents" detail="Driver and field reports appear here when submitted."/>}
      </OperationsSection>
    </div>
    <OperationsSection title="Dispatch board" icon={ClipboardList} action={{label:'Open dispatch',run:dispatch}}>
      <label className="delivery-label delivery-filter">Load status<select value={filter} onChange={event => setFilter(event.target.value)}>
        {['All loads','Assigned','In transit','Returning','Returned','Needs review'].map(status => <option key={status}>{status}</option>)}
      </select></label>
      {visible.length ? <div className="ops-data-scroll"><table className="ops-table delivery-table"><thead><tr>
        <th>Load</th><th>Driver</th><th>Status</th><th>Planned delivery</th><th>Driver receipt</th><th>Depot return</th>
      </tr></thead><tbody>{visible.map(load => { const status = shipmentState(load, plan); return <tr key={load.id}>
        <th scope="row">{posts[load.post].name}<small>{load.vehicle}</small></th><td>{drivers[load.vehicle as Truck] || 'Unassigned'}</td>
        <td><span className={'tag-call ' + shipmentTone(status)}>{status}</span></td><td>{formatHour(load.arrival)}</td>
        <td>{load.progress?.delivered === undefined ? 'Awaiting receipt' : <>
          {formatHour(load.progress.delivered)} · {load.progress.recipient}
          <small>{supplies.filter(item => load.quantities[item.id]).map(item => `${item.name} ${load.progress?.received?.[item.id]}/${load.quantities[item.id]} ${item.unit}`).join(' · ')}</small>
        </>}</td><td>{load.progress?.returned === undefined ? 'Awaiting return' : formatHour(load.progress.returned)}</td>
      </tr>; })}</tbody></table></div> : <EmptyState title="No matching loads" detail="Approved dispatches appear here along with updates from the driver."/>}
      {bookings.length > 0 && <button className="btn delivery-secondary" onClick={shipments}>Open shipment details</button>}
    </OperationsSection>
  </div>;
}
