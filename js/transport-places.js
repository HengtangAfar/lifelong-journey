((global) => {
  'use strict';
  const FP = global.FP ||= {};
  const storageKey = 'fp.trainlog.place-aliases.v1';
  const strip = raw => String(raw || '').normalize('NFKC').replace(/^[🇦-🇿]{2}\s*/u,'').trim().replace(/\s+/g,' ');
  const latin = name => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  const pinyin = new Map(), telecodes = new Map(), chinese = new Map();
  const airports = global.FP_AIRPORT_PLACES || {};
  const provinces = {jiangsu:'江苏',fujian:'福建',anhui:'安徽',gansu:'甘肃',shandong:'山东',guangdong:'广东',liaoning:'辽宁',zhejiang:'浙江',henan:'河南',jiangxi:'江西',hunan:'湖南',hubei:'湖北',hebei:'河北',sichuan:'四川',yunnan:'云南',shanxi:'山西',shaanxi:'陕西',guizhou:'贵州',heilongjiang:'黑龙江',jilin:'吉林'};
  const international = new Map([['khiva','希瓦'],['samarkand','撒马尔罕'],['samarqand','撒马尔罕'],['bukhara1','布哈拉一号'],['tashkent','塔什干'],['toshkent','塔什干'],['urgench','乌尔根奇'],['bukhara','布哈拉']]);
  for (const row of global.FP_RAIL_PLACES || []) {
    const key = latin(row[0]);
    if (!pinyin.has(key)) pinyin.set(key,[]);
    pinyin.get(key).push(row);
    chinese.set(row[1],row);
    telecodes.set(row[2],row);
  }
  function store() {
    try { if (global.top.FP_STUDIO_HOST) return global.top.localStorage; } catch (_) {}
    return global.localStorage;
  }
  function read() {
    try { return new Map(JSON.parse(store().getItem(storageKey) || '[]')); }
    catch (_) { return new Map(); }
  }
  function save(key, name) {
    const aliases = read();
    if (name) aliases.set(key,name); else aliases.delete(key);
    store().setItem(storageKey,JSON.stringify([...aliases]));
  }
  function railName(name, point, code, flag) {
    const leaf = name.split(/\s+[-–—]\s+/).pop().replace(/\s*\([^)]*\)/g,'').replace(/\s+(?:(?:railway|rail|train)\s+)?station$/i,'').replace(/(?:火车)?站$/,'').trim();
    const foreign = international.get(latin(leaf));
    if (foreign && (!flag || flag==='🇺🇿')) return {name:foreign+'站',source:'境外站名表'};
    if (flag && flag !== '🇨🇳' && flag !== '🇭🇰') return null;
    const direct = chinese.get(leaf) || telecodes.get(code) || telecodes.get(leaf);
    let options = direct ? [direct] : [];
    if (!options.length && !/\p{Script=Han}/u.test(leaf)) {
      const suffix = {north:'bei',south:'nan',east:'dong',west:'xi'};
      const normalized = leaf.replace(/^hohhot/i,'huhehaote').replace(/^urumqi/i,'wulumuqi')
        .replace(/^(?:north|south|east|west)\s+(.+)$/i,(_,main)=>main+' '+leaf.split(' ')[0])
        .replace(/[\s-](north|south|east|west)$/i,(_,dir)=>suffix[dir.toLowerCase()]);
      options = pinyin.get(latin(normalized)) || [];
    }
    const ambiguous = options.length > 1;
    if (ambiguous && point) {
      const inside = options.filter(([, , , , b]) => b && point.lng >= b[0] && point.lng <= b[2] && point.lat >= b[1] && point.lat <= b[3]);
      if (inside.length) options = inside;
    }
    if (options.length > 1) {
      const province = provinces[latin(name.match(/\((.+?)\s+Province\)/i)?.[1] || '')];
      if (province) options = options.filter(row => row[3]?.startsWith(province));
    }
    if (options.length !== 1) return null;
    const [,station,telecode] = options[0];
    return {name:station+'站',code:telecode,source:ambiguous?'12306 · 同音站区分':'12306'};
  }
  function resolve(trip, side, aliases) {
    const raw = trip[side+'Raw'], point = trip[side+'Pt'];
    const name = strip(raw), flag = raw.match(/^[🇦-🇿]{2}/u)?.[0] || '';
    const code = (trip[side+'Code'] || '').trim().toUpperCase();
    let match = null, key = trip.type+'|'+flag+'|'+name.toLowerCase();
    if (trip.type === 'air') {
      const iata = (name.match(/(?:^|[([])([A-Z]{3})(?=$|[)\]])/i)?.[1] || name.match(/\s([A-Z]{3})$/)?.[1] || (/^[A-Z]{3}$/.test(code) ? code : '')).toUpperCase();
      if (iata) key = 'air|'+iata;
      if (Object.hasOwn(airports,iata)) match = {name:airports[iata],code:iata,source:'机场三字码'};
    } else if (trip.type === 'train') {
      match = railName(name,point,code,flag);
      if (match?.code) key = 'train|'+match.code;
      else if (point) key += '|'+point.lat.toFixed(1)+','+point.lng.toFixed(1);
    }
    const custom = aliases.get(key);
    return {raw, key, name:custom || match?.name || name, original:match?.name || name,
      source:custom ? '本机校正' : match ? match.source+(match.code?' · '+match.code:'') : '保留原名', custom:!!custom};
  }
  function apply(trips) {
    const aliases = read();
    for (const trip of trips) for (const side of ['origin','dest']) {
      const place = resolve(trip,side,aliases);
      trip[side+'Place'] = place;
      trip[side] = place.name || '未知站点';
    }
  }
  FP.TransportPlaces = {apply,save,storageKey};
})(window);
