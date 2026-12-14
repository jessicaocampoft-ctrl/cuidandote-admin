/* Cuidándote Fisioterapia — cargar paquetes que ya venían andando.
 *
 * Amplía el formulario de Paquetes con:
 *   - otros abonos ya recibidos, cada uno con su fecha;
 *   - las citas del paciente que ya están en el panel y son de ese paquete, para
 *     contar sus sesiones y no sumarlas aparte en Finanzas;
 *   - un resumen de lo que va a sumar en Finanzas antes de guardar.
 */
(function (global) {
  'use strict';

  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const num = v => Number(parsePrecio(String(v || '').trim())) || 0;
  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const phone = v => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-10) : ''; };
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.84rem;padding:8px 10px;outline:none';
  const perSession = () => $('pkModalidadPago')?.value === 'PAGO_POR_SESION';
  const START = () => global.PanelPackageIncome.START;
  let _touched = {};

  function patientCitas() {
    const name = plain($('pkPaciente').value), tel = phone($('pkTelefono').value);
    if (!name && !tel) return [];
    const used = new Set();
    _getPkAsignados().forEach(p => [...(p.consumoCitas || []), ...(p.reservasCitas || [])].forEach(x => used.add(String(x.id))));
    return citasReales().filter(c => c.id && normDate(c.fecha) && !used.has(String(c.id)) && c.estadoCita !== 'NO_ASISTIO' && !/no asisti/i.test(String(c.estado || '')) && !/cortes/i.test(String(c.estado || ''))
      && (plain(c.nombre) === name || (tel && phone(c.telefono) === tel)))
      .sort((a, b) => (normDate(a.fecha) + (a.hora || '')).localeCompare(normDate(b.fecha) + (b.hora || '')));
  }
  const suggested = c => normDate(c.fecha) >= ($('pkFechaCompra').value || today()) && !/valoraci/i.test(plain(c.servicio));
  const isDone = c => c.estadoCita === 'ATENDIDA' || /^(atendida|sesi.n atendida|cerrada)$/i.test(String(c.estado || '')) || normDate(c.fecha) < today();
  const chosen = () => patientCitas().filter(c => _touched[c.id] != null ? _touched[c.id] : suggested(c));

  function payments() {
    if (perSession()) return [];
    const first = num($('pkAbonoInicial').value), out = [];
    if (first > 0) out.push({ fecha: $('pkFechaCompra').value || today(), valor: first });
    document.querySelectorAll('#pkOtrosAbonos [data-abono]').forEach(r => { const v = num(r.querySelector('[data-v]').value); if (v > 0) out.push({ fecha: r.querySelector('[data-f]').value, valor: v }); });
    return out;
  }
  function addPayment() {
    const row = document.createElement('div');
    row.dataset.abono = '1'; row.style.cssText = 'display:flex;gap:6px;margin-bottom:6px';
    row.innerHTML = `<input type="date" data-f value="${today()}" max="${today()}" aria-label="Fecha del abono" style="${FS};flex:1;min-width:0"><input type="text" data-v inputmode="numeric" placeholder="Valor" aria-label="Valor del abono" style="${FS};flex:1;min-width:0"><button type="button" class="btn btn-ghost btn-sm" aria-label="Quitar abono">✕</button>`;
    row.querySelector('button').onclick = () => { row.remove(); refresh(); };
    $('pkOtrosAbonos').appendChild(row);
    row.querySelector('[data-v]').focus();
  }
  function toggleCita(id, on) { _touched[id] = on; summary(); }

  function refresh() {
    if (!$('pkCitasPanel')) return;
    $('pkOtrosWrap').style.display = perSession() ? 'none' : '';
    const list = patientCitas(), on = new Set(chosen().map(c => String(c.id)));
    $('pkCitasPanel').innerHTML = !list.length ? '<span style="color:var(--muted)">Este paciente no tiene citas sueltas en el panel.</span>'
      : list.map(c => `<label style="display:flex;gap:8px;align-items:center;padding:5px 0;margin:0;cursor:pointer;font-family:var(--font-b);font-size:.8rem;text-transform:none"><input type="checkbox" style="width:auto;flex:none;margin:0" data-cita="${h(c.id)}"${on.has(String(c.id)) ? ' checked' : ''}><span>${h(fmtDate(normDate(c.fecha)))} ${h(c.hora || '')} · ${h(c.servicio || 'Cita')} · ${money(num(c.precio))}</span></label>`).join('');
    $('pkCitasPanel').querySelectorAll('[data-cita]').forEach(i => { i.onchange = () => toggleCita(i.dataset.cita, i.checked); });
    summary();
  }
  function summary() {
    const el = $('pkResumenFin'); if (!el) return;
    const citas = chosen(), pays = payments(), from = START();
    const prev = parseInt($('pkSesionesIniciales').value || '0', 10) || 0, total = parseInt($('pkSesionesTotal').value || '0', 10) || 0;
    const done = prev + citas.filter(isDone).length, booked = citas.length - (done - prev);
    const now = pays.filter(p => p.fecha >= from).reduce((s, p) => s + p.valor, 0), before = pays.filter(p => p.fecha < from).reduce((s, p) => s + p.valor, 0);
    const debt = Math.max(0, num($('pkValorTotal').value) - now - before);
    const covered = citas.filter(c => normDate(c.fecha) >= from), value = covered.reduce((s, c) => s + num(c.precio), 0);
    const lines = [`Sesiones: ${done} hechas${booked ? ` y ${booked} agendada${booked === 1 ? "" : "s"}` : ''}${total ? ` de ${total}` : ''}.`];
    if (perSession()) lines.push('En Finanzas, cada cita suma por su valor.');
    else {
      lines.push(`Pagado ${money(now + before)} · debe ${money(debt)}.`, `En Finanzas, desde diciembre de 2026 suma ${money(now)} por abonos${value ? ` y deja de sumar ${money(value)} de ${covered.length === 1 ? 'esa cita' : 'esas citas'}` : ''}.`);
      if (before) lines.push(`Los ${money(before)} pagados antes de diciembre quedan anotados, pero no cambian los meses anteriores.`);
    }
    el.innerHTML = lines.map(h).join('<br>');
  }
  function reset() {
    _touched = {};
    if ($('pkOtrosAbonos')) $('pkOtrosAbonos').innerHTML = '';
    if ($('pkTelefono')) $('pkTelefono').value = '';
    if ($('pkPaciente')) $('pkPaciente').value = '';
    refresh();
  }
  function onPatient() {
    const name = plain($('pkPaciente').value), tel = $('pkTelefono');
    if (name && !tel.value) { const c = [...(allData.citas || [])].reverse().find(x => plain(x.nombre) === name && phone(x.telefono)); if (c) tel.value = c.telefono; }
    _touched = {}; refresh();
  }

  // Datos para guardar: {ok, abonos, consumoCitas, reservasCitas}
  function collect(total, previous) {
    const abonos = payments();
    if (abonos.some(a => !/^\d{4}-\d{2}-\d{2}$/.test(a.fecha) || a.fecha > today())) return { ok: false, error: 'Revisa la fecha de los abonos: no puede quedar vacía ni ser futura' };
    const citas = chosen();
    if (previous + citas.length > total) return { ok: false, error: `Son ${previous + citas.length} sesiones entre hechas y citas marcadas, y el paquete tiene ${total}` };
    const consumoCitas = [], reservasCitas = [];
    // Primero las hechas: "consumidas" cuenta desde la primera sesión.
    [...citas.filter(isDone), ...citas.filter(c => !isDone(c))].forEach((c, i) => (isDone(c) ? consumoCitas : reservasCitas).push({ id: String(c.id), sesion: previous + i + 1 }));
    let por = 'Administración'; try { por = currentAdminUser.nombre || currentAdminUser.name || por; } catch (_) {}
    return { ok: true, abonos: abonos.map(a => ({ ...a, medio: '', por })), consumoCitas, reservasCitas };
  }

  function init() {
    if (!$('modalPaquete') || !$('pkCitasPanel')) return;
    $('pkPaciente').addEventListener('change', onPatient);
    $('pkTelefono').addEventListener('change', refresh);
    $('pkFechaCompra').addEventListener('change', refresh);
    $('pkModalidadPago').addEventListener('change', refresh);
    $('modalPaquete').addEventListener('input', summary);
    $('modalPaquete').addEventListener('change', summary);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  global.PanelPackageLoad = Object.freeze({ reset, refresh, addPayment, collect });
})(window);
