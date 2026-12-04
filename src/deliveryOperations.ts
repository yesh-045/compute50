import type { Approved, DeskPlan } from './model';

export const fleet = ['Truck 01', 'Truck 02'] as const;
export type Truck = typeof fleet[number];
export type Drivers = Partial<Record<Truck, string>>;
export const incidentKinds = { road: 'Road blocked', vehicle: 'Vehicle breakdown', delivery: 'Delivery issue', other: 'Other incident' } as const;
export type Incident = {
  id: string; kind: keyof typeof incidentKinds; severity: 'Urgent' | 'Standard'; hour: number; post: number;
  truck?: Truck; bookingId?: string; reporter: string; description: string;
  status: 'Reported' | 'In review' | 'Resolved'; restriction?: 'closed' | 'unavailable';
};

export const formatHour = (hour: number) => 'H' + String(hour).padStart(2, '0');

export function shipmentState(load: Approved, plan: DeskPlan) {
  if (load.progress?.returned !== undefined) return 'Returned';
  if (plan.bookingIssues[load.id]) return 'Needs review';
  if (load.progress?.delivered !== undefined) return 'Returning';
  if (load.progress) return 'In transit';
  return 'Assigned';
}

export const shipmentTone = (status: string) => status === 'Needs review' ? 'stop' : status === 'Returned' ? 'go' : 'wait';
