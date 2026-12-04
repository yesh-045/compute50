export const posts = [
  { name: 'Foothill Post', area: 'Papum Pare', point: [27.18, 93.94], road: [[27.10, 93.61], [27.13, 93.78], [27.18, 93.94]] },
  { name: 'Valley Post', area: 'Lower Subansiri', point: [27.58, 93.81], road: [[27.10, 93.61], [27.35, 93.72], [27.58, 93.81]] },
  { name: 'Ridge Post', area: 'West Kameng', point: [27.27, 92.46], road: [[27.10, 93.61], [27.16, 93.08], [27.27, 92.46]] },
];
export const supplies = [
  { name: 'Ration kits', unit: 'kits', stock: 24, rate: 1 },
  { name: 'Drinking water', unit: 'L', stock: 80, rate: 2 },
  { name: 'Hygiene kits', unit: 'kits', stock: 28, rate: 0.4 },
];
export const scenarios = ['Normal', 'Forecast closure', 'Demand surge', 'Late field report'] as const;
export type Scenario = typeof scenarios[number];
export type Decision = 'early' | 'routine' | 'escalated';
export type RecordEntry = { decision: Decision; hour: number; arrival: number | null };
export const shipmentQuantity = (item: number) => [48, 100, 24][item];

export function project(post: number, item: number, scenario: Scenario, surge: boolean, decision: 'early' | 'routine', now = 0, bookedArrival?: number | null) {
  const supply = supplies[item];
  const closed = scenario === 'Forecast closure' && post === 0;
  const rate = supply.rate * (surge || scenario === 'Demand surge' ? 1.5 : 1);
  const travel = 8 + post * 2;
  const earlyArrival = now + travel;
  const early = decision === 'early' && (!closed || earlyArrival <= 12 || now >= 60);
  const scheduled = closed ? 68 : 20 + post * 4;
  const arrival = bookedArrival !== undefined ? bookedArrival : Math.min(72, early ? earlyArrival : scheduled);
  const quantity = shipmentQuantity(item);
  let stock = supply.stock + post * 11;
  let first: number | null = null;
  let hours = 0;
  let unmet = 0;
  const values = Array.from({ length: 72 }, (_, hour) => {
    if (hour === arrival) stock += quantity;
    const initial = stock;
    const shortage = Math.max(0, rate - stock);
    if (shortage > 0.00001) { first ??= hour; hours++; unmet += shortage; }
    stock = Math.max(0, stock - rate);
    return initial;
  });
  return { arrival, early, quantity, values, first: first as number | null, hours, unmet, rate, stale: scenario === 'Late field report' && post === 1 };
}
