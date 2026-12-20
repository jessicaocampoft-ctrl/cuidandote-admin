/* Cuidándote Fisioterapia — entrenadores que refieren pacientes y lo que se les paga.
 *
 * entrenadores_v1: lista fija. Cada entrenador se identifica por su teléfono, para
 * no confundir a dos con el mismo nombre. La comisión de cada cita sigue guardada
 * en referido_<cita> (referral-payments.js), con entrenadorId.
 * Programa de Aliados (PDF de Jessica, 14 dic 2026): valor fijo según el servicio de
 * la primera cita, y un total por paciente si después compra un plan de 6+ sesiones.
 * Piernas vale igual que cuello y espalda (Jessica, 19 dic 2026).
 * Solo se paga por servicios pagados y realizados.
 * extras_ent_<id>: montos que Jessica suma a mano, con concepto, valor y fecha.
 * pagos_ent_<id>: pagos ya hechos, con las citas que cubre cada uno. Registrar un
 * pago no crea un egreso: Finanzas ya descuenta la comisión en la fecha de la cita.
 */
(function (global) {
  'use strict';

  const LIST_KEY = 'entrenadores_v1', PAY_PREFIX = 'pagos_ent_', EXTRA_PREFIX = 'extras_ent_', REF_PREFIX = 'referido_';
  const PLAN = { valoracion: 20000, completa: 20000, cuello: 15000, conPlan: 50000, sesiones: 6 };
  const TEAM = ['Natalia', 'Michelle', 'Miguel'];
  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const tel10 = v => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const day = c => normDate(c.fecha);
  const get = (k, f) => { try { return JSON.parse(kvGet(k) || 'null') || f; } catch (_) { return f; } };
  const put = (k, v) => { kvSet(k, JSON.stringify(v)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); };
  function actor() { try { return String(currentAdminUser.nombre || currentAdminUser.name || 'Administración'); } catch (_) { return 'Administración'; } }
  function canPay() { try { return /jessica|administracion/.test(plain(actor())) || /superadministradora/i.test(String(currentAdminUser.rol || '')); } catch (_) { return false; } }

  let _month = '', _editing = '', _paying = '', _adding = '', _checks = {};

  // ---------- plan de aliados ----------
  function planFee(servicio) {
    const s = plain(servicio);
    return /valoraci/.test(s) ? PLAN.valoracion : !/descarga/.test(s) ? 0 : /complet/.test(s) ? PLAN.completa : /cuello|pierna/.test(s) ? PLAN.cuello : 0;
  }
  // Cita de valoración cuyo paciente compró luego un plan de 6 o más sesiones.
  function planBonus(c) {
    if (!/valoraci/.test(plain(c.servicio))) return null;
    const k = patientKey(c), from = day(c);
    const p = (global._getPkAsignados?.() || []).filter(x => patientKey({ telefono: x.telefono, nombre: x.paciente }) === k && Number(x.sesiones) >= PLAN.sesiones && normDate(x.fechaCompra) >= from)
      .sort((a, b) => normDate(a.fechaCompra).localeCompare(normDate(b.fechaCompra)))[0];
    return p ? { fecha: normDate(p.fechaCompra), paquete: p, monto: PLAN.conPlan - PLAN.valoracion, pagada: Number(p.precio) > 0 && Number(p.abonado || 0) >= Number(p.precio) } : null;
  }

  // ---------- lista ----------
  function list() { const l = get(LIST_KEY, []); return Array.isArray(l) ? l : []; }
  function byId(id) { return list().find(t => t.id === id) || null; }
  function active() { return list().filter(t => t.activo !== false).sort((a, b) => a.nombre.localeCompare(b.nombre)); }
  function label(t) { return `${t.nombre}${t.gimnasio ? ' · ' + t.gimnasio : ''} · ${t.telefono.slice(-4)}`; }
  function rateText(t) { return t.tipo === 'plan' ? 'Plan de aliados' : `${t.tipo === 'pct' ? t.valor + '%' : money(t.valor)} ${t.cuando === 'todas' ? 'por cada cita' : 'por la primera cita'}`; }
  function save(data, id) {
    const nombre = String(data.nombre || '').replace(/\s+/g, ' ').trim(), telefono = tel10(data.telefono);
    const tipo = ['pct', 'valor'].includes(data.tipo) ? data.tipo : 'plan';
    const valor = tipo === 'plan' ? 0 : tipo === 'pct' ? Number(String(data.valor).replace('%', '').replace(',', '.')) : Number(parsePrecio(String(data.valor || ''))) || 0;
    if (nombre.length < 3) return { ok: false, error: 'Escribe el nombre del entrenador' };
    if (!telefono) return { ok: false, error: 'Escribe el teléfono completo, de 10 números' };
    if ((tipo !== 'plan' && !(valor > 0)) || (tipo === 'pct' && valor > 100)) return { ok: false, error: 'Revisa cuánto se le da' };
    const all = list(), same = all.find(t => t.telefono === telefono && t.id !== id);
    if (same) return { ok: false, error: `Ese teléfono ya es de ${same.nombre}`, existing: same };
    const prev = all.find(t => t.id === id);
    // El id no cambia aunque se corrija el teléfono: sus comisiones siguen unidas.
    const base = 'e' + telefono;
    const t = { ...(prev || { id: all.some(x => x.id === base) ? base + '_' + Date.now() : base, activo: true, creado: new Date().toISOString(), por: actor() }), nombre, telefono, gimnasio: String(data.gimnasio || '').trim(), tipo, valor, cuando: tipo !== 'plan' && data.cuando === 'todas' ? 'todas' : 'primera' };
    put(LIST_KEY, prev ? all.map(x => x.id === id ? t : x) : all.concat(t));
    return { ok: true, trainer: t };
  }

  // ---------- comisiones ----------
  // Clave de cobro: el entrenador; si se escribió a mano, el único con ese nombre; si no, el nombre.
  function keyOf(r) {
    if (r.entrenadorId) return r.entrenadorId;
    if (TEAM.includes(r.quien)) return '';
    const same = list().filter(t => plain(t.nombre) === plain(r.quien));
    return same.length === 1 ? same[0].id : 'n_' + plain(r.quien).replace(/[^a-z0-9]+/g, '_');
  }
  function payments(key) { const l = get(PAY_PREFIX + key, []); return Array.isArray(l) ? l : []; }
  function paidIds(key) { const s = new Set(); payments(key).filter(p => !p.anulado).forEach(p => Object.keys(p.citas || {}).forEach(id => s.add(id))); return s; }
  function patientPaid(c) {
    if (['PAGO_APROBADO', 'NO_REQUIERE_PAGO'].includes(c.estadoPago)) return true;
    const p = (global._getPkAsignados?.() || []).find(x => [...(x.consumoCitas || []), ...(x.reservasCitas || [])].some(i => String(i.id) === String(c.id)));
    return !!p && p.modalidadPago !== 'PAGO_POR_SESION' && Number(p.abonado || 0) > 0;
  }
  // ---------- montos extra ----------
  function extrasOf(id) { const l = get(EXTRA_PREFIX + id, []); return Array.isArray(l) ? l : []; }
  function extras(from, to) {
    return list().flatMap(t => extrasOf(t.id).filter(e => !e.anulado && e.fecha >= from && e.fecha <= to)
      .map(e => ({ extra: e.id, cita: { id: e.id, nombre: e.concepto, fecha: e.fecha }, fecha: e.fecha, quien: t.nombre, entrenadorId: t.id, tipo: 'valor', valor: e.monto, monto: e.monto, pagada: true })));
  }
  function startExtra(id) { if (!canPay()) return; _adding = id; _paying = ''; render(); if (id) $('trExConcepto')?.focus(); }
  function saveExtra(id) {
    if (!canPay() || !byId(id)) return;
    const concepto = $('trExConcepto').value.replace(/\s+/g, ' ').trim(), monto = Math.round(Number(parsePrecio($('trExValor').value)) || 0), fecha = $('trExFecha').value;
    if (!concepto) { notify('Escribe por qué es el monto', 'err'); return; }
    if (!(monto > 0)) { notify('Escribe el valor', 'err'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > today()) { notify('Revisa la fecha', 'err'); return; }
    put(EXTRA_PREFIX + id, extrasOf(id).concat({ id: 'x' + Date.now(), concepto, monto, fecha, por: actor(), at: new Date().toISOString() }));
    _adding = ''; if (!fecha.startsWith(month())) { _month = fecha.slice(0, 7); _checks = {}; }
    notify(`${money(monto)} agregado a ${byId(id).nombre}`); render();
  }
  function removeExtra(id, extraId) {
    if (!canPay() || paidIds(id).has(extraId) || !confirm('¿Quitar este monto?')) return;
    put(EXTRA_PREFIX + id, extrasOf(id).map(e => e.id === extraId ? { ...e, anulado: new Date().toISOString(), anuladoPor: actor() } : e)); render();
  }
  // Comisiones de citas que ya pasaron y montos extra, por clave de cobro.
  function commissions() {
    const out = {};
    (global.PanelReferralPayments?.items?.('2000-01-01', today()) || []).forEach(x => {
      const key = keyOf(x); if (!key) return;
      const hecha = x.extra ? true : x.paquete ? Number(x.paquete.consumidas || 0) > 0 : x.cita.estadoCita === 'ATENDIDA' || /atendid|realizad|completad/i.test(String(x.cita.estado || ''));
      (out[key] = out[key] || []).push({ id: String(x.cita.id) + (x.paquete ? '_plan' : ''), cita: x.cita, extra: x.extra, paquete: x.paquete, fecha: x.fecha, monto: x.monto, quien: x.quien, pagada: x.paquete || x.extra ? x.pagada : patientPaid(x.cita), hecha });
    });
    Object.values(out).forEach(l => l.sort((a, b) => a.fecha.localeCompare(b.fecha)));
    return out;
  }
  const patientKey = c => tel10(c.telefono) || plain(c.nombre);
  // Entrenador "por cada cita" del que ya viene este paciente.
  function trainerOfPatient(nombre, telefono) {
    const k = tel10(telefono) || plain(nombre); if (!k) return null;
    const refs = citasReales().filter(c => patientKey(c) === k).sort((a, b) => day(b).localeCompare(day(a)));
    for (const c of refs) {
      const r = global.PanelReferralPayments.get(c.id);
      if (r?.entrenadorId) { const t = byId(r.entrenadorId); return t && t.activo !== false && t.cuando === 'todas' ? t : null; }
    }
    return null;
  }
  function everyVisit(r) { return !!r?.entrenadorId && byId(r.entrenadorId)?.cuando === 'todas'; }
  // Citas de pacientes de entrenadores "por cada cita" en las que no se anotó nada.
  function missing(month) {
    const first = {}, all = citasReales();
    all.forEach(c => {
      const r = global.PanelReferralPayments.get(c.id); if (!everyVisit(r)) return;
      const k = patientKey(c); if (!first[k] || day(c) < first[k].fecha) first[k] = { fecha: day(c), id: r.entrenadorId };
    });
    const out = {};
    all.forEach(c => {
      const f = first[patientKey(c)], d = day(c);
      if (!f || d < f.fecha || d > today() || !d.startsWith(month) || kvGet(REF_PREFIX + c.id) || c.estadoCita === 'NO_ASISTIO' || /no asisti/i.test(String(c.estado || ''))) return;
      (out[f.id] = out[f.id] || []).push(c);
    });
    return out;
  }
  function addMissing(id) {
    const t = byId(id), l = missing(month())[id] || []; if (!t || !l.length) return;
    l.forEach(c => global.PanelReferralPayments.put(c.id, { quien: t.nombre, entrenadorId: t.id, tipo: t.tipo, valor: t.valor }));
    notify(`Comisión anotada en ${l.length} cita${l.length === 1 ? '' : 's'}`); render();
  }

  // ---------- pantalla ----------
  const month = () => _month || today().slice(0, 7);
  const monthName = m => new Date(m + '-15T12:00:00').toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  function setMonth(m) { _month = /^\d{4}-\d{2}$/.test(m) ? m : ''; _paying = ''; _adding = ''; _checks = {}; render(); }
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.86rem;padding:9px 10px;outline:none;box-sizing:border-box;max-width:100%';
  const FW = FS + ';width:100%';
  const PLAN_TEXT = `<p style="font-size:.78rem;color:var(--muted);margin:10px 0 0">Plan de aliados, por paciente nuevo: valoración ${money(PLAN.valoracion)} · descarga completa ${money(PLAN.completa)} · descarga cuello y espalda, o piernas ${money(PLAN.cuello)} · valoración + plan de ${PLAN.sesiones} sesiones o más ${money(PLAN.conPlan)} en total.</p>`;
  function onType() { const plan = $('trTipo').value === 'plan'; $('trValor').style.display = plan ? 'none' : ''; $('trCuandoBox').style.display = plan ? 'none' : ''; }
  function formHtml(t) {
    const f = (l, i) => `<label style="display:block;font-size:.78rem;color:var(--muted)">${l}<div style="margin-top:4px">${i}</div></label>`;
    return `<div class="card" style="margin-bottom:16px"><div class="card-title" style="margin-bottom:10px">${t ? 'Editar a ' + h(t.nombre) : 'Registrar entrenador'}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px">
        ${f('Nombre y apellido *', `<input id="trNombre" maxlength="60" value="${h(t?.nombre)}" style="${FW}">`)}
        ${f('Teléfono *', `<input id="trTel" inputmode="tel" maxlength="20" value="${h(t?.telefono)}" style="${FW}">`)}
        ${f('Gimnasio (opcional)', `<input id="trGym" maxlength="60" value="${h(t?.gimnasio)}" style="${FW}">`)}
        ${f('Se le da', `<span style="display:flex;gap:6px"><select id="trTipo" onchange="PanelTrainers.onType()" style="${FW}"><option value="plan">Plan de aliados</option><option value="valor"${t?.tipo === 'valor' ? ' selected' : ''}>$ fijo</option><option value="pct"${t?.tipo === 'pct' ? ' selected' : ''}>% de la cita</option></select><input id="trValor" inputmode="decimal" value="${h(t?.valor || 15000)}" style="${FW};display:${!t || t.tipo === 'plan' ? 'none' : ''}"></span>`)}
        <div id="trCuandoBox" style="display:${!t || t.tipo === 'plan' ? 'none' : ''}">${f('¿Por cuáles citas?', `<select id="trCuando" style="${FW}"><option value="primera">Solo la primera del paciente</option><option value="todas"${t?.cuando === 'todas' ? ' selected' : ''}>Todas las del paciente</option></select>`)}</div>
      </div>${PLAN_TEXT}<div style="display:flex;gap:8px;margin-top:12px"><button type="button" class="btn btn-teal btn-sm" onclick="PanelTrainers.saveForm()">Guardar</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.edit('')">Cancelar</button></div></div>`;
  }
  // Por defecto se marca lo pagado y realizado, como dice el plan de aliados.
  function selected(key, pending) { return pending.filter(x => _checks[key + '|' + x.id] != null ? _checks[key + '|' + x.id] : x.pagada && x.hecha); }
  function cardHtml(key, t, rows, miss) {
    const m = month(), paid = paidIds(key), mine = rows.filter(x => x.fecha.startsWith(m));
    const pending = mine.filter(x => !paid.has(x.id)), sel = selected(key, pending), total = sel.reduce((s, x) => s + x.monto, 0);
    const older = rows.filter(x => x.fecha.slice(0, 7) < m && !paid.has(x.id));
    const history = payments(key).filter(p => p.mes === m && !p.anulado);
    const name = t ? t.nombre : rows[0].quien, owed = pending.reduce((s, x) => s + x.monto, 0);
    const line = x => `<label style="display:flex;gap:8px;align-items:flex-start;padding:5px 0;font-size:.84rem">${canPay() ? `<input type="checkbox" style="width:auto;flex:none;margin-top:3px"${sel.includes(x) ? ' checked' : ''} onchange="PanelTrainers.check('${h(key)}','${h(x.id)}',this.checked)">` : ''}<span style="flex:1">${h(fmtDate(x.fecha))} · <b>${h(x.cita.nombre)}</b> · ${x.extra ? `monto agregado${canPay() ? ` <a href="#" onclick="event.preventDefault();PanelTrainers.removeExtra('${h(key)}','${h(x.id)}')" style="color:var(--muted)">Quitar</a>` : ''}` : x.paquete ? `compró plan de ${h(x.paquete.sesiones)} sesiones` : h(x.cita.servicio)}${x.pagada && x.hecha ? '' : `<br><span style="color:#b45309;font-size:.78rem">${[x.pagada ? '' : x.paquete ? 'Falta terminar de pagar el plan' : 'El paciente no ha pagado', x.hecha ? '' : x.paquete ? 'Aún no empieza el plan' : 'La cita no está marcada como atendida'].filter(Boolean).join(' · ')}</span>`}</span><b>${money(x.monto)}</b></label>`;
    return `<div class="card" style="margin-bottom:14px" data-trainer="${h(key)}">
      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><b>${h(name)}</b><div style="font-size:.8rem;color:var(--muted)">${t ? `${h(t.telefono)}${t.gimnasio ? ' · ' + h(t.gimnasio) : ''} · ${rateText(t)}${t.activo === false ? ' · inactivo' : ''}` : 'No está registrado: se escribió a mano en la cita'}</div></div>
        <div style="text-align:right"><div style="font-size:.76rem;color:var(--muted)">Le debes de ${h(monthName(m))}</div><b style="font-size:1.1rem;color:${owed ? '#b45309' : 'var(--ok)'}">${money(owed)}</b></div></div>
      ${pending.length ? `<div style="margin-top:8px">${pending.map(line).join('')}</div>` : ''}
      ${pending.length && canPay() ? (_paying === key
        ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px"><input type="date" id="trFecha" aria-label="Fecha del pago" value="${today()}" max="${today()}" style="${FS}"><select id="trMedio" aria-label="Medio de pago" style="${FS}"><option>Transferencia</option><option>Nequi</option><option>Efectivo</option></select><button type="button" class="btn btn-teal btn-sm" onclick="PanelTrainers.pay('${h(key)}')">Confirmar ${money(total)}</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.startPay('')">Cancelar</button></div>`
        : `<button type="button" class="btn btn-teal btn-sm" style="margin-top:8px"${total ? '' : ' disabled'} onclick="PanelTrainers.startPay('${h(key)}')">${total ? 'Ya le pagué ' + money(total) : 'Marca lo que le pagaste'}</button>`) : ''}
      ${_adding === key ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px"><input id="trExConcepto" aria-label="Concepto" maxlength="80" placeholder="¿Por qué? Ej.: paciente de noviembre" style="${FS};flex:1;min-width:190px"><input id="trExValor" aria-label="Valor" inputmode="numeric" placeholder="Valor" style="${FS};width:110px"><input type="date" id="trExFecha" aria-label="Fecha" value="${m === today().slice(0, 7) ? today() : m + '-' + String(new Date(+m.slice(0, 4), +m.slice(5), 0).getDate())}" max="${today()}" style="${FS}"><button type="button" class="btn btn-teal btn-sm" onclick="PanelTrainers.saveExtra('${h(key)}')">Agregar</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.startExtra('')">Cancelar</button></div>` : ''}
      ${history.map(p => { const n = Object.keys(p.citas).length; return `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-top:8px;font-size:.82rem;color:var(--ok)"><span>✓ Pagado ${money(p.total)} el ${h(fmtDate(p.fecha))} · ${h(p.medio)} · ${n} concepto${n === 1 ? '' : 's'}</span>${canPay() ? `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.undo('${h(key)}','${h(p.id)}')">Deshacer</button>` : ''}</div>`; }).join('')}
      ${miss?.length ? `<div style="margin-top:8px;font-size:.82rem;color:#b45309">${miss.length} cita${miss.length === 1 ? '' : 's'} de sus pacientes sin comisión anotada: ${miss.map(c => h(c.nombre) + ' (' + h(fmtDate(day(c))) + ')').join(', ')} <button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.addMissing('${h(key)}')">Anotar</button></div>` : ''}
      ${older.length ? `<div style="margin-top:8px;font-size:.82rem;color:#b45309">De meses anteriores le debes ${money(older.reduce((s, x) => s + x.monto, 0))} <button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.setMonth('${older[0].fecha.slice(0, 7)}')">Ver ${h(monthName(older[0].fecha.slice(0, 7)))}</button></div>` : ''}
      ${t && canPay() ? `<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.startExtra('${h(key)}')">+ Agregar monto</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.edit('${h(key)}')">Editar</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelTrainers.toggle('${h(key)}')">${t.activo === false ? 'Activar' : 'Desactivar'}</button></div>` : ''}</div>`;
  }
  function render() {
    const host = $('trainersPanel'); if (!host) return;
    const m = month(), com = commissions(), miss = missing(m), trainers = list().slice().sort((a, b) => a.nombre.localeCompare(b.nombre));
    const others = Object.keys(com).filter(k => !byId(k));
    let owed = 0, paidTotal = 0;
    [...trainers.map(t => t.id), ...others].forEach(k => {
      const p = paidIds(k);
      (com[k] || []).forEach(x => { if (x.fecha.startsWith(m) && !p.has(x.id)) owed += x.monto; });
      paidTotal += payments(k).filter(q => q.mes === m && !q.anulado).reduce((s, q) => s + q.total, 0);
    });
    host.innerHTML = `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px"><input type="month" value="${h(m)}" max="${today().slice(0, 7)}" onchange="PanelTrainers.setMonth(this.value)" aria-label="Mes" style="${FS}"><span style="font-size:.88rem">Por pagar <b style="color:#b45309">${money(owed)}</b> · Pagado <b style="color:var(--ok)">${money(paidTotal)}</b></span><button type="button" class="btn btn-teal btn-sm" style="margin-left:auto" onclick="PanelTrainers.edit('nuevo')">+ Registrar entrenador</button></div>
      ${_editing ? formHtml(_editing === 'nuevo' ? null : byId(_editing)) : ''}
      ${trainers.map(t => cardHtml(t.id, t, com[t.id] || [], miss[t.id])).join('')}${others.map(k => cardHtml(k, null, com[k])).join('')}
      ${!trainers.length && !others.length && !_editing ? '<div class="empty" style="padding:24px">Aún no hay entrenadores. Regístralos con su nombre y teléfono para elegirlos en cada cita.</div>' : ''}
      <p style="font-size:.78rem;color:var(--muted)">La comisión ya se resta en Finanzas en la fecha de la cita, y los montos agregados, en la fecha que les pongas. Al marcar el pago no la registres también como egreso.</p>`;
  }
  function edit(id) { if (id && id !== 'nuevo' && !canPay()) return; _editing = id; render(); if (id) $('trNombre')?.focus(); }
  function saveForm() {
    const r = save({ nombre: $('trNombre').value, telefono: $('trTel').value, gimnasio: $('trGym').value, tipo: $('trTipo').value, valor: $('trValor').value, cuando: $('trCuando').value }, _editing === 'nuevo' ? '' : _editing);
    if (!r.ok) { notify(r.error, 'err'); return; }
    _editing = ''; notify(`${r.trainer.nombre} quedó guardado`); render(); refreshBooking();
  }
  function toggle(id) { if (!canPay()) return; put(LIST_KEY, list().map(t => t.id === id ? { ...t, activo: t.activo === false } : t)); render(); refreshBooking(); }
  // Nueva cita muestra la lista al día, sin borrar lo que ya se eligió.
  function refreshBooking() { if (!$('ncRefQuien')?.value) global.PanelReferralPayments?.resetNew?.(); }
  function check(key, id, on) { _checks[key + '|' + id] = on; render(); }
  function startPay(key) { _paying = key; _adding = ''; render(); }
  function pay(key) {
    if (!canPay()) return;
    const paid = paidIds(key), pending = (commissions()[key] || []).filter(x => x.fecha.startsWith(month()) && !paid.has(x.id)), sel = selected(key, pending), fecha = $('trFecha').value;
    if (!sel.length) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > today()) { notify('Revisa la fecha del pago', 'err'); return; }
    const citas = {}; sel.forEach(x => { citas[x.id] = x.monto; });
    const total = sel.reduce((s, x) => s + x.monto, 0);
    put(PAY_PREFIX + key, payments(key).concat({ id: 'p' + Date.now(), mes: month(), fecha, medio: $('trMedio').value, citas, total, por: actor(), at: new Date().toISOString() }));
    _paying = ''; notify(`Pago de ${money(total)} guardado`); render();
  }
  function undo(key, id) {
    if (!canPay() || !confirm('¿Deshacer este pago? Esas comisiones vuelven a quedar por pagar.')) return;
    put(PAY_PREFIX + key, payments(key).map(p => p.id === id ? { ...p, anulado: new Date().toISOString(), anuladoPor: actor() } : p)); render();
  }
  function open() { global.showView?.('comisiones'); setTimeout(() => global.PanelCommissionsHub?.setTab?.('entrenadores'), 60); }

  global.PanelTrainers = Object.freeze({ extras, startExtra, saveExtra, removeExtra, PLAN, planFee, planBonus, onType, list, active, byId, label, rateText, save, keyOf, commissions, trainerOfPatient, everyVisit, missing, addMissing, render, setMonth, edit, saveForm, toggle, check, startPay, pay, undo, open });
})(window);
