/* Pago aprobado automático (Jessica, 15 dic 2026): toda cita que ya pasó queda con
   el pago aprobado al día siguiente, salvo que Michelle marque "No pagó".
   Solo aplica desde START para no tocar la historia de meses anteriores. */
(function (global) {
  'use strict';

  const START = '2026-12-15';
  const NO_PAGO = 'no_pago_';
  const RUN_KEY = 'auto_pago_ultimo_dia_v1';
  const KINDS = ['appointment-balance', 'package-session-due'];
  const SKIP = ['cancel', 'no asist', 'reprogram'];
  const MAX_PER_RUN = 40;
  let _running = false;

  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const day = v => (typeof normDate === 'function' ? normDate(v) : String(v || '').slice(0, 10));
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  function citas() { try { return (global.allData && global.allData.citas) || (typeof allData !== 'undefined' ? allData.citas : []) || []; } catch (_) { return []; } }
  function actor() { try { return String((currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || 'Administración'); } catch (_) { return 'Administración'; } }
  function canApprove() {
    let logged = false; try { logged = !!sessionStorage.getItem('adminToken'); } catch (_) {}
    return logged && (typeof global.isAuxAdmin === 'function' ? !global.isAuxAdmin() : true);
  }
  function kvG(k) { try { return typeof kvGet === 'function' ? kvGet(k) : null; } catch (_) { return null; } }

  function noPago(id) { try { return JSON.parse(kvG(NO_PAGO + id) || 'null'); } catch (_) { return null; } }

  // Citas que entran en la regla: desde START, no canceladas, sin pago aprobado y con saldo completo.
  function candidates(until) {
    const summary = global.PanelPackages && global.PanelPackages.getAppointmentFinancialSummary;
    return citas().filter(c => {
      const f = day(c.fecha);
      if (!c || c._esEvento || !f || f < START || f > until) return false;
      const est = plain(c.estado);
      if (SKIP.some(s => est.includes(s)) || c.estadoCita === 'CANCELADA' || c.estadoCita === 'NO_ASISTIO') return false;
      if (['PAGO_APROBADO', 'NO_REQUIERE_PAGO'].includes(c.estadoPago)) return false;
      if (typeof summary !== 'function') return false;
      // "pago" trae el texto del estado (p. ej. PENDIENTE_PAGO): no es un pago real.
      const s = summary({ ...c, estadoCita: '', estado: '', pago: '' });
      if (!KINDS.includes(s.kind)) return false;
      c._autoMonto = Number(s.appointmentBalance != null ? s.appointmentBalance : s.price) || 0;
      return c._autoMonto > 0;
    }).sort((a, b) => (day(a.fecha) + (a.hora || '')).localeCompare(day(b.fecha) + (b.hora || '')));
  }
  function yesterday() { const d = new Date(todayStr() + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); }
  function dueNow() { return candidates(yesterday()).filter(c => !noPago(c.id)); }
  function pendingToday() { return candidates(todayStr()).filter(c => day(c.fecha) === todayStr()); }
  function markedNoPago() { return candidates(todayStr()).filter(c => noPago(c.id)); }

  async function approve(c) {
    const amount = c._autoMonto;
    const payload = {
      citaId: c.id, cliente: c.nombre || '', servicioPlan: c.servicio || '',
      valorEsperado: String(amount), valorRecibido: String(amount),
      medioPago: 'Sin especificar (aprobado automático)', cuentaReceptora: '',
      fechaPago: day(c.fecha), comprobante: '', estadoPago: 'PAGO_APROBADO',
      observaciones: 'Aprobado automáticamente al día siguiente de la cita (nadie marcó "No pagó").',
      approveNow: true
    };
    const r = await global.PanelApi.fetchJsonWithTimeout(APPS_SCRIPT_URL, {
      method: 'POST', body: JSON.stringify({ action: 'savePaymentAndApprove', token: TOKEN, data: payload })
    }, 70000, true);
    if (!r || !r.ok) throw new Error((r && r.error) || 'El servidor no confirmó el pago');
    c.estadoPago = 'PAGO_APROBADO';
  }

  // Corre una vez al día, desde el panel de quien tenga permiso de pagos.
  async function run(force) {
    if (_running || !canApprove()) return 0;
    if (!force && kvG(RUN_KEY) === todayStr()) return 0;
    // Antes de aprobar se traen las marcas de "No pagó" que haya puesto otra persona.
    try { await global.PanelStorage?._flushKV?.(); await global.PanelStorage?.loadAdminKV?.(); } catch (_) {}
    // También se traen los pagos registrados, para no aprobar dos veces ni pasar por encima de un abono.
    try { await global.PanelPayments?.loadOperationsData?.({ force: true }); } catch (_) {}
    let pagos = []; try { pagos = (typeof operationsData !== 'undefined' && operationsData && operationsData.pagos) || []; } catch (_) {}
    if (!pagos.length) return 0;
    const list = dueNow().slice(0, MAX_PER_RUN);
    if (!list.length) { if (typeof kvSet === 'function') kvSet(RUN_KEY, todayStr()); return 0; }
    _running = true;
    let ok = 0;
    try {
      for (const c of list) {
        try { await approve(c); ok++; } catch (e) { console.warn('Pago automático no aplicado', c.id, e); }
      }
      if (ok === list.length && typeof kvSet === 'function') kvSet(RUN_KEY, todayStr());
      if (ok) {
        notify(`${ok} cita${ok === 1 ? '' : 's'} de ayer quedaron con pago aprobado`, 'ok');
        try { if (typeof reload === 'function') await reload(); } catch (_) {}
        try { await global.PanelPayments?.loadOperationsData?.({ force: true }); } catch (_) {}
        try { if (typeof renderDailyControl === 'function') renderDailyControl(); } catch (_) {}
      }
    } finally { _running = false; }
    return ok;
  }

  function setNoPago(id, on) {
    if (typeof kvSet !== 'function') return;
    if (on) kvSet(NO_PAGO + id, JSON.stringify({ at: new Date().toISOString(), por: actor() }));
    else if (typeof kvRemove === 'function') kvRemove(NO_PAGO + id);
    global.PanelStorage?._flushKV?.();
    refresh();
    notify(on ? 'Marcada: no pagó. No se aprobará sola.' : 'Listo: se aprobará sola mañana', 'ok');
  }

  function row(c, marked) {
    const id = h(c.id);
    return `<div class="rx-row"><div class="rx-main"><strong>${h(c.nombre)}</strong><span class="rx-muted">${h(day(c.fecha))} · ${h(c.hora || '')} · ${h(c.servicio || '')} · ${money(c._autoMonto)}</span></div>
      <div class="rx-actions">${marked
        ? `<span class="rx-muted" style="color:#b91c1c;font-weight:700">No pagó</span><button type="button" class="btn btn-ghost btn-sm" onclick="PanelAutoPayment.setNoPago('${id}',false)">Sí pagó</button>`
        : `<button type="button" class="btn btn-ghost btn-sm" style="color:#b91c1c" onclick="PanelAutoPayment.setNoPago('${id}',true)">❌ No pagó</button>`}</div></div>`;
  }

  function renderSection() {
    if (!canApprove()) return '';
    const hoy = pendingToday().filter(c => !noPago(c.id)), marked = markedNoPago();
    if (!hoy.length && !marked.length) return '';
    return `<details class="daily-group" id="autoPaymentBox" ${marked.length ? 'open' : ''}>
      <summary><span>💳 Se aprueban solas mañana</span><strong>${hoy.length}</strong></summary>
      <div class="daily-group-body"><p class="rx-help">Las citas de hoy quedan con el pago aprobado mañana. Si alguien no pagó, toca "No pagó".</p>
      ${hoy.map(c => row(c, false)).join('')}
      ${marked.length ? `<b style="font-size:.84rem;display:block;margin-top:12px">Marcadas como "no pagó" (${marked.length})</b>${marked.map(c => row(c, true)).join('')}` : ''}
      </div></details>`;
  }
  function refresh() {
    const b = document.getElementById('autoPaymentBox');
    if (b) { const html = renderSection(); if (html) b.outerHTML = html; else b.remove(); }
    else { try { if (typeof renderDailyControl === 'function') renderDailyControl(); } catch (_) {} }
  }

  // Botón para el detalle de la cita.
  function detailButton(c) {
    if (!c || !canApprove() || day(c.fecha) < START || ['PAGO_APROBADO', 'NO_REQUIERE_PAGO'].includes(c.estadoPago)) return '';
    const on = !!noPago(c.id);
    return `<button type="button" class="btn btn-ghost btn-sm" style="color:${on ? 'var(--muted)' : '#b91c1c'}" onclick="PanelAutoPayment.setNoPago('${h(c.id)}',${on ? 'false' : 'true'});closeModal('modalDetalle')">${on ? '↩️ Sí pagó' : '❌ No pagó'}</button>`;
  }

  function schedule() {
    // Espera a que carguen las citas y el KV antes de correr.
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (citas().length && global.PanelPackages && global.PanelApi && typeof kvGet === 'function') { clearInterval(t); setTimeout(() => run(false), 4000); }
      else if (tries > 60) clearInterval(t);
    }, 2000);
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule); else schedule(); }

  global.PanelAutoPayment = Object.freeze({ START, candidates, dueNow, pendingToday, run, setNoPago, renderSection, detailButton, refresh });
})(typeof window !== 'undefined' ? window : globalThis);
