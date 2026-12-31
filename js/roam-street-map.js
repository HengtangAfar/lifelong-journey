// The 500 m cells, real segments and background share a single Web Mercator viewport.
((FP) => {
  'use strict';
  const rad = Math.PI / 180;
  const fmt = n => +n.toFixed(2);
  const xy = p => fmt(p[0]) + ',' + fmt(p[1]);
  const mercY = lat => (1 - Math.asinh(Math.tan(Math.max(-85.05, Math.min(85.05, lat))*rad))/Math.PI)/2;
  function layout(city, cells, event, daily, pointAt) {
    const cos = Math.max(.01, Math.cos(city.lat * rad));
    const pitch = 1 / (222.39 * cos * 360);
    const originX = (180 + city.lng) / 360;
    const positions = cells.map((c, cellIndex) => ({
      cellIndex, x: originX + c.x*pitch, y: mercY(city.lat + c.y/222.39),
      visit: c.dates.indexOf(event.date), count: c.dates.length
    }));
    const focus = daily ? positions.filter(p => p.visit >= 0) : positions;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for (const p of focus) {
      x0=Math.min(x0,p.x); x1=Math.max(x1,p.x);
      y0=Math.min(y0,p.y); y1=Math.max(y1,p.y);
    }
    const segments=daily && pointAt ? event.segments.flat().sort((a,b)=>a-b) : [];
    // Include the approach into the first visited cell, even when it starts
    // outside the accepted grid or follows a break in sampling.
    for (let j=0;j<segments.length;j++) {
      if (segments[j]-1===segments[j-1]) continue;
      const [lng,lat]=pointAt(segments[j]-1);
      const x=originX+((lng-city.lng+540)%360-180)/360, y=mercY(lat);
      x0=Math.min(x0,x); x1=Math.max(x1,x);
      y0=Math.min(y0,y); y1=Math.max(y1,y);
    }
    const cx=(x0+x1)/2, cy=(y0+y1)/2;
    const scale=Math.min(26/pitch, 282/(x1-x0+pitch), 142/(y1-y0+pitch));
    const project=([lng,lat])=>[160+((lng-city.lng+540)%360-180)*scale/360+(originX-cx)*scale,90+(mercY(lat)-cy)*scale];
    const visible=positions.map(p=>({
      cellIndex:p.cellIndex, x:160+(p.x-cx)*scale, y:90+(p.y-cy)*scale,
      color:daily ? (p.visit<0?3:p.visit===0?0:1) : p.count>1?1:0,
      count:p.count, r:Math.max(1.55,pitch*scale*.84)
    })).filter(p=>p.x>=-p.r && p.x<=320+p.r && p.y>=-p.r && p.y<=180+p.r)
      .sort((a,b)=>b.color-a.color || a.count-b.count);
    let track='', last=-1;
    if (daily && pointAt) {
      for (const i of segments) {
        if (i-1!==last) track+='M'+xy(project(pointAt(i-1)));
        track+='L'+xy(project(pointAt(i)));
        last=i;
      }
    }
    // Draw the actual administrative outline twice. The inset stays legible even
    // when the selected day occupies only a small part of the region.
    const poly=FP.Gazetteer?.getPolygonById(city.polyId);
    let boundary='', locator='', dot;
    if (poly?.g?.length) {
      const [west,south,east,north]=poly.b;
      const midX=(west+east)/2, midY=(mercY(north)+mercY(south))/2;
      const k=Math.min(41*360/Math.max(.001,east-west),33/Math.max(.000001,mercY(south)-mercY(north)));
      const local=([lng,lat])=>[27+(lng-midX)*k/360,23+(mercY(lat)-midY)*k];
      const ringPath=(ring,fn)=>'M'+ring.map(p=>xy(fn(p))).join('L')+'Z';
      for (const rings of poly.g) for (const ring of rings) {
        if (ring.length<3) continue;
        boundary+=ringPath(ring,project);
        locator+=ringPath(ring,local);
      }
      dot=[27+(cx-(midX+180)/360)*k,23+(cy-midY)*k];
    }
    const zoom=Math.max(0, Math.min(18, Math.round(Math.log2(scale*1.65/256))));
    const size=2**zoom, unit=scale/size;
    const tiles=[];
    for(let x=Math.floor((cx-160/scale)*size);x<=Math.floor((cx+160/scale)*size);x++) {
      for(let y=Math.floor((cy-90/scale)*size);y<=Math.floor((cy+90/scale)*size);y++) {
        if (y>=0 && y<size) tiles.push(`<image x="${fmt(160+(x/size-cx)*scale)}" y="${fmt(90+(y/size-cy)*scale)}" width="${fmt(unit+.16)}" height="${fmt(unit+.16)}" data-xyz="${zoom}/${(x%size+size)%size}/${y}"/>`);
      }
    }
    const kmPx=2*pitch*scale;
    const distance=[.5,1,2,5,10,20,50,100,200,500].filter(n=>n*kmPx<=48).at(-1) || .5;
    const background=`<g pointer-events="none"><g class="ri-tiles">${tiles.join('')}</g>
      <path d="${boundary}" fill="var(--wr-accent)" fill-opacity=".055" fill-rule="evenodd" stroke="var(--wr-accent)" stroke-opacity=".62" stroke-width=".72" stroke-dasharray="3 2"/></g>`;
    const foreground=`<g pointer-events="none">
      ${track ? `<path d="${track}" class="ri-trace"/><path d="${track}" class="ri-trace ri-trace-core"/>` : ''}
      ${locator ? `<g class="ri-locator"><rect x="2" y="2" width="50" height="42" rx="5" fill="var(--wr-card-strong)"/>
        <path d="${locator}" fill-rule="evenodd" fill="var(--wr-accent-soft)" stroke="var(--wr-accent)" stroke-width=".65"/>
        <circle cx="${fmt(dot[0])}" cy="${fmt(dot[1])}" r="2.3" fill="var(--wr-warm)" stroke="var(--wr-card-strong)" stroke-width="1"/></g>` : ''}
      <g class="ri-scale"><path d="M8 171v3h${fmt(distance*kmPx)}v-3" stroke="currentColor" fill="none"/><text x="8" y="168" fill="currentColor" font-size="8">${distance===.5?'500 m':distance+' km'}</text></g>
    </g>`;
    return {visible, background, foreground, boundary, track, locator, dot};
  }

  // Do not request tiles for unopened chapters, hidden slides or static exports.
  function showTiles(root) {
    const host=root.querySelector('.wr-scroller:not(.hidden) .wr-slide-streets.is-active .ri-matrix');
    if (!host || !FP.CONFIG?.getBasemapTileUrl) return;
    const style=FP.Theme?.light?'light_all':'dark_all';
    const template=FP.CONFIG.getBasemapTileUrl(style);
    if (!template) {
      host.classList.remove('has-map');
      for (const tile of host.querySelectorAll('image[data-xyz]')) {
        tile.onload=tile.onerror=null;tile.removeAttribute('href');tile.style.visibility='hidden';
      }
      return;
    }
    for (const tile of host.querySelectorAll('image[data-xyz]')) {
      const [z,x,y]=tile.dataset.xyz.split('/');
      const url=template.replace('{z}',z).replace('{x}',x).replace('{y}',y);
      if (tile.getAttribute('href')===url) continue;
      tile.style.visibility='hidden';
      tile.onload=()=>{tile.style.visibility='visible';tile.closest('.ri-matrix')?.classList.add('has-map');};
      tile.onerror=()=>{tile.style.visibility='hidden';};
      tile.setAttribute('href',url);
    }
  }
  FP.StreetMap={layout,showTiles};
})(window.FP);
