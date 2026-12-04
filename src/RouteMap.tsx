import { useEffect, useRef, useState } from 'react';
import { Check, Layers, MapPin, RefreshCw } from 'lucide-react';
import type { Map as MapView, GeoJSONSource, LngLatBoundsLike, FilterSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { regionalCorridors, routeCheckpoints, corridorKm } from './routeNetwork';
import { posts, roadState, usePlan, type Scenario } from './model';

const statewide: LngLatBoundsLike = [[91.75, 26.95], [96.95, 28.65]];
const depot: [number, number] = [93.61, 27.10];
const toMapPoint = ([lat, lon]: number[]): [number, number] => [lon, lat];
const routes = (post: number, states: readonly string[]) => ({
  type: 'FeatureCollection' as const,
  features: posts.map((site, index) => ({
    type: 'Feature' as const,
    properties: { index, selected: post === index, blocked: states[index] === 'Closed', watch: states[index] === 'Closure watch' },
    geometry: { type: 'LineString' as const, coordinates: site.road.map(toMapPoint) },
  })),
});

const regionalData = (blocked: boolean, watch: boolean) => ({
  type: 'FeatureCollection' as const,
  features: regionalCorridors.map(({name,points,restricted},index)=>({
    type:'Feature' as const,
    properties:{name,index,code:'R'+String(index+1).padStart(2,'0'),state:restricted && blocked ? 'closed' : restricted && watch ? 'watch' : 'context'},
    geometry:{type:'LineString' as const,coordinates:points.map(toMapPoint)},
  })),
});
const stagingData = {
  type:'FeatureCollection' as const,
  features:routeCheckpoints.map(({point,label})=>({
    type:'Feature' as const,properties:{label},geometry:{type:'Point' as const,coordinates:toMapPoint(point)},
  })),
};

export function RouteMap({ post, scenario, hour, focus, select }: {
  post: number; scenario: Scenario; hour: number; focus: boolean; select: (post: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<MapView>(null);
  const pins = useRef<HTMLButtonElement[]>([]);
  const onSelect = useRef(select);
  onSelect.current = select;
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [tilt, setTilt] = useState(false);
  const [network, setNetwork] = useState(true);
  const [corridor,setCorridor]=useState(-1);
  const activeCorridor=regionalCorridors[corridor];
  const plan = usePlan();

  useEffect(() => {
    let active = true;
    let view: MapView | undefined;
    setStatus('loading');
    setTilt(false);
    const timeout = window.setTimeout(() => { if (active) setStatus('error'); }, 15000);
    import('maplibre-gl').then(({ Map, Marker, NavigationControl, AttributionControl, setWorkerUrl }) => {
      if (!active || !host.current) return;
      setWorkerUrl(workerUrl);
      const instance = new Map({
        container: host.current, style: 'https://tiles.openfreemap.org/styles/liberty',
        bounds: statewide, fitBoundsOptions: { padding: 36 }, maxPitch: 55,
        attributionControl: false,
      });
      view = instance;
      map.current = instance;
      instance.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right');
      instance.addControl(new AttributionControl({ compact: false }), 'bottom-left');
      instance.on('load', () => {
        if (!active) return;
        window.clearTimeout(timeout);
        const fills: Record<string, string> = {
          background: '#f5f3ec', park: '#dceacf', landcover_wood: '#dce8d0',
          landcover_grass: '#e5edd8', water: '#abd3e6',
        };
        for (const [id, color] of Object.entries(fills)) {
          if (instance.getLayer(id)) instance.setPaintProperty(id, id === 'background' ? 'background-color' : 'fill-color', color);
        }
        instance.addSource('regional-corridors', {type:'geojson',data:regionalData(false,false)});
        instance.addSource('regional-staging', {type:'geojson',data:stagingData});
        instance.addLayer({id:'regional-outline',type:'line',source:'regional-corridors',layout:{'line-join':'round'},paint:{'line-color':'#fdfcf8','line-width':4}});
        instance.addLayer({id:'regional-network',type:'line',source:'regional-corridors',layout:{'line-join':'round'},paint:{'line-color':['match',['get','state'],'closed','#a63b33','watch','#ad7528','#697c86'],'line-width':2.7,'line-dasharray':[3,1.5]}});
        instance.addLayer({id:'regional-focus',type:'line',source:'regional-corridors',filter:['==',['get','index'],-1],paint:{'line-color':'#192e45','line-width':7,'line-opacity':0.42}});
        instance.addLayer({id:'regional-codes',type:'symbol',source:'regional-corridors',layout:{'symbol-placement':'line-center','text-field':['get','code'],'text-size':12},paint:{'text-color':'#23394f','text-halo-color':'#fff','text-halo-width':2}});
        instance.on('click','regional-network',event=>{const index=event.features?.[0]?.properties.index;if(typeof index==='number')setCorridor(index);});
        instance.addLayer({id:'regional-checkpoints',type:'circle',source:'regional-staging',paint:{'circle-radius':4,'circle-color':'#477b90','circle-stroke-color':'#fff','circle-stroke-width':1.6}});
        instance.addLayer({id:'regional-labels',type:'symbol',source:'regional-staging',layout:{'text-field':['get','label'],'text-size':11,'text-offset':[0,0.8],'text-anchor':'top'},paint:{'text-color':'#32576b','text-halo-color':'#fff','text-halo-width':1.5}});
        instance.addSource('relief-routes', { type: 'geojson', data: routes(-1, []) });
        const open: FilterSpecification = ['==', ['get', 'blocked'], false];
        const closed: FilterSpecification = ['==', ['get', 'blocked'], true];
        instance.addLayer({ id: 'route-outline', type: 'line', source: 'relief-routes', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-width': 8, 'line-color': '#ffffff' } });
        instance.addLayer({ id: 'route-open', type: 'line', source: 'relief-routes', filter: open, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-width': ['case', ['get','selected'], 5, 3], 'line-color': ['case', ['get','watch'], '#bd822c', ['get','selected'], '#347ad2', '#59877f'] } });
        instance.addLayer({ id: 'route-closed', type: 'line', source: 'relief-routes', filter: closed, paint: { 'line-width': 4, 'line-color': '#ad3e35', 'line-dasharray': [2, 1.4] } });
        const base = document.createElement('span');
        base.className = 'relief-map-depot';
        base.title = 'Simulated supply depot';
        new Marker({ element: base }).setLngLat(depot).addTo(instance);
        pins.current = posts.map((site, index) => {
          const marker = document.createElement('button');
          marker.type = 'button';
          marker.className = 'relief-map-pin';
          marker.textContent = site.name;
          marker.addEventListener('click', () => onSelect.current(index));
          new Marker({ element: marker }).setLngLat(toMapPoint(site.point)).addTo(instance);
          return marker;
        });
        setStatus('ready');
      });
    }).catch(() => { if (active) { window.clearTimeout(timeout); setStatus('error'); } });
    return () => { active = false; window.clearTimeout(timeout); view?.remove(); map.current = null; pins.current = []; };
  }, [attempt]);

  useEffect(() => {
    if (status !== 'ready') return;
    const states = posts.map((_, index) => roadState(plan, index, hour));
    map.current?.getSource<GeoJSONSource>('relief-routes')?.setData(routes(post, states));
    map.current?.getSource<GeoJSONSource>('regional-corridors')?.setData(regionalData(states[0] === 'Closed', states[0] === 'Closure watch'));
    pins.current.forEach((pin, index) => {
      pin.setAttribute('aria-pressed', String(index === post));
      const stale = [0, 1, 2].some(item => plan.lines[index + ':' + item].committed.stale);
      pin.classList.toggle('blocked', states[index] === 'Closed');
      pin.classList.toggle('watch', states[index] === 'Closure watch');
      pin.classList.toggle('report-stale', stale);
      pin.classList.toggle('demand-surge', scenario === 'Demand surge');
      pin.title = stale ? 'Stock count is stale' : scenario === 'Demand surge' ? 'Higher consumption in this scenario' : '';

    });
  }, [status, post, plan, hour, scenario]);

  useEffect(() => {
    if (status !== 'ready' || !focus) return;
    const points = posts[post].road.map(toMapPoint);
    const longitude = points.map(([lon]) => lon);
    const latitude = points.map(([,lat]) => lat);
    map.current?.fitBounds([[Math.min(...longitude), Math.min(...latitude)], [Math.max(...longitude), Math.max(...latitude)]], { padding: 70, maxZoom: 10, duration: 550 });
  }, [status, post, focus]);

  useEffect(() => {
    if (status !== 'ready') return;
    for (const id of ['regional-outline','regional-network','regional-focus','regional-codes','regional-checkpoints','regional-labels']) {
      map.current?.setLayoutProperty(id,'visibility',network ? 'visible' : 'none');
    }
  },[status,network]);

  useEffect(()=>{
    if(status==='ready')map.current?.setFilter('regional-focus',['==',['get','index'],corridor]);
  },[status,corridor]);

  function changeTilt() {
    setTilt(!tilt);
    map.current?.easeTo({ pitch: tilt ? 0 : 48, duration: 500 });
  }
  return <><div className="map-frame">
    <div ref={host} className="map-host" aria-label="Map of Arunachal Pradesh"/>
    {status === 'ready' ? <div className="relief-map-tools">
      <button aria-pressed={network} onClick={()=>setNetwork(!network)}>{network ? <Check size={14}/> : <Layers size={14}/>} Network</button>
      <button aria-pressed={tilt} onClick={changeTilt}><Layers size={15}/> Tilt</button>
    </div> : <div className="map-message" role="status"><MapPin size={26}/>
      <h3>{status === 'loading' ? 'Loading Arunachal Pradesh' : 'Map unavailable'}</h3>
      <p>{status === 'loading' ? 'Connecting to OpenFreeMap.' : 'Check your connection or browser graphics support. Route details are available below.'}</p>
      {status === 'error' && <button onClick={() => setAttempt(attempt + 1)}><RefreshCw size={15}/> Retry</button>}
    </div>}
  </div><section className="corridor-reader" aria-label="Regional corridor comparison">
    <label>Regional corridors <select aria-label="Inspect regional corridor" value={corridor} onChange={e=>{setCorridor(Number(e.target.value));setNetwork(true);map.current?.fitBounds(statewide,{padding:36,duration:450});}}>
      <option value={-1}>All 11 corridors</option>{regionalCorridors.map((r,i)=><option key={r.name} value={i}>R{String(i+1).padStart(2,'0')} · {r.name}</option>)}</select></label>
    <div><strong>{activeCorridor ? corridorKm(activeCorridor.points) : regionalCorridors.reduce((sum,r)=>sum+corridorKm(r.points),0)} km</strong><small>Simulated line length</small></div>
    <div><strong>{activeCorridor ? 1+regionalCorridors.filter(r=>corridorKm(r.points)>corridorKm(activeCorridor.points)).length+' / 11' : routeCheckpoints.length}</strong><small>{activeCorridor?'Rank by length':'Staging points'}</small></div>
  </section></>;
}
