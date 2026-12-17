(function (global) {
'use strict';

// ── KV SYNC — datos persistentes sincronizados en todos los dispositivos via GAS ──
let _gasKV = {};
let _kvDirty = {};
let _kvFlushTimer = null;
let _kvLoaded = false;

async function loadAdminKV() {
  try {
    const r = await global.PanelApi.fetchJsonWithTimeout(
      `${APPS_SCRIPT_URL}?action=getAdminKV&token=${encodeURIComponent(TOKEN)}`,
      {},
      20000
    );
    if (r.ok && r.kv) {
      _gasKV = r.kv;
      _kvLoaded = true;
      Object.entries(r.kv).forEach(([k, v]) => localStorage.setItem(k, v));
    }
  } catch(e) {}
}

function kvGet(key) {
  const v = _gasKV[key];
  return (v !== undefined && v !== null) ? v : localStorage.getItem(key);
}

function kvSet(key, value) {
  const s = String(value);
  _gasKV[key] = s;
  localStorage.setItem(key, s);
  _kvDirty[key] = s;
  clearTimeout(_kvFlushTimer);
  _kvFlushTimer = setTimeout(_flushKV, 2000);
}

function kvRemove(key) {
  delete _gasKV[key];
  localStorage.removeItem(key);
  _kvDirty[key] = '__DELETE__';
  clearTimeout(_kvFlushTimer);
  _kvFlushTimer = setTimeout(_flushKV, 2000);
}

// El servidor recibe los cambios por URL: se mandan en grupos pequeños para no pasar el límite de largo.
const KV_URL_MAX = 6000;
function _kvChunks(batch) {
  const chunks = [];
  let cur = {}, size = 0;
  Object.entries(batch).forEach(([k, v]) => {
    const add = encodeURIComponent(JSON.stringify({ [k]: v })).length;
    if (size && size + add > KV_URL_MAX) { chunks.push(cur); cur = {}; size = 0; }
    cur[k] = v; size += add;
  });
  if (size) chunks.push(cur);
  return chunks;
}

async function _flushKV() {
  _kvFlushTimer = null;
  if (!Object.keys(_kvDirty).length) return true;
  const batch = { ..._kvDirty };
  _kvDirty = {};
  const chunks = _kvChunks(batch);
  for (let i = 0; i < chunks.length; i++) {
    try {
      const response = await fetch(`${APPS_SCRIPT_URL}?action=setAdminKV&token=${encodeURIComponent(TOKEN)}&data=${encodeURIComponent(JSON.stringify(chunks[i]))}`);
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok === false) throw new Error(result?.error || 'No se pudo sincronizar el cambio');
    } catch(e) {
      chunks.slice(i).forEach(c => Object.entries(c).forEach(([k, v]) => { if (!(k in _kvDirty)) _kvDirty[k] = v; }));
      clearTimeout(_kvFlushTimer);
      _kvFlushTimer = setTimeout(_flushKV, 5000);
      return false;
    }
  }
  return true;
}

// Garantiza que leads y checklist pendientes se guarden aunque el navegador cierre
window.addEventListener('beforeunload', () => {
  if (!Object.keys(_kvDirty).length) return;
  const batch = { ..._kvDirty };
  _kvDirty = {};
  _kvChunks(batch).forEach(c => fetch(`${APPS_SCRIPT_URL}?action=setAdminKV&token=${encodeURIComponent(TOKEN)}&data=${encodeURIComponent(JSON.stringify(c))}`, { keepalive: true }));
});

global.PanelStorage = Object.freeze({
    loadAdminKV,
    kvGet,
    kvSet,
    kvRemove,
    isKVLoaded: () => _kvLoaded,
    _flushKV
  });
})(typeof window !== 'undefined' ? window : globalThis);
