type Point = [latitude: number, longitude: number];
export const regionalCorridors: { name: string; points: Point[]; restricted?: boolean }[] = [
  { name: 'Western relief corridor', points: [[27.10,93.61],[27.09,93.28],[27.16,93.08],[27.12,92.74],[27.27,92.46],[27.48,92.18],[27.59,91.87]] },
  { name: 'Upper valley corridor', points: [[27.10,93.61],[27.26,93.54],[27.44,93.59],[27.58,93.81],[27.79,93.95],[27.97,94.22]] },
  { name: 'Foothill service loop', points: [[27.10,93.61],[27.05,93.82],[27.08,94.03],[27.18,93.94]], restricted: true },
  { name: 'Central ridge connector', points: [[27.58,93.81],[27.72,94.05],[27.98,94.45],[28.16,94.75],[28.18,95.14]] },
  { name: 'Eastern relief corridor', points: [[28.18,95.14],[27.99,95.29],[27.87,95.67],[27.98,96.14],[28.13,96.75]] },
  { name: 'Lower river connector', points: [[27.18,93.94],[27.44,94.48],[27.75,94.88],[28.18,95.14]] },
  { name: 'Southern staging link', points: [[27.87,95.67],[27.61,95.78],[27.45,96.03],[27.29,96.43]] },
  { name: 'Western upland link', points: [[27.59,91.87],[27.81,92.28],[27.92,92.76],[28.02,93.32],[27.97,94.22]] },
  { name: 'Northern relief arc', points: [[27.97,94.22],[28.26,94.46],[28.45,94.82],[28.39,95.04],[28.18,95.14]] },
  { name: 'East staging loop', points: [[28.18,95.14],[28.39,95.54],[28.45,95.96],[28.32,96.42],[28.13,96.75]] },
  { name: 'Riverbank service link', points: [[27.29,96.43],[27.46,96.72],[27.79,96.82],[28.13,96.75]] },
];

export const routeCheckpoints: { point: Point; label: string }[] = [
  {point:[27.59,91.87],label:'West staging'},
  {point:[27.97,94.22],label:'Upper valley'},
  {point:[28.18,95.14],label:'Central junction'},
  {point:[28.13,96.75],label:'East staging'},
  {point:[27.29,96.43],label:'South staging'},
];

export function corridorKm(points: Point[]) {
  const rad = Math.PI / 180;
  return Math.round(points.slice(1).reduce((total,[lat,lon],i)=>{
    const [a,b]=points[i];
    const h=Math.sin((lat-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(lat*rad)*Math.sin((lon-b)*rad/2)**2;
    return total+12742*Math.asin(Math.sqrt(h));
  },0));
}
