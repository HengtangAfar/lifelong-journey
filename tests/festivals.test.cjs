const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={FP:{RoamWeather:{summary:()=>({days:new Map(),temps:[],rain:[],snow:[],winds:[]})}}};
for(const file of ['data/festivals','js/festivals','js/environment-sun','js/environment-analysis','js/stay-achievements','js/environment-achievements','js/environment-records','js/environment-views'])require('../'+file);
const F=window.FP;
function report(dates,zone='Asia/Shanghai'){
  const daily=new Map(dates.map(date=>{
    const rows=['上海市','杭州市','宁波市'].map((label,i)=>({date,label,zone,seconds:36000/(i+1),source:'停留日志'}));
    return [date,{rows,date,places:new Map()}];
  }));
  return {timeline:{daily,minimum:3600,visits:[]},homeCities:['上海'],days:[],solar:[],horizonEvents:[],bodies:[],discovery:{cells:new Map()},coverage:{}};
}
const badge=(e,id)=>F.EnvironmentAchievements.achievements(e,new Set(),true).find(b=>b.id===id);
test('lunar calendar follows each year including short New Year’s Eve, joint holidays and repeated festivals',()=>{
  const e=report(['2020-10-01','2024-02-10','2024-12-25','2025-01-28','2025-01-29','2025-12-25']);
  const b=badge(e,'festivals');
  assert.deepEqual(b.records.map(r=>r.occasion),['国庆节','中秋节','春节','圣诞节','除夕','春节','圣诞节']);
  assert.equal(b.progress,5);assert.ok(b.records.every(r=>r.label.endsWith('杭州市')));
  const html=F.EnvironmentViews.render(e,'badges',{badge:'festivals'},new Set()).html;
  for(const s of ['>圣诞节</button>','2025 年 · 3 种','春节 · 杭州市','已点亮 5 / 25'])assert.ok(html.includes(s),s);
  e.homeCities=[];assert.match(badge(e,'festivals').unavailable,/常驻/);
  e.homeCities=['上海','杭州','宁波'];assert.equal(badge(e,'festivals').progress,0);
});
test('solar term uses the local date, with fixed offsets and no double count across the date line',()=>{
  const dates=['2024-06-20','2024-06-21'];
  for(const [zone,index] of [['Asia/Shanghai',1],['America/New_York',0],[28800,1],[0,0]]){
    const b=badge(report(dates,zone),'solarTerms');assert.equal(b.hit.date,dates[index]);assert.equal(b.hit.occasion,'夏至');assert.equal(b.records.length,1);
  }
  const e=report(dates);e.timeline.daily.get(dates[0]).rows.forEach(r=>r.zone='America/New_York');
  assert.equal(badge(e,'solarTerms').records.length,1);
});
test('complete year fills both checklists, including Qingming and floating holidays',()=>{
  const days=Array.from({length:366},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10));
  const {solarTerms,festivals}=F.Festivals.collect(report(days).timeline.daily.values(),()=>true);
  assert.equal(new Set(solarTerms.map(r=>r.occasion)).size,24);assert.equal(new Set(festivals.map(r=>r.occasion)).size,25);
  for(const [name,date] of [['劳动节','05-01'],['清明节','04-04'],['母亲节','05-12'],['父亲节','06-16'],['感恩节','11-28']])assert.equal(festivals.find(r=>r.occasion===name).date,'2024-'+date);
  assert.equal(solarTerms.find(r=>r.occasion==='清明').date,'2024-04-04');
});

test('every term and festival is clickable and opens all matching years and cities only',()=>{
  const e=report(['2024-05-01','2025-05-01','2024-06-21','2025-06-21']);
  for(const [id,name] of [['festivals','劳动节'],['solarTerms','夏至']]){
    const b=badge(e,id),index=b.almanac.indexOf(name),V=F.EnvironmentViews;
    const records=V.occasionRecords(b,index);
    assert.deepEqual(records.map(r=>r.date),id==='festivals'?['2024-05-01','2025-05-01']:['2024-06-21','2025-06-21']);
    assert.ok(records.every(r=>r.label===name+' · 杭州市'));
    const html=V.render(e,'badges',{badge:id},new Set()).html;
    assert.ok(html.includes('data-ga="occasion" data-v="'+index+'"'));
    assert.equal((html.match(/data-ga="occasion"/g)||[]).length,b.almanac.length);
    assert.deepEqual(V.occasionRecords(b,-1),[]);
    const missing=b.almanac.findIndex(n=>!b.records.some(r=>r.occasion===n));
    assert.deepEqual(V.occasionRecords(b,missing),[]);
  }
});
test('solar checklist starts at Lichun, while January dates retain their original ephemeris mapping',()=>{
  assert.equal(F.Festivals.terms[0],'立春');assert.deepEqual(F.Festivals.terms.slice(-2),['小寒','大寒']);
  assert.equal(new Set(F.Festivals.terms).size,24);
  const days=Array.from({length:60},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10));
  const hits=F.Festivals.collect(report(days).timeline.daily.values(),()=>true).solarTerms;
  assert.equal(hits.find(r=>r.occasion==='小寒').date,'2024-01-06');
  assert.equal(hits.find(r=>r.occasion==='立春').date,'2024-02-04');
});
test('winter-solstice eve is the previous local date and festivals use a chronological unmarked checklist',()=>{
  for(const zone of ['Asia/Shanghai','America/New_York',0,28800]){
    const days=Array.from({length:7},(_,i)=>'2024-12-'+(18+i));
    const e=report(days,zone),hits=F.Festivals.collect(e.timeline.daily.values(),()=>true);
    const winter=hits.solarTerms.find(r=>r.occasion==='冬至'),eve=hits.festivals.find(r=>r.occasion==='冬至夜');
    assert.equal(Date.parse(winter.date)-Date.parse(eve.date),86400000);
    const b=badge(e,'festivals');assert.equal(b.stages.at(-1).target,25);
    const html=F.EnvironmentViews.render(e,'badges',{badge:'festivals'},new Set()).html;
    assert.doesNotMatch(html,/✓|圣诞节 ×/);
  }
  const names=F.Festivals.holidays;
  assert.equal(names[0],'元旦');assert.equal(names.at(-1),'跨年夜');
  assert.ok(names.indexOf('劳动节')<names.indexOf('端午节'));
  assert.ok(names.indexOf('冬至夜')<names.indexOf('平安夜'));
});
