// Only the application's named iframe slots participate in data/settings messages.
((win) => {
  'use strict';
  const FP = (win.FP ||= {});
  const root = new URL('../', document.currentScript.src);
  const slots = {
    'index.html': {'frame-viewer':'viewer', 'frame-dualsync':'dual-sync', 'frame-transit':'transit', 'frame-csvstudio':'csv-studio'},
    'tools/csv-studio.html': {'tab-cutter':'cutter', 'tab-merge':'merge', 'tab-cleaner':'cleaner'},
    'tools/transit.html': {'tab-batch':'transit-batch', 'tab-aircraft':'aircraft', 'tab-gpx':'gpx', 'tab-anchor':'anchor'}
  };
  const page = new URL(win.location.href);
  const ownSlots = slots[page.pathname.slice(root.pathname.length) || 'index.html'] || {};
  const samePage = (url, expected) => url.origin === expected.origin && url.pathname === expected.pathname;
  const targetOrigin = root.protocol === 'file:' ? '*' : root.origin;
  function children() {
    const result = [];
    for (const [id, name] of Object.entries(ownSlots)) {
      const frame = document.getElementById(id);
      const src = frame?.getAttribute('src');
      if (!src || frame.hasAttribute('srcdoc') || !frame.contentWindow) continue;
      const expected = new URL('tools/' + name + '.html', root);
      try { if (!samePage(new URL(src, page), expected)) continue; }
      catch { continue; }
      try {
        // Reject navigated same-origin frames as well as unrelated frame slots.
        if (!samePage(new URL(frame.contentWindow.location.href), expected)) continue;
      } catch {
        // Local files may have opaque origins. Their exact slot + configured URL
        // remain required; HTTP messages must additionally have the right origin.
        if (root.protocol !== 'file:') continue;
      }
      result.push(frame.contentWindow);
    }
    return result;
  }
  // Some browsers expose URL(file:).origin as file:// but MessageEvent.origin
  // as null. Neither value grants trust without the exact registered window.
  const validOrigin = event => root.protocol === 'file:'
    ? event.origin === 'null' || event.origin === 'file://'
    : event.origin === root.origin;
  function owns(source) { return children().includes(source); }
  function isChildMessage(event) { return validOrigin(event) && owns(event.source); }
  function isParentMessage(event) {
    if (win.parent === win || event.source !== win.parent || !validOrigin(event)) return false;
    try { return !!win.parent.FP?.Frames?.owns(win); }
    catch { return root.protocol === 'file:'; }
  }
  function post(target, message, transfer = []) { target?.postMessage(message, targetOrigin, transfer); }
  FP.Frames = Object.freeze({children, owns, isChildMessage, isParentMessage, post});
})(window);
