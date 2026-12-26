/* Cuidándote Fisioterapia — planes que piden algo: cobrar saldo, renovar o revisar.
 *
 * Solo ordena lo que ya está en los paquetes. El formulario "Registrar abono" es el mismo
 * para todos los planes y guarda con PanelPackages.payInstallment: no hay otra función de abono.
 */
(function (global) {
  'use strict';

  const MEDIOS = ['Efectivo', 'Nequi', 'Bancolombia', 'Tarjeta', 'Transferencia'];
  let _form = '', _busy = false;       // _form: 'lista:<id>' o 'plan:<id>'
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const attr = v => encodeURIComponent(String(v == null ? '' : v)).replace(/'/g, '%27');
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const tel = p => { const d = String(p.telefono || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const P = () => global.PanelPackages, all = () => P()._getPkAsignados();
  const byId = id => all().find(p => String(p.id) === String(id));
  const $ = id => document.getElementById(id);
  const total = p => Number(p.valorTotal ?? parsePrecio(p.precio || 0)) || 0;
  const perSession = p => p.modalidadPago === 'PAGO_POR_SESION';
  const debt = p => perSession(p) ? 0 : Math.max(0, total(p) - Number(p.abonado || 0));
  const same = (a, b) => (tel(a) && tel(a) === tel(b)) || (plain(a.paciente) && plain(a.paciente) === plain(b.paciente));
  const left = p => P().getPackageSessionCounts(p).available;
  // Un plan sin fecha de vencimiento está activo mientras le queden sesiones.
  const isActive = p => (!p.vencimiento || p.vencimiento >= today()) && left(p) > 0;

  function groups() {
    const list = all(), cobrar = [], renovar = [], revisar = [];
    list.forEach(p => {
      const c = P().getPackageSessionCounts(p), saldo = debt(p), others = list.filter(x => x !== p && same(x, p));
      if (saldo > 0) {
        const cuota = (p.cuotas || []).find(q => q.estado !== 'PAGADA' && Number(q.cobrarAntesSesion) > 0);
        const next = c.used + 1, toca = cuota && next >= Number(cuota.cobrarAntesSesion);
        cobrar.push({ p, saldo, toca: !!toca || c.available === 0, why: c.available === 0 && !c.reserved ? 'Ya usó todas las sesiones' : cuota ? (toca ? 'Toca cobrar antes de la próxima sesión' : `Se cobra antes de la sesión ${cuota.cobrarAntesSesion}`) : `Ha usado ${c.used} de ${c.total}` });
      }
      if (!p.abierto && !p.cerrado && c.total > 0 && c.total - c.used <= 1 && p.renovacion !== 'NO' && !others.some(x => isActive(x) || String(x.fechaCompra || '') > String(p.fechaCompra || '')))
        renovar.push({ p, why: c.total - c.used <= 0 ? 'Terminó sus sesiones' : 'Le queda la última sesión' });
      const why = [];
      if (!p.vencimiento && c.available > 0 && !p.abierto) why.push('No tiene fecha de vencimiento');
      if (p.vencimiento && p.vencimiento < today() && c.available > 0) why.push(`Venció el ${fmtDate(p.vencimiento)} y le quedan ${c.available} sesiones`);
      if (!perSession(p) && !total(p)) why.push('No tiene valor');
      if (perSession(p) && !(Number(p.valorPorSesion) > 0)) why.push('No tiene valor por sesión');
      if (!perSession(p) && total(p) > 0 && Number(p.abonado || 0) > total(p)) why.push(`Tiene abonado ${money(p.abonado)} y el plan vale ${money(total(p))}`);
      if (c.used + c.reserved > c.total && !p.abierto) why.push(`Tiene ${c.used + c.reserved} sesiones usadas o agendadas de ${c.total}`);
      if (isActive(p) && others.some(isActive)) why.push('Tiene otro plan activo');
      if (/\b(debe|abon[oó]|saldo)\b/i.test(String(p.paciente || '') + ' ' + String(p.nombre || ''))) why.push('El nombre tiene una nota de dinero: anótala como abono o saldo');
      if (why.length) revisar.push({ p, why: why.join(' · '), fecha: c.available > 0 && !p.abierto && (!p.vencimiento || p.vencimiento < today()) });
    });
    cobrar.sort((a, b) => b.toca - a.toca || b.saldo - a.saldo);
    return { cobrar, renovar, revisar };
  }

  // ---------- abono ----------
  function abonoForm(p, where) {
    if (_form !== where + ':' + p.id) return '';
    const saldo = debt(p), free = perSession(p) || !total(p);
    return `<div class="pl-form"><label>¿Cuánto recibió?<input id="plValor" inputmode="numeric" value="${saldo ? Math.round(saldo) : ''}" placeholder="$0"></label>
      <label>¿Cómo pagó?<select id="plMedio"><option value="">Elige</option>${MEDIOS.map(m => `<option>${m}</option>`).join('')}</select></label>
      <label>¿Qué día?<input id="plFecha" type="date" value="${today()}" max="${today()}"></label>
      <button type="button" class="btn btn-teal btn-sm" ${_busy ? 'disabled' : ''} onclick="PanelPlanList.saveAbono('${attr(p.id)}')">${_busy ? 'Guardando…' : 'Guardar abono'}</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelPlanList.open('','')">Cancelar</button>
      <span class="pl-why">${free ? 'Queda como saldo a favor y paga las próximas citas del plan.' : `Debe ${money(saldo)}`}</span></div>`;
  }
  function open(where, raw) {
    const id = decodeURIComponent(raw || ''), p = id && byId(id);
    if (id && !p) { notify('No encontré el plan. Actualiza la página.', 'err'); return; }
    if (p && !perSession(p) && total(p) > 0 && !debt(p)) { notify('Este plan ya está pagado completo'); return; }
    _form = p ? where + ':' + id : ''; renderPaquetes(); $('plValor')?.focus();
  }
  async function saveAbono(raw) {
    const id = decodeURIComponent(raw), p = byId(id), valor = Math.round(Number(parsePrecio($('plValor').value)) || 0), medio = $('plMedio').value, fecha = $('plFecha').value;
    if (!p || _busy) return;
    if (!(valor > 0)) { notify('Escribe cuánto recibió', 'err'); return; }
    if (!medio) { notify('Elige cómo pagó', 'err'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > today()) { notify('Revisa la fecha', 'err'); return; }
    const free = perSession(p) || !total(p);
    if (!free && valor > debt(p)) { notify(`No puede pasar de lo que debe: ${money(debt(p))}`, 'err'); return; }
    // El saldo a favor no puede pagar otra vez una cita que ya tiene su pago: hay que ver los pagos primero.
    if (free) {
      _busy = true; const b = document.querySelector('.pl-form .btn-teal'); if (b) { b.disabled = true; b.textContent = 'Guardando…'; }
      const before = operationsData; let d = null;
      try { d = await global.PanelPayments.loadOperationsData({ force: true }); } catch (_) {}
      _busy = false;
      if (!d || !d.ok || d === before) { notify('No pude revisar los pagos. No guardé el abono; inténtalo otra vez.', 'err'); if (b) { b.disabled = false; b.textContent = 'Guardar abono'; } return; }
    }
    const igual = (byId(id)?.abonos || []).find(a => Number(a.valor) === valor && normDate(a.fecha) === fecha);
    if (igual && !confirm(`Este plan ya tiene un abono de ${money(valor)} de ese día${igual.pagoRecibido ? ', traído de Pagos recibidos' : ''}. ¿Es otro pago distinto?`)) return;
    const r = P().payInstallment(id, valor, medio, { fecha });
    if (!r.ok) { notify(r.error || 'No se pudo guardar el abono', 'err'); return; }
    _form = ''; renderPaquetes(); notify(free ? `Abono guardado: ${money(valor)} a favor` : r.saldo ? `Abono guardado. Debe ${money(r.saldo)}` : 'Abono guardado. El plan quedó pagado');
  }

  // ---------- renovar y revisar ----------
  function change(raw, fn) { const list = all(), p = list.find(x => String(x.id) === decodeURIComponent(raw)); if (!p) return; fn(p); P()._savePkAsignados(list); renderPaquetes(); }
  function noRenew(raw) { const p = byId(decodeURIComponent(raw)); if (p && confirm(`¿Quitar a ${p.paciente} de "Por renovar"? El plan y sus pagos no cambian.`)) change(raw, x => { x.renovacion = 'NO'; }); }
  function setExpiry(raw, value) { if (/^\d{4}-\d{2}-\d{2}$/.test(value)) { change(raw, p => { p.vencimiento = value; }); notify('Fecha guardada'); } }
  function renew(raw) {
    const p = byId(decodeURIComponent(raw)); if (!p) return;
    P().abrirModalPaquete();
    const put = (id, v) => { if ($(id)) $(id).value = v; };
    put('pkPaciente', p.paciente || ''); put('pkTelefono', p.telefono || ''); put('pkNombrePaquete', p.nombre || ''); put('pkSesionesTotal', p.sesiones || '');
    put('pkModalidadPago', p.modalidadPago || 'PAQUETE_COMPLETO'); global.actualizarModalidadPagoPaquete?.(); put('pkValorTotal', perSession(p) ? '' : total(p) || ''); put('pkValorPorSesion', p.valorPorSesion || '');
    global.actualizarPlanCuotasPaquete?.(); global.PanelPackageLoad?.refresh?.();
  }
  function wa(p, text) { return tel(p) ? `<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://wa.me/57${tel(p)}?text=${encodeURIComponent(`Hola ${String(p.paciente || '').trim().split(/\s+/)[0]}! ${text}`)}">WhatsApp</a>` : ''; }
  function see(raw) { const p = byId(decodeURIComponent(raw)); if (!p || !$('pkSearch')) return; $('pkSearch').value = p.paciente || ''; renderPaquetes(); $('pkLista').scrollIntoView({ block: 'start' }); }

  function html() {
    const g = groups(), id = p => attr(p.id);
    const row = (p, why, right, extra) => `<div class="pl-row"><div><b>${h(p.paciente || 'Sin nombre')}</b><span class="pl-why">${h(p.nombre || 'Plan')} · ${h(why)}</span></div><div class="pl-act">${right}</div>${extra || ''}</div>`;
    const sec = (t, l, empty) => `<details class="pl-sec" ${l.length ? 'open' : ''}><summary><b>${t}</b><span>${l.length}</span></summary>${l.join('') || `<p class="pl-why">${empty}</p>`}</details>`;
    const debe = g.cobrar.reduce((s, x) => s + x.saldo, 0);
    return `<div class="card pl"><div class="card-title">Planes por atender</div>
      ${sec(`Cobrar saldo${debe ? ' · ' + money(debe) : ''}`, g.cobrar.map(x => row(x.p, x.why, `<strong class="${x.toca ? 'pl-due' : ''}">Debe ${money(x.saldo)}</strong><button type="button" class="btn btn-teal btn-sm" onclick="PanelPlanList.open('lista','${id(x.p)}')">Registrar abono</button>${wa(x.p, `Te recordamos que tu ${x.p.nombre || 'plan'} tiene un saldo de ${money(x.saldo)}. Puedes pagarlo en tu próxima sesión o por transferencia. ¡Gracias! — Cuidándote Fisioterapia`)}`, abonoForm(x.p, 'lista'))), 'Nadie debe saldo de su plan.')}
      ${sec('Por renovar', g.renovar.map(x => row(x.p, x.why, `<button type="button" class="btn btn-teal btn-sm" onclick="PanelPlanList.renew('${id(x.p)}')">Renovar</button>${wa(x.p, `Ya casi terminas tu ${x.p.nombre || 'plan'}. ¿Te ayudo a renovarlo para seguir con tu proceso? — Cuidándote Fisioterapia`)}<button type="button" class="btn btn-ghost btn-sm" onclick="PanelPlanList.noRenew('${id(x.p)}')">No renueva</button>`)), 'Ningún plan está por terminar.')}
      ${sec('Revisar', g.revisar.map(x => row(x.p, x.why, `${x.fecha ? `<label class="pl-why">Vence <input type="date" min="${today()}" onchange="PanelPlanList.setExpiry('${id(x.p)}',this.value)" aria-label="Fecha de vencimiento de ${h(x.p.paciente)}"></label>` : ''}<button type="button" class="btn btn-ghost btn-sm" onclick="PanelPlanList.see('${id(x.p)}')">Ver plan</button>`)), 'Todos los planes tienen sus datos completos.')}</div>`;
  }
  function render() {
    const lista = $('pkLista'); if (!lista) return;
    if (!$('planListStyles')) { const s = document.createElement('style'); s.id = 'planListStyles'; s.textContent = `.pl{margin-bottom:20px}.pl-sec{border-top:1px solid var(--border);padding:4px 0}.pl-sec summary{display:flex;justify-content:space-between;cursor:pointer;padding:10px 0;font-size:.9rem}.pl-row{display:flex;flex-wrap:wrap;gap:8px 14px;justify-content:space-between;align-items:center;padding:10px 0;border-top:1px dashed var(--border);font-size:.86rem}.pl-row>div:first-child{flex:1 1 220px;min-width:0}.pl-row b,.pl-row .pl-why{display:block}.pl-why{color:var(--muted);font-size:.77rem}.pl-act{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center}.pl-due{color:#b45309}.pl-form{flex-basis:100%;display:flex;flex-wrap:wrap;gap:8px 10px;align-items:flex-end;margin-top:8px;padding:10px;background:var(--s2);border-radius:10px}.pl-form label{display:grid;gap:4px;font-size:.75rem;color:var(--muted)}.pl input,.pl-form input,.pl-form select{background:var(--s1);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:8px 10px;font:500 .82rem var(--font-b)}.pl-form .pl-why{flex-basis:100%}`; document.head.appendChild(s); }
    let host = $('planList');
    if (!host) { host = document.createElement('div'); host.id = 'planList'; const card = lista.closest('.card'); card.parentNode.insertBefore(host, card); }
    host.innerHTML = html();
  }

  global.PanelPlanList = Object.freeze({ render, groups, isActive, open, abonoForm, saveAbono, renew, noRenew, setExpiry, see });
})(typeof window !== 'undefined' ? window : globalThis);
