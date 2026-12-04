import type { LucideIcon } from 'lucide-react';
import { ArrowUpRight, CircleCheck } from 'lucide-react';

export function OperationsMetrics({ entries }: { entries: { label: string; value: string | number; detail: string; icon: LucideIcon; tone?: 'blue' | 'green' | 'tan' }[] }) {
  return <div className="ops-metrics">{entries.map(({ label, value, detail, icon: Icon, tone = 'blue' }) =>
    <article className="ops-metric" key={label}>
      <div><span className={'ico ' + tone}><Icon size={15} strokeWidth={1.75}/></span><h2>{label}</h2></div>
      <strong>{value}</strong><p>{detail}</p>
    </article>
  )}</div>;
}

export function OperationsSection({ title, description, icon: Icon, action, children }: {
  title: string; description?: string; icon: LucideIcon;
  action?: { label: string; run: () => void }; children: React.ReactNode;
}) {
  return <section className="ops-section">
    <header><span className="ico blue"><Icon size={16} strokeWidth={1.75}/></span><div><h2>{title}</h2>{description && <p>{description}</p>}</div>
    {action && <button className="btn" onClick={action.run}>{action.label}<ArrowUpRight size={14}/></button>}</header>
    <div className="ops-section-body">{children}</div>
  </section>;
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="ops-empty"><CircleCheck size={21} strokeWidth={1.6}/><strong>{title}</strong><p>{detail}</p></div>;
}
