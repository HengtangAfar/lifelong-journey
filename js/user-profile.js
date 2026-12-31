(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const STORAGE_KEY = 'fp_studio_user_profile_v1';
  const originalOnly = global.FP_RELEASE_DATA?.chinaBoundarySource === 'original';
  const VALID_BASEMAPS = new Set([
    'dark_all',
    'dark_nolabels',
    'light_all',
    'light_nolabels',
    'imagery',
    'imagery_nolabels',
    'topo',
    'topo_nolabels',
    'relief',
    'relief_nolabels'
  ]);
  const LEGACY_BASEMAPS = new Map([
    ['dark_label', 'dark_all'],
    ['light_label', 'light_all'],
    ['voyager', 'light_all'],
    ['voyager_nolabels', 'light_nolabels'],
    ['satellite', 'imagery'],
    ['satellite_nolabels', 'imagery_nolabels'],
    ['hillshade', 'topo'],
    ['hillshade_nolabels', 'topo_nolabels']
  ]);

  const DEFAULTS = {
    schemaVersion: 2,
    updatedAt: '',
    ownerName: '',
    birthday: '',
    homeCity: '',
    homeCities: [],
    photoCutoffDate: '',
    minStayHours: 1,
    defaultBasemap: 'dark_all',
    showBorders: true,
    chinaBoundarySource: originalOnly ? 'original' : 'tianditu',
    adminHighlightColor: '#f59e0b',
    defaultCardLayout: 'portrait',
    defaultCardMapOrient: 'horizontal',
    defaultCardTheme: 'auto',
    excludedStayTypes: [],
    excludedStayPlaces: []
  };

  function cleanStr(val, maxLen) {
    if (typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (/^data:image\//i.test(trimmed)) return '';
    return trimmed.slice(0, maxLen || 160);
  }

  function cleanDate(val, fallback) {
    if (typeof val !== 'string') return fallback || '';
    const s = val.trim();
    const d = new Date(s + 'T00:00:00Z');
    return Number.isFinite(+d) && d.toISOString().slice(0,10) === s ? s : (fallback || '');
  }

  function cleanHexColor(val, fallback) {
    if (typeof val !== 'string') return fallback;
    const s = val.trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
  }

  function todayStr() {
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // Local calendar dates, inclusive. A gap in a configured history is unclassified.
  const active=(h,date)=>(!h.from||date>=h.from)&&(!h.to||date<=h.to);
  const normal=name=>String(name||'').trim().replace(/市$/,'').toLowerCase();
  function period(row){
    const from=cleanDate(row.from),to=cleanDate(row.to);
    if((row.from&&!from)||(row.to&&!to)||(from&&to&&to<from))return null;
    return {from,to};
  }
  function residence(row){
    const name=cleanStr(row?.name,128),span=name&&period(row);
    if(!span)return null;
    const key=cleanStr(row.key,512);
    const out={name,key,...span};
    if(Number.isFinite(row.lat)&&Number.isFinite(row.lng)&&Math.abs(row.lat)<=90&&Math.abs(row.lng)<=180){
      out.lat=row.lat;out.lng=row.lng;
    }
    return out;
  }
  function at(rows,date){return rows.filter(h=>active(h,date));}
  function matches(h,name,key){return h.key&&key?h.key===key:normal(h.name)===normal(name);}
  function anchors(rows,lookup){
    return rows.flatMap(h=>{
      const loc=Number.isFinite(h.lat)?h:lookup(h.name,h.key);
      return loc?[{...loc,...h,key:h.key||loc.key||'',isProfile:true}]:[];
    });
  }
  FP.Homes={at,active,matches,anchors,today:todayStr};

  function sanitize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const hrs = Number(src.minStayHours);
    const minStayHours = Number.isFinite(hrs)
      ? Math.round(Math.min(24, Math.max(0.5, hrs)) * 2) / 2
      : DEFAULTS.minStayHours;

    let defaultBasemap = typeof src.defaultBasemap === 'string' ? src.defaultBasemap.trim() : '';
    defaultBasemap = LEGACY_BASEMAPS.get(defaultBasemap) || defaultBasemap;
    if (!VALID_BASEMAPS.has(defaultBasemap)) defaultBasemap = DEFAULTS.defaultBasemap;

    const legacy=Array.isArray(src.homeCities)&&src.homeCities.length?src.homeCities:
      (typeof src.homeCity==='string'?src.homeCity.split(/[,，、/\s]+/):[]);
    const homePeriods=(Array.isArray(src.homePeriods)?src.homePeriods:legacy.map(name=>({name})))
      .map(residence).filter(Boolean);
    const homeCities=[...new Set(homePeriods.map(h=>h.name))];

    return {
      schemaVersion: 2,
      updatedAt: cleanDate(src.updatedAt, DEFAULTS.updatedAt),
      ownerName: cleanStr(src.ownerName, 36),
      birthday: typeof src.birthday === 'string' ? cleanDate('2000-' + src.birthday).slice(5) : '',
      homeCity: homeCities[0] || '',
      homeCities,homePeriods,
      excludedStayTypes: [...new Set((Array.isArray(src.excludedStayTypes)?src.excludedStayTypes:[])
        .map(v=>cleanStr(v,200)).filter(Boolean))],
      excludedStayPlaces: (Array.isArray(src.excludedStayPlaces)?src.excludedStayPlaces:[])
        .filter(v=>cleanStr(v?.place,500)&&((v.lat===null&&v.lng===null)||
          (Number.isFinite(v.lat)&&Math.abs(v.lat)<=90&&Number.isFinite(v.lng)&&Math.abs(v.lng)<=180)))
        .filter(v=>period(v)).map(v=>({place:cleanStr(v.place,500),lat:v.lat,lng:v.lng,...period(v)})),
      stayLiveFrom: cleanDate(src.stayLiveFrom),
      analysisStart: cleanDate(src.analysisStart),
      analysisEnd: cleanDate(src.analysisEnd),
      photoCutoffDate:
        src.photoCutoffDate === ''
          ? ''
          : cleanDate(src.photoCutoffDate, DEFAULTS.photoCutoffDate),
      minStayHours,
      defaultBasemap,
      showBorders: typeof src.showBorders === 'boolean' ? src.showBorders : DEFAULTS.showBorders,
      chinaBoundarySource: originalOnly || src.chinaBoundarySource === 'original' ? 'original' : DEFAULTS.chinaBoundarySource,
      adminHighlightColor: cleanHexColor(src.adminHighlightColor, DEFAULTS.adminHighlightColor),
      defaultCardLayout: src.defaultCardLayout === 'landscape' ? 'landscape' : 'portrait',
      defaultCardMapOrient: src.defaultCardMapOrient === 'vertical' ? 'vertical' : 'horizontal',
      defaultCardTheme: ['auto', 'dark', 'light'].includes(src.defaultCardTheme)
        ? src.defaultCardTheme
        : DEFAULTS.defaultCardTheme
    };
  }

  function readFileBase() {
    // Personal data belongs to browser storage or an explicitly imported backup.
    // Distributed source files always start with the same empty profile.
    return sanitize(DEFAULTS);
  }

  function load() {
    const base = readFileBase();
    try {
      const cached = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (!cached) return base;
      const parsed = JSON.parse(cached);
      if (parsed && (!parsed.schemaVersion || parsed.schemaVersion < 2) && parsed.minStayHours === 3) {
        parsed.minStayHours = 1;
        parsed.schemaVersion = 2;
      }
      const profile = sanitize(merge(base,parsed));
      if (parsed && Object.hasOwn(parsed, 'notes')) {
        // Retired footprint memos no longer remain hidden in saved profiles.
        try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile)); } catch (_) {}
      }
      return profile;
    } catch (_) {
      return base;
    }
  }

  function notifyChanged(profile) {
    try {
      global.dispatchEvent(new CustomEvent('fp-profile-changed', { detail: profile }));
    } catch (_) {}
    try {
      const frames = FP.Frames?.children() || [];
      frames.forEach((frame) => {
        FP.Frames.post(frame, { __fpProfileChanged: profile });
      });
    } catch (_) {}
  }

  function merge(base,patch){
    const result={...base,...patch};
    if(!patch?.homePeriods&&(patch?.homeCities||typeof patch?.homeCity==='string')){
      delete result.homePeriods;
      if(!patch.homeCities)delete result.homeCities;
      else if(!patch.homeCities.length)result.homeCity='';
    }
    return result;
  }
  function save(partial, strict=false) {
    const current = load();
    const merged = sanitize(
      {...merge(current,partial),updatedAt:todayStr()}
    );
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      }
    } catch (err) {
      if(strict)throw new Error('浏览器未能保存配置，请检查存储空间或访问权限；原配置未更改。');
      console.warn('[FP.Profile] localStorage save failed:', err);
    }
    notifyChanged(merged);
    return merged;
  }

  function resetToDefaults() {
    try {
      if (global.localStorage) global.localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    const next = readFileBase();
    notifyChanged(next);
    return next;
  }

  function serializeAsJs(profile) {
    // Compatibility for older callers; the UI only exports JSON backups.
    return 'window.FP_USER_PROFILE = ' + serializeAsJson(profile).trimEnd() + ';\n';
  }

  function serializeAsJson(profile) {
    return JSON.stringify(sanitize(profile || load()), null, 2) + '\n';
  }

  async function exportToLocalFile(profile) {
    const text = serializeAsJson(profile);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'user-profile.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { method: 'download' };
  }

  function importFromText(text) {
    const raw = String(text || '').trim();
    if (!raw || raw.length > 65536) {
      throw new Error('配置文件为空或体积超出轻量限制（上限 64 KB）');
    }
    let jsonText = raw;
    if (!raw.startsWith('{') && !raw.startsWith('[')) {
      // Legacy backups are a single JSON assignment, never executable scripts.
      const assignment=/^(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*(?:\n|$))\s*)*(?:window\.)?FP_USER_PROFILE\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(raw);
      if (!assignment) throw new Error('请选择个人配置 JSON，或旧版 user-profile.js 备份（仅支持纯 JSON 赋值）。');
      jsonText=assignment[1];
    }
    let parsed;
    try { parsed=JSON.parse(jsonText); }
    catch (_) { throw new Error('配置文件不是有效 JSON，请检查引号、逗号及括号。'); }
    validateBackup(parsed);
    // A backup replaces the profile; omitted fields return to empty defaults.
    return save(sanitize(parsed),true);
  }

  function validateBackup(src) {
    const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
    const fail=(field,expected)=>{throw new Error('配置字段 '+field+' '+expected+'，当前配置未更改。');};
    if(!object(src))throw new Error('配置顶层必须是 JSON 对象，当前配置未更改。');
    const fields=new Set([...Object.keys(sanitize(DEFAULTS)),'notes']);
    if(!Object.keys(src).some(k=>fields.has(k)&&!['schemaVersion','updatedAt'].includes(k)))
      throw new Error('未找到可识别的个人配置字段，例如 ownerName、homeCities 或 photoCutoffDate。');
    if(src.schemaVersion!==undefined&&![1,2].includes(src.schemaVersion))fail('schemaVersion','版本不受支持');
    const dateFields=['updatedAt','stayLiveFrom','analysisStart','analysisEnd','photoCutoffDate'];
    for(const key of dateFields)if(src[key]!==undefined&&(typeof src[key]!=='string'||(src[key]&&!cleanDate(src[key]))))fail(key,'应为有效的 YYYY-MM-DD 日期或空字符串');
    if(src.analysisStart&&src.analysisEnd&&src.analysisStart>src.analysisEnd)fail('analysisEnd','不能早于 analysisStart');
    for(const key of ['ownerName','homeCity'])if(src[key]!==undefined&&typeof src[key]!=='string')fail(key,'应为文本');
    if(src.birthday!==undefined&&(typeof src.birthday!=='string'||(src.birthday&&!cleanDate('2000-'+src.birthday))))fail('birthday','应为有效的 MM-DD 月日或空字符串');
    if(src.minStayHours!==undefined&&(!['number','string'].includes(typeof src.minStayHours)||String(src.minStayHours).trim()===''||!Number.isFinite(Number(src.minStayHours))||Number(src.minStayHours)<.5||Number(src.minStayHours)>24))fail('minStayHours','应为 0.5 至 24 之间的小时数');
    for(const key of ['homeCities','excludedStayTypes'])if(src[key]!==undefined&&(!Array.isArray(src[key])||src[key].some(v=>typeof v!=='string')))fail(key,'应为文本数组');
    if(src.homePeriods!==undefined){
      if(!Array.isArray(src.homePeriods))fail('homePeriods','应为常驻地履历数组');
      src.homePeriods.forEach((row,i)=>{
        const key='homePeriods['+i+']';
        if(!object(row)||typeof row.name!=='string'||!row.name.trim()||!residence(row))fail(key,'需要有效名称和起止日期');
        if(row.key!==undefined&&typeof row.key!=='string')fail(key+'.key','应为文本');
        if((row.lat!==undefined||row.lng!==undefined)&&(!Number.isFinite(row.lat)||!Number.isFinite(row.lng)||Math.abs(row.lat)>90||Math.abs(row.lng)>180))fail(key,'经纬度无效');
      });
    }
    if(src.excludedStayPlaces!==undefined){
      if(!Array.isArray(src.excludedStayPlaces))fail('excludedStayPlaces','应为地点数组');
      src.excludedStayPlaces.forEach((row,i)=>{
        if(!object(row)||typeof row.place!=='string'||!row.place.trim()||!period(row)||
          !((row.lat===null&&row.lng===null)||(Number.isFinite(row.lat)&&Math.abs(row.lat)<=90&&Number.isFinite(row.lng)&&Math.abs(row.lng)<=180)))
          fail('excludedStayPlaces['+i+']','需要有效地点、起止日期和经纬度');
      });
    }
    if(src.defaultBasemap!==undefined&&(!VALID_BASEMAPS.has(src.defaultBasemap)&&!LEGACY_BASEMAPS.has(src.defaultBasemap)))fail('defaultBasemap','不是支持的底图');
    if(src.showBorders!==undefined&&typeof src.showBorders!=='boolean')fail('showBorders','应为 true 或 false');
    if(src.chinaBoundarySource!==undefined&&!['original','tianditu'].includes(src.chinaBoundarySource))fail('chinaBoundarySource','不是支持的行政区数据源');
    if(src.adminHighlightColor!==undefined&&!/^#[0-9a-fA-F]{6}$/.test(src.adminHighlightColor))fail('adminHighlightColor','应为 #RRGGBB 颜色');
    for(const [key,values] of [['defaultCardLayout',['portrait','landscape']],['defaultCardMapOrient',['horizontal','vertical']],['defaultCardTheme',['auto','dark','light']]])
      if(src[key]!==undefined&&!values.includes(src[key]))fail(key,'不是支持的选项');
  }

  FP.Profile = {
    STORAGE_KEY,
    DEFAULTS,
    load,
    save,
    resetToDefaults,
    resetToFile:resetToDefaults,
    sanitize,
    serializeAsJs,
    serializeAsJson,
    exportToLocalFile,
    importFromText
  };
})(window);
