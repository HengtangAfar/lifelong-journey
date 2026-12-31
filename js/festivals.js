((FP)=>{
  'use strict';
  const calendarTerms='小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至'.split(' ');
  const terms=[...calendarTerms.slice(2),...calendarTerms.slice(0,2)];
  const fixed={'01-01':'元旦','02-14':'情人节','03-08':'妇女节','05-01':'劳动节','06-01':'儿童节','09-10':'教师节','10-01':'国庆节','10-31':'万圣夜','12-24':'平安夜','12-25':'圣诞节','12-31':'跨年夜'};
  const holidays=['元旦','腊八节','除夕','春节','情人节','元宵节','龙抬头','妇女节','清明节','劳动节','母亲节','儿童节','端午节','父亲节','七夕','中秋节','教师节','国庆节','重阳节','万圣夜','感恩节','冬至夜','平安夜','圣诞节','跨年夜'];
  const cache=new Map();
  function forYear(year,zone){
    const key=year+'|'+zone;
    if(cache.has(key))return cache.get(key);
    const dates=new Map(),data=FP.festivalYears[year];
    function put(date,name){
      if(!dates.has(date))dates.set(date,[]);
      dates.get(date).push(name);
    }
    for(const calendar of [fixed,data?.dates||{}])for(const [md,name] of Object.entries(calendar))put(year+'-'+md,name);
    for(const [month,weekday,n,name] of [[5,0,2,'母亲节'],[6,0,3,'父亲节'],[11,4,4,'感恩节']]){
      const first=new Date(Date.UTC(year,month-1,1));
      first.setUTCDate(1+(weekday-first.getUTCDay()+7)%7+7*(n-1));
      put(first.toISOString().slice(0,10),name);
    }
    data?.terms.forEach((t,i)=>{
      const date=typeof zone==='number'?new Date((t+zone)*1000).toISOString().slice(0,10):FP.RoamSun.local(t,zone).date;
      const name=calendarTerms[i];
      put(date,name);
      if(name==='清明')put(date,'清明节');
      if(name==='冬至')put(new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10),'冬至夜');
    });
    cache.set(key,dates);
    return dates;
  }
  function collect(days,away){
    const solarTerms=[],festivals=[],seen=new Set();
    for(const day of days){
      for(const row of day.rows.filter(r=>away(r.label,day.date,r.key)).sort((a,b)=>b.seconds-a.seconds)){
        const zone=row.zone??FP.RoamSun.zoneAt(row.point.lat,row.point.lng);
        const year=day.date.slice(0,4);
        for(const name of forYear(year,zone).get(day.date)||[]){
          // The same instant may fall on consecutive local dates across time zones.
          const key=year+name;
          if(seen.has(key))continue;
          seen.add(key);
          const rows=terms.includes(name)?solarTerms:festivals;
          rows.push({...row,occasion:name,label:name+' · '+row.label});
        }
      }
    }
    return {solarTerms,festivals};
  }
  FP.Festivals={terms,holidays,collect};
})(window.FP);
