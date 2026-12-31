const {test}=require('node:test');
const assert=require('node:assert/strict');
const weather={days:new Map(),temps:[],rain:[],snow:[],winds:[]};
global.window={FP:{RoamWeather:{summary:()=>weather}}};
require('../js/stay-achievements.js');
for(const module of ['analysis','achievements','records','views'])require('../js/environment-'+module+'.js');
const {Environment:A,EnvironmentRecords:R,EnvironmentViews:V}=window.FP;
const bins=()=>Object.fromEntries(Object.entries(A.labels).map(([k,v])=>[k,v.map(()=>0)]));
function day(date,place='成都',seconds=600,lightKm=[0,0,0]){
  return {date,seconds,lightKm,light:[0,0,0],km:0,points:bins(),duration:bins(),sun:{place,lat:30,lng:104,zone:'Asia/Shanghai'}};
}
const report=(...days)=>({days,solar:days,coverage:{},discovery:{cells:new Map()},horizonEvents:[],bodies:[]});
const badge=(e,id)=>R.achievements(e).find(b=>b.id===id);
const render=(e,s)=>V.render(e,'badges',s,new Set());
test('same-place records keep the original evidence across years and skip short days',()=>{
  const e=report(day('2021-02-01'),day('2022-02-01','成都',599),day('2023-02-01','重庆'),day('2024-02-01'),day('2024-03-02'),day('2024-04-01'),day('2024-05-01'));
  const years=badge(e,'anniversary');
  assert.equal(years.progress,2);
  assert.deepEqual(years.hit.related.map(r=>r.date),['2021-02-01','2024-02-01']);
  assert.equal(badge(e,'twelve').progress,4);
  assert.equal(render(e,{badge:'twelve'}).activeHit.related.length,4);
  assert.equal(render(e,{badge:'twelve',level:2}).activeHit.related.length,3);
  assert.equal(R.exportTable(e,'badges').rows.find(r=>r.成就==='那年今日').达成日期,'2024-02-01');
});
test('seven calendar days roll across year boundaries and deduplicate places',()=>{
  const e=report(day('2025-12-30','甲'),day('2025-12-31','乙'),day('2026-01-01','乙'),day('2026-01-02','未知'),day('2026-01-05','丙'),day('2026-01-06','丁'));
  assert.equal(badge(e,'week').progress,3);
  assert.equal(badge(e,'week').hit.label,'甲 → 乙 → 丙');
  const v=render(e,{badgeView:'timeline',badge:'week',level:1});
  assert.equal(v.activeHit.date,'2025-12-31');
  assert.match(v.wall,/data-v="week:1" aria-pressed="true"/);
  assert.ok(v.wall.indexOf('week:2')<v.wall.indexOf('week:1'));
});
test('day and night both need a kilometre, twilight never counts',()=>{
  const e=report(day('2024-01-01','甲',600,[1,0,1]),day('2024-01-02','甲',600,[1,10,.99]),day('2024-01-03','甲',599,[1,0,1]));
  assert.equal(badge(e,'dayNight').progress,1);
});
test('empty filters are recoverable and unavailable data is separate from locked badges',()=>{
  const e=report();
  assert.match(render(e,{badgeView:'timeline'}).wall,/badgeReset/);
  assert.doesNotMatch(render(e,{badgeFilter:'locked'}).wall,/ga-trophy-tier">缺数据/);
  assert.ok(render(e,{badgeFilter:'missing'}).activeBadge.unavailable);
  assert.match(render(e,{badgeFilter:'earned'}).wall,/badgeReset/);
});
test('configured residences are excluded only from destination achievements and CSV follows the switch',()=>{
  const e=report(day('2024-01-01','上海市',600,[2,0,2]),day('2024-01-02','南京市'),day('2024-01-03','苏州市'),day('2024-04-01','上海市'),day('2024-07-01','上海市'),day('2024-10-01','上海市'),day('2025-01-01','上海市'));
  e.homeCities=[' 上海 ','南京市'];
  const cityIds=['cities','twelve','anniversary','week'];
  const scores=include=>cityIds.map(id=>R.achievements(e,new Set(),include).find(b=>b.id===id).progress);
  assert.deepEqual(scores(false),[1,1,0,1]);
  assert.deepEqual(scores(true),[3,4,2,3]);
  assert.equal(badge(e,'month').progress,7);
  assert.equal(badge(e,'dayNight').progress,1);
  assert.equal(render(e,{badge:'twelve'}).activeHit.point.place,'苏州市');
  const csv=include=>R.exportTable(e,'badges',new Set(),include).rows.find(r=>r.成就==='异乡日记');
  assert.equal(csv(false).关联记录,'苏州市');
  assert.equal(csv(true).关联记录,'上海市');
  assert.match(csv(false).条件,/已排除常驻地/);
});
test('home-only days do not unlock a destination and the timeline groups same-day levels',()=>{
  const e=report(day('2026-01-01','成都'));
  e.homeCities=['成都市'];e.homeInferred=true;e.solar[0].km=105;
  assert.equal(badge(e,'twelve').earned,false);
  assert.match(render(e,{badge:'twelve'}).html,/自动识别/);
  const v=render(e,{badgeView:'timeline',badge:'miles',level:2});
  assert.equal((v.wall.match(/data-v="miles:/g)||[]).length,1);
  assert.match(v.wall,/data-v="miles:3" aria-pressed="true"/);
  assert.match(v.html,/第 2 级 · 10 km/);
});
test('75 distinct badges, 14 log-dependent entries and 9 optionally home-aware city badges are selectable and exported',()=>{
  const e=report(),list=R.achievements(e);
  assert.equal(list.length,75);
  for(const key of ['id','name'])assert.equal(new Set(list.map(b=>b[key])).size,75);
  for(const [filter,count] of [['logs',14],['allStays',13],['cities',9],['shared',22],['books',6],['rare',9]]){
    const v=render(e,{badgeFacet:filter});
    assert.equal(v.wall.match(/data-ga="badge"/g).length,count);
  }
  assert.equal(new Set(R.exportTable(e,'badges').rows.map(r=>r.成就)).size,75);
});
test('calendar runs cannot bridge days at home, missing days or incomplete records',()=>{
  const e=report(day('2022-12-30','甲'),day('2022-12-31','甲'),day('2023-01-01','甲'),day('2023-01-02','乙'),day('2023-01-03','丙'),day('2023-01-04','乙'),day('2023-02-01','甲'),day('2024-01-01','甲'));
  for(const id of ['stay','weekend','revisit','loop'])assert.equal(badge(e,id).progress,1,id);
  const away={...e,homeCities:['甲市','乙']};
  assert.equal(badge(away,'cities').progress,1);
  for(const id of ['stay','weekend','revisit','loop'])assert.equal(badge(away,id).progress,0,id);
  const homeOnly={...e,homeCities:['甲市','乙','丙']};
  for(const b of R.achievements(homeOnly).filter(b=>b.homeScope))assert.equal(b.progress,0,b.id);
  const gap=report(day('2024-01-01','甲'),day('2024-01-02','乙',599),day('2024-01-03','丙'),day('2024-01-04','丁'));
  assert.equal(badge(gap,'stay').progress,0);
  assert.equal(badge(gap,'week').progress,3);
});
test('record streaks include leap day and reset at a missing day',()=>{
  const days=Array.from({length:366},(_,i)=>day(new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10)));
  const e=report(...days),missing=report(...days.filter(d=>d.date!=='2024-02-29'));
  assert.equal(badge(e,'streak').progress,366);
  assert.equal(badge(e,'leap').progress,1);
  assert.equal(badge(missing,'streak').progress,306);
  assert.equal(badge(missing,'leap').progress,0);
  assert.equal(badge(missing,'calendar').progress,12);
});
test('daily grid, balanced daylight and witnessed sunsets retain the correct evidence',()=>{
  const d=day('2025-01-01');Object.assign(d,{fresh:8,repeat:1,revisited:2,light:[600,600,600]});d.sun.length=43500;
  const e=report(d);
  e.horizonEvents=['2025-01-01','2025-01-02','2025-01-03'].map((date,key)=>({date,key,rise:false,place:'甲',localDate:date,clock:'18:00'}));
  assert.equal(badge(e,'freshPeak').progress,8);
  assert.equal(badge(e,'balance').progress,1);
  const sunsets=marks=>R.achievements(e,new Set(marks)).find(b=>b.id==='set');
  assert.equal(sunsets([]).progress,0);
  assert.equal(sunsets([0,2]).progress,2);
  assert.deepEqual(sunsets([0,1,2]).records.map(r=>r.key),[0,1,2]);
});
test('paired terrain achievements retain both map targets',()=>{
  const d=day('2024-01-01'),e=report(d);
  e.coverage={water:true,physical:true,terrain:true};d.examples=bins();
  for(const [tab,ids] of Object.entries({cover:[3,8],elevation:[2,4],nightlight:[2,6],climate:[1,5]})){
    for(const i of ids){d.points[tab][i]=2;d.duration[tab][i]=600;d.examples[tab][i]={lat:30,lng:110};}
  }
  e.bodies=['river','river','lake'].map((kind,i)=>({kind,id:i+1,name:['甲河','乙河','丙湖'][i],days:new Map([[d.date,{date:d.date,hits:{land:0,near:2,river:2},examples:{}}]])}));
  for(const id of ['forestCity','steps','climatePair','lightPair']){
    const hit=badge(e,id).hit;assert.equal(hit.related.length,2,id);assert.notEqual(hit.related[0].key,hit.related[1].key);
  }
  d.duration.cover[3]=599;
  assert.equal(badge({...e},'forestCity').progress,0);
});
test('weather runs cannot bridge missing hours or count temperatures exactly at freezing',()=>{
  const date='2025-01-01',sample={date,name:'甲'},low={...sample,time:3600,temp:-1},high={...sample,time:7200,temp:2};
  const data={...weather,temps:[low,high],days:new Map([[date,{date,low,high}]]),rain:[7,5,6,1,2].map(h=>({...sample,time:h*3600,precip:.1}))};
  const original=window.FP.RoamWeather.summary;
  try{
    window.FP.RoamWeather.summary=()=>data;
    const e=report();assert.equal(badge(e,'wetRun').progress,3);assert.equal(badge(e,'frost').progress,1);
    low.temp=0;assert.equal(badge(report(),'frost').progress,0);
  }finally{window.FP.RoamWeather.summary=original;}
});

test('every badge has one theme, with matching wall, timeline, collection and CSV categories',()=>{
  const e=report(day('2024-02-29')),list=R.achievements(e),groups=new Set(list.map(b=>b.group));
  assert.equal(groups.size,13);
  const exported=new Map(R.exportTable(e,'badges').rows.map(r=>[r.成就,r.分类]));
  const tiles=render(e,{}).wall;
  assert.doesNotMatch(tiles,/d="undefined"/);
  assert.equal(tiles.match(/data-ga="badge"/g).length,75);
  for(const group of groups){
    const items=list.filter(b=>b.group===group),wall=render(e,{group}).wall;
    assert.equal(wall.match(/data-ga="badge"/g).length,items.length);
    for(const b of items){
      assert.equal(exported.get(b.name),group);
      assert(wall.includes('data-v="'+b.id+'"'));
      for(const sub of b.items?.slice(1)||[])assert.equal(sub.group,group);
    }
  }
  const v=render(e,{group:'记录历程',badgeFacet:'rare',badgeView:'timeline'});
  assert.equal(v.activeBadge.id,'leap');assert.doesNotMatch(v.wall,/data-v="month:1"/);
  assert.match(render(e,{group:'生活路线',badgeFacet:'logs',badgeFilter:'missing'}).wall,/data-v="routine"/);
  assert.match(render(e,{group:'风雨冷暖',badgeFacet:'logs'}).wall,/badgeReset/);
});

test('two route badges and finite goals appropriate to each unit',()=>{
 const badges=R.achievements(report()),max=id=>badges.find(b=>b.id===id).stages.at(-1).target;
 assert.deepEqual(badges.filter(b=>b.group==='生活路线').map(b=>b.id),['routine','reverseRoute']);
 assert.equal(max('cities'),300);assert.equal(max('stay'),50);assert.equal(max('weekend'),200);
 assert.equal(max('water'),50);assert.equal(max('lakes'),100);assert.equal(max('rivers'),150);assert.equal(max('steps'),500);
 assert.equal(max('month'),3650);assert.equal(max('countries'),200);
 for(const b of badges){
  const cap={城:300,天:36525,年:100,月:1200,小时:876600}[b.unit];
  if(cap&&!b.regions)assert(b.stages.at(-1).target<=cap,b.name);
  assert(b.stages.every((s,i)=>!i||s.target>b.stages[i-1].target),b.id);
 }
});

test('achievement evidence preserves original navigation indices while counting chronologically and ranking best first',()=>{
  const records=[{date:'2024-03-01',label:'丙',value:2},{date:'2024-01-01',label:'甲',value:4},{date:'2024-02-01',label:'乙',value:6},{date:'2024-04-01',label:'零',value:0}];
  const count={records,mode:'sum',unit:'次'};
  assert.deepEqual(V.evidenceOrder(count).map(x=>[x.index,x.total]),[[1,4],[2,10],[0,12]]);
  const html=V.evidenceRows(count,0,2);
  assert.match(html,/data-v="1"/);assert.match(html,/第 1 次 · 甲/);assert.match(html,/累计 10 次/);
  assert.doesNotMatch(html,/第 3 次/);
  const best={records,mode:'best',unit:'次'};
  assert.deepEqual(V.evidenceOrder(best).map(x=>x.index),[2,1,0]);
  assert.deepEqual(V.evidenceOrder(best).filter(x=>x.refresh).sort((a,b)=>a.refresh-b.refresh).map(x=>x.r.value),[4,6]);
  assert.match(V.evidenceRows(best,0,1),/第 1 名 · 乙/);
});
test('best detail opens actual maximum even between milestone thresholds and calendar totals omit generic log links',()=>{
  const a=day('2024-01-01','甲'),b=day('2024-02-01','乙'),c=day('2024-03-01','丙');
  a.km=11;b.km=17;c.km=2;
  const e=report(a,b,c),view=render(e,{badge:'bestDay'});
  assert.equal(view.activeHit.date,'2024-02-01');assert.equal(view.activeHit.value,17);
  assert.match(view.html,/最佳记录/);assert.doesNotMatch(view.html,/纪录刷新历程/);
  assert.equal(render(e,{badge:'bestDay',level:2}).activeHit.value,11);
  const summary=render(e,{badge:'month'}).html;
  assert.match(summary,/统计摘要/);assert.doesNotMatch(summary,/data-ga="evidence"|data-ga="badgeRecord"/);
});
test('contributor drilldown is paginated and retains exact dates, places and navigation indices',()=>{
  const contributors=Array.from({length:125},(_,i)=>({date:'2024-01-01',label:'地点'+i,source:'停留日志'}));
  const b={records:[{contributors,contributorCount:100,date:'2024-01-01',label:'测试',value:100}],mode:'best',unit:'处'};
  assert.equal(V.recordParts(b.records[0]).length,100);
  assert.match(V.evidenceRows(b,0,60),/data-badge-parts="0"/);
  assert.doesNotMatch(V.evidenceRows(b,0,60),/地点99/);
  assert.match(V.relatedRows(b,0),/data-v="0:59"/);
  assert.match(V.relatedRows(b,0),/data-ga="badgePartsMore" data-v="0:60"/);
  assert.match(V.relatedRows(b,0,60),/地点99/);
  assert.doesNotMatch(V.relatedRows(b,0,60),/地点100|badgePartsMore/);
});

test('milestone lists retain incremental triggers after thirty records and show best-record contributors',()=>{
  const days=Array.from({length:55},(_,i)=>day(new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10),'地点'+i));
  const b=badge(report(...days),'month');
  const stage=b.stages.find(s=>s.target===30),previous=b.stages.find(s=>s.target===14);
  assert.equal(V.stageEvidence(b,stage).length,16);
  assert.equal(V.stageEvidence(b,stage)[0].date,days[14].date);
  assert.equal(V.stageEvidence(b,previous).length,7);
  const parts=[{date:'2024-01-01',label:'甲'},{date:'2024-01-02',label:'乙'}];
  assert.deepEqual(V.stageEvidence({mode:'best'},{hit:{contributors:parts,contributorCount:2}}),parts);
});

test('milestone intervals retain observations even when they do not improve a record',()=>{
  const records=[1,2,1,4,10,11].map((value,i)=>({date:'2024-01-0'+(i+1),value,label:'游泳',city:i<3?'杭州市':'南京市'}));
  const stage={hit:records[4],recordFrom:1,recordTo:5};
  assert.deepEqual(V.stageEvidence({records,mode:'best'},stage).map(r=>r.value),[2,1,4,10]);
  assert.deepEqual(V.stageEvidence({records,mode:'sum'},stage).map(r=>r.value),[2,1,4,10]);
  assert.equal(V.evidenceLabel(records[0]),'杭州市 · 游泳');
  assert.equal(V.evidenceLabel({...records[0],label:'杭州市 · 西湖'}),'杭州市 · 西湖');
  const contributors=records.map(r=>({...r,label:'泳池'}));
  const grouped=records.map((r,i)=>({...r,contributors,contributorCount:i+1}));
  const groups=V.stageDetails({id:'activityDays',records:grouped,mode:'best'},{...stage,hit:grouped[4]});
  assert.deepEqual(groups.flatMap(g=>g.records.map(r=>r.value)),[2,1,4,10]);
  assert.deepEqual(groups.map(g=>[g.ordinal,g.ordinalEnd,g.record.value]),[[2,3,2],[4,5,10]]);
  assert.deepEqual(groups.map(g=>g.parts.length),[0,0]);
  assert.equal(groups[0].record.label,'泳池');
});
test('ordinary achievements provide one milestone list without parallel record lists',()=>{
  const e=report(day('2024-01-01','甲'),day('2024-02-01','乙'));
  for(const id of ['cities','bestDay','month']){
    const html=render(e,{badge:id}).html;
    assert.doesNotMatch(html,/data-records|逐次达成 · 从首次开始|全部记录 · 最高优先|纪录刷新历程/);
  }
  assert.match(render(e,{badge:'cities'}).html,/里程碑达成记录 · 逐次累计/);
});

test('milestone details omit repeated same-day places but retain additional dates, cities and values',()=>{
  const record={date:'2024-01-15',city:'天津市',label:'酒店 → 大学 → 咖啡馆',value:3,
    related:['酒店','大学','咖啡馆'].map(label=>({date:'2024-01-15',city:'天津市',label,value:1}))};
  const stage={hit:record,recordFrom:0,recordTo:1};
  const details=()=>V.stageDetails({records:[record],mode:'best'},stage)[0];
  assert.equal(details().parts.length,0);
  record.related.push({date:'2024-01-14',city:'天津市',label:'酒店',value:1});
  record.related.push({date:'2024-01-15',city:'北京市',label:'大学',value:1});
  record.related.push({date:'2024-01-15',city:'天津市',label:'咖啡馆',value:2});
  assert.equal(details().parts.length,0);
  assert.match(details().context,/2024-01-14/);
  assert.match(details().context,/北京市 · 大学/);
  assert.match(details().context,/2/);
  assert.equal(details().record,record);
});

test('all non-activity milestone lists use the same compact layout across cities, dates and decorated labels',()=>{
  const place={date:'2024-01-15',city:'杭州市',label:'酒店 → 大学 → 咖啡馆',value:3,
    related:[{date:'2024-01-15',city:'杭州',label:'杭州 · 酒店',value:1},{date:'2024-01-15',city:'杭州市',label:'大学',value:1},{date:'2024-01-15',city:'杭州市',label:'咖啡馆',value:1}]};
  const stage={hit:place,recordFrom:0,recordTo:1};
  for(const id of window.FP.EnvironmentAchievements.themes.flatMap(t=>t.ids).filter(id=>!['manyActions','activityCity','activityDays','multiUse','switchTask','entry','return','familiar','passed'].includes(id))){
    const [detail]=V.stageDetails({id,mode:'best',unit:'处',records:[place]},stage);
    assert.deepEqual(detail.parts,[],id);assert.equal(detail.context,'',id);assert.equal(detail.record,place,id);
  }
  for(const city of ['天津市','杭州市','南京市']){
    const record={...place,city,related:[{...place.related[1],city,label:'大学',date:'2024-01-14'}]};
    const [detail]=V.stageDetails({id:'placeTime',mode:'best',records:[record]},{...stage,hit:record});
    assert.deepEqual(detail.parts,[]);assert.equal(detail.context,'关联日期 2024-01-14');
  }
});
test('activity milestones preserve place breakdowns and repeated activities include each distinct place',()=>{
  const base=Date.parse('2024-05-01T00:00:00Z')/1000;
  const parts=[['A','吃饭'],['A','阅读'],['A','工作'],['B','吃饭'],['C','吃饭']].map(([id,activity],i)=>({
    id,activity,place:'地点'+id,city:i===4?'苏州市':'杭州市',date:'2024-05-01',a:base+i*3600,b:base+(i+1)*3600,seconds:3600,lat:30,lng:120
  }));
  const e={...report(),allStays:{parts,visits:parts,chains:[],primary:new Map()}};
  const list=R.achievements(e);
  for(const id of ['manyActions','activityDays','multiUse']){
    const b=list.find(b=>b.id===id),stage=b.stages.find(s=>s.hit)||V.progressStage(b);
    assert.ok(stage,id);
    const details=V.stageDetails(b,stage);
    assert.equal(details.some(d=>d.parts.length),id==='multiUse',id);
    for(const d of details)for(const p of d.parts.length?d.parts:[d.record])assert.match(V.evidenceLabel(p),/杭州市|苏州市/,id);
  }
  const actions=list.find(b=>b.id==='manyActions');
  assert.equal(actions.progress,3);
  const rows=V.stageDetails(actions,actions.stages.find(s=>s.hit)||V.progressStage(actions));
  assert.equal(rows[0].parts.length,0);
  assert.deepEqual(rows[0].record.related.filter(p=>p.label.includes('吃饭')).map(p=>p.label),['地点A · 吃饭','地点B · 吃饭','地点C · 吃饭']);
  assert.equal(V.badgeRecordLabel(actions,rows[0].record),'杭州市 · 地点A · 吃饭 → 地点A · 阅读 → 地点A · 工作 → 地点B · 吃饭 → 苏州市 · 地点C · 吃饭');
  assert.doesNotMatch(render(e,{badge:'manyActions'}).html,/class="ga-journey"/);
});

test('milestone intervals use qualifying records when a collection also retains repeat annual visits',()=>{
  const first={date:'2024-01-01',label:'元旦 · 南京市'},next={date:'2024-05-01',label:'劳动节 · 杭州市'};
  const repeated={date:'2025-01-01',label:'元旦 · 苏州市'};
  const b={id:'festivals',mode:'sum',records:[first,repeated,next],milestoneRecords:[first,next]};
  assert.deepEqual(V.stageEvidence(b,{hit:next,recordFrom:1,recordTo:2}),[next]);
});

test('unfinished milestones expose all observations after the last earned threshold',()=>{
  const days=[11,17,2,22].map((km,i)=>({...day('2024-01-0'+(i+1),'城市'+i),km}));
  const e=report(...days),b=badge(e,'bestDay'),pending=V.progressStage(b);
  assert.equal(b.level,2);assert.equal(pending.level,3);assert.equal(pending.target,50);
  assert.equal(pending.pending,true);assert.equal(b.stages[2].hit,undefined);
  assert.deepEqual(V.stageEvidence(b,pending).map(r=>r.value),[11,17,2,22]);
  const view=render(e,{badge:'bestDay',level:3});
  assert.equal(view.activeHit.value,22);
  assert.match(view.html,/class="pending"[^>]*data-v="3"[^>]*data-badge-tip="3"/);
  assert.match(view.html,/22 \/ 50 km · 进行中/);
  assert.match(view.html,/第 3 级进行中/);
  assert.equal(b.level,2);assert.equal(b.stages[2].hit,undefined);
});
test('unfinished sum milestones and first-level progress are inspectable without lighting unearned levels',()=>{
  const days=Array.from({length:8},(_,i)=>day('2024-01-0'+(i+1),'甲'));
  const b=badge(report(...days),'month'),pending=V.progressStage(b);
  assert.equal(pending.target,14);assert.equal(pending.level,3);
  assert.deepEqual(V.stageEvidence(b,pending).map(r=>r.date),['2024-01-08']);
  assert.equal(V.progressStage(badge(report(...days.slice(0,7)),'month')),null);
  assert.equal(V.progressStage(badge(report(),'month')),null);
  const e=report({...day('2024-01-01','甲'),fresh:3});
  const first=badge(e,'freshPeak'),stage=V.progressStage(first);
  assert.equal(first.level,0);assert.equal(stage.target,5);
  assert.equal(stage.hit.value,3);
  assert.match(render(e,{badge:'freshPeak',level:1}).html,/3 \/ 5 格 · 进行中/);
  assert.equal(V.progressStage({...first,complete:true}),null);
});

test('seven-day routes keep every city in one summary with no repeated child list',()=>{
  const e=report(day('2020-06-10','合成甲城'),day('2020-06-11','合成乙城'),day('2020-06-12','合成丙城'));
  for(const id of ['week']){
    const b=badge(e,id),stage=b.stages.filter(s=>s.hit).at(-1),details=V.stageDetails(b,stage);
    assert.ok(details.length,id);
    const detail=details.at(-1);
    assert.deepEqual(detail.parts,[]);assert.equal(detail.context,'');
    assert.equal(detail.displayDate,'2020-06-10 至 2020-06-12');
    assert.equal(detail.record.label,'合成甲城 → 合成乙城 → 合成丙城');
  }
});
test('environment evidence labels resolve the actual sample city and combine paired categories once',()=>{
  const F=window.FP,previous=F.WrappedStory;
  F.WrappedStory={resolvePlaceLabel:(lat,lng)=>({city:lng<115?'天津市':'杭州市'})};
  try{
    const forest={date:'2024-01-01',label:'林业用地',point:{lat:30,lng:110}};
    const built={date:'2024-01-01',label:'建成区',point:{lat:30,lng:110.1}};
    const record={...built,label:'林业用地 · 建成区',related:[forest,built]},b={id:'forestCity',tab:'cover',mode:'sum',records:[record]};
    assert.equal(V.badgeRecordLabel(b,record),'天津市 · 林业用地 + 建成区');
    const detail=V.stageDetails(b,{hit:record,recordFrom:0,recordTo:1})[0];
    assert.deepEqual(detail.parts,[]);assert.equal(detail.context,'');
    const other={...built,point:{lat:30,lng:120}};
    assert.equal(V.badgeRecordLabel(b,{...record,related:[forest,other]}),'天津市 · 林业用地 / 杭州市 · 建成区');
    assert.equal(V.badgeRecordLabel({tab:'density'},{label:'高密度',point:{lat:30,lng:120.1}}),'杭州市 · 高密度');
    assert.equal(V.badgeRecordLabel({tab:'elevation'},{label:'山地'}),'山地');
  }finally{F.WrappedStory=previous;}
});

function journalReport(days){
  const parts=days.flatMap(([date,places])=>places.map((p,i)=>{
    const a=Date.parse(date+'T00:00:00Z')/1000+i*1800;
    return {id:p.id||p.place,activity:p.activity||'游览',place:p.place,city:p.city||'武汉市',date,
      a,b:a+1800,seconds:1800,lat:p.lat===null?null:p.lat??30,lng:p.lng===null?null:p.lng??114};
  }));
  return {...report(),allStays:{parts,visits:parts,chains:[],primary:new Map()}};
}
test('every level and unfinished daily milestone keeps the complete day without duplicating its route as a list',()=>{
  const places=Array.from({length:9},(_,i)=>({place:'地点'+(i+1),city:i?'武汉市':'苏州市',lng:114+i*.001}));
  const e=journalReport([['2022-04-11',places]]),b=badge(e,'manyPlaces');
  assert.equal(b.progress,9);assert.equal(b.level,4);
  for(const stage of [...b.stages.filter(s=>s.hit),V.progressStage(b)]){
    const details=V.stageDetails(b,stage);
    assert.equal(details.length,1);assert.equal(details[0].parts.length,0);assert.equal(details[0].context,'');
    assert.equal(details[0].record,stage.hit);assert.equal(details[0].record.value,9);
    assert.deepEqual([...V.badgeRecordLabel(b,details[0].record).matchAll(/地点(\d+)/g)].map(m=>Number(m[1])),[1,2,3,4,5,6,7,8,9]);
    assert.equal(details[0].record.related.length,9);
    assert.equal(render(e,{badge:'manyPlaces',level:stage.level}).activeHit,stage.hit);
  }
});
test('a higher daily record shows its complete source day without combining fragments from different days',()=>{
  const places=n=>Array.from({length:n},(_,i)=>({place:'地点'+(i+1)}));
  const e=journalReport([['2022-04-11',places(9)],['2022-04-12',places(7)],['2022-04-13',places(10)]]);
  const b=badge(e,'manyPlaces'),stage=b.stages.find(s=>s.target===10);
  const details=V.stageDetails(b,stage);
  assert.equal(details.length,3);
  assert.deepEqual(details.map(d=>[d.record.date,d.record.value,d.record.related.length]),[['2022-04-11',9,9],['2022-04-12',7,7],['2022-04-13',10,10]]);
  assert.deepEqual([...V.badgeRecordLabel(b,details[2].record).matchAll(/地点(\d+)/g)].map(m=>Number(m[1])),[1,2,3,4,5,6,7,8,9,10]);
  assert.deepEqual(V.stageEvidence(b,stage),[b.records[0],b.records[1],stage.hit]);
  assert.equal(V.progressStage(b),null);assert.equal(b.progress,10);assert.equal(b.level,5);
});
test('intervening daily record improvements each retain their whole day',()=>{
  const places=n=>Array.from({length:n},(_,i)=>({place:'地点'+(i+1)}));
  const b=badge(journalReport([['2024-01-01',places(8)],['2024-01-02',places(9)],['2024-01-03',places(10)]]),'manyPlaces');
  const details=V.stageDetails(b,b.stages.find(s=>s.target===10));
  assert.deepEqual(details.map(d=>[d.record.date,d.record.value,d.record.related.length,d.parts.length]),[
    ['2024-01-02',9,9,0],['2024-01-03',10,10,0]
  ]);
});
test('activity milestones retain nine kinds between eight and ten even when nine first unlocked eight',()=>{
  const activities=n=>Array.from({length:n},(_,i)=>({place:'地点'+(i+1),activity:'活动'+(i+1)}));
  for(const values of [[8,9,10],[9,10],[7,9,8,10]]){
    const e=journalReport(values.map((n,i)=>['2024-06-'+String(i+1).padStart(2,'0'),activities(n)]));
    const b=badge(e,'manyActions'),stage=b.stages.find(s=>s.target===10),details=V.stageDetails(b,stage);
    assert.deepEqual(details.map(d=>d.record.value),(values.includes(7)?[9,8,10]:[9,10]),values.join(' → '));
    for(const detail of details){
      assert.equal(detail.parts.length,0);assert.equal(detail.context,'');
      assert.equal(detail.record.related.length,detail.record.value);
      const label=V.badgeRecordLabel(b,detail.record);
      assert.equal(label.split(' → ').length,detail.record.value);
      assert.ok(label.includes('活动1'));assert.ok(label.includes('活动'+detail.record.value));
    }
  }
});
test('unfinished activity milestone includes its previous threshold overshoot as one complete record',()=>{
  const activities=n=>Array.from({length:n},(_,i)=>({place:'地点'+i,activity:'活动'+i}));
  const b=badge(journalReport([['2024-06-01',activities(9)]]),'manyActions');
  const stage=V.progressStage(b),details=V.stageDetails(b,stage);
  assert.equal(stage.target,10);assert.deepEqual(details.map(d=>d.record.value),[9]);
  assert.equal(details[0].record.related.length,9);assert.equal(details[0].parts.length,0);
});
test('record interval lower boundaries are exclusive, while an overshooting boundary record retains its contributors',()=>{
  const contributors=Array.from({length:12},(_,i)=>({date:'2024-06-'+String(i+1).padStart(2,'0'),label:'地点'+i,city:'杭州市'}));
  const records=[7,9,10,11,12].map(value=>({date:'2024-06-'+value,label:'游泳',city:'杭州市',value,contributors,contributorCount:value}));
  const b={id:'activityDays',mode:'best',records,stages:[
    {level:1,target:8,hit:records[1],recordFrom:0,recordTo:2},
    {level:2,target:10,hit:records[2],recordFrom:2,recordTo:3},
    {level:3,target:12,hit:records[4],recordFrom:3,recordTo:5}
  ]};
  const detail=V.stageDetails(b,b.stages[1]);
  assert.deepEqual(detail.map(d=>d.record.value),[9,10]);
  assert.deepEqual(detail[0].parts.map(p=>p.label),['地点7','地点8']);
  assert.equal(detail[1].record.label,'地点9');assert.equal(detail[1].parts.length,0);
  assert.deepEqual(V.stageEvidence(b,b.stages[2]).map(r=>r.value),[11,12]);
  assert.equal(V.stageEvidence(b,b.stages[2]).filter(r=>r.value===10).length,0);
});
test('long daily place and activity routes keep all source participants even beyond the highest level',()=>{
  const places=Array.from({length:30},(_,i)=>({place:'地点'+(i+1),activity:'活动'+(i%15+1),city:i<20?'武汉市':'苏州市'}));
  const e=journalReport([['2024-01-01',places]]);
  for(const id of ['manyPlaces','manyActions']){
    const b=badge(e,id);assert.equal(b.complete,true,id);
    for(const stage of b.stages){
      const [detail]=V.stageDetails(b,stage),text=V.badgeRecordLabel(b,detail.record);
      assert.equal(detail.record,stage.hit,id);assert.equal(detail.parts.length,0,id);assert.equal(detail.context,'',id);
      assert.equal(detail.record.related.length,30,id);assert.equal(text.split(' → ').length,30,id);
      assert.equal((text.match(/地点\d+/g)||[]).length,30,id);
      assert.ok(text.includes('地点1'));assert.ok(text.includes('地点30'));
      assert.ok(text.includes('武汉市'));assert.ok(text.includes('苏州市'));
      if(id==='manyActions')assert.equal((text.match(/活动\d+/g)||[]).length,30);
    }
  }
});
test('activity-day progress uses one concrete place line per improvement and retains the running day count',()=>{
  const days=Array.from({length:424},(_,i)=>[new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),[{place:'餐馆'+(i+1),activity:'餐厅',city:'苏州市'}]]);
  const b=badge(journalReport(days),'activityDays'),pending=V.progressStage(b);
  assert.equal(pending.target,500);assert.equal(b.progress,424);
  const details=V.stageDetails(b,pending);
  assert.equal(details.length,59);
  assert.ok(details.every(d=>!d.parts.length&&!d.context));
  assert.equal(details[0].record.label,'餐馆366 · 餐厅');
  assert.equal(details[0].record.date,days[365][0]);
  assert.equal(details[0].record.city,'苏州市');
  assert.equal(details[0].record.value,366);
  assert.equal(details.at(-1).record.value,424);
  assert.equal(details.at(-1).record.label,'餐馆424 · 餐厅');
  assert.equal(V.stageDetails(b,b.stages.find(s=>s.target===365))[0].record.value,181);
});
test('daily activity milestones show all activities and their places once in chronological route order',()=>{
  const parts=[{place:'酒店',activity:'休息'},{place:'书店',activity:'阅读'},{place:'餐馆甲',activity:'餐厅'},
    {place:'餐馆乙',activity:'餐厅',city:'苏州市'},{place:'餐馆丙',activity:'餐厅',city:'杭州市'}];
  const e=journalReport([['2024-05-01',parts]]),b=badge(e,'manyActions');
  for(const stage of [...b.stages.filter(s=>s.hit),V.progressStage(b)].filter(Boolean)){
    const details=V.stageDetails(b,stage);assert.equal(details.length,1);
    const [detail]=details;assert.equal(detail.record,stage.hit);assert.deepEqual(detail.parts,[]);assert.equal(detail.context,'');
    assert.equal(detail.record.value,3);assert.equal(detail.record.related.length,5);
    const label=V.badgeRecordLabel(b,detail.record);
    assert.equal(label,'武汉市 · 酒店 · 休息 → 书店 · 阅读 → 餐馆甲 · 餐厅 → 苏州市 · 餐馆乙 · 餐厅 → 杭州市 · 餐馆丙 · 餐厅');
    assert.equal(label.split(' → ').length,5);
    assert.equal(render(e,{badge:'manyActions',level:stage.level}).activeHit,stage.hit);
  }
});

test('grid evidence combines consecutive same-city cells while preserving later returns and date ranges',()=>{
  const records=Array.from({length:35},(_,i)=>({date:'2025-01-'+String(1+Math.floor(i/5)).padStart(2,'0'),
    key:i,city:i<30?'南京市':i<33?'苏州市':'南京市',label:'探索格 '+i,point:{lat:32,lng:118+i*.01}}));
  for(const id of ['entry','return','passed']){
    const b={id,mode:'sum',unit:'格',records},details=V.stageDetails(b,{hit:records.at(-1),recordFrom:0,recordTo:35});
    assert.deepEqual(details.map(d=>[d.record.city,d.record.value,d.recordCount]),[['南京市',30,30],['苏州市',3,3],['南京市',2,2]],id);
    assert.equal(details[0].displayDate,'2025-01-01 至 2025-01-06');
    assert.equal(details[0].record.label,'南京市');assert.equal(details[0].gridGroup,true);
    assert.ok(details.every(d=>!d.parts.length));assert.equal(b.records.length,35);
    assert.equal(details[0].record.point,records[29].point);
  }
});
test('grid groups count each return and never merge unknown cities or concrete daily routes',()=>{
  const records=[1,2,3,4].map((value,i)=>({date:'2025-01-0'+(i+1),key:i,city:'南京市',label:'探索格 '+i}));
  const stage={hit:records.at(-1),recordFrom:0,recordTo:4};
  const details=V.stageDetails({id:'return',mode:'sum',unit:'格',records},stage);
  assert.equal(details.length,1);assert.equal(details[0].record.value,4);assert.equal(details[0].context,'');
  const unknown=records.map(r=>({...r,city:''}));
  assert.equal(V.stageDetails({id:'entry',mode:'sum',records:unknown},{...stage,hit:unknown.at(-1)}).length,4);
  for(const id of ['manyPlaces','manyActions']){
    const b={id,mode:'best',records:records.map((r,i)=>({...r,value:i+1}))};
    assert.equal(V.stageDetails(b,stage).length,4,id);
    assert.ok(V.stageDetails(b,stage).every((d,i)=>d.record===b.records[i]&&!d.gridGroup),id);
  }
});

test('milestone ordinals use lifetime occurrence counts and retain record values for day and activity counters',()=>{
  const days=Array.from({length:8},(_,i)=>day('2024-01-'+String(i+1).padStart(2,'0')));
  const b=badge(report(...days),'month');
  assert.deepEqual(V.stageDetails(b,b.stages.find(s=>s.target===7)).map(d=>[d.ordinal,d.ordinalEnd]),[[2,7]]);
  assert.deepEqual(V.stageDetails(b,V.progressStage(b)).map(d=>d.ordinal),[8]);
  const places=Array.from({length:5},(_,i)=>({place:'地点'+i})),named=badge(journalReport([['2024-01-01',places]]),'named');
  assert.deepEqual(V.stageDetails(named,named.stages.find(s=>s.target===3)).map(d=>d.ordinal),[2,3]);
  assert.deepEqual(V.stageDetails(named,named.stages.find(s=>s.target===5)).map(d=>d.ordinal),[4,5]);
  const repeated=Array.from({length:8},(_,i)=>['2024-01-'+String(i+1).padStart(2,'0'),[{place:'餐馆'+i,activity:'餐厅'}]]);
  const activity=badge(journalReport(repeated),'activityDays');
  assert.deepEqual(V.stageDetails(activity,activity.stages.find(s=>s.target===7)).map(d=>d.ordinal),[2,3,4,5,6,7]);
  assert.deepEqual(V.stageDetails(activity,V.progressStage(activity)).map(d=>d.ordinal),[8]);
  const nine=badge(journalReport([['2024-01-01',Array.from({length:9},(_,i)=>({place:'地点'+i,activity:'活动'+i}))],
    ['2024-01-02',Array.from({length:10},(_,i)=>({place:'地点'+i,activity:'活动'+i}))]]),'manyActions');
  assert.deepEqual(V.stageDetails(nine,nine.stages.find(s=>s.target===10)).map(d=>d.ordinal),[1,2]);
});
test('physical records use lifetime observation counts while grouped grid evidence preserves ordinal ranges',()=>{
  const days=[11,17,2,22].map((km,i)=>({...day('2024-01-0'+(i+1)),km}));
  const b=badge(report(...days),'bestDay'),details=V.stageDetails(b,V.progressStage(b));
  assert.deepEqual(details.map(d=>[d.ordinal,d.record.value]),[[1,11],[2,17],[3,2],[4,22]]);
  const records=Array.from({length:35},(_,i)=>({date:'2025-01-01',key:i,city:i<30?'南京市':'苏州市',label:'格'+i}));
  const grouped=V.stageDetails({id:'entry',mode:'sum',unit:'格',records},{hit:records.at(-1),recordFrom:10,recordTo:35});
  assert.deepEqual(grouped.map(d=>[d.ordinal,d.ordinalEnd,d.record.value]),[[11,30,20],[31,35,5]]);
});

test('retired badges disappear from the wall and exports, while every retained badge has a distinct icon',()=>{
  const e=report(),list=R.achievements(e),wall=render(e,{}).wall;
  const retired=['fullMonth','fullYear','fullDiary','switchTask','activityCity','familiar','oldNew','seasons','annual','threeCities','pair','sunsetRun','phases','short','twoRivers','riverLake','thaw'];
  for(const id of retired){
    assert.equal(list.some(b=>b.id===id),false,id);
    assert.equal(wall.includes('data-v="'+id+'"'),false,id);
  }
  const icons=[...wall.matchAll(/<path transform="translate\(6 8\)" d="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(icons.length,75);assert.equal(new Set(icons).size,75);
  assert.equal(R.exportTable(e,'badges').rows.some(r=>/一月无缺|三度斜阳|短日长夜/.test(r.成就)),false);
});
test('combined daylight extremes count long and short days once and exclude exact thresholds',()=>{
  const days=[57601,28799,57600,28800,43200].map((length,i)=>{
    const d=day('2025-01-0'+(i+1));d.sun.length=length;return d;
  });
  const b=badge(report(...days),'light');
  assert.equal(b.name,'昼夜长短');assert.equal(b.progress,2);
  assert.deepEqual(b.records.map(r=>r.date),['2025-01-01','2025-01-02']);
  assert.ok(b.records.every(r=>r.label.includes('白昼')));
});
test('daily activity goals start at five and record ordinals stay separate from activity quantities',()=>{
  const activities=n=>Array.from({length:n},(_,i)=>({place:'地点'+i,activity:'活动'+i}));
  const b=badge(journalReport([['2024-01-01',activities(8)],['2024-01-02',activities(10)]]),'manyActions');
  assert.deepEqual(b.stages.map(s=>s.target),[5,6,8,10,12,15]);
  for(const stage of b.stages.filter(s=>s.hit)){
    const first=V.stageDetails(b,stage)[0];
    assert.equal(first.ordinal,stage.hit===b.records[0]?1:2);
    assert.equal(first.record.value,stage.hit.value);
  }
});
test('equal and lower observations remain after the latest unlock and after completion',()=>{
  for(const values of [[10,10,4],[1500,1000,1500]]){
    const e=report(...values.map((km,i)=>({...day('2024-01-0'+(i+1),'城市'+i),km}))),b=badge(e,'bestDay');
    const stage=b.stages[b.level-1];
    assert.equal(V.progressStage(b),null);
    assert.deepEqual(V.stageEvidence(b,stage).map(r=>r.value),values);
    assert.deepEqual(V.stageDetails(b,stage).map(r=>r.ordinal),[1,2,3]);
    assert.equal(stage.hit.date,'2024-01-01');
  }
});
test('consecutive identical records compact into an ordinal range without dropping dates or source records',()=>{
  const records=Array.from({length:50},(_,i)=>({date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),label:'杭州市',source:'GPS'}));
  const b={id:'month',mode:'sum',unit:'天',records},stage={hit:records.at(-1),recordFrom:4,recordTo:50};
  const details=V.stageDetails(b,stage);
  assert.equal(details.length,1);assert.equal(details[0].ordinal,5);assert.equal(details[0].ordinalEnd,50);
  assert.equal(details[0].recordCount,46);assert.equal(details[0].records.length,46);
  assert.equal(details[0].displayDate,'2025-01-05 至 2025-02-19');assert.equal(b.records.length,50);
  records[20]={...records[20],label:'苏州市'};
  assert.deepEqual(V.stageDetails({...b},stage).map(d=>[d.ordinal,d.ordinalEnd??d.ordinal]),[[5,20],[21,21],[22,50]]);
});
test('repeated holidays stay inspectable after the latest collection threshold without adding collection credit',()=>{
  const first={date:'2024-01-01',label:'元旦 · 杭州市'},repeat={date:'2025-01-01',label:'元旦 · 杭州市'};
  const stage={level:1,target:1,hit:first,recordFrom:0,recordTo:1};
  const b={id:'festivals',mode:'sum',level:1,progress:1,last:first,records:[first,repeat],milestoneRecords:[first],stages:[stage,{level:2,target:3}]};
  assert.deepEqual(V.stageEvidence(b,stage),[first,repeat]);
  assert.equal(V.stageDetails(b,stage)[0].ordinalEnd,2);assert.equal(b.progress,1);
});
