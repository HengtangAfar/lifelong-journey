(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const DB_NAME = 'fp_studio_cache_v1';
  const STORE_NAME = 'datasets';
  let mutationQueue = Promise.resolve();
  let dbPromise = null;

  function serializeMutation(task) {
    const result = mutationQueue.then(task, task);
    mutationQueue = result.catch(() => undefined);
    return result;
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!global.indexedDB) {
        resolve(null);
        return;
      }
      try {
        const req = global.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = (e) => {
          const db = e.target.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => { dbPromise = null; resolve(null); };
        req.onblocked = () => { dbPromise = null; resolve(null); };
      } catch (_) {
        dbPromise = null;
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  function idbPutMany(records) {
    return serializeMutation(async () => {
      const db = await openDb();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (let i = 0; i < records.length; i++) store.put(records[i]);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    });
  }

  async function idbDeleteKeys(keys) {
    return serializeMutation(async () => {
      const db = await openDb();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (let i = 0; i < keys.length; i++) store.delete(keys[i]);
          tx.oncomplete = () => {
            notifyAtlas();
            resolve(true);
          };
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    });
  }

  function notifyAtlas() {
    if (global.top !== global) global.top.postMessage({ type: 'atlas-cache-change' }, '*');
    else global.dispatchEvent(new Event('atlas-cache-change'));
  }

  async function saveMainFiles(fileList, routes = null) {
    const arr = Array.from(fileList || []).filter(Boolean);
    if (!arr.length) return null;
    const totalBytes = arr.reduce((s, f) => s + (f.size || 0), 0);
    const displayName = arr.length === 1 ? arr[0].name : `${arr[0].name} 等${arr.length}文件`;
    const savedAt = Date.now();
    const packed = arr.map((f) => ({
      name: f.name || 'footprint.csv',
      type: f.type || 'text/csv',
      blob: typeof f.slice === 'function' ? f.slice(0, f.size, f.type || 'text/csv') : f
    }));
    const meta = {
      key: 'main_meta',
      routes,
      name: displayName,
      fileCount: arr.length,
      totalBytes,
      savedAt
    };
    const ok = await idbPutMany([meta, { key: 'main_csv', files: packed, savedAt }]);
    if (ok) notifyAtlas();
    return ok ? meta : null;
  }

  async function loadMainFiles() {
    const [meta, data] = await Promise.all([idbGet('main_meta'), idbGet('main_csv')]);
    if (!meta || !data || !Array.isArray(data.files) || !data.files.length) return null;
    const files = [];
    for (let i = 0; i < data.files.length; i++) {
      const item = data.files[i];
      if (!item || !item.blob) continue;
      try {
        files.push(new File([item.blob], item.name || 'footprint.csv', { type: item.type || 'text/csv' }));
      } catch (_) {
        const b = item.blob;
        b.name = item.name || 'footprint.csv';
        files.push(b);
      }
    }
    if (!files.length) return null;
    return { meta, files };
  }

  async function saveTrainlog(name, text, tripCount) {
    if (!text) return null;
    const totalBytes = text.length;
    const savedAt = Date.now();
    const meta = {
      key: 'trainlog_meta',
      name: name || 'trainlog.csv',
      tripCount: Number(tripCount) || 0,
      totalBytes,
      savedAt
    };
    const ok = await idbPutMany([
      meta,
      {
        key: 'trainlog_csv',
        name: meta.name,
        text,
        tripCount: meta.tripCount,
        totalBytes,
        savedAt
      }
    ]);
    if (ok) notifyAtlas();
    return ok ? meta : null;
  }

  async function loadTrainlog() {
    const data = await idbGet('trainlog_csv');
    if (!data || !data.text) return null;
    return data;
  }

  async function getSummary() {
    const [stays, main, trainlog] = await Promise.all([idbGet('stays_meta'), idbGet('main_meta'), idbGet('trainlog_meta')]);
    return {
      stays, main: main || null,
      trainlog: trainlog || null
    };
  }

  async function clearMain() {
    return idbDeleteKeys(['main_meta', 'main_csv', 'weather_era5_v1', 'solar_witness_v1']);
  }

  async function clearTrainlog() {
    return idbDeleteKeys(['trainlog_meta', 'trainlog_csv']);
  }

  async function clearAll() {
    return idbDeleteKeys(['main_meta', 'main_csv', 'trainlog_meta', 'trainlog_csv', 'stays_rows', 'stays_meta', 'weather_era5_v1', 'solar_witness_v1']);
  }

  async function saveRouteSummary(savedAt, routes) {
    return serializeMutation(async () => {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const req = store.get('main_meta');
          req.onsuccess = () => {
            if (req.result?.savedAt === savedAt) store.put({ ...req.result, routes });
          };
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    });
  }
  FP.LocalCache = {
    loadSunMarks: () => idbGet('solar_witness_v1'),
    saveSunMarks: keys => idbPutMany([{key:'solar_witness_v1',keys}]),
    loadWeather: () => idbGet('weather_era5_v1'),
    saveWeather: (model, entries) => idbPutMany([{key:'weather_era5_v1', model, entries}]),
    clearWeather: () => idbDeleteKeys(['weather_era5_v1']),
    async saveStays(rows,from,to){
      const ok=await idbPutMany([{key:'stays_meta',count:rows.length,savedAt:Date.now(),from,to},{key:'stays_rows',rows}]);
      if(ok)notifyAtlas();return ok;
    },
    loadStays: () => idbGet('stays_rows'),
    clearStays: () => idbDeleteKeys(['stays_rows','stays_meta']),
    saveRouteSummary,
    saveMainFiles,
    loadMainFiles,
    saveTrainlog,
    loadTrainlog,
    getSummary,
    clearMain,
    clearTrainlog,
    clearAll
  };
})(window);
