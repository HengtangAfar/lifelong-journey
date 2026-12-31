// Geometric solar elevation and apparent sunrise/sunset. NOAA/Meeus equations,
// -0.833° for refraction + solar radius, -6° for the limit of civil twilight.
((FP) => {
  'use strict';
  const rad = Math.PI/180, horizon = -.833, daySec = 86400;
  const sin = x => Math.sin(x*rad), cos = x => Math.cos(x*rad);
  const pad = n => String(n).padStart(2,'0');
  const clamp = x => Math.max(-1,Math.min(1,x));
  const formatters = new Map();
  function terms(t) {
    const c = (t / daySec - 10957.5) / 36525;
    const l = (280.46646+c*(36000.76983+c*.0003032))%360;
    const m = 357.52911+c*(35999.05029-.0001537*c);
    const e = .016708634-c*(.000042037+.0000001267*c);
    const eq = sin(m)*(1.914602-c*(.004817+.000014*c)) + sin(2*m)*(.019993-.000101*c) + sin(3*m)*.000289;
    const omega = 125.04-1934.136*c;
    const lambda = l+eq-.00569-.00478*sin(omega);
    const eps = 23+(26+(21.448-c*(46.815+c*(.00059-.001813*c)))/60)/60 + .00256*cos(omega);
    const y = Math.tan(eps*rad/2)**2;
    const minutes = 4/rad*(y*sin(2*l)-2*e*sin(m)+4*e*y*sin(m)*cos(2*l)-.5*y*y*sin(4*l)-1.25*e*e*sin(2*m));
    return {minutes, dec:Math.asin(sin(eps)*sin(lambda))/rad};
  }
  function elevation(t, lat, lng, tt=terms(t)) {
    const angle = (t%daySec)/240 + tt.minutes/4 + lng - 180;
    return Math.asin(clamp(sin(lat)*sin(tt.dec)+cos(lat)*cos(tt.dec)*cos(angle)))/rad;
  }
  function zoneAt(lat,lng) {
    try {
      const zone = window.tzlookup(lat,lng);
      formatter(zone); // Check whether this browser knows the IANA name.
      return zone;
    } catch (_) { return 'UTC'; }
  }
  function formatter(zone) {
    if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat('en-GB', {
      timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
      hourCycle:'h23', second:'2-digit'
    }));
    return formatters.get(zone);
  }
  function local(t,zone) {
    const a = {};
    for (const p of formatter(zone).formatToParts(new Date(t*1000))) a[p.type] = p.value;
    const midnight = Date.UTC(+a.year,+a.month-1,+a.day)/1000;
    const wall = (+a.hour%24)*3600 + +a.minute*60 + +a.second;
    return {date:a.year+'-'+a.month+'-'+a.day, midnight, wall, offset:midnight+wall-Math.floor(t)};
  }
  function clock(t,zone) {
    if (!Number.isFinite(t)) return '—';
    const mins = Math.floor(local(Math.round(t/60)*60,zone).wall/60);
    return pad(Math.floor(mins/60))+':'+pad(mins%60);
  }
  // Zone offsets are evaluated separately at each boundary (DST, 30/45-min offsets).
  function atMidnight(midnight,zone,guess) {
    let t = midnight-guess;
    for (let i=0;i<3;i++) t = midnight-local(t,zone).offset;
    return t;
  }
  function calendar(t,zone) {
    const info=local(t,zone);
    const end=atMidnight(info.midnight+daySec,zone,info.offset);
    return {day:info.midnight/daySec,date:info.date,start:atMidnight(info.midnight,zone,info.offset),end:end>t?end:t+86400-info.wall};
  }
  function day(t,lat,lng,zone=zoneAt(lat,lng)) {
    const info = local(t,zone);
    const start = atMidnight(info.midnight,zone,info.offset);
    const end = atMidnight(info.midnight+daySec,zone,info.offset);
    // Sample at most half an hour apart and include solar transit and
    // anti-transit so that very short high-latitude days are not missed.
    const samples = [start,end];
    for (let u=start+1800;u<end;u+=1800) samples.push(u);
    let noon = info.midnight+43200-lng*240;
    for (let i=0;i<2;i++) noon = info.midnight+43200-lng*240-terms(noon).minutes*60;
    noon += Math.round(((start+end)/2-noon)/daySec)*daySec;
    for (let j=-1;j<=1;j++) {
      const u = noon+j*43200;
      if (u>start && u<end) samples.push(u);
    }
    samples.sort((a,b)=>a-b);
    const positions = samples.map(u=>elevation(u,lat,lng));
    const intervals = [0,0,0];
    let rise=null,set=null,dawn=null,dusk=null;
    for (let i=1;i<samples.length;i++) {
      const a = samples[i-1], b = samples[i];
      if (b<=a) continue;
      const cuts=[a,b];
      for (const level of [horizon,-6]) {
        if ((positions[i-1] >= level) === (positions[i] >= level)) continue;
        const rising = positions[i]>=level;
        let lo=a,hi=b;
        while (hi-lo>.5) {
          const mid=(lo+hi)/2;
          if ((elevation(mid,lat,lng)>=level)===rising) hi=mid;
          else lo=mid;
        }
        cuts.push(hi);
        if (level===horizon) { if (rising) rise=hi; else set=hi; }
        else if (rising) dawn=hi; else dusk=hi;
      }
      cuts.sort((a,b)=>a-b);
      for (let k=1;k<cuts.length;k++) {
        const el=elevation((cuts[k-1]+cuts[k])/2,lat,lng);
        intervals[phase(el)] += cuts[k]-cuts[k-1];
      }
    }
    return {lat,lng,zone, date:info.date, start,end, rise,set,dawn,dusk, noon, intervals,
      length:intervals[0], max:Math.max(...positions), polar:!rise && !set ? (intervals[0]?'极昼':'极夜') : ''};
  }
  const phase = el => el >= horizon ? 0 : el >= -6 ? 1 : 2;
  // Split a short moving segment at each threshold, independent of time zone.
  function split(out, a, b, seconds) {
    if (phase(a)===phase(b)) { out[phase(a)] += seconds; return; }
    const hi=Math.max(a,b), lo=Math.min(a,b);
    const dayPart=Math.max(0, hi-Math.max(horizon,lo))/(hi-lo);
    const nightPart=Math.max(0,Math.min(-6,hi)-lo)/(hi-lo);
    out[0]+=dayPart*seconds; out[1]+=Math.max(0,1-dayPart-nightPart)*seconds; out[2]+=nightPart*seconds;
  }
  FP.RoamSun = { terms, elevation, day, calendar, local, clock, zoneAt, phase, split, horizon };
})(window.FP);
