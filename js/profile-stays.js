((FP)=>{
  'use strict';
  const $=id=>document.getElementById(id),S=FP.Stays;
  let version=0,types,places,frequent=[],activities=[];
  function counts(){
    $('pfTypeCount').textContent='活动类型 · 已选 '+types.size;
    $('pfPlaceCount').textContent='常去地点 · 已选 '+places.length;
  }
  function entry(parent,name,info,checked,change){
    const label=document.createElement('label'),box=document.createElement('input');
    box.type='checkbox';box.checked=checked;box.onchange=()=>{change(box.checked);counts();};
    label.append(box,document.createTextNode(name));
    if(info){const small=document.createElement('small');small.textContent=info;label.append(small);}
    parent.append(label);return label;
  }
  function renderPlaces(){
    const root=$('pfPlaceList'),q=$('pfPlaceQuery').value.trim().toLowerCase();root.replaceChildren();
    const matches=q?frequent.filter(p=>p.place.toLowerCase().includes(q)):frequent.slice(0,20);
    const selected=places.map(v=>frequent.find(p=>S.samePlace(p,v))||v);
    const extra=selected.filter(p=>!matches.includes(p)&&p.place.toLowerCase().includes(q));
    for(const v of [...matches,...extra]){
      if(v===extra[0]&&!q){
        const title=document.createElement('small');title.textContent='其他已选地点';root.append(title);
      }
      const checked=places.some(p=>S.samePlace(p,v));
      const suffix=v.duplicate&&v.lat!=null?' · '+v.lat.toFixed(4)+', '+v.lng.toFixed(4):'';
      const label=entry(root,v.place+suffix,v.count?v.count+' 次 · '+Math.round(v.seconds/360)/10+' 小时':'已保存',checked,on=>{
        if(on)places.push({place:v.place,lat:v.lat,lng:v.lng,from:'',to:''});
        else places=places.filter(p=>!S.samePlace(p,v));
        renderPlaces();
      });
      if(checked)label.after(FP.ProfileHomes.dates(places.find(p=>S.samePlace(p,v)),v.place));
    }
    if(!matches.length&&!extra.length)root.textContent=q?'未找到匹配地点':'暂无常去地点';
  }
  function render(){
    const root=$('pfTypeList');root.replaceChildren();
    for(const t of new Set([...types,'家','宿舍',...activities]))entry(root,t,'',types.has(t),on=>on?types.add(t):types.delete(t));
    counts();renderPlaces();
  }
  async function fill(profile){
    const token=++version;
    types=new Set(profile.excludedStayTypes);places=(profile.excludedStayPlaces||[]).map(p=>({...p}));
    frequent=[];activities=[];$('pfPlaceQuery').value='';render();
    $('pfStayInfo').textContent='正在读取本机停留日志…';
    const saved=await FP.LocalCache.loadStays().catch(()=>null);
    if(token!==version)return;
    if(!saved?.rows?.length){$('pfStayInfo').textContent='导入停留日志后可选择更多类型和具体地点。';return;}
    const log=S.prepare(saved.rows),byId=new Map(),byType=new Map(),names=new Set(),repeated=new Set();
    for(const p of log.parts){
      if(p.conflict)continue;
      const t=p.activity||'未填写';byType.set(t,(byType.get(t)||0)+p.seconds);
      if(!byId.has(p.id)){
        if(names.has(p.place))repeated.add(p.place);names.add(p.place);
        const anchor={...p.anchor};if(anchor.lat==null||anchor.lng==null)anchor.lat=anchor.lng=null;
        byId.set(p.id,{...anchor,count:0,seconds:0});
      }
      byId.get(p.id).seconds+=p.seconds;
    }
    for(const v of log.visits)if(!v.conflict)byId.get(v.id).count++;
    frequent=[...byId.values()].sort((a,b)=>b.count-a.count||b.seconds-a.seconds);
    for(const p of frequent)p.duplicate=repeated.has(p.place);
    activities=[...byType].sort((a,b)=>b[1]-a[1]).map(r=>r[0]);
    $('pfStayInfo').textContent='共 '+frequent.length+' 处。选中的地点名称和坐标会随个人配置保存、导出。';render();
  }
  $('pfPlaceQuery').oninput=renderPlaces;
  $('pfClearExclusions').onclick=()=>{types.clear();places=[];render();};
  function validate(){
    const invalid=places.find(p=>p.from&&p.to&&p.to<p.from);
    if(!invalid)return true;
    $('pfPlaceQuery').value=invalid.place;renderPlaces();
    $('pfPlaceList').closest('details').open=true;
    $('pfPlaceList').querySelector('input:invalid')?.reportValidity();
    return false;
  }
  FP.ProfileStays={fill,validate,read:()=>({excludedStayTypes:[...types],excludedStayPlaces:places.slice()})};
})(window.FP);
