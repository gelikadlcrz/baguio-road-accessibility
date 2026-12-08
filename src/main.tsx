import React, {useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import L from 'leaflet';
import {MapContainer,TileLayer,useMap} from 'react-leaflet';
import type {Feature,FeatureCollection,Geometry} from 'geojson';
import 'leaflet/dist/leaflet.css';
import './prototype.css';
import './app.css';

type Road={id:string;name:string;area:string;areas:string[];road_length_m:number;highway:string;routing_access_mode:string;closure_candidate:boolean;high_share:number;exposure_LL_share:number;exposure_ML_share:number;exposure_HL_share:number;exposure_VHL_share:number;exposure_DF_share:number;exposure_UNKNOWN_share:number;exposure_OUTSIDE_share:number;mapped_share:number};
type Barangay={barangay_id:string;barangay_name:string};type Hazard={class_code:string};type Hospital={entrance_id:string;hospital_name:string;eligible_for_routing:boolean};
type FC<P>=FeatureCollection<Geometry,P>;
type Summary={barangays:number;roads:number;hospitals:number;susceptibilityCoverage:number;candidates:number;baseline:null|{reachable:number;total:number};source:string};
type RoadDisplay={id:string;outside:boolean;areas:string[]};
type BufferBoundary={buffer_m:number;areas:string[]};
type Data={outlierBuffer:FC<BufferBoundary>;roads:FC<Road>;roadDisplay:FC<RoadDisplay>;barangays:FC<Barangay>;susceptibility:FC<Hazard>;hospitals:FC<Hospital>;summary:Summary};
type Layer='barangays'|'roads'|'buffer'|'susceptibility'|'hospitals';type Tab='explorer'|'ranking';type Basemap='streets'|'satellite';
const labels:Record<Layer,string>={barangays:'Barangay boundaries',roads:'Road network',buffer:'500 m external buffer',susceptibility:'Landslide susceptibility',hospitals:'Hospital access points'};
const basemaps:Record<Basemap,{label:string;url:string;attribution:string}>={
 streets:{label:'Street / topographic',url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',attribution:'Tiles &copy; Esri, HERE, Garmin, OpenStreetMap contributors'},
 satellite:{label:'Satellite imagery',url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',attribution:'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community'}
};
type Exposure='both'|'high'|'very';
const exposureLabels:Record<Exposure,string>={both:'High and very high',high:'High',very:'Very high'};
const score=(r:Road,mode:Exposure)=>mode==='high'?r.exposure_HL_share:mode==='very'?r.exposure_VHL_share:r.high_share;
const roadKey=[['#64748b','No mapped data'],['#278a66','0% exposed'],['#d6a018','Above 0–25%'],['#ef861c','Above 25–50%'],['#dc4035','Above 50–75%'],['#9e1749','Above 75–100%']];
function roadColor(r:Road|undefined,mode:Exposure){if(!r||!(r.mapped_share>0)||!Number.isFinite(score(r,mode)))return roadKey[0][0];const v=score(r,mode);return roadKey[v<=0?1:v<=.25?2:v<=.5?3:v<=.75?4:5][0]}
const bufferColor='#445b64';
const outlierColor='#708591';
const hazardColors:Record<string,string>={LL:'#e8dc8b',ML:'#e8b569',HL:'#db876c',VHL:'#b95753',DF:'#8f79ad',UNKNOWN:'#b7bab7'};
const hazardNames:Record<string,string>={LL:'Low',ML:'Moderate',HL:'High',VHL:'Very high',DF:'Debris flow',UNKNOWN:'Unknown'};
const num=(n:number)=>n.toLocaleString('en-US');const pct=(n:number)=>Number.isFinite(n)?`${(100*n).toFixed(2)}%`:'—';
const paths:Record<string,string>={map:'m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',rank:'M4 20h16M6 16V9m6 7V4m6 12v-5',pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM12 8v4',search:'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13M16 16l4.5 4.5',chevron:'m7 9 5 5 5-5',close:'m6 6 12 12M18 6 6 18',layers:'m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',back:'M19 12H5m7-7-7 7 7 7',fit:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M12 9v6m-3-3h6'};
function Icon({name}:{name:string}){return <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]}/></svg>}
async function loadData():Promise<Data>{
 const base=new URL(import.meta.env.DEV?'/':import.meta.env.BASE_URL,document.baseURI);
 const fetchData=async(name:string)=>{
  const url=new URL(`data/${name}`,base);
  let response:Response;
  try{response=await fetch(url,{cache:'no-cache'})}
  catch{throw Error(`Unable to reach ${url.href}. Check that the development server is running.`)}
  if(!response.ok)throw Error(`Unable to load ${name} (HTTP ${response.status}). Check public/data/${name}.`);
  const body=await response.text();
  if(body.trimStart().startsWith('<'))throw Error(`Missing data file: public/data/${name}. The server returned HTML instead of JSON at ${url.href}. Check the filename and folder.`);
  try{return JSON.parse(body)}
  catch{throw Error(`Invalid JSON in public/data/${name}. Replace the file with a valid dataset.`)}
 };
 const [roads,roadDisplay,barangays,susceptibility,hospitals,summary,outlierBuffer]=await Promise.all(['roads.geojson','road_display.geojson','barangays.geojson','susceptibility.geojson','hospitals.geojson','summary.json','outlier_buffer.geojson'].map(fetchData));
 return {roads,roadDisplay,barangays,susceptibility,hospitals,summary,outlierBuffer};
}
const inArea=(d:Road,area:string)=>!area||d.areas.includes(area);
// Keep the citywide view as the furthest zoom-out, with a small geographic margin.
function fitPadding(map:L.Map,open:boolean){
 const mobile=window.innerWidth<=650;
 const size=map.getSize();
 const left=Math.min(mobile?24:open?380:36,Math.max(0,size.x-100));
 const bottom=Math.min(mobile&&open?Math.round(size.y*.45):45,Math.max(0,size.y-100));
 const paddingTopLeft=L.point(left,75),paddingBottomRight=L.point(36,bottom);
 return {paddingTopLeft,paddingBottomRight};
}
function CityZoomLimit({boundary,open}:{boundary:FC<BufferBoundary>;open:boolean}){
 const map=useMap();
 const cityBounds=useMemo(()=>L.geoJSON(boundary).getBounds().pad(.08),[boundary]);
 useEffect(()=>{
  if(!cityBounds.isValid())return;
  const update=()=>{
   const size=map.getSize();if(!size.x||!size.y)return;
   const padding=fitPadding(map,open);
   const previousMin=map.getMinZoom();
   const atLimit=map.getZoom()<=previousMin;
   // Compute the fit independently of the previous minimum (getBoundsZoom clamps to it).
   const available=size.subtract(padding.paddingTopLeft).subtract(padding.paddingBottomRight);
   const projected=L.bounds(map.project(cityBounds.getNorthWest(),0),map.project(cityBounds.getSouthEast(),0)).getSize();
   const scale=Math.min(available.x/projected.x,available.y/projected.y);
   const snap=L.Browser.any3d?(map.options.zoomSnap||1):1;
   const minZoom=Math.min(map.getMaxZoom(),Math.floor(map.getScaleZoom(scale,0)/snap)*snap);
   if(!Number.isFinite(minZoom))return;
   map.setMinZoom(minZoom);
   // Preserve the city overview when the viewport or information panel changes.
   if(atLimit)map.fitBounds(cityBounds,{...padding,maxZoom:minZoom,animate:false});
  };
  const centerOverview=()=>{if(map.getZoom()===map.getMinZoom())map.fitBounds(cityBounds,{...fitPadding(map,open),maxZoom:map.getMinZoom(),animate:false})};
  update();map.on('resize',update);map.on('zoomend',centerOverview);
  return()=>{map.off('resize',update);map.off('zoomend',centerOverview)};
 },[map,cityBounds,open]);
 return null;
}
function MapLayers({data,area,selected,top,layers,exposure,colorRoads,onRoad,onArea,fitTarget,fitTick,open,fitBufferMargin}:{data:Data;area:string;selected:string|null;top:Set<string>;layers:Record<Layer,boolean>;exposure:Exposure;colorRoads:boolean;onRoad:(id:string)=>void;onArea:(name:string)=>void;fitTarget:Feature<Geometry>|FeatureCollection<Geometry>;fitTick:number;open:boolean;fitBufferMargin:boolean}){
 const map=useMap(); const callbacks=useRef({onRoad,onArea});callbacks.current={onRoad,onArea};
 useEffect(()=>{const group=L.layerGroup().addTo(map);const renderer=L.canvas({padding:.3});const canvasOptions:L.GeoJSONOptions & L.PathOptions={renderer};
  if(layers.susceptibility)L.geoJSON(data.susceptibility,{...canvasOptions,interactive:false,style:f=>({stroke:false,fillColor:hazardColors[f?.properties.class_code??'UNKNOWN']??'#b7bab7',fillOpacity:.36})}).addTo(group);
  if(layers.barangays)L.geoJSON(data.barangays,{...canvasOptions,style:f=>({color:f?.properties.barangay_name===area?'#196650':'#829c8b',weight:f?.properties.barangay_name===area?2.4:1,fillColor:'#8fc5a0',fillOpacity:f?.properties.barangay_name===area ? .22 : .01}),onEachFeature:(f,l)=>{l.on('click',()=>callbacks.current.onArea(f.properties.barangay_name));const el=document.createElement('span');el.textContent=f.properties.barangay_name;l.bindTooltip(el,{sticky:true})}}).addTo(group);
  // Always draw the actual citywide 500 m outline, never a barangay buffer.
  if(layers.buffer&&(!area||data.outlierBuffer.features.some(f=>f.properties.areas.includes(area))))
   L.geoJSON(data.outlierBuffer,{...canvasOptions,interactive:false,style:()=>({color:bufferColor,weight:2.2,opacity:.95,dashArray:'7 5',lineCap:'butt',fill:false,smoothFactor:0})}).addTo(group);
  if(layers.roads){
   const originals=new Map(data.roads.features.map(f=>[f.properties.id,f.properties]));
   // Outliers are defined by the city boundary only. Exterior components carry
   // the names of the boundary barangays they actually connect to.
   const features=data.roadDisplay.features.filter(f=>!area||f.properties.areas.includes(area));
   const priority=(f:Feature<Geometry,RoadDisplay>)=>f.properties.id===selected?2:top.has(f.properties.id)?1:0;
   features.sort((a,b)=>Number(b.properties.outside)-Number(a.properties.outside)||priority(a)-priority(b));
   const roadCollection:FC<RoadDisplay>={type:'FeatureCollection',features};
   L.geoJSON(roadCollection,{...canvasOptions,style:f=>{
    const id=f?.properties.id??'',outside=f?.properties.outside??false;
    return outside?{color:outlierColor,weight:1.7,opacity:.9,lineCap:'round',smoothFactor:0}:{color:id===selected?'#1559c5':colorRoads?roadColor(originals.get(id),exposure):'#82938a',weight:id===selected?5:top.has(id)?4:1.5,opacity:1,lineCap:'round',smoothFactor:0};
   },onEachFeature:(f,l)=>{const road=originals.get(f.properties.id);if(!road)return;l.on('click',()=>callbacks.current.onRoad(road.id));const el=document.createElement('span');el.textContent=road.name+(f.properties.outside?' · Outside Baguio (outlier)':'');l.bindTooltip(el,{sticky:true})}}).addTo(group)
  }
  if(layers.hospitals)L.geoJSON(data.hospitals,{pointToLayer:(_f,ll)=>L.circleMarker(ll,{renderer,radius:6,color:'#fff',weight:2,fillColor:'#b34d4b',fillOpacity:1}),onEachFeature:(f,l)=>{const el=document.createElement('div');el.textContent=`${f.properties.hospital_name} · ${f.properties.entrance_id}`;l.bindPopup(el)}}).addTo(group);
  return()=>{group.remove();renderer.remove()};
 },[map,data,area,selected,top,layers,exposure,colorRoads]);
 useEffect(()=>{const bounds=L.geoJSON(fitTarget).getBounds();if(bounds.isValid()){if(fitBufferMargin){const sw=bounds.getSouthWest(),ne=bounds.getNorthEast();bounds.extend(sw.toBounds(1100)).extend(ne.toBounds(1100));}map.fitBounds(bounds,{...fitPadding(map,open),maxZoom:18,animate:false})}},[map,fitTarget,fitTick,fitBufferMargin]);
 return null
}
function Controls({reset}:{reset:()=>void}){const map=useMap();const [atMin,setAtMin]=useState(()=>map.getZoom()<=map.getMinZoom());
 useEffect(()=>{const update=()=>setAtMin(map.getZoom()<=map.getMinZoom());update();map.on('zoomend zoomlevelschange',update);return()=>{map.off('zoomend zoomlevelschange',update)}},[map]);
 return <div className="controls" ref={el=>{if(el){L.DomEvent.disableClickPropagation(el);L.DomEvent.disableScrollPropagation(el)}}}><button className="reset" aria-label="Center map" title="Center map" onClick={reset}><Icon name="fit"/></button><div className="zoom"><button aria-label="Zoom in" onClick={()=>map.zoomIn()}>+</button><button aria-label="Zoom out" disabled={atMin} onClick={()=>map.zoomOut()}>−</button></div></div>}
function Pair({label,value}:{label:string;value:React.ReactNode}){return <div className="pair"><span>{label}</span><strong>{value}</strong></div>}
function App({data}:{data:Data}){
 const [tab,setTab]=useState<Tab>('explorer'),[open,setOpen]=useState({explorer:true,ranking:true}),[area,setArea]=useState(''),[query,setQuery]=useState(''),[searchOpen,setSearchOpen]=useState(false),[layerOpen,setLayerOpen]=useState(false),[layers,setLayers]=useState<Record<Layer,boolean>>({barangays:true,roads:true,buffer:true,susceptibility:false,hospitals:true}),[budget,setBudget]=useState(10),[selected,setSelected]=useState<string|null>(null),[fitId,setFitId]=useState<string|null>(null),[fitTick,setFitTick]=useState(0),[basemap,setBasemap]=useState<Basemap>('streets');
 const [exposure,setExposure]=useState<Exposure>('both'),[colorRoads,setColorRoads]=useState(true);
 const [searchEl,layerEl]=[useRef<HTMLDivElement>(null),useRef<HTMLDivElement>(null)];
 useEffect(()=>{const close=(e:MouseEvent)=>{if(!searchEl.current?.contains(e.target as Node))setSearchOpen(false);if(!layerEl.current?.contains(e.target as Node))setLayerOpen(false)};const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){setSearchOpen(false);setLayerOpen(false)}};document.addEventListener('click',close);document.addEventListener('keydown',esc);return()=>{document.removeEventListener('click',close);document.removeEventListener('keydown',esc)}},[]);
 const names=useMemo(()=>data.barangays.features.map(f=>f.properties.barangay_name).sort((a,b)=>a.localeCompare(b)),[data]);const matches=names.filter(n=>n.toLowerCase().includes(query.trim().toLowerCase())||query===area);
 const ranked=useMemo(()=>data.roads.features.map(f=>f.properties).filter(d=>d.closure_candidate&&inArea(d,area)&&d.mapped_share>0&&Number.isFinite(score(d,exposure))&&score(d,exposure)>0).sort((a,b)=>Math.round(score(b,exposure)*1e10)-Math.round(score(a,exposure)*1e10)||a.id.localeCompare(b.id)),[data,area,exposure]);const top=useMemo(()=>new Set(tab==='ranking'?ranked.slice(0,budget).map(d=>d.id):[]),[ranked,budget,tab]);const detail=data.roads.features.find(f=>f.properties.id===selected)?.properties;const rank=detail?ranked.findIndex(d=>d.id===detail.id)+1:0;
 const areaOutliers=useMemo(()=>area?data.roadDisplay.features.filter(f=>f.properties.outside&&f.properties.areas.includes(area)):[],[data,area]);
 const showBufferKey=!area||data.outlierBuffer.features.some(f=>f.properties.areas.includes(area));
 const fitTarget=useMemo<Feature<Geometry>|FeatureCollection<Geometry>>(()=>{
  const road=data.roads.features.find(f=>f.properties.id===fitId);if(road)return road;
  const barangay=data.barangays.features.find(f=>f.properties.barangay_name===area);
  if(!barangay)return data.outlierBuffer;
  // Include the connected exterior geometry when focusing a boundary barangay.
  return areaOutliers.length?{type:'FeatureCollection',features:[barangay,...areaOutliers]}:barangay;
 },[data,area,fitId,areaOutliers]);
 function selectArea(n:string){setArea(n);setQuery(n);setSearchOpen(false);setSelected(null);setFitId(null);setFitTick(t=>t+1)}
 function inspect(id:string,focus=false){setTab('ranking');setSelected(id);setOpen(o=>({...o,ranking:true}));if(focus){setFitId(id);setFitTick(t=>t+1)}}
 function reset(){setFitId(null);setFitTick(t=>t+1)}
 const summary=data.summary;
 return <><header><div className="brand"><img alt="Landscrapers logo" src={`${import.meta.env.BASE_URL}logo.png`}/><div><strong>Baguio Road Accessibility</strong><span>Landscrapers</span></div></div><nav className="tabs" role="tablist" aria-label="Main navigation">{(['explorer','ranking'] as Tab[]).map(t=><button key={t} className="tab" role="tab" aria-selected={tab===t} onClick={()=>{setTab(t);setOpen(o=>({...o,[t]:true}));setSelected(null);setLayerOpen(false)}}><Icon name={t==='explorer'?'map':'rank'}/>{t==='explorer'?'Data Explorer':'Road Prioritization'}</button>)}</nav><div className="place"><Icon name="pin"/>Baguio City</div></header>
 <main className={`workspace ${open[tab]?'':'panel-collapsed'}`}><MapContainer center={[16.414,120.596]} zoom={13} zoomSnap={0.25} className="map" zoomControl={false} attributionControl={true} preferCanvas><TileLayer key={basemap} url={basemaps[basemap].url} attribution={basemaps[basemap].attribution} maxZoom={19} maxNativeZoom={17}/><CityZoomLimit boundary={data.outlierBuffer} open={open[tab]}/><MapLayers data={data} area={area} selected={tab==='ranking'?selected:null} top={top} layers={layers} exposure={exposure} colorRoads={colorRoads} onRoad={inspect} onArea={selectArea} fitTarget={fitTarget} fitTick={fitTick} open={open[tab]} fitBufferMargin={!!area&&showBufferKey&&!fitId}/><Controls reset={reset}/></MapContainer>
 <div className="search-wrap" ref={searchEl}><div className="search-box"><Icon name="search"/><input aria-label="Search barangays" aria-expanded={searchOpen} placeholder="Search barangays" value={query} onFocus={()=>setSearchOpen(true)} onChange={e=>{setQuery(e.target.value);setSearchOpen(true)}} onKeyDown={e=>{if(e.key==='Enter'&&matches.length)selectArea(matches[0])}}/>{(query||area)&&<button className="iconbtn" aria-label="Clear selection" onClick={()=>selectArea('')}><Icon name="close"/></button>}</div>{searchOpen&&<div className="results"><button onClick={()=>selectArea('')}><Icon name="pin"/>All barangays</button>{matches.map(n=><button key={n} className={n===area?'selected':''} onClick={()=>selectArea(n)}><Icon name="pin"/>{n}</button>)}{!matches.length&&<div className="empty">No matching barangays.</div>}</div>}</div>
 <aside className={`sheet ${tab==='ranking'?'road-panel':''} ${open[tab]?'':'collapsed'}`} aria-label="Map information"><button className="sheet-toggle" aria-expanded={open[tab]} onClick={()=>setOpen(o=>({...o,[tab]:!o[tab]}))}><span className="sheet-title">{tab==='explorer'?'Study data':detail?'Road segment details':'Road prioritization'}</span><span className="sheet-chevron"><Icon name="chevron"/></span></button>{open[tab]&&<div className="sheet-content" key={tab==='ranking'?(selected||'rank'):'study'}>{tab==='explorer'?<><p className="area-heading">{area?`${area} · citywide statistics`:'Baguio City'}</p><div className="data-grid">{[[num(summary.barangays),'Barangays'],[num(summary.roads),'Road segments'],[num(summary.hospitals),'Hospitals'],[summary.susceptibilityCoverage.toFixed(2)+'%','Susceptibility coverage']].map(([v,l])=><div className="datum" key={l}><strong>{v}</strong><span>{l}</span></div>)}</div><div className="section"><h2>Baseline hospital reachability</h2>{summary.baseline?<><div className="metric">{pct(summary.baseline.reachable/summary.baseline.total)}</div><div className="bar"><span style={{width:pct(summary.baseline.reachable/summary.baseline.total)}}/></div><Pair label="Reachable origins" value={`${num(summary.baseline.reachable)} / ${num(summary.baseline.total)}`}/></>:<p className="rank-empty">Baseline simulation results not loaded.</p>}</div></>:detail?<><button className="detail-back" onClick={()=>setSelected(null)}><Icon name="back"/>Road rankings</button><div className="detail-name">{detail.name}</div><div className="detail-area"><Icon name="pin"/>{detail.areas.join(', ')||detail.area}</div><p className="segment-id">{detail.id}</p><div className="detail-card"><h2>Exposure screening</h2><div className="detail-score"><strong>{detail.mapped_share>0?pct(score(detail,exposure)):"Not mapped"}</strong><span>{exposureLabels[exposure]} exposure</span></div><div className="detail-rank"><span>{area?'Barangay rank':'Citywide rank'}</span><strong>{rank?`${rank} of ${num(ranked.length)}`:'Not ranked'}</strong></div><p className="detail-status">{rank?(rank<=budget?`Within top ${budget} segments`:`Outside top ${budget} segments`):'Not in current eligible selection'}</p></div><div className="detail-card"><h2>Road information</h2><Pair label="Length" value={`${detail.road_length_m.toFixed(1)} m`}/><Pair label="Road class" value={detail.highway}/><Pair label="Routing access" value={detail.routing_access_mode}/><Pair label="Closure candidate" value={detail.closure_candidate?'Yes':'No'}/></div><div className="detail-card"><h2>Susceptibility exposure</h2><Pair label="Mapped road length" value={pct(detail.mapped_share)}/><p className="preview-note">Percentages refer to the full road segment, not the probability of a landslide.</p>{([['Low','exposure_LL_share'],['Moderate','exposure_ML_share'],['High','exposure_HL_share'],['Very high','exposure_VHL_share'],['Debris flow','exposure_DF_share'],['Unknown','exposure_UNKNOWN_share'],['Outside study area','exposure_OUTSIDE_share']] as const).map(([l,k])=><Pair key={k} label={l} value={pct(detail[k])}/>)}</div><div className="detail-card"><h2>Hospital accessibility impact</h2><p className="preview-note">Road closure simulation is not yet connected.</p><Pair label="Additional travel distance" value="Pending"/><Pair label="Affected barangays" value="Pending"/><Pair label="Priority rank (UA)" value="Pending"/></div></>:<>{area&&<p className="scope">{area}</p>}<h2 className="preview-heading">Road exposure screening</h2><p className="preview-note">Explore existing susceptibility data. Exposure alone does not measure hospital accessibility.</p><div className="rank-filters"><label>Susceptibility<select value={exposure} onChange={e=>setExposure(e.target.value as Exposure)}>{Object.entries(exposureLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Top segments<select value={budget} onChange={e=>setBudget(+e.target.value)}>{[3,5,10,20,50].map(n=><option key={n}>{n}</option>)}</select></label></div><p className="preview-note">{num(ranked.length)} eligible segments with positive exposure · {area||"Citywide"}. Thick lines mark the displayed top segments.</p><section className="ranking-results" aria-label="Road exposure rankings"><div className="ranking-results-heading"><h2>Top exposed road segments</h2><span>{Math.min(budget,ranked.length)} of {num(ranked.length)}</span></div><p className="ranking-results-hint">Select a road to locate it on the map and view its details.</p><div className="rank-list">{ranked.length?<table className="rank-table"><thead><tr><th>#</th><th>Road segment</th><th>Exposure</th></tr></thead><tbody>{ranked.slice(0,budget).map((d,i)=><tr key={d.id} tabIndex={0} onClick={()=>inspect(d.id,true)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect(d.id,true)}}}><td>{i+1}</td><td><span className="road-name">{d.name}</span><span className="road-area">{d.area}</span></td><td><span className="road-score"><i style={{background:roadColor(d,exposure)}}/>{pct(score(d,exposure))}</span></td></tr>)}</tbody></table>:<p className="rank-empty">No eligible road segments match this selection.</p>}</div></section><details className="future-methods"><summary>Proposed prioritization methods</summary>{['Exposure (B1)','Centrality (B2)','Accessibility loss (B3)','Combined (B4)','Uncertainty-aware (UA)'].map(x=><div className="future-method" key={x}><span>{x}</span><small>Pending</small></div>)}</details></>}</div>}</aside>
 <button className={`basemap-quick basemap-quick--${basemap}`} onClick={()=>setBasemap(b=>b==='streets'?'satellite':'streets')} aria-label={`Switch to ${basemap==='streets'?'satellite imagery':'street and topographic map'}`} title={`Switch to ${basemap==='streets'?'Satellite':'Street / topographic'} view`}><span>{basemap==='streets'?'Satellite':'Streets'}</span></button>
 <div ref={layerEl}><button className="layer-btn" aria-expanded={layerOpen} onClick={()=>setLayerOpen(v=>!v)}><Icon name="layers"/><span>Layers</span></button>{layerOpen&&<div className="layers"><h2>Map layers</h2>{(Object.keys(labels) as Layer[]).map(k=><label className="layer-row" key={k}><input type="checkbox" checked={layers[k]} onChange={e=>setLayers(l=>({...l,[k]:e.target.checked}))}/><span>{labels[k]}</span></label>)}<label className="layer-row"><input type="checkbox" checked={colorRoads} onChange={e=>setColorRoads(e.target.checked)}/><span>Color roads by exposure</span></label>{layers.roads&&colorRoads&&<div className="road-key"><strong>Road exposure · {exposureLabels[exposure]}</strong>{roadKey.map(([c,l])=><span key={l}><i style={{background:c}}/>{l}</span>)}<span><i style={{background:'#1559c5'}}/>Selected road</span><small>Share of total road length; not closure probability. External roads retain their separate styling.</small></div>}{layers.susceptibility&&<div className="hazard-key">{Object.entries(hazardNames).map(([k,l])=><span key={k}><i style={{background:hazardColors[k]}}/>{l}</span>)}</div>}</div>}</div></main></>
}
function Root(){const [data,setData]=useState<Data|null>(null),[error,setError]=useState('');useEffect(()=>{loadData().then(setData).catch(e=>setError(String(e)))},[]);return data?<App data={data}/>:<div className="load-state">{error||'Loading study datasets…'}{error&&<button onClick={()=>window.location.reload()}>Retry</button>}</div>}
createRoot(document.getElementById('root')!).render(<Root/>);
