import { ArrowUpRight, Bell, Check, ClipboardList, CloudRain, Package, Truck } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from './Operations';

const categories = ['All', 'Access', 'Inventory', 'Field reports', 'Shipments'] as const;
type Category = Exclude<typeof categories[number], 'All'>;
export type OperationsAlert = {
  id: string;
  category: Category;
  severity: 'Critical' | 'Watch';
  title: string;
  detail: string;
  timing: string;
  action: { label: string; run: () => void };
};
const icons = { Access: CloudRain, Inventory: Package, 'Field reports': ClipboardList, Shipments: Truck };

export function AlertsInbox({ alerts, seen, toggle }: {
  alerts: OperationsAlert[];
  seen: ReadonlySet<string>;
  toggle: (id: string) => void;
}) {
  const [category, setCategory] = useState<typeof categories[number]>('All');
  const [includeSeen, setIncludeSeen] = useState(false);
  const visible = alerts.filter((alert) => (category === 'All' || alert.category === category) && (includeSeen || !seen.has(alert.id)));
  const count = (value: typeof categories[number]) => alerts.filter((alert) => !seen.has(alert.id) && (value === 'All' || alert.category === value)).length;
  const [selectedId,setSelectedId]=useState('');
  const selected=visible.find(alert=>alert.id===selectedId) ?? visible[0];
  return <section className="decision-room">
    <header className="room-bar"><h2>Alert inbox</h2><span>{count('All')} awaiting review</span><label><input type="checkbox" checked={includeSeen} onChange={e=>setIncludeSeen(e.target.checked)}/> Include acknowledged</label></header>
    <div className="room-filters">{categories.map(name=><button key={name} aria-pressed={category===name} onClick={()=>setCategory(name)}>{name} <small>{count(name)}</small></button>)}</div>
    {selected ? <div className="room-split"><nav className="room-list" aria-label="Alerts">{visible.map(alert=>{const Icon=icons[alert.category];return <button key={alert.id} aria-pressed={selected.id===alert.id} onClick={()=>setSelectedId(alert.id)}><Icon size={18}/><span><b>{alert.title}</b><small>{alert.category} · {alert.timing}</small></span>{seen.has(alert.id)?<Check size={14}/>:<i className={'room-dot '+alert.severity}/>}</button>})}</nav>
      <article className="room-detail"><span className={'tag-call '+(selected.severity==='Critical'?'stop':'wait')}><i/>{selected.severity}</span><h2>{selected.title}</h2><p>{selected.detail}</p>
      <dl className="room-fields">{[['Source',selected.category],['Timing',selected.timing],['Review status',seen.has(selected.id)?'Acknowledged':'Awaiting review']].map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      <footer className="room-actions"><button className="btn black" onClick={selected.action.run}>{selected.action.label}<ArrowUpRight size={14}/></button><button className="btn" onClick={()=>toggle(selected.id)}>{seen.has(selected.id)?<Bell size={14}/>:<Check size={14}/>} {seen.has(selected.id)?'Mark unread':'Acknowledge'}</button></footer></article>
    </div>:<EmptyState title="No alerts in this view" detail="Choose another category or include acknowledged alerts."/>}
  </section>;
}
