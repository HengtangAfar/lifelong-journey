((FP)=>{
  'use strict';
  const $=id=>document.getElementById(id),select=$('pfHomeSelect'),add=$('pfAddHomeCityBtn');
  let rows=[],choices=[],ready=false,failed=false;
  const label=h=>[h.name,...(h.key||'').split('|').slice(0,-1).reverse().filter(x=>x&&x!==h.name)].join(' · ');
  function dates(row,name){
    const wrap=document.createElement('div');wrap.className='pf-dates';
    for(const [field,title] of [['from','开始'],['to','结束']]){
      const input=document.createElement('input'),l=document.createElement('label');
      input.type='date';input.value=row[field]||'';input.setAttribute('aria-label',name+title+'日期');
      input.oninput=()=>{row[field]=input.value;sync();};
      l.append(title,input);wrap.append(l);
    }
    function sync(){wrap.querySelectorAll('input')[1].min=row.from||'';}
    sync();return wrap;
  }
  function action(title,fn){
    const b=document.createElement('button');b.type='button';b.className='pf-city-first';b.textContent=title;b.onclick=fn;return b;
  }
  function render(){
    const root=$('pfHomeCitiesList');root.replaceChildren();
    rows.forEach((h,i)=>{
      const card=document.createElement('div'),head=document.createElement('div'),title=document.createElement('strong');
      card.className='pf-residence';head.className='pf-residence-head';title.textContent=label(h);head.append(title);
      if(i)head.append(action('移至首位',()=>{rows.unshift(...rows.splice(i,1));render();}));
      head.append(action('移除',()=>{rows.splice(i,1);render();}));
      card.append(head,dates(h,h.name));root.append(card);
    });
    preview();
  }
  function suggestion(c){
    if(!c)return null;
    const run=c.runs.find(r=>!rows.some(h=>h.key===c.key&&FP.Homes.active(h,r.from)&&FP.Homes.active(h,r.to)));
    if(!run)return null;
    const today=FP.Homes.today(),recent=Date.parse(today)-Date.parse(run.to);
    return {...run,to:run.days>=5&&recent>=0&&recent<=30*86400000?'':run.to};
  }
  function preview(){
    const c=choices[select.value],run=suggestion(c);
    const status=$('pfHomeStatus');
    if(!ready)status.textContent='正在整理本机足迹…';
    else if(failed)status.textContent='读取失败，请重新载入首页。';
    else if(!choices.length)status.textContent='暂无累计到访满 31 天的城市。可导入更多 GPS 或带坐标的 Rond 实录。';
    else if(!c)status.textContent='共 '+choices.length+' 座城市'+(choices.length>10?'，优先列出前 10 座。':'。');
    else if(run)status.textContent='建议 '+run.from+(run.to?' 至 '+run.to:' 至今')+' · '+
      (run.days?'有 '+run.days+' 天在这里停留最久':'仅有短期记录，请核对日期');
    else status.textContent='已有时段覆盖建议日期。再添加时请手动填写日期，留空将长期生效。';
    add.disabled=!c;
  }
  function setCandidates(list,error=false){
    choices=list;ready=true;failed=error;
    select.replaceChildren(new Option('选择到访过的城市',''));
    let group;
    choices.forEach((c,i)=>{
      if(i===0||i===10){group=document.createElement('optgroup');group.label=i?'其他到访城市':'停留最多';select.append(group);}
      group.append(new Option(label(c)+'　'+c.days+' 天 · '+Math.round(c.seconds/3600).toLocaleString()+' 小时',String(i)));
    });
    select.disabled=!choices.length;preview();
  }
  select.onchange=preview;
  add.onclick=()=>{
    const c=choices[select.value];if(!c)return;
    const run=suggestion(c),{key,name,lat,lng}=c;
    rows.push({key,name,lat,lng,from:run?.from||'',to:run?.to||''});
    select.value='';render();$('pfHomeCitiesList').lastChild.querySelector('input').focus();
  };
  function validate(){
    if(!FP.ProfileStays.validate())return false;
    for(const input of document.querySelectorAll('.pf-dates input'))if(!input.checkValidity()){
      const details=input.closest('details');if(details)details.open=true;
      input.reportValidity();return false;
    }
    return true;
  }
  FP.ProfileHomes={dates,setCandidates,validate,fill(p){rows=p.homePeriods.map(h=>({...h}));select.value='';render();},read:()=>rows.map(h=>({...h}))};
})(window.FP);
