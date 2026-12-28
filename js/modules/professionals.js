/* Cuidándote Fisioterapia — profesional responsable de cada cita.
 *
 * La lista sale de la tabla de Colaboradores (backend: profesionalesResponsables),
 * así que agregar una profesional allí la hace aparecer en formularios, agenda
 * y filtros sin tocar el código.
 */
(function (global) {
  'use strict';

  const PALETTE = ['#0f9f94', '#7c3aed', '#d97706', '#2563eb', '#db2777', '#059669'];
  const NONE = '__sin_asignar__';

  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const escHtml = v => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])));
  const notify = (msg, type) => { if (typeof toast === 'function') toast(msg, type); };

  function list() {
    try {
      const fromData = allData && Array.isArray(allData.profesionalesResponsables) ? allData.profesionalesResponsables : [];
      if (fromData.length) return fromData;
    } catch (_) {}
    try { return global.PanelProfessionalClose?.professionals?.() || []; } catch (_) { return []; }
  }
  function byId(id) { return list().find(p => String(p.id) === String(id)) || null; }
  function color(id) {
    const idx = list().findIndex(p => String(p.id) === String(id));
    return PALETTE[(idx < 0 ? 0 : idx) % PALETTE.length];
  }
  // Jessica atiende por defecto: toda cita sin profesional se muestra como suya
  // hasta que alguien la cambie (al agendar, al editarla o en el cierre del día).
  // Es solo de pantalla: se guarda cuando se confirma en alguno de esos lugares.
  function defaultPro() { return list().find(p => /jessica/.test(plain(p.nombre))) || null; }
  function defaultId() { const p = defaultPro(); return p ? String(p.id) : ''; }
  function applyDefault() {
    const p = defaultPro();
    let citas = [];
    try { citas = (allData && allData.citas) || []; } catch (_) {}
    if (!p) return 0;
    let n = 0;
    citas.forEach(c => {
      if (!c || c._esEvento || c.profesionalId) return;
      c.profesionalId = String(p.id); c.profesional = p.nombre; c._proDefecto = true; n++;
    });
    return n;
  }
  // ---------- atención conjunta (Jessica y otra profesional) ----------
  // En el servidor la cita queda de Jessica: no cuenta como atención de la otra para su meta ni su bono.
  // Con quién atendió se guarda en atencion_conjunta_<cita>. Valor de los selectores: "j:<id de la otra>".
  const JOINT = 'j:', JOINT_KEY = 'atencion_conjunta_';
  function parse(value) {
    const v = String(value || '');
    if (!v.startsWith(JOINT)) return { proId: v, joint: '' };
    return { proId: defaultId(), joint: v.slice(JOINT.length) };
  }
  function jointWith(citaId) {
    try { const r = JSON.parse((typeof kvGet === 'function' ? kvGet(JOINT_KEY + citaId) : '') || 'null'); return r && r.con ? String(r.con) : ''; } catch (_) { return ''; }
  }
  function isJoint(c) { return !!(c && c.profesionalId && jointWith(c.id) && String(c.profesionalId) === defaultId() && jointWith(c.id) !== defaultId()); }
  function choiceOf(c) { return !c || !c.profesionalId ? '' : (isJoint(c) ? JOINT + jointWith(c.id) : String(c.profesionalId)); }
  function setJoint(citaId, otherId) {
    if (typeof kvSet !== 'function' || !citaId) return;
    const key = JOINT_KEY + citaId;
    if (otherId) kvSet(key, JSON.stringify({ con: String(otherId), at: new Date().toISOString() }));
    else if (jointWith(citaId) && typeof kvRemove === 'function') kvRemove(key);
  }
  function jointOptions(pros) {
    const j = defaultPro(); if (!j) return [];
    const jf = String(j.nombre).split(/\s+/)[0];
    return (pros || list()).filter(p => String(p.id) !== String(j.id)).map(p => ({ value: JOINT + p.id, id: String(p.id), label: `${jf} y ${String(p.nombre).split(/\s+/)[0]}` }));
  }
  function label(c) {
    if (!c || !c.profesionalId) return '';
    const name = String(c.profesional || (byId(c.profesionalId) || {}).nombre || '').split(/\s+/)[0];
    return isJoint(c) ? `${name} y ${firstName(jointWith(c.id))}` : name;
  }

  function firstName(id) { const p = byId(id); return p ? String(p.nombre).split(/\s+/)[0] : ''; }

  // Mensaje de error si esa profesional no puede atender ese servicio.
  function validate(value, servicio) {
    const { proId, joint } = parse(value);
    if (joint) return '';
    const p = byId(proId);
    if (p && p.sinValoracion && plain(servicio).includes('valoracion')) {
      return `${p.nombre} no realiza valoraciones. Asigna la cita a otra profesional.`;
    }
    return '';
  }

  function fillSelect(el, selectedId, placeholder) {
    if (!el) return;
    const current = selectedId != null ? String(selectedId) : el.value;
    const pros = list();
    el.innerHTML = `<option value="">${escHtml(placeholder || '— Elige profesional —')}</option>` +
      pros.map(p => `<option value="${escHtml(p.id)}">${escHtml(p.nombre)}</option>`).join('') +
      (jointOptions(pros).length ? `<optgroup label="Atendieron juntas">${jointOptions(pros).map(o => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`).join('')}</optgroup>` : '');
    if (current && [...el.options].some(o => o.value === current)) el.value = current;
  }

  function fillAgendaFilter() {
    const el = document.getElementById('fPro');
    if (!el) return;
    const current = el.value;
    el.innerHTML = '<option value="">Todas las profesionales</option>' +
      `<option value="${NONE}">Sin asignar</option>` +
      list().map(p => `<option value="${escHtml(p.id)}">${escHtml(p.nombre)}</option>`).join('');
    el.value = current;
    if (el.value !== current) el.value = '';
  }

  function filterAppointments(citas, value) {
    if (!value) return citas;
    if (value === NONE) return citas.filter(c => !c._esEvento && !c.profesionalId);
    // Las citas atendidas juntas salen en el filtro de las dos.
    return citas.filter(c => !c._esEvento && (String(c.profesionalId || '') === String(value) || (isJoint(c) && jointWith(c.id) === String(value))));
  }

  function chip(c) {
    if (!c || c._esEvento) return '';
    if (!c.profesionalId) return '<span class="pro-chip pro-chip-none" title="Sin profesional asignada">Sin asignar</span>';
    if (isJoint(c)) return `<span class="pro-chip" style="--pc:${color(c.profesionalId)}" title="Atendieron juntas">${escHtml(label(c))}</span>`;
    const name = c.profesional || (byId(c.profesionalId) || {}).nombre || 'Profesional';
    return `<span class="pro-chip" style="--pc:${color(c.profesionalId)}" title="Profesional responsable">${escHtml(String(name).split(/\s+/)[0])}</span>`;
  }

  async function assign(citaId, value, origen) {
    const { proId, joint } = parse(value);
    if (!citaId || !proId) return { ok: false, error: 'Falta cita o profesional' };
    const params = new URLSearchParams({ action: 'setAppointmentProfessional', token: TOKEN, citaId, profesionalId: proId, origen: origen || 'Edición de cita' });
    const d = await fetch(`${APPS_SCRIPT_URL}?${params.toString()}`, { cache: 'no-store' }).then(r => r.json());
    if (d && d.ok) {
      try {
        const c = (allData.citas || []).find(x => String(x.id) === String(citaId));
        const p = byId(proId);
        if (c) { c.profesionalId = proId; c.profesional = p ? p.nombre : ''; }
        if (p) global.PanelAppointmentProvider?.set?.(citaId, String(p.nombre).split(/\s+/)[0]);
      } catch (_) {}
      setJoint(citaId, joint);
    }
    return d || { ok: false, error: 'Sin respuesta del servidor' };
  }

  function refreshControls() {
    fillAgendaFilter();
    ['ncAtendidoPor', 'editAtendidoPor'].forEach(id => {
      const el = document.getElementById(id);
      if (el && el.options.length <= 1) fillSelect(el, el.value || (id === 'ncAtendidoPor' ? defaultId() : ''), 'Sin asignar por ahora');
    });
  }

  function injectStyles() {
    if (document.getElementById('professionalsStyles')) return;
    const style = document.createElement('style');
    style.id = 'professionalsStyles';
    style.textContent = `.pro-chip{--pc:var(--primary);display:inline-flex;align-items:center;gap:4px;margin-top:3px;padding:2px 8px;border-radius:99px;font-size:.68rem;font-weight:700;color:var(--pc);background:color-mix(in srgb,var(--pc) 12%,transparent);border:1px solid color-mix(in srgb,var(--pc) 35%,transparent)}.pro-chip::before{content:'';width:7px;height:7px;border-radius:50%;background:var(--pc)}.pro-chip-none{--pc:#d97706}`;
    document.head.appendChild(style);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyles); else injectStyles();

  // Llena los selectores apenas llegan los datos del panel, para que en el
  // celular la lista ya esté completa al tocarla.
  let tries = 0;
  const waitForData = setInterval(() => {
    tries += 1;
    let ready = false;
    try { ready = Array.isArray(allData?.profesionalesResponsables) && allData.profesionalesResponsables.length > 0; } catch (_) {}
    if (ready) refreshControls();
    if (ready || tries > 120) clearInterval(waitForData);
  }, 1000);

  // Cada vez que llegan datos nuevos del servidor, las citas sin profesional
  // vuelven sin ella: se les pone a Jessica y se redibuja lo que está a la vista.
  setInterval(() => {
    if (!applyDefault()) return;
    try { if (typeof renderAgenda === 'function' && document.getElementById('vAgenda')?.offsetParent) renderAgenda(); } catch (_) {}
    try { global.PanelDailyControl?.renderDailyControl?.(); } catch (_) {}
  }, 1000);

  global.PanelProfessionals = Object.freeze({ parse, jointWith, isJoint, choiceOf, setJoint, jointOptions, label, list, byId, defaultId, applyDefault, color, firstName, validate, fillSelect, fillAgendaFilter, filterAppointments, chip, assign, refreshControls, NONE });
})(window);
