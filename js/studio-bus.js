(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const DEFAULT_FIELDS = [
    'dataTime',
    'locType',
    'longitude',
    'latitude',
    'heading',
    'accuracy',
    'speed',
    'distance',
    'isBackForeground',
    'stepType',
    'altitude'
  ];

  function getDirectTopHost() {
    try {
      let cursor = global;
      while (cursor.parent !== cursor) {
        const parent = cursor.parent;
        if (!parent.FP?.Frames?.owns(cursor)) return null;
        cursor = parent;
      }
      return cursor.FP_STUDIO_HOST || null;
    } catch (_) {}
    return null;
  }

  function formatDateTag() {
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  function deduplicateAndBuildBasket(batches) {
    if (!batches || !batches.length) return { fields: DEFAULT_FIELDS.slice(), rows: [] };
    let fields = null;
    const allEntries = [];

    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b];
      if (!fields && Array.isArray(batch.fields) && batch.fields.includes('latitude') && batch.fields.includes('longitude')) {
        fields = batch.fields.slice();
      }
      const rows = batch.rows || [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!r) continue;
        const lat = Number(r.latitude);
        const lng = Number(r.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const t = Number(r.dataTime ?? r.timestamp ?? r.time);
        const tNorm = FP.CSV?.parseTimeSec(r, NaN) ?? (t > 1e12 ? t / 1000 : t);
        if (!Number.isFinite(tNorm)) continue;
        const acc = Number(r.accuracy);
        allEntries.push({
          t: tNorm,
          tSec: Math.round(tNorm),
          acc: Number.isFinite(acc) && acc > 0 ? acc : 99999,
          row: r
        });
      }
    }

    if (!fields) fields = DEFAULT_FIELDS.slice();
    for (const key of ['fpSource', 'fpMethod', 'fpAltitude', 'fpGapSeconds']) {
      if (!fields.includes(key) && batches.some(b => b.fields?.includes(key))) fields.push(key);
    }
    allEntries.sort((a, b) => a.t - b.t);

    const dedup = [];
    for (let i = 0; i < allEntries.length; i++) {
      const cur = allEntries[i];
      if (!dedup.length || dedup[dedup.length - 1].tSec !== cur.tSec) {
        dedup.push(cur);
      } else if (cur.acc < dedup[dedup.length - 1].acc) {
        dedup[dedup.length - 1] = cur;
      }
    }

    const outRows = dedup.map((entry) => {
      const src = entry.row;
      const normalized = {};
      for (let k = 0; k < fields.length; k++) {
        const col = fields[k];
        if (src[col] !== undefined && src[col] !== null && src[col] !== '') {
          normalized[col] = src[col];
        } else if (col === 'accuracy' || col === 'altitude' || col.startsWith('fp')) {
          normalized[col] = '';
        } else {
          normalized[col] = col === 'locType' ? '1' : '0';
        }
      }
      return normalized;
    });

    return { fields, rows: outRows };
  }

  // Standalone host state created on index.html (top window)
  function initHost(onOpenTool) {
    if (global.FP_STUDIO_HOST) return global.FP_STUDIO_HOST;

    let mainData = {
      name: '',
      count: 0,
      file: null,
      files: [],
      rows: null,
      fields: null
    };
    let trainlogData = {
      filename: '',
      text: '',
      tripCount: 0
    };
    let basket = [];
    let basketSeq = 0;
    let transitQueue = [];
    let pendingTransit = null;
    let pendingCleaner = null;
    const listeners = new Set();

    function broadcast(topic, payload) {
      for (const fn of listeners) {
        try {
          fn(topic, payload);
        } catch (err) {
          console.error(err);
        }
      }
      // Forward to direct child iframes and let shells forward further
      const frames = FP.Frames?.children() || [];
      frames.forEach((frame) => {
        try {
          FP.Frames.post(frame, { __fpBusEvent: topic, payload });
        } catch (_) {}
      });
    }

    const host = {
      setMainData(data) {
        if (!data) return;
        const files = Array.isArray(data.files) ? data.files.filter(Boolean) : (data.file ? [data.file] : []);
        mainData = {
          name: data.name || '主数据.csv',
          count: Number(data.count) || (data.rows ? data.rows.length : 0),
          file: data.file || files[0] || null,
          files,
          rows: data.rows || null,
          fields: data.fields || null
        };
        broadcast('main-data-updated', { ...host.getMainMeta(), sourceId: data.sourceId || null });
      },
      getMainMeta() {
        return {
          hasData: Boolean(mainData.rows || mainData.file || (mainData.files && mainData.files.length)),
          name: mainData.name,
          count: mainData.count
        };
      },
      async requestMainData() {
        if (mainData.rows && mainData.fields) {
          return {
            name: mainData.name,
            count: mainData.count || mainData.rows.length,
            rows: mainData.rows,
            fields: mainData.fields
          };
        }
        const filesToParse = (mainData.files && mainData.files.length)
          ? mainData.files
          : (mainData.file ? [mainData.file] : []);
        if (filesToParse.length && FP.CSV && FP.CSV.parseFile) {
          if (!global.Papa && FP.loadDeps) {
            await FP.loadDeps(['papaparse']);
          }
          let allRows = [];
          let fields = null;
          for (let i = 0; i < filesToParse.length; i++) {
            const res = await FP.CSV.parseFile(filesToParse[i]);
            if (!fields && res.meta && Array.isArray(res.meta.fields)) fields = res.meta.fields.slice();
            if (Array.isArray(res.data) && res.data.length) {
              if (filesToParse.length === 1) {
                allRows = res.data;
              } else {
                for (let k = 0; k < res.data.length; k++) allRows.push(res.data[k]);
              }
            }
          }
          mainData.rows = allRows;
          mainData.fields = fields;
          if (!mainData.count) mainData.count = allRows.length;
          return {
            name: mainData.name,
            count: mainData.count,
            rows: mainData.rows,
            fields: mainData.fields
          };
        }
        return null;
      },
      setTrainlogData(data) {
        if (!data || !data.text) return;
        trainlogData = {
          filename: data.filename || 'trainlog.csv',
          text: data.text,
          tripCount: Number(data.tripCount) || 0
        };
        broadcast('trainlog-data-updated', {
          filename: trainlogData.filename,
          tripCount: trainlogData.tripCount,
          sourceId: data.sourceId || null
        });
      },
      requestTrainlogData() {
        if (!trainlogData.text) return null;
        return {
          filename: trainlogData.filename,
          text: trainlogData.text,
          tripCount: trainlogData.tripCount
        };
      },
      addPatch(patch) {
        if (!patch || !Array.isArray(patch.rows) || !patch.rows.length) return null;
        const item = {
          id: ++basketSeq,
          source: patch.source || '补丁',
          label: patch.label || `片段 #${basketSeq}`,
          pointCount: patch.rows.length,
          fields: patch.fields || null,
          rows: patch.rows,
          addedAt: Date.now()
        };
        basket.push(item);
        broadcast('basket-updated', host.getBasketSummary());
        return item;
      },
      getBasket() {
        return basket.slice();
      },
      getBasketSummary() {
        const totalPoints = basket.reduce((s, b) => s + b.pointCount, 0);
        return {
          batchCount: basket.length,
          totalPoints,
          items: basket.map((b) => ({
            id: b.id,
            source: b.source,
            label: b.label,
            pointCount: b.pointCount
          }))
        };
      },
      removePatch(id) {
        basket = basket.filter((b) => b.id !== id);
        broadcast('basket-updated', host.getBasketSummary());
      },
      clearBasket() {
        basket = [];
        broadcast('basket-updated', host.getBasketSummary());
      },
      async exportBasket() {
        if (!basket.length) return null;
        if (!global.Papa && FP.loadDeps) {
          await FP.loadDeps(['papaparse']);
        }
        const merged = deduplicateAndBuildBasket(basket);
        if (!merged.rows.length) return null;
        const filename = `footprint_basket_patch_${formatDateTag()}.csv`;
        FP.CSV.downloadCSV(merged.rows, filename, merged.fields);
        return { filename, count: merged.rows.length };
      },
      jumpToTransit(payload) {
        if (!payload) return;
        pendingTransit = payload;
        if (typeof onOpenTool === 'function') {
          onOpenTool('transit');
        }
        broadcast('jump-to-transit', payload);
      },
      consumePendingTransit(expectedMode) {
        if (!pendingTransit) return null;
        if (expectedMode && pendingTransit.mode !== expectedMode) return null;
        const p = pendingTransit;
        pendingTransit = null;
        return p;
      },
      peekPendingTransit() {
        return pendingTransit;
      },
      getTransitQueue() {
        return {
          count: transitQueue.length,
          keys: transitQueue.map((x) => x.key),
          items: transitQueue.slice()
        };
      },
      addTransitQueue(item) {
        if (!item || !item.key) return host.getTransitQueue();
        if (!transitQueue.some((x) => x.key === item.key)) {
          transitQueue.push(item);
          broadcast('transit-queue-updated', host.getTransitQueue());
        }
        return host.getTransitQueue();
      },
      removeTransitQueue(key) {
        if (!key) return host.getTransitQueue();
        transitQueue = transitQueue.filter((x) => x.key !== key);
        broadcast('transit-queue-updated', host.getTransitQueue());
        return host.getTransitQueue();
      },
      toggleTransitQueue(item) {
        if (!item || !item.key) return host.getTransitQueue();
        const exists = transitQueue.some((x) => x.key === item.key);
        if (exists) {
          transitQueue = transitQueue.filter((x) => x.key !== item.key);
        } else {
          transitQueue.push(item);
        }
        broadcast('transit-queue-updated', host.getTransitQueue());
        return host.getTransitQueue();
      },
      clearTransitQueue() {
        transitQueue = [];
        broadcast('transit-queue-updated', host.getTransitQueue());
        return host.getTransitQueue();
      },
      openTransitBatch() {
        pendingTransit = { mode: 'batch', fromQueue: true, ts: Date.now() };
        if (typeof onOpenTool === 'function') {
          onOpenTool('transit');
        }
        broadcast('jump-to-transit', { mode: 'batch', fromQueue: true });
      },
      requestMainFiles() {
        const files = (mainData.files && mainData.files.length)
          ? mainData.files.slice()
          : (mainData.file ? [mainData.file] : []);
        if (!files.length) return null;
        return { name: mainData.name, count: mainData.count, files };
      },
      notifyProfileUpdated(profile) {
        const p = profile || (FP.Profile ? FP.Profile.load() : null);
        broadcast('profile-updated', p);
      },
      getMapPreferences() {
        const profile = FP.Profile?.load();
        return profile ? { defaultBasemap: profile.defaultBasemap, showBorders: profile.showBorders } : null;
      },
      notifyCacheCleared(scopes) {
        const clearMain = scopes ? scopes.main === true : true;
        const clearTrainlog = scopes ? scopes.trainlog === true : true;
        const stays = !scopes || !!scopes.stays;
        if (!clearMain && !clearTrainlog && !stays) return;
        if (clearMain) mainData = { name: '', count: 0, file: null, files: [], rows: null, fields: null };
        if (clearTrainlog) trainlogData = { filename: '', text: '', tripCount: 0 };
        broadcast('cache-cleared', { main: clearMain, trainlog: clearTrainlog, stays, ts: Date.now() });
      },
      jumpToCleaner(payload) {
        if (!payload) return;
        pendingCleaner = payload;
        if (typeof onOpenTool === 'function') {
          onOpenTool('csvstudio');
        }
        broadcast('jump-to-cleaner', payload);
      },
      consumePendingCleaner() {
        if (!pendingCleaner) return null;
        const p = pendingCleaner;
        pendingCleaner = null;
        return p;
      },
      peekPendingCleaner() {
        return pendingCleaner;
      },
      subscribe(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      }
    };

    // Bridge RPC over postMessage for file:// sandbox compatibility
    global.addEventListener('message', async (ev) => {
      const msg = ev.data;
      if (!msg || msg.__fpBusReq !== true || !FP.Frames?.isChildMessage(ev)) return;
      const port = ev.ports[0];
      if (!port || typeof msg.id !== 'string' || msg.id.length > 120 || typeof msg.action !== 'string') return;
      const { id, action, payload } = msg;
      let result = null;
      let error = null;
      try {
        if (action === 'setMainData') host.setMainData(payload);
        else if (action === 'getMainMeta') result = host.getMainMeta();
        else if (action === 'requestMainData') result = await host.requestMainData();
        else if (action === 'requestMainFiles') result = host.requestMainFiles();
        else if (action === 'setTrainlogData') host.setTrainlogData(payload);
        else if (action === 'requestTrainlogData') result = host.requestTrainlogData();
        else if (action === 'notifyProfileUpdated') host.notifyProfileUpdated(payload);
        else if (action === 'getMapPreferences') result = host.getMapPreferences();
        else if (action === 'addPatch') result = host.addPatch(payload);
        else if (action === 'getBasket') result = host.getBasket();
        else if (action === 'getBasketSummary') result = host.getBasketSummary();
        else if (action === 'jumpToTransit') host.jumpToTransit(payload);
        else if (action === 'peekPendingTransit') result = host.peekPendingTransit();
        else if (action === 'consumePendingTransit') result = host.consumePendingTransit(payload && payload.mode);
        else if (action === 'getTransitQueue') result = host.getTransitQueue();
        else if (action === 'addTransitQueue') result = host.addTransitQueue(payload);
        else if (action === 'removeTransitQueue') result = host.removeTransitQueue(payload);
        else if (action === 'toggleTransitQueue') result = host.toggleTransitQueue(payload);
        else if (action === 'clearTransitQueue') result = host.clearTransitQueue();
        else if (action === 'openTransitBatch') host.openTransitBatch();
        else if (action === 'notifyCacheCleared') host.notifyCacheCleared(payload);
        else if (action === 'jumpToCleaner') host.jumpToCleaner(payload);
        else if (action === 'peekPendingCleaner') result = host.peekPendingCleaner();
        else if (action === 'consumePendingCleaner') result = host.consumePendingCleaner();
        else throw Error('未知工具请求');
      } catch (err) {
        error = err ? (err.message || String(err)) : 'Unknown error';
      }
      try {
        // The reply port belongs to this request, even if its iframe navigates.
        port.postMessage({ __fpBusRes: id, result, error });
      } catch (_) {}
      finally { port.close(); }
    });

    global.FP_STUDIO_HOST = host;
    return host;
  }

  // Client facade used in every child tool & workspace shell
  let rpcSeq = 0;
  const clientId = 'fp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
  const eventSubscribers = new Set();

  global.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg) return;
    if (msg.__fpBusReq === true && !global.FP_STUDIO_HOST) {
      const port = ev.ports[0];
      if (!port || !FP.Frames?.isChildMessage(ev)) return;
      if (global.parent === global) {
        port.postMessage({ __fpBusRes: msg.id, result: null, error: null });
        port.close();
        return;
      }
      // Opaque file:// grandchildren relay through their registered shell.
      FP.Frames.post(global.parent, msg, [port]);
      return;
    }
    if (msg.__fpBusEvent && FP.Frames?.isParentMessage(ev)) {
      // Forward downstream if this window is a workspace shell containing child iframes
      if (global.self !== global.top) {
        const frames = FP.Frames.children();
        frames.forEach((frame) => {
          try {
            FP.Frames.post(frame, msg);
          } catch (_) {}
        });
      }
      for (const fn of eventSubscribers) {
        try {
          fn(msg.__fpBusEvent, msg.payload);
        } catch (err) {
          console.error(err);
        }
      }
    }
  });

  function callPostMessageRpc(action, payload) {
    return new Promise((resolve, reject) => {
      let target = null;
      try {
        target = global.parent;
      } catch (_) {}
      if (!target || target === global.self || !FP.Frames) {
        resolve(null);
        return;
      }
      const id = clientId + '_' + (++rpcSeq);
      const channel = new MessageChannel();
      const close = () => { clearTimeout(timer); channel.port1.close(); channel.port2.close(); };
      const timer = setTimeout(() => { close(); resolve(null); }, 20000);
      channel.port1.onmessage = event => {
        const msg = event.data;
        if (msg?.__fpBusRes !== id) return;
        close();
        if (msg.error) reject(new Error(msg.error));
        else resolve(msg.result);
      };
      try { FP.Frames.post(target, { __fpBusReq: true, id, action, payload }, [channel.port2]); }
      catch (error) { close(); reject(error); }
    });
  }

  const Bus = {
    clientId,
    initHost,
    hasHost() {
      if (getDirectTopHost()) return true;
      try {
        return global.top !== global.self;
      } catch (_) {
        return false;
      }
    },
    setMainData(data) {
      if (data) data = { ...data, sourceId: clientId };
      const host = getDirectTopHost();
      if (host) {
        host.setMainData(data);
        return;
      }
      callPostMessageRpc('setMainData', data);
    },
    async getMainMeta() {
      const host = getDirectTopHost();
      if (host) return host.getMainMeta();
      const res = await callPostMessageRpc('getMainMeta');
      return res || { hasData: false, name: '', count: 0 };
    },
    async requestMainData() {
      const host = getDirectTopHost();
      if (host) return await host.requestMainData();
      return await callPostMessageRpc('requestMainData');
    },
    async requestMainFiles() {
      const host = getDirectTopHost();
      if (host) return host.requestMainFiles();
      return await callPostMessageRpc('requestMainFiles');
    },
    setTrainlogData(data) {
      if (data) data = { ...data, sourceId: clientId };
      const host = getDirectTopHost();
      if (host) {
        host.setTrainlogData(data);
        return;
      }
      callPostMessageRpc('setTrainlogData', data);
    },
    async requestTrainlogData() {
      const host = getDirectTopHost();
      if (host) return host.requestTrainlogData();
      return await callPostMessageRpc('requestTrainlogData');
    },
    async addPatch(patch) {
      const host = getDirectTopHost();
      if (host) return host.addPatch(patch);
      return await callPostMessageRpc('addPatch', patch);
    },
    async getBasket() {
      const host = getDirectTopHost();
      if (host) return host.getBasket();
      const res = await callPostMessageRpc('getBasket');
      return res || [];
    },
    async getBasketSummary() {
      const host = getDirectTopHost();
      if (host) return host.getBasketSummary();
      const res = await callPostMessageRpc('getBasketSummary');
      return res || { batchCount: 0, totalPoints: 0, items: [] };
    },
    jumpToTransit(payload) {
      const host = getDirectTopHost();
      if (host) {
        host.jumpToTransit(payload);
        return;
      }
      callPostMessageRpc('jumpToTransit', payload);
    },
    async consumePendingTransit(expectedMode) {
      const host = getDirectTopHost();
      if (host) return host.consumePendingTransit(expectedMode);
      return await callPostMessageRpc('consumePendingTransit', { mode: expectedMode || '' });
    },
    async peekPendingTransit() {
      const host = getDirectTopHost();
      if (host) return host.peekPendingTransit();
      return await callPostMessageRpc('peekPendingTransit');
    },
    async getTransitQueue() {
      const host = getDirectTopHost();
      if (host) return host.getTransitQueue();
      const res = await callPostMessageRpc('getTransitQueue');
      return res || { count: 0, keys: [], items: [] };
    },
    async addTransitQueue(item) {
      const host = getDirectTopHost();
      if (host) return host.addTransitQueue(item);
      return await callPostMessageRpc('addTransitQueue', item);
    },
    async removeTransitQueue(key) {
      const host = getDirectTopHost();
      if (host) return host.removeTransitQueue(key);
      return await callPostMessageRpc('removeTransitQueue', key);
    },
    async toggleTransitQueue(item) {
      const host = getDirectTopHost();
      if (host) return host.toggleTransitQueue(item);
      return await callPostMessageRpc('toggleTransitQueue', item);
    },
    async clearTransitQueue() {
      const host = getDirectTopHost();
      if (host) return host.clearTransitQueue();
      return await callPostMessageRpc('clearTransitQueue');
    },
    openTransitBatch() {
      const host = getDirectTopHost();
      if (host) {
        host.openTransitBatch();
        return;
      }
      callPostMessageRpc('openTransitBatch');
    },
    notifyCacheCleared(scopes) {
      const host = getDirectTopHost();
      if (host) {
        host.notifyCacheCleared(scopes);
        return;
      }
      callPostMessageRpc('notifyCacheCleared', scopes);
    },
    notifyProfileUpdated(profile) {
      const host = getDirectTopHost();
      if (host) {
        host.notifyProfileUpdated(profile);
        return;
      }
      callPostMessageRpc('notifyProfileUpdated', profile);
    },
    async getMapPreferences() {
      const host = getDirectTopHost();
      return host ? host.getMapPreferences() : await callPostMessageRpc('getMapPreferences');
    },
    jumpToCleaner(payload) {
      const host = getDirectTopHost();
      if (host) {
        host.jumpToCleaner(payload);
        return;
      }
      callPostMessageRpc('jumpToCleaner', payload);
    },
    async consumePendingCleaner() {
      const host = getDirectTopHost();
      if (host) return host.consumePendingCleaner();
      return await callPostMessageRpc('consumePendingCleaner');
    },
    async peekPendingCleaner() {
      const host = getDirectTopHost();
      if (host) return host.peekPendingCleaner();
      return await callPostMessageRpc('peekPendingCleaner');
    },
    subscribe(fn) {
      const host = getDirectTopHost();
      if (host) return host.subscribe(fn);
      eventSubscribers.add(fn);
      return () => eventSubscribers.delete(fn);
    },
    attachSharedGeo() {
      try {
        const topWin = global.top;
        if (!topWin || topWin === global) return;
        const keys = ['FP_CN_CITIES_POLY', 'FP_WORLD_ADMIN_POLY', 'FP_WORLD_CITIES', 'FP_GLOBE_NE_ATLAS'];
        for (const k of keys) {
          if (global[k] && !topWin[k]) {
            topWin[k] = global[k];
          } else if (!global[k] && topWin[k]) {
            global[k] = topWin[k];
          }
        }
      } catch (_) {}
    }
  };

  FP.Bus = Bus;
})(window);
