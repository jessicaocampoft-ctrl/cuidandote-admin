/* Cuidándote Fisioterapia — servicios adicionales vendidos en una cita.
 *
 * Se registran desde el detalle de la cita, aparte del servicio principal:
 * qué se vendió, cuánto y quién lo hizo (por defecto, la profesional de la
 * cita). Se guardan en AdminKV (servicios_adicionales_v1) por cita, sin
 * tocar la hoja de Citas. El tablero de metas los suma solos por profesional.
 */
(function (global) {
  'use strict';

  const KEY = 'servicios_adicionales_v1';
  const SUGGESTED = ['Botas de compresión', 'Vendaje neuromuscular', 'Ventosas', 'Electroterapia', 'Masaje adicional', 'Punción seca', 'Servicio de bienestar'];

  // Precio fijo: se llena solo al elegirlo y se puede cambiar.
  const PRICES = { 'botas de compresión': 15000 };

  const $ = id => document.getElementById(id);
  const escHtml = v => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const num = v => (typeof global.parsePrecio === 'function' ? global.parsePrecio(v) : Number(String(v || 0).replace(/[^0-9.-]/g, '')) || 0);
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  function actor() { try { const u = (typeof currentAdminUser !== 'undefined' && currentAdminUser) || {}; return String(u.nombre || u.name || 'Administración'); } catch (_) { return 'Administración'; } }
  function store() { try { const raw = global.kvGet?.(KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; } }
  function save(v) { global.kvSet?.(KEY, JSON.stringify(v)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); }
  function citaById(id) { try { return (allData.citas || []).find(c => String(c.id) === String(id)) || null; } catch (_) { return null; } }
  function proName(id) { return (global.PanelProfessionals?.byId?.(id) || {}).nombre || ''; }

  function list(citaId) { return (store()[citaId] || []).slice(); }

  function add(citaId, item) {
    const nombre = String(item.nombre || '').trim().slice(0, 80);
    const valor = Math.max(0, Math.round(num(item.valor)));
    if (!nombre) return { ok: false, error: 'Escribe qué servicio adicional se vendió' };
    if (!valor) return { ok: false, error: 'Escribe el valor del servicio adicional' };
    const all = store();
    const c = citaById(citaId) || {};
    const row = { id: 'ad_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nombre, valor, profesionalId: item.profesionalId || c.profesionalId || '', fecha: String(c.fecha || '').slice(0, 10), at: new Date().toISOString(), por: actor() };
    all[citaId] = (all[citaId] || []).concat(row);
    save(all);
    return { ok: true, item: row };
  }

  function remove(citaId, itemId) {
    const all = store();
    all[citaId] = (all[citaId] || []).filter(x => x.id !== itemId);
    if (!all[citaId].length) delete all[citaId];
    save(all);
  }

  // Resumen del mes: por profesional (cantidad y valor) y lista completa.
  function monthSummary(month) {
    const all = store();
    const byPro = {};
    const items = [];
    Object.keys(all).forEach(citaId => {
      const c = citaById(citaId);
      (all[citaId] || []).forEach(x => {
        const fecha = String((c && c.fecha) || x.fecha || '').slice(0, 10);
        if (fecha.slice(0, 7) !== month) return;
        const st = String((c && (c.estadoCita || c.estado)) || '').toLowerCase();
        if (/cancel/.test(st)) return;
        const pid = x.profesionalId || (c && c.profesionalId) || '';
        byPro[pid] = byPro[pid] || { count: 0, valor: 0 };
        byPro[pid].count += 1;
        byPro[pid].valor += Number(x.valor) || 0;
        items.push({ ...x, citaId, fecha, paciente: c ? c.nombre : '' });
      });
    });
    const total = items.reduce((s, x) => s + (Number(x.valor) || 0), 0);
    return { byPro, items, total };
  }

  function forProfessionalName(month, pattern) {
    const s = monthSummary(month);
    let count = 0, valor = 0;
    s.items.forEach(x => { if (pattern.test(proName(x.profesionalId) || '')) { count++; valor += Number(x.valor) || 0; } });
    return { count, valor };
  }

  // ---------- detalle de la cita ----------
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.84rem;padding:7px 9px;outline:none';
  function fillPrice() {
    const el = $('adValor'), price = PRICES[String($('adNombre')?.value || '').trim().toLowerCase()];
    if (!el || (el.value && el.value !== el.dataset.auto)) return;
    el.value = el.dataset.auto = price ? price.toLocaleString('es-CO') : '';
  }
  function detailHtml(c) {
    const items = list(c.id);
    const rows = items.map(x => `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--border);font-size:.82rem"><span><b>${escHtml(x.nombre)}</b> · ${money(x.valor)} · ${escHtml(proName(x.profesionalId) || 'Sin profesional')}</span><button type="button" class="btn btn-ghost btn-sm" style="padding:2px 8px;font-size:.72rem" onclick="PanelAdditionalServices.removeFromDetail('${escHtml(c.id)}','${escHtml(x.id)}')">Quitar</button></div>`).join('');
    const pros = (global.PanelProfessionals?.list?.() || []).map(p => `<option value="${escHtml(p.id)}"${String(p.id) === String(c.profesionalId) ? ' selected' : ''}>${escHtml(p.nombre)}</option>`).join('');
    return `<div id="adBox" style="margin-top:10px;padding:10px 12px;background:rgba(27,191,176,.05);border:1px solid rgba(27,191,176,.25);border-radius:8px">
      <div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:.84rem">➕ Servicios adicionales</b>${items.length ? `<span style="font-size:.78rem;color:var(--muted)">${items.length} · ${money(items.reduce((s, x) => s + x.valor, 0))}</span>` : ''}</div>
      ${rows || '<div style="font-size:.76rem;color:var(--muted);margin-top:4px">Lo que se vende aparte del servicio principal (vendaje, ventosas, etc.). Cuenta para las metas y la comisión de quien lo hizo.</div>'}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center">
        <input id="adNombre" oninput="PanelAdditionalServices.fillPrice()" list="adSugeridos" placeholder="¿Qué se vendió?" maxlength="80" style="${FS};flex:1;min-width:150px">
        <datalist id="adSugeridos">${SUGGESTED.map(s => `<option value="${escHtml(s)}">`).join('')}</datalist>
        <input id="adValor" inputmode="numeric" placeholder="Valor" style="${FS};width:110px">
        <select id="adPro" style="${FS}">${pros}</select>
        <button type="button" class="btn btn-teal btn-sm" onclick="PanelAdditionalServices.addFromDetail('${escHtml(c.id)}')">Agregar</button>
      </div>
    </div>`;
  }

  function refreshDetail(citaId) {
    const box = $('adBox'); const c = citaById(citaId);
    if (box && c) box.outerHTML = detailHtml(c);
  }
  function addFromDetail(citaId) {
    const r = add(citaId, { nombre: $('adNombre')?.value, valor: $('adValor')?.value, profesionalId: $('adPro')?.value });
    if (!r.ok) { notify(r.error, 'err'); return; }
    notify('Servicio adicional agregado');
    refreshDetail(citaId);
    try { global.PanelGoalsBoard?.render?.(); } catch (_) {}
  }
  function removeFromDetail(citaId, itemId) {
    if (!confirm('¿Quitar este servicio adicional?')) return;
    remove(citaId, itemId);
    refreshDetail(citaId);
  }

  global.PanelAdditionalServices = Object.freeze({ fillPrice, list, add, remove, monthSummary, forProfessionalName, detailHtml, addFromDetail, removeFromDetail, SUGGESTED });
})(window);
