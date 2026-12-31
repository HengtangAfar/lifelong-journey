// Map credentials are local browser settings, separate from personal profiles.
((win) => {
  'use strict';
  const FP = (win.FP ||= {});
  const storageKey = 'fp.studio.map.cartoKey';
  function normalize(value) {
    let text = String(value || '').trim().replace(/^['"]|['"]$/g, '');
    if (/^https?:\/\//i.test(text)) {
      try { text = new URL(text).searchParams.get('key') || ''; }
      catch { text = ''; }
    }
    if (/^key=/i.test(text)) text = text.slice(4).split('&')[0];
    return text.trim();
  }
  function read() {
    try { return normalize(win.localStorage?.getItem(storageKey)); }
    catch { return ''; }
  }
  let key = read();
  function send(target) { FP.Frames?.post(target, {type:'fp-map-settings-apply', key}); }
  function apply(value) {
    const next = normalize(value);
    if (next.length > 512 || /[\s\x00-\x1f\x7f]/.test(next)) return false;
    if (key === next) return true;
    key = next;
    win.dispatchEvent?.(new CustomEvent('fp-map-settings-change', {detail:{configured:!!key}}));
    for (const child of FP.Frames?.children() || []) send(child);
    return true;
  }
  function save(value) {
    const next = normalize(value);
    if (String(value || '').trim() && !next || next.length > 512 || /[\s\x00-\x1f\x7f]/.test(next))
      throw Error('请填写有效的 CARTO Key，或含 key 参数的底图链接。');
    try {
      if (!win.localStorage) throw Error();
      if (next) win.localStorage.setItem(storageKey, next);
      else win.localStorage.removeItem(storageKey);
    } catch { throw Error('未能保存地图设置，请检查浏览器本地存储权限或空间。'); }
    apply(next);
    return key;
  }
  FP.MapSettings = Object.freeze({storageKey, normalize, save, get key(){return key;}});
  win.addEventListener?.('storage', event => {
    if (event.key === storageKey || event.key === null) apply(read());
  });
  win.addEventListener?.('message', event => {
    const msg = event.data;
    if (msg?.type === 'fp-map-settings-request' && FP.Frames?.isChildMessage(event)) send(event.source);
    if (msg?.type === 'fp-map-settings-apply' && FP.Frames?.isParentMessage(event) && typeof msg.key === 'string') apply(msg.key);
  });
  // Requests contain no key. Only a registered child receives the parent's value.
  if (win.parent && win.parent !== win) FP.Frames?.post(win.parent, {type:'fp-map-settings-request'});
})(window);
