/* Cuidándote Fisioterapia — pacientes para reactivar y citas sin profesional.
 *
 * Se calcula con las citas ya cargadas en el panel (sin consultas extra):
 *  - Pacientes para reactivar: 60 días o más desde su última cita atendida y
 *    sin ninguna cita futura. Si el paciente vuelve a agendar, sale solo.
 *  - "Contactado" guarda la fecha en AdminKV (reactivacion_contactos_v1). Un
 *    contacto anterior a la última visita no cuenta.
 *  - Citas pasadas del mes sin profesional responsable.
 */
(function (global) {
  'use strict';

  const KEY = 'reactivacion_contactos_v1';
  const DAYS = 60;
  const DONE = ['atendida', 'sesion atendida', 'cerrada', 'pagada'];
  const SKIP = ['cancelada', 'no asistio', 'reprogramada', 'registro'];
  let _showContacted = false;

  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const escHtml = v => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])));
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const day = v => String(v || '').slice(0, 10);
  const fmt = d => { try { return new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (_) { return d; } };
  const digits = v => String(v || '').replace(/\D/g, '');
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };

  function citas() { try { return (allData && allData.citas) || []; } catch (_) { return []; } }
  function contacts() { try { const raw = global.kvGet?.(KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; } }
  function saveContacts(v) { global.kvSet?.(KEY, JSON.stringify(v)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); }
  function patientKey(c) { const p = digits(c.telefono).slice(-10); return p.length >= 7 ? 'p:' + p : 'n:' + plain(c.nombre); }
  function isRegistro(c) { return plain(c.servicio).startsWith('registro'); }

  function list() {
    const now = todayStr();
    const map = {};
    citas().forEach(c => {
      if (!c || c._esEvento || isRegistro(c) || !c.nombre) return;
      const estado = plain(c.estado);
      const fecha = day(c.fecha);
      if (!fecha) return;
      const key = patientKey(c);
      const p = map[key] || (map[key] = { key, nombre: c.nombre, telefono: digits(c.telefono), last: null, future: false });
      if (!p.telefono && c.telefono) p.telefono = digits(c.telefono);
      if (fecha >= now && !SKIP.some(s => estado.includes(s))) p.future = true;
      if (fecha < now && DONE.some(s => estado === s)) {
        if (!p.last || fecha > p.last.fecha) p.last = { fecha, servicio: c.servicio || '' };
        p.nombre = c.nombre;
      }
    });
    const saved = contacts();
    const nowMs = new Date(now + 'T12:00:00').getTime();
    return Object.values(map).filter(p => p.last && !p.future).map(p => {
      const dias = Math.floor((nowMs - new Date(p.last.fecha + 'T12:00:00').getTime()) / 86400000);
      const contact = saved[p.key] && saved[p.key].fecha >= p.last.fecha ? saved[p.key] : null;
      return { ...p, dias, contact };
    }).filter(p => p.dias >= DAYS).sort((a, b) => (a.contact ? 1 : 0) - (b.contact ? 1 : 0) || a.dias - b.dias);
  }

  function message(p) {
    const first = String(p.nombre).trim().split(/\s+/)[0];
    const meses = Math.max(2, Math.round(p.dias / 30));
    const ask = global.PanelPatientRecovery?._recPreguntaDolencia?.(p.last.servicio) || '¿cómo sigues de salud?';
    return `Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 ${ask} Hace ${meses} meses de tu última sesión de ${p.last.servicio || 'fisioterapia'}. Esta semana tenemos espacios disponibles, ¿quieres que te apartemos uno?`;
  }

  function setContacted(key, checked) {
    const all = contacts();
    if (checked) {
      let who = '';
      try { who = (currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || ''; } catch (_) {}
      all[key] = { fecha: todayStr(), por: who };
    } else delete all[key];
    saveContacts(all);
    refresh();
    notify(checked ? 'Marcado como contactado' : 'Contacto desmarcado');
  }

  function toggleContacted() { _showContacted = !_showContacted; refresh(); }
  function refresh() { const box = document.getElementById('reactivationBox'); if (box) box.outerHTML = renderSection(box.open); }

  function row(p) {
    const phone = p.telefono.length === 10 ? '57' + p.telefono : p.telefono;
    const wa = phone.length >= 9
      ? `<a class="btn btn-sm rx-wa" href="https://wa.me/${phone}?text=${encodeURIComponent(message(p))}" target="_blank" rel="noopener">WhatsApp</a>`
      : '<span class="rx-muted">Sin teléfono</span>';
    return `<div class="rx-row${p.contact ? ' rx-done' : ''}">
      <div class="rx-main"><strong>${escHtml(p.nombre)}</strong>
        <span class="rx-muted">${escHtml(p.telefono || '—')} · última visita ${escHtml(fmt(p.last.fecha))} · ${escHtml(p.last.servicio || '—')}</span>
        <span class="rx-days">${p.dias} días sin venir</span></div>
      <div class="rx-actions">${wa}
        <label class="rx-check"><input type="checkbox" ${p.contact ? 'checked' : ''} onchange="PanelReactivation.setContacted('${escHtml(p.key)}', this.checked)"> Contactado${p.contact ? ` el ${escHtml(fmt(p.contact.fecha))}` : ''}</label></div>
    </div>`;
  }

  function renderSection(open) {
    const all = list();
    const pending = all.filter(p => !p.contact);
    const done = all.filter(p => p.contact);
    const shown = _showContacted ? all : pending;
    const body = shown.length ? shown.map(row).join('') : `<div class="daily-empty">${all.length ? 'Ya contactaste a todos los pacientes de la lista.' : 'No hay pacientes con 60 días o más sin venir.'}</div>`;
    return `<details class="daily-group" id="reactivationBox" ${open ? 'open' : ''}>
      <summary><span>Pacientes para reactivar</span><strong>${pending.length}</strong></summary>
      <div class="daily-group-body">
        <p class="rx-help">Pacientes con ${DAYS} días o más desde su última cita atendida y sin cita agendada. Salen solos cuando vuelven a agendar.</p>
        ${body}
        ${done.length ? `<button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="PanelReactivation.toggleContacted()">${_showContacted ? 'Ocultar contactados' : `Ver contactados (${done.length})`}</button>` : ''}
      </div>
    </details>`;
  }

  // Citas que ya pasaron y siguen sin profesional responsable.
  function unassigned(daysBack) {
    const now = todayStr();
    // Por defecto, desde el 1 del mes: son las que cuentan en la liquidación.
    let fromStr = now.slice(0, 8) + '01';
    if (daysBack) { const from = new Date(now + 'T12:00:00'); from.setDate(from.getDate() - daysBack); fromStr = from.toISOString().slice(0, 10); }
    return citas().filter(c => {
      const f = day(c.fecha);
      const estado = plain(c.estado);
      return c && !c._esEvento && !isRegistro(c) && f && f < now && f >= fromStr && !c.profesionalId && !SKIP.some(s => estado.includes(s));
    }).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  }

  function renderUnassignedSection() {
    const items = unassigned();
    if (!items.length) return '';
    const rows = items.slice(0, 40).map(c => `<div class="rx-row"><div class="rx-main"><strong>${escHtml(c.nombre)}</strong><span class="rx-muted">${escHtml(fmt(day(c.fecha)))} · ${escHtml(c.hora || '')} · ${escHtml(c.servicio || '')}</span></div><div class="rx-actions"><button type="button" class="btn btn-ghost btn-sm" onclick="editarCita('${escHtml(c.id)}')">Asignar profesional</button></div></div>`).join('');
    return `<details class="daily-group rx-alert">
      <summary><span>Citas pasadas sin profesional</span><strong>${items.length}</strong></summary>
      <div class="daily-group-body"><p class="rx-help">Citas de este mes que ya pasaron. Asígnalas para que cuenten en los reportes y en la liquidación del mes.</p>${rows}</div>
    </details>`;
  }

  // Citas de este mes que ya pasaron y no tienen el pago aprobado.
  const PENDING = ['appointment-balance', 'appointment-partial', 'package-session-due', 'under-review'];
  function unpaid() {
    const now = todayStr();
    const fromStr = now.slice(0, 8) + '01';
    const summary = global.PanelPackages?.getAppointmentFinancialSummary;
    return citas().filter(c => {
      const f = day(c.fecha);
      const estado = plain(c.estado);
      if (!c || c._esEvento || isRegistro(c) || !f || f >= now || f < fromStr) return false;
      if (SKIP.some(s => estado.includes(s)) || c.estadoCita === 'CANCELADA' || c.estadoCita === 'NO_ASISTIO') return false;
      if (['PAGO_APROBADO', 'NO_REQUIERE_PAGO'].includes(c.estadoPago) || c.pago) return false;
      if (typeof summary !== 'function') return true;
      // Se ignora el estado "atendida" solo para saber si falta plata.
      const s = summary({ ...c, estadoCita: '', estado: '' });
      c._rxPago = s;
      return PENDING.includes(s.kind);
    }).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  }

  function renderUnpaidSection() {
    const items = unpaid();
    if (!items.length) return '';
    const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
    const total = items.reduce((s, c) => s + Number((c._rxPago && (c._rxPago.appointmentBalance ?? c._rxPago.price)) || 0), 0);
    const rows = items.slice(0, 40).map(c => `<div class="rx-row"><div class="rx-main"><strong>${escHtml(c.nombre)}</strong><span class="rx-muted">${escHtml(fmt(day(c.fecha)))} · ${escHtml(c.hora || '')} · ${escHtml(c.servicio || '')}</span><span class="rx-days">${escHtml((c._rxPago && c._rxPago.label) || 'Pago pendiente')}</span></div><div class="rx-actions"><button type="button" class="btn btn-ghost btn-sm" onclick="abrirPagoCita('${escHtml(c.id)}')">Registrar pago</button></div></div>`).join('');
    return `<details class="daily-group rx-alert">
      <summary><span>Citas pasadas sin pago aprobado</span><strong>${items.length}</strong></summary>
      <div class="daily-group-body"><p class="rx-help">Citas de este mes que ya pasaron y no tienen el pago aprobado${total ? ` (en total ${money(total)})` : ''}. Regístralo o apruébalo para que cuadren las ventas y la liquidación.</p>${rows}</div>
    </details>`;
  }

  function injectStyles() {
    if (document.getElementById('reactivationStyles')) return;
    const s = document.createElement('style');
    s.id = 'reactivationStyles';
    s.textContent = `.rx-help{font-size:.78rem;color:var(--muted);margin:0 0 10px}
.rx-row{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--border)}
.rx-row.rx-done{opacity:.6}
.rx-main{display:grid;gap:2px;min-width:200px;flex:1}
.rx-muted{font-size:.76rem;color:var(--muted)}
.rx-days{font-size:.74rem;font-weight:700;color:#d97706}
.rx-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.rx-wa{background:#25D366;color:#fff;text-decoration:none;border:none}
.rx-check{display:inline-flex;gap:6px;align-items:center;font-size:.8rem;font-weight:600;cursor:pointer}
.rx-alert>summary span{color:#b45309}`;
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyles); else injectStyles();

  global.PanelReactivation = Object.freeze({ list, renderSection, renderUnassignedSection, unassigned, unpaid, renderUnpaidSection, setContacted, toggleContacted, message });
})(window);
