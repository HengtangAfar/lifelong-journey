(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function parseTimeSec(row, fallbackIdx) {
    const candidates = [row.dataTime, row.timestamp, row.time];
    for (let i = 0; i < candidates.length; i++) {
      const n = num(candidates[i]);
      if (n !== null) {
        return n > 1e12 ? n / 1000 : n;
      }
    }
    const strKeys = ['dateTime', 'datetime', 'time', 'dataTime', 'timestamp'];
    for (let i = 0; i < strKeys.length; i++) {
      const raw = row[strKeys[i]];
      if (raw) {
        const ms = Date.parse(raw);
        if (Number.isFinite(ms)) return ms / 1000;
      }
    }
    return fallbackIdx;
  }

  function fmtTime(sec, withSeconds = true) {
    if (!Number.isFinite(sec)) return '—';
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    const datePart = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const timePart = withSeconds
      ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
      : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `${datePart} ${timePart}`;
  }

  function fmtDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0s';
    const s = Math.round(sec);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const remS = s % 60;
    if (m < 60) return remS ? `${m}m ${remS}s` : `${m}m`;
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return remM ? `${h}h ${remM}m` : `${h}h`;
  }

  function parseFile(file, options) {
    const opts = options || {};
    return new Promise((resolve, reject) => {
      if (!global.Papa) {
        return reject(new Error('PapaParse 尚未加载'));
      }
      global.Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        worker: Boolean(opts.worker),
        complete: (results) => resolve(results),
        error: (err) => reject(err)
      });
    });
  }

  function cleanHeaderName(name) {
    return String(name == null ? '' : name).replace(/^\uFEFF/, '').trim();
  }

  function downloadCSV(rows, filename, columns, options) {
    if (!global.Papa) throw new Error('PapaParse 尚未加载');
    const opts = options || {};
    const unparseCfg = { newline: '\n' };
    let csv = '';
    if (columns && columns.length) {
      const cleanCols = columns.map(cleanHeaderName);
      const hasDirtyCol = cleanCols.some((c, idx) => c !== columns[idx]);
      const dataRows = hasDirtyCol && Array.isArray(rows)
        ? rows.map((row) => {
          if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
          const out = {};
          for (let i = 0; i < columns.length; i++) {
            out[cleanCols[i]] = row[columns[i]] !== undefined ? row[columns[i]] : row[cleanCols[i]];
          }
          return out;
        })
        : rows;
      csv = global.Papa.unparse({ fields: cleanCols, data: dataRows }, unparseCfg);
    } else {
      csv = global.Papa.unparse(rows, unparseCfg);
    }
    // Strip any accidental BOM and normalize all line endings to pure LF (\n) for Android + iOS compatibility
    csv = csv.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const prefix = opts.bom ? '\uFEFF' : '';
    const blob = new Blob([prefix + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  FP.CSV = {
    num,
    parseTimeSec,
    fmtTime,
    fmtDuration,
    parseFile,
    downloadCSV
  };
})(window);
