import { createContext, useContext } from 'react';

export const posts = [
  { name: 'Foothill Post', area: 'Papum Pare', point: [27.18, 93.94], road: [[27.10, 93.61], [27.13, 93.78], [27.18, 93.94]] },
  { name: 'Valley Post', area: 'Lower Subansiri', point: [27.58, 93.81], road: [[27.10, 93.61], [27.35, 93.72], [27.58, 93.81]] },
  { name: 'Ridge Post', area: 'West Kameng', point: [27.27, 92.46], road: [[27.10, 93.61], [27.16, 93.08], [27.27, 92.46]] },
];
export const supplies = [
  { id: 'rations', name: 'Ration kits', unit: 'kits' },
  { id: 'water', name: 'Drinking water', unit: 'L' },
  { id: 'hygiene', name: 'Hygiene kits', unit: 'kits' },
] as const;
export const scenarios = ['Normal', 'Forecast closure', 'Demand surge', 'Late field report'] as const;
export type Scenario = typeof scenarios[number];
export type Decision = 'early' | 'routine' | 'escalated';
type Item = typeof supplies[number]['id'];
export type ReportKind = 'stock' | 'demand' | 'inbound' | 'closed' | 'open' | 'unavailable' | 'available';
export type FieldReport = {
  kind: ReportKind; target: string; hour: number; evidence: 'verified' | 'forecast' | 'unverified'; source: string;
  item?: Item; tenths?: number; until?: number;
};
export type Manifest = {
  id: string; vehicle: string; post: number; departure: number; arrival: number; returns: number;
  quantities: Partial<Record<Item, number>>;
};
export type TripProgress = {
  departed: number; delivered?: number; returned?: number;
  received?: Partial<Record<Item, number>>; recipient?: string;
};
export type Approved = Manifest & { decision: Exclude<Decision, 'escalated'>; hour: number; progress?: TripProgress };
export type RecordEntry = { decision: Decision; hour: number; arrival: number | null; load?: Approved; quantity?: number };
export type Projection = {
  arrival: number | null; quantity: number; values: number[]; first: number | null;
  hours: number; unmet: number; rate: number; rates: number[]; stale: boolean; countAgeHours: number;
};
export const isShort = (projection: Projection, hour: number) => projection.values[hour] + 1e-6 < projection.rates[hour];
type Window = { start: number; end: number };
type Views = Record<'routine' | 'optimized' | 'surge' | 'optimizedSurge' | 'committed', Projection>;
export type DeskPlan = {
  lines: Record<string, Views>; routine: Manifest[]; optimized: Manifest[]; available: number;
  depotStock: Record<Item, number>; nextArrival: (number | null)[];
  comparisons: Record<Scenario, { hours: number; posts: number; first: number | null }>;
  fleetWindows: Record<string, Window[]>; roadWindows: Window[][];
  bookingIssues: Record<string, { reason: string; arrivalAtRisk: boolean }>;
  protectedSurge: boolean;
};

export function roadState(plan: DeskPlan, post: number, hour: number) {
  const windows = plan.roadWindows[post];
  if (windows.some(window => window.start <= hour && hour < window.end)) return 'Closed';
  if (windows.some(window => window.start > hour && window.start < 72)) return 'Closure watch';
  return 'Open';
}

export function truckUnavailable(plan: DeskPlan, bookings: Approved[], truck: string, hour: number) {
  return plan.fleetWindows[truck].some(window => window.start <= hour && hour < window.end)
    || bookings.some(load => load.vehicle === truck && load.departure < hour && plan.bookingIssues[load.id]);
}

export const PlanningContext = createContext<DeskPlan | null>(null);

export function usePlan() {
  const plan = useContext(PlanningContext);
  if (!plan) throw new Error('Dispatch plan is unavailable.');
  return plan;
}
export function findLoad(loads: Manifest[], post: number, item: number) {
  return loads.find((load) => load.post === post && load.quantities[supplies[item].id]);
}

export async function requestPlan(scenario: Scenario, hour: number, approved: Approved[], reports: FieldReport[],
                                  protectSurge: boolean, signal: AbortSignal) {
  const response = await fetch('/api/planning/desk', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario, hour, bookings: approved.map(({ id, quantities, progress }) => ({ id, quantities, progress })),
                           reports, protect_surge: protectSurge }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    const detail = typeof result?.detail === 'string' ? result.detail : result?.detail?.[0]?.msg;
    throw new Error(detail || 'The planning service could not generate a dispatch plan.');
  }
  return await response.json() as DeskPlan;
}
