// Dissolve the bundled city polygons so the national map has only province borders.
const fs=require('node:fs');
const path=require('node:path');
const turf=require('../vendor/turf/turf.min.js');
global.window={};
require('../data/cn-cities-poly.js');
const groups=new Map();
for(const city of window.FP_CN_CITIES_POLY){
  const key=city.a.slice(0,2);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(city);
}
const closeRing=ring=>{
  const closed=ring.map(p=>p.slice());
  if(closed[0][0]!==closed.at(-1)[0]||closed[0][1]!==closed.at(-1)[1])closed.push(closed[0].slice());
  return closed;
};
const sourceHoles=[];
const provinces=[];
for(const [a,cities] of groups){
  let merged;
  for(const city of cities){
    const polygons=city.g.map(polygon=>polygon.map(closeRing));
    for(const polygon of polygons)for(const ring of polygon.slice(1))sourceHoles.push({a,feature:turf.polygon([ring])});
    const feature=turf.multiPolygon(polygons);
    merged=merged?turf.union(merged,feature):feature;
  }
  const g=merged.geometry.type==='Polygon'?[merged.geometry.coordinates]:merged.geometry.coordinates;
  const b=turf.bbox(merged);
  provinces.push({a,n:cities[0].p,p:cities[0].p,b,g});
}
// City outlines were simplified independently. Dissolving them creates thin gaps
// along former city borders. Keep real source holes and other provinces' enclaves;
// remove only new internal gaps, without buffering coastlines or dropping islands.
const originals=provinces.map(p=>({...p,feature:turf.multiPolygon(p.g)}));
const intersects=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
const overlap=(a,b)=>{const common=turf.intersect(a,b);return common?turf.area(common):0;};
let removed=0;
for(const province of provinces){
  province.g=province.g.map(polygon=>[polygon[0],...polygon.slice(1).filter(ring=>{
    const hole=turf.polygon([ring]),size=turf.area(hole),box=turf.bbox(hole);
    const enclave=originals.some(other=>other.a!==province.a&&intersects(box,other.b)&&overlap(hole,other.feature)>size*.5);
    const original=enclave||sourceHoles.some(source=>source.a===province.a&&
      overlap(hole,source.feature)>.9*Math.max(size,turf.area(source.feature)));
    if(!original)removed++;
    return original;
  })]);
}
const target=path.join(__dirname,'../data/cn-provinces.js');
fs.writeFileSync(target,'// Generated from bundled city boundaries by scripts/build-provinces.cjs. Internal city borders dissolved.\nwindow.FP_CN_PROVINCES = '+JSON.stringify(provinces)+';\n');
console.log('Built '+provinces.length+' province geometries; removed '+removed+' dissolve gaps ('+fs.statSync(target).size+' bytes)');
