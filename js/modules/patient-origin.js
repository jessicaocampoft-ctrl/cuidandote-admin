/* Cuidándote Fisioterapia — origen del paciente en cada cita.
 *
 * Cuatro categorías, cada una ligada a quien se lleva la comisión:
 *   Redes-Miguel · Captación directa-Michelle · Referido-Natalia · Institucional
 * Si no se elige nada, la cita queda como "Institucional".
 * Se guarda en la hoja OrigenCita con action=setAppointmentOrigin, después de
 * crear la cita, y vuelve en adminData como c.origen / c.origenDetalle / c.origenNota.
 */
(function (global) {
  'use strict';

  const DEFAULT = 'Institucional';
  const CATEGORIES = [
    { value: 'Redes-Miguel', label: 'Redes sociales (Miguel)', details: ['Instagram', 'Estado de WhatsApp', 'Facebook', 'TikTok'] },
    { value: 'Captación directa-Michelle', label: 'Captación directa (Michelle)', details: ['WhatsApp o llamada', 'Google', 'Google Maps', 'ChatGPT u otra IA', 'Página web', 'Referido de otro paciente', 'Voz a voz'] },
    { value: 'Referido-Natalia', label: 'Referido de Natalia', details: [] },
    { value: 'Institucional', label: 'Institucional', details: ['Jornada', 'Convenio', 'Empresa'] }
  ];

  const digits = v => String(v || '').replace(/\D/g, '');
  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const escHtml = v => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])));
  const el = (prefix, name) => document.getElementById(prefix + name);
  const category = v => CATEGORIES.find(c => c.value === v) || null;

  function optionsHtml(selected) {
    return CATEGORIES.map(c => `<option value="${escHtml(c.value)}"${c.value === selected ? ' selected' : ''}>${escHtml(c.label)}</option>`).join('');
  }

  // Rellena el selector de detalle según la categoría elegida.
  function updateDetail(prefix, keep) {
    const sel = el(prefix, 'Origen');
    const det = el(prefix, 'OrigenDetalle');
    const wrap = el(prefix, 'OrigenDetalleWrap');
    if (!sel || !det) return;
    const cat = category(sel.value);
    const current = keep != null ? keep : det.value;
    const list = cat ? cat.details.slice() : [];
    if (current && !list.includes(current)) list.push(current);
    det.innerHTML = '<option value="">— Detalle (opcional) —</option>' + list.map(d => `<option value="${escHtml(d)}"${d === current ? ' selected' : ''}>${escHtml(d)}</option>`).join('');
    if (wrap) wrap.style.display = list.length ? '' : 'none';
  }

  function fill(prefix, o) {
    const sel = el(prefix, 'Origen');
    if (!sel) return;
    if (!sel.options.length) sel.innerHTML = optionsHtml(DEFAULT);
    sel.value = category(o && o.origen) ? o.origen : DEFAULT;
    updateDetail(prefix, (o && o.detalle) || '');
    const nota = el(prefix, 'OrigenNota');
    if (nota) nota.value = (o && o.nota) || '';
    const hint = el(prefix, 'OrigenHint');
    if (hint) hint.textContent = (o && o.hint) || '';
  }

  function read(prefix) {
    const origen = el(prefix, 'Origen')?.value || '';
    return {
      origen: category(origen) ? origen : DEFAULT,
      detalle: (el(prefix, 'OrigenDetalle')?.value || '').trim(),
      nota: (el(prefix, 'OrigenNota')?.value || '').trim()
    };
  }

  // Origen guardado en la cita más reciente del mismo paciente.
  function lastForPatient(nombre, telefono) {
    const tel = digits(telefono).slice(-10);
    const name = plain(nombre);
    if (tel.length < 7 && !name) return null;
    let best = null;
    try {
      (allData.citas || []).forEach(c => {
        if (!c || !c.origen) return;
        const same = tel.length >= 7 ? digits(c.telefono).slice(-10) === tel : plain(c.nombre) === name;
        if (same && (!best || String(c.fecha) > String(best.fecha))) best = c;
      });
    } catch (_) {}
    return best ? { origen: best.origen, detalle: best.origenDetalle || '', nota: '', fecha: best.fecha } : null;
  }

  // Al escribir el paciente en Nueva cita: si ya vino antes, se trae su origen.
  function prefillForPatient(prefix) {
    prefix = prefix || 'nc';
    const nombre = el(prefix, 'Name')?.value || '';
    const telefono = el(prefix, 'Phone')?.value || '';
    const prev = lastForPatient(nombre, telefono);
    const sel = el(prefix, 'Origen');
    if (!sel) return;
    if (prev) fill(prefix, { ...prev, hint: 'Paciente que ya vino: se trae el origen que ya tenía registrado.' });
    else if (sel.dataset.auto !== 'manual') fill(prefix, { origen: DEFAULT });
  }

  function markManual(prefix) { const sel = el(prefix, 'Origen'); if (sel) sel.dataset.auto = 'manual'; const hint = el(prefix, 'OrigenHint'); if (hint) hint.textContent = ''; }

  function reset(prefix) {
    const sel = el(prefix || 'nc', 'Origen');
    if (sel) delete sel.dataset.auto;
    fill(prefix || 'nc', { origen: DEFAULT });
  }

  async function save(citaId, o) {
    if (!citaId) return { ok: false, error: 'Sin cita' };
    const data = { origen: (o && o.origen) || DEFAULT, detalle: (o && o.detalle) || '', nota: (o && o.nota) || '' };
    const params = new URLSearchParams({ action: 'setAppointmentOrigin', token: TOKEN, citaId, ...data });
    let d;
    try { d = await fetch(`${APPS_SCRIPT_URL}?${params.toString()}`, { cache: 'no-store' }).then(r => r.json()); }
    catch (_) { d = { ok: false, error: 'Sin conexión con el servidor' }; }
    if (d && d.ok) {
      try {
        const c = (allData.citas || []).find(x => String(x.id) === String(citaId));
        if (c) Object.assign(c, { origen: d.origen || data.origen, origenDetalle: d.detalle != null ? d.detalle : data.detalle, origenNota: data.nota });
      } catch (_) {}
    }
    return d || { ok: false, error: 'Sin respuesta del servidor' };
  }

  function label(c) {
    if (!c || !c.origen) return '';
    const cat = category(c.origen);
    return (cat ? cat.label : c.origen) + (c.origenDetalle ? ' · ' + c.origenDetalle : '');
  }

  // Editor rápido dentro del detalle de la cita: cambia solo el origen, sin
  // tocar fecha, valor ni estado (sirve también para citas ya atendidas).
  const FS = 'width:100%;background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.84rem;padding:7px 9px;outline:none';
  function detailHtml(c) {
    const shown = c.origen ? escHtml(label(c)) + (c.origenNota ? '<br><span style="font-size:.78rem;color:var(--muted)">' + escHtml(c.origenNota) + '</span>' : '') : '<span style="color:var(--muted)">Sin registrar (cuenta como Institucional)</span>';
    const id = escHtml(c.id);
    return `<div id="detOrigenView">${shown}<br><button type="button" class="btn btn-ghost btn-sm" style="margin-top:4px;padding:3px 10px;font-size:.74rem" onclick="PanelPatientOrigin.openInline('${id}')">✏️ Cambiar origen</button></div>
      <div id="detOrigenEdit" style="display:none;margin-top:4px">
        <select id="detOrigen" onchange="PanelPatientOrigin.updateDetail('det', '')" style="${FS}"></select>
        <div id="detOrigenDetalleWrap" style="margin-top:5px"><select id="detOrigenDetalle" style="${FS}"></select></div>
        <input type="text" id="detOrigenNota" maxlength="160" placeholder="Nota (opcional)" style="margin-top:5px;${FS}">
        <div style="display:flex;gap:6px;margin-top:6px"><button type="button" class="btn btn-teal btn-sm" id="detOrigenSave" onclick="PanelPatientOrigin.saveInline('${id}')">Guardar origen</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelPatientOrigin.closeInline()">Cancelar</button></div>
      </div>`;
  }
  function findCita(id) { try { return (allData.citas || []).find(x => String(x.id) === String(id)) || null; } catch (_) { return null; } }
  function openInline(id) {
    const c = findCita(id) || {};
    fill('det', { origen: c.origen || '', detalle: c.origenDetalle || '', nota: c.origenNota || '' });
    document.getElementById('detOrigenView').style.display = 'none';
    document.getElementById('detOrigenEdit').style.display = 'block';
  }
  function closeInline() {
    const v = document.getElementById('detOrigenView'), e = document.getElementById('detOrigenEdit');
    if (v) v.style.display = ''; if (e) e.style.display = 'none';
  }
  async function saveInline(id) {
    const btn = document.getElementById('detOrigenSave');
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }
    const r = await save(id, read('det'));
    if (r && r.ok) {
      const c = findCita(id);
      const v = document.getElementById('detOrigenView');
      if (c && v) v.outerHTML = detailHtml(c).split('<div id="detOrigenEdit"')[0];
      closeInline();
      if (typeof toast === 'function') toast('Origen actualizado');
    } else {
      if (btn) { btn.disabled = false; btn.textContent = 'Guardar origen'; }
      if (typeof toast === 'function') toast('No se guardó el origen: ' + ((r && r.error) || 'intenta de nuevo'), 'err');
    }
  }

  function init() { ['nc', 'edit'].forEach(p => { const sel = el(p, 'Origen'); if (sel && !sel.options.length) fill(p, { origen: DEFAULT }); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  global.PanelPatientOrigin = Object.freeze({ CATEGORIES, DEFAULT, updateDetail, fill, read, lastForPatient, prefillForPatient, markManual, reset, save, label, category, detailHtml, openInline, closeInline, saveInline });
})(window);
