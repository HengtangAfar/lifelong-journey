// Read-only comparison of imported GPS with the Trainlog reference line.
// Along-line positions are used only for review, never as replacement GPS.
((FP) => {
  'use strict';
  const km = meters => (meters / 1000).toFixed(1) + ' km';
  const inside = (v,a,b) => v >= a && v <= b;

  function analyze(engine, m, path, lowerBound, upperBound, cutoff) {
    const {trip}=m, times=engine?.times;
    const review={priority:false,level:'unknown',points:0,raw:0,stops:[],gaps:[],coverage:null};
    const finish=(level,label,reason)=>Object.assign(review,{level,label,reason,priority:level==='empty'||level==='sparse'});
    if (!engine?.count) return finish('unknown','未导入足迹','导入主足迹后再比较');
    if (cutoff && trip.utcStartSec<cutoff) return finish('outside','照片期','早于个人配置中的实录起点');
    const duration=trip.utcEndSec-trip.utcStartSec;
    if (!(duration>0)) return finish('unknown','核对时间','缺少有效的行程时间');
    // Reject a spurious two-end match from another train in the same search window.
    const span=m.actualEndSec-m.actualStartSec;
    const observed=m.timeSource==='gps_both' && inside(span/duration,.5,1.8) &&
      Math.abs(m.actualStartSec-trip.utcStartSec)<=Math.max(1200,duration*.45);
    const t0=observed?m.actualStartSec:trip.utcStartSec;
    const t1=observed?m.actualEndSec:trip.utcEndSec;
    Object.assign(review,{t0,t1,observed});
    if (t1<times[0] || t0>times[engine.count-1]) return finish('outside','主库时段外','主足迹未覆盖这个日期');
    if (t0<times[0]-120 || t1>times[engine.count-1]+120) return finish('unknown','主库边界','只导入了部分时段，需核对数据范围');
    const i0=lowerBound(times,t0),i1=upperBound(times,t1);
    const fixes=[];
    for (let i=i0;i<=i1;i++) {
      if (engine.estimated?.[i]) continue;
      fixes.push({t:times[i],lat:engine.lats[i],lng:engine.lngs[i],raw:fixes.length,index:i});
    }
    review.raw=fixes.length;
    if (!review.raw) return finish('empty','无实录','行程时段内没有实录点，先核对发到时间');
    const route=FP.Geo.matchRailPath(path, fixes, {tStart:t0,tEnd:t1,review:true});
    if (!route) return finish('unknown','核对线路','缺少可用的参考线路，不能判断沿线覆盖');
    const {points,samples,near}=route;
    Object.assign(review,{points:points.length,routeLength:route.length,
      duplicates:fixes.length-samples,offRoute:samples-near,conflicts:near-points.length});
    if (!points.length || (samples>10 && near<samples*.35))
      return finish('unknown','核对线路','多数点远离参考线路，请核对车次、时区和线路');
    if (near>=5 && points.length<near*.55)
      return finish('unknown','核对顺序','沿线点的先后顺序或移动速度相互矛盾，请核对线路方向和时间');
    const lateral=FP.Geo.median(points.map(p=>p.distM));
    review.medianLateral=Math.round(lateral);
    if (points.length>=5 && lateral>600)
      return finish('unknown','核对偏移','实录整体偏离线路，请先核对参考线和坐标系');
    const stops=review.stops=FP.Geo.findRailStops(points);
    const gaps=review.gaps;
    const cadence=[];
    for (let i=1;i<points.length;i++) {
      const dt=points[i].t-points[i-1].t;
      if (dt>0 && dt<=120 && points[i].s-points[i-1].s>10) cadence.push(dt);
    }
    // A regular one-minute recording cadence should not be mistaken for
    // repeated dropouts on a fast train. Reserve the short rule for outliers.
    const fastGap=review.fastGap=cadence.length>=5 ? Math.min(120,Math.max(60,Math.ceil(3*FP.Geo.median(cadence)))) : 120;
    const runs=[];
    let run=[];
    let stop=0, covered=0, through=0, unobserved=0;
    // Count each forward metre once. Long jumps across stations are not coverage.
    const gap=(a,b,edge)=>{
      const dt=b.t-a.t, start=Math.max(through,a.s), meters=b.s-start;
      // Count each metre at most once, including a drift back over a gap.
      through=Math.max(through,b.s);
      if (meters<=0 || dt<=0) return false;
      const jump=(dt>=120 && meters>=2000) || (dt>=fastGap && meters>=5000);
      const missingEdge=edge && meters>=2000 && (meters>=route.length*.2 || meters>=5000);
      if (jump || missingEdge) {
        gaps.push({start:a.t,end:b.t,meters,edge,position:start});
        unobserved+=dt;
        return true;
      } else if (!edge && meters/dt<=125) {
        covered+=meters;
      }
      return meters/dt>125;
    };
    gap({t:t0,s:0},points[0],'起段');
    // Store only original indices for rendering. Never draw an observed line
    // across missing, implausible or stationary portions of the route.
    run.push(points[0].index);
    for (let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i];
      while (stop<stops.length && stops[stop].end<=a.t) stop++;
      const held=stops[stop] && a.t>=stops[stop].start && b.t<=stops[stop].end;
      if (held || gap(a,b,'')) {
        if (run.length) runs.push(run);
        run=[];
      }
      if (!held || b.t===stops[stop].end) run.push(b.index);
    }
    if (run.length) runs.push(run);
    review.runs=runs;
    gap(points.at(-1),{t:t1,s:route.length},'末段');
    const moving=Math.max(1,t1-t0-stops.reduce((sum,s)=>sum+s.end-s.start,0));
    review.coverage=Math.round(100*Math.min(1,covered/route.length));
    review.missingSeconds=unobserved;
    review.movingSeconds=moving;
    const biggest=gaps.reduce((best,g)=>Math.max(best,g.meters),0);
    const message=`沿线 ${points.length} 点 · 连续覆盖约 ${review.coverage}%`;
    // A long wait alone should never send a well-recorded route to the front of the queue.
    if (points.length<=2 || review.coverage<40 || (review.coverage<75 && (points.length<5 || unobserved/moving>=.6))) {
      const why=points.length<=2 ? '只有零星定位' : review.coverage<40 ? '连续覆盖不足四成' :
        points.length<5 ? '不足五个沿线点' : '缺段占行驶时间六成以上';
      return finish('sparse','记录零散',why+' · '+message);
    }
    if (gaps.length) return finish('partial','局部缺段',`${gaps.length} 处 · 最长约 ${km(biggest)}`);
    if (review.coverage<75) return finish('unknown','核对覆盖',message);
    return finish('good','记录连续',message);
  }
  function exportFields(r) {
    return {
      '时段内实录点':r?.raw ?? '', '沿线点':r?.points ?? '', '连续覆盖估算':r?.coverage == null ? '' : r.coverage+'%',
      '沿线侧偏中位（米）':r?.medianLateral ?? '', '顺序或速度冲突':r?.conflicts ?? '',
      '疑似停站数':r?.stops.length ?? '',
      '建议先核对':!r ? '' : !r.observed ? '发到时间及线路' : r.points<=2 ? '是否仅有两端记录' : '实录与参考线重合区间'
    };
  }
  FP.RailReview={analyze,exportFields};
})(window.FP);
