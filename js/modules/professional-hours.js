/* Cuidándote Fisioterapia — horas diarias del equipo.
 *
 * Portal de colaboradores: la profesional registra a qué hora llegó y a qué
 * hora se fue. Administración las acepta (o corrige) desde "Hoy"; ver
 * PanelProfessionalClose.renderHoursSection.
 */
(function (global) {
  'use strict';

  let _items = [];
  let _loaded = false;
  let _loading = false;
  let _sending = false;
  let _tokenFor = '';
  let _draft = null; // lo escrito en el formulario, para no perderlo al redibujar

  const escHtml = v => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])));
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const fmt = d => (typeof fmtDate === 'function' ? fmtDate(d) : d);
  const notify = (msg, type) => { if (typeof toast === 'function') toast(msg, type); };

  function hours12(t) {
    const m = /^(\d{2}):(\d{2})$/.exec(String(t || ''));
    if (!m) return t || '—';
    let h = Number(m[1]); const suffix = h >= 12 ? 'p. m.' : 'a. m.';
    h = h % 12 || 12;
    return `${h}:${m[2]} ${suffix}`;
  }
  function hoursText(n) {
    const v = Number(n) || 0;
    return `${String(Math.round(v * 100) / 100).replace('.', ',')} h`;
  }
  function slotsText(a, b, a2, b2) { return `${hours12(a)} – ${hours12(b)}${a2 ? ` y ${hours12(a2)} – ${hours12(b2)}` : ''}`; }
  const mins = t => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  // Total del día: suma la primera y la segunda franja; 0 si algo falta o no cuadra.
  function totalHours(a, b, a2, b2) {
    const span = (x, y) => (mins(x) === null || mins(y) === null ? 0 : Math.max(0, mins(y) - mins(x)));
    const first = span(a, b), second = span(a2, b2);
    if (!first || ((a2 || b2) && !second)) return 0;
    return Math.round((first + second) / 60 * 100) / 100;
  }
  function stateClass(estado) {
    if (String(estado).indexOf('Aceptada') === 0) return 'info';
    return 'warn';
  }

  async function load(force) {
    if (_loading || (_loaded && !force)) return;
    if (typeof PROFESSIONAL_TOKEN === 'undefined' || !PROFESSIONAL_TOKEN) return;
    _loading = true;
    try {
      const d = await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        body: JSON.stringify({ action: 'professionalDailyHours', token: PROFESSIONAL_TOKEN })
      }).then(r => r.json());
      if (d && d.ok) { _items = Array.isArray(d.items) ? d.items : []; _loaded = true; }
    } catch (_) {
      // Sin conexión: el formulario sigue disponible.
    } finally {
      _loading = false;
      rerenderPortal();
    }
  }

  function rerenderPortal() {
    const box = document.getElementById('proDailyHoursBox');
    if (box) box.outerHTML = renderPortalForm();
  }

  function renderPortalForm() {
    const token = typeof PROFESSIONAL_TOKEN === 'undefined' ? '' : PROFESSIONAL_TOKEN;
    if (token !== _tokenFor) { _tokenFor = token; _items = []; _loaded = false; _draft = null; }
    if (!_loaded && !_loading) setTimeout(() => load(false), 0);
    const day = _draft?.fecha || todayStr();
    const current = _items.find(h => h.fecha === day);
    const recent = _items.slice(0, 7).map(h => {
      const accepted = String(h.estado).indexOf('Aceptada') === 0;
      const shown = accepted && h.entradaAceptada ? `${slotsText(h.entradaAceptada, h.salidaAceptada, h.entradaAceptada2, h.salidaAceptada2)} · ${hoursText(h.horasAceptadas)}` : `${slotsText(h.entrada, h.salida, h.entrada2, h.salida2)} · ${hoursText(h.horas)}`;
      return `<li><span>${escHtml(fmt(h.fecha))}</span><span>${escHtml(shown)}</span><span class="team-pill ${stateClass(h.estado)}">${escHtml(accepted ? h.estado : 'Por aprobar')}</span>${h.notaAdmin ? `<small>Administración: ${escHtml(h.notaAdmin)}</small>` : ''}</li>`;
    }).join('');
    const locked = current && String(current.estado).indexOf('Aceptada') === 0;
    const v = _draft?.typed ? _draft : (current && !locked ? current : {});
    const two = !!(v.entrada2 || v.salida2 || _draft?.two), total = totalHours(v.entrada, v.salida, v.entrada2, v.salida2);
    return `<section class="pro-hours-panel pro-daily-hours" id="proDailyHoursBox" aria-label="Registrar mis horas">
      <div class="pro-hours-heading">
        <div><strong>Registrar mis horas</strong><span>Escribe a qué hora llegaste y a qué hora te fuiste. Si trabajaste en dos partes del día, agrega la otra franja y el total se suma solo. Administración las revisa y las acepta.</span></div>
      </div>
      <div class="pdh-form">
        <label>Día<input type="date" id="pdhFecha" value="${escHtml(day)}" max="${escHtml(todayStr())}" onchange="PanelProfessionalHours.onDate()"></label>
        <label>Llegué<input type="time" id="pdhEntrada" oninput="PanelProfessionalHours.onTime()" value="${escHtml(v.entrada || '')}"></label>
        <label>Me fui<input type="time" id="pdhSalida" oninput="PanelProfessionalHours.onTime()" value="${escHtml(v.salida || '')}"></label>
        ${two ? `<label>Volví<input type="time" id="pdhEntrada2" oninput="PanelProfessionalHours.onTime()" value="${escHtml(v.entrada2 || '')}"></label>
        <label>Me fui<input type="time" id="pdhSalida2" oninput="PanelProfessionalHours.onTime()" value="${escHtml(v.salida2 || '')}"></label>
        <button type="button" class="btn btn-ghost btn-sm" onclick="PanelProfessionalHours.setTwo(false)">Quitar 2.ª franja</button>` : '<button type="button" class="btn btn-ghost btn-sm" onclick="PanelProfessionalHours.setTwo(true)">+ Otra franja</button>'}
        <strong id="pdhTotal" class="pdh-total">${total ? 'Total del día: ' + hoursText(total) : ''}</strong>
        <label class="pdh-obs">Observación (opcional)<input type="text" id="pdhObs" maxlength="300" placeholder="Ej.: me fui antes porque no hubo más pacientes" oninput="PanelProfessionalHours.onTime()" value="${escHtml(v.observacion || '')}"></label>
        <button type="button" class="btn btn-teal btn-sm" ${_sending ? 'disabled' : ''} onclick="PanelProfessionalHours.submit()">${_sending ? 'Enviando…' : current && !locked ? 'Actualizar mis horas' : 'Enviar mis horas'}</button>
      </div>
      ${locked ? `<p class="pro-hours-note">Las horas de ${day === todayStr() ? 'hoy' : 'ese día'} ya fueron aceptadas.</p>` : ''}
      ${recent ? `<ul class="pdh-list">${recent}</ul>` : ''}
    </section>`;
  }

  function typed() {
    const val = id => document.getElementById(id)?.value || '';
    return { typed: true, fecha: val('pdhFecha') || todayStr(), entrada: val('pdhEntrada'), salida: val('pdhSalida'), entrada2: val('pdhEntrada2'), salida2: val('pdhSalida2'), observacion: val('pdhObs'), two: !!document.getElementById('pdhEntrada2') };
  }
  function onTime() {
    _draft = typed();
    const t = totalHours(_draft.entrada, _draft.salida, _draft.entrada2, _draft.salida2), el = document.getElementById('pdhTotal');
    if (el) el.textContent = t ? 'Total del día: ' + hoursText(t) : '';
  }
  function setTwo(on) { _draft = { ...typed(), two: on }; if (!on) { _draft.entrada2 = ''; _draft.salida2 = ''; } rerenderPortal(); }
  // Al cambiar de día se muestra lo que ya se registró ese día.
  function onDate() { _draft = { fecha: document.getElementById('pdhFecha')?.value || todayStr() }; rerenderPortal(); }

  async function submit() {
    if (_sending) return;
    _draft = typed();
    const { fecha, entrada, salida, entrada2, salida2, observacion } = _draft;
    if (!entrada || !salida) { notify('Escribe la hora de llegada y la de salida', 'err'); return; }
    if (_draft.two && (!entrada2 || !salida2)) { notify('Completa la segunda franja o quítala', 'err'); return; }
    _sending = true; rerenderPortal();
    try {
      const d = await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        body: JSON.stringify({ action: 'professionalSubmitHours', token: PROFESSIONAL_TOKEN, fecha, entrada, salida, entrada2, salida2, observacion })
      }).then(r => r.json());
      if (!d || !d.ok) throw new Error((d && d.error) || 'No se pudieron enviar las horas');
      notify('Horas enviadas. Administración las revisará.');
      _sending = false;
      _draft = fecha === todayStr() ? null : { fecha };
      await load(true);
    } catch (e) {
      notify(e.message || 'No se pudieron enviar las horas', 'err');
    } finally {
      _sending = false;
      rerenderPortal();
    }
  }

  function injectStyles() {
    if (document.getElementById('professionalHoursStyles')) return;
    const style = document.createElement('style');
    style.id = 'professionalHoursStyles';
    style.textContent = `
      .pdh-form{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:10px}
      .pdh-form label{display:grid;gap:4px;font-size:.74rem;color:var(--muted);font-weight:700}
      .pdh-form input{background:var(--bg);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:8px 10px;font:500 .85rem var(--font-b)}
      .pdh-total{flex:none;align-self:center;font-size:.85rem;color:var(--primary-h)}
      .pdh-form .pdh-obs{flex:1;min-width:200px}
      .pdh-list{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:6px}
      .pdh-list li{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:.8rem;padding:8px 10px;border:1px solid var(--border);border-radius:9px}
      .pdh-list small{flex-basis:100%;color:var(--muted)}
    `;
    document.head.appendChild(style);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyles); else injectStyles();
  }

  global.PanelProfessionalHours = Object.freeze({ renderPortalForm, submit, onTime, onDate, setTwo, slotsText, totalHours, reload: () => load(true), hours12, hoursText });
})(window);
