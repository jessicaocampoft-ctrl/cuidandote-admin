/* Cuidándote Fisioterapia — pago a quien refirió al paciente.
 *
 * Se anota en la cita (al agendar o en su detalle): quién refirió y cuánto se
 * le da, en valor fijo o en % del valor de la cita. Finanzas lo resta del
 * ingreso y el tablero de metas lo suma a esa persona, en lugar de la comisión
 * automática por paciente nuevo, para no pagar dos veces por el mismo paciente.
 * Cada cita usa su propia clave de AdminKV (referido_<cita>).
 */
(function (global) {
  'use strict';

  const PREFIX = 'referido_';
  const TEAM = ['Natalia', 'Michelle', 'Miguel'];
  const OTHER = '__otra';
  const NEW = '__nuevo';
  const DEFAULT_FEE = 15000;
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.84rem;padding:7px 9px;outline:none';
  let _editing = '';

  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const num = v => Math.max(0, Number(parsePrecio(v || 0)) || 0);
  const digits = v => String(v || '').replace(/\D/g, '').slice(-10);
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  function actor() { try { return String((currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || 'Administración'); } catch (_) { return 'Administración'; } }
  function citaById(id) { return (allData.citas || []).find(c => String(c.id) === String(id)) || null; }

  function get(citaId) { try { const r = JSON.parse(kvGet(PREFIX + citaId) || 'null'); return r && r.quien ? r : null; } catch (_) { return null; } }
  function put(citaId, r) {
    kvSet(PREFIX + citaId, JSON.stringify(r ? { ...r, por: actor(), at: new Date().toISOString() } : { quien: '' }));
    global.PanelStorage?._flushKV?.()?.catch?.(() => null);
  }
  function amountOf(c, r) { r = r || get(c.id); return !r ? 0 : r.tipo === 'plan' ? (global.PanelTrainers?.planFee?.(c.servicio) || 0) : r.tipo === 'pct' ? Math.round(num(c.precio) * r.valor / 100) : Math.round(r.valor); }
  // Nombre actual del entrenador registrado; si no lo es, el que se escribió.
  function nameOf(r) { const t = r.entrenadorId && global.PanelTrainers?.byId?.(r.entrenadorId); return t ? t.nombre : r.quien; }
  const noShow = c => c.estadoCita === 'NO_ASISTIO' || /no asisti/i.test(String(c.estado || ''));

  // Pagos por referido de las citas que cuentan en Finanzas, entre dos fechas (incluidas).
  function items(from, to) {
    const list = citasReales().filter(c => !noShow(c) && normDate(c.fecha)), within = f => f >= from && f <= to;
    // Plan de aliados: lo que falta para el total cuando el paciente compra un plan, en la fecha de la compra.
    const bonos = list.map(c => { const r = get(c.id), b = r?.tipo === 'plan' && global.PanelTrainers?.planBonus?.(c); return b && within(b.fecha) ? { cita: c, fecha: b.fecha, paquete: b.paquete, quien: nameOf(r), entrenadorId: r.entrenadorId || '', tipo: 'plan', valor: 0, monto: b.monto, pagada: b.pagada } : null; });
    return list.filter(c => within(normDate(c.fecha)))
      .map(c => { const r = get(c.id); return r ? { cita: c, fecha: normDate(c.fecha), quien: nameOf(r), entrenadorId: r.entrenadorId || '', tipo: r.tipo, valor: r.valor, monto: amountOf(c, r), pagada: c.estadoPago === 'PAGO_APROBADO' } : null; })
      .concat(bonos, global.PanelTrainers?.extras?.(from, to) || []).filter(x => x && x.monto > 0);
  }
  // Lo que se resta del ingreso: lo anotado más la comisión automática del equipo por paciente nuevo.
  function deductions(from, to) { return items(from, to).concat(global.PanelGoalsBoard?.autoReferrals?.(from, to) || []); }
  function total(from, to) { return deductions(from, to).reduce((s, x) => s + x.monto, 0); }
  function monthBounds(m, y, untilToday) {
    const p = `${y}-${String(m).padStart(2, '0')}`, end = `${p}-31`;
    return [`${p}-01`, untilToday && today() < end ? today() : end];
  }
  function monthTotal(m, y, untilToday) { return total(...monthBounds(m, y, untilToday)); }

  // ---------- campos (Nueva cita y detalle) ----------
  function optionsHtml(r) {
    const trainerId = r?.entrenadorId || '', trainers = global.PanelTrainers?.active?.() || [];
    const saved = trainerId && !trainers.some(t => t.id === trainerId) ? global.PanelTrainers?.byId?.(trainerId) : null;
    const trainerOpts = (saved ? [saved] : []).concat(trainers).map(t => `<option value="t:${h(t.id)}"${t.id === trainerId ? ' selected' : ''}>${h(global.PanelTrainers.label(t))}</option>`).join('');
    const other = r && !trainerId && !TEAM.includes(r.quien);
    return `<option value="">Nadie</option>${TEAM.map(t => `<option${r && !trainerId && r.quien === t ? ' selected' : ''}>${t}</option>`).join('')}${trainerOpts ? `<optgroup label="Entrenadores">${trainerOpts}</optgroup>` : ''}<option value="${NEW}">+ Registrar entrenador…</option><option value="${OTHER}"${other ? ' selected' : ''}>Otra persona…</option>`;
  }
  function fieldsHtml(p, r) {
    const other = r && !r.entrenadorId && !TEAM.includes(r.quien);
    return `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <select id="${p}RefQuien" onchange="PanelReferralPayments.onWho('${p}')" style="${FS}">${optionsHtml(r)}</select>
      <span id="${p}RefNuevo" style="display:none;gap:6px;flex-wrap:wrap"><input id="${p}RefNuevoNombre" maxlength="60" placeholder="Nombre y apellido" style="${FS};width:150px"><input id="${p}RefNuevoTel" inputmode="tel" maxlength="20" placeholder="Teléfono" style="${FS};width:120px"><button type="button" class="btn btn-teal btn-sm" onclick="PanelReferralPayments.registerTrainer('${p}')">Registrar</button></span>
      <input id="${p}RefOtra" maxlength="60" placeholder="Nombre" value="${other ? h(r.quien) : ''}" style="${FS};width:150px;display:${other ? '' : 'none'}">
      <span id="${p}RefMontoWrap" style="display:${r ? 'inline-flex' : 'none'};gap:6px"><select id="${p}RefTipo" onchange="PanelReferralPayments.onType('${p}')" style="${FS}"><option value="valor">$ fijo</option><option value="pct"${r && r.tipo === 'pct' ? ' selected' : ''}>% de la cita</option>${r?.entrenadorId ? planOption(r.tipo === 'plan') : ''}</select>
      <input id="${p}RefValor" inputmode="decimal" value="${r && r.tipo !== 'plan' ? h(r.valor) : DEFAULT_FEE}" style="${FS};width:95px;display:${r?.tipo === 'plan' ? 'none' : ''}"></span><small id="${p}RefAviso" style="flex-basis:100%;color:#b45309"></small></div>`;
  }
  const planOption = on => `<option value="plan"${on ? ' selected' : ''}>Plan de aliados</option>`;
  function serviceOf(p) { return p === 'det' ? citaById($('refBox')?.dataset.cita)?.servicio : $('ncService')?.value; }
  // Muestra cuánto da el plan para el servicio elegido y avisa si el paciente ya había venido.
  function onType(p) {
    const sel = $(p + 'RefQuien'), tipo = $(p + 'RefTipo')?.value; if (!sel) return;
    $(p + 'RefValor').style.display = tipo === 'plan' ? 'none' : '';
    const t = sel.value.startsWith('t:') ? global.PanelTrainers.byId(sel.value.slice(2)) : null, notes = [];
    if (t && tipo === 'plan') {
      const s = serviceOf(p), fee = global.PanelTrainers.planFee(s);
      notes.push(!s ? 'El valor sale solo al elegir el servicio.' : fee ? `Por este servicio se le dan ${money(fee)}.` : 'El plan de aliados no tiene valor para este servicio: se le dan $0.');
    }
    if (t && (tipo === 'plan' || t.cuando !== 'todas') && cameBefore(p)) notes.push(`A ${t.nombre} se le paga solo la primera cita y este paciente ya vino. Si no corresponde, elige "Nadie".`);
    $(p + 'RefAviso').textContent = notes.join(' ');
  }
  function onWho(p) {
    const v = $(p + 'RefQuien').value;
    $(p + 'RefOtra').style.display = v === OTHER ? '' : 'none';
    $(p + 'RefNuevo').style.display = v === NEW ? 'inline-flex' : 'none';
    $(p + 'RefMontoWrap').style.display = v && v !== NEW ? 'inline-flex' : 'none';
    const t = v.startsWith('t:') ? global.PanelTrainers.byId(v.slice(2)) : null;
    const tipo = $(p + 'RefTipo'), plan = tipo.querySelector('[value="plan"]');
    if (t && !plan) tipo.insertAdjacentHTML('beforeend', planOption(false));
    if (!t && plan) plan.remove();
    if (t) { tipo.value = t.tipo; if (t.tipo !== 'plan') $(p + 'RefValor').value = t.valor; }
    onType(p);
    $(p + 'RefQuien').dataset.manual = '1';
  }
  // ¿El paciente del formulario (o de la cita abierta) ya tenía una cita antes?
  function cameBefore(p) {
    const c = p === 'det' ? citaById($('refBox')?.dataset.cita) : { nombre: $('ncName')?.value, telefono: $('ncPhone')?.value, fecha: '' };
    if (!c) return false;
    const tel = digits(c.telefono), name = String(c.nombre || '').trim().toLowerCase(), f = p === 'det' ? normDate(c.fecha) : '9999-12-31';
    return citasReales().some(x => String(x.id) !== String(c.id) && normDate(x.fecha) < f && !noShow(x) && ((tel.length >= 7 && digits(x.telefono) === tel) || (name && String(x.nombre || '').trim().toLowerCase() === name)));
  }
  // Registro rápido desde la cita; queda con el plan de aliados y se ajusta en Pagos a entrenadores.
  function registerTrainer(p) {
    const r = global.PanelTrainers.save({ nombre: $(p + 'RefNuevoNombre').value, telefono: $(p + 'RefNuevoTel').value, tipo: 'plan' }, '');
    if (!r.ok && !r.existing) { notify(r.error, 'err'); return; }
    const t = r.trainer || r.existing;
    $(p + 'RefQuien').parentElement.outerHTML = fieldsHtml(p, { quien: t.nombre, entrenadorId: t.id, tipo: t.tipo, valor: t.valor });
    onWho(p);
    notify(r.ok ? `${t.nombre} quedó registrado` : `Ese teléfono ya es de ${t.nombre}: quedó elegido`);
  }
  // La lista puede haber cargado después de dibujar Nueva cita.
  function freshOptions(e) { if (e.target?.id === 'ncRefQuien' && !e.target.value) e.target.innerHTML = optionsHtml(null); }
  // {ok, value}: value es null cuando nadie refirió.
  function read(p) {
    const sel = $(p + 'RefQuien');
    if (!sel || !sel.value) return { ok: true, value: null };
    if (sel.value === NEW) return { ok: false, error: 'Toca "Registrar" para guardar al entrenador, o elige a otra persona' };
    const t = sel.value.startsWith('t:') ? global.PanelTrainers.byId(sel.value.slice(2)) : null;
    const quien = t ? t.nombre : sel.value === OTHER ? $(p + 'RefOtra').value.trim() : sel.value;
    const tipo = $(p + 'RefTipo').value, raw = $(p + 'RefValor').value;
    if (t && tipo === 'plan') return { ok: true, value: { quien, entrenadorId: t.id, tipo, valor: 0 } };
    const valor = tipo === 'pct' ? Number(String(raw).replace('%', '').replace(',', '.').trim()) : Math.round(num(raw));
    if (!quien) return { ok: false, error: 'Escribe quién refirió al paciente' };
    if (!(valor > 0)) return { ok: false, error: 'Escribe cuánto se le da a quien refirió' };
    if (tipo === 'pct' && valor > 100) return { ok: false, error: 'El porcentaje no puede pasar de 100' };
    return { ok: true, value: t ? { quien, entrenadorId: t.id, tipo, valor } : { quien, tipo, valor } };
  }
  function resetNew() { const b = $('ncReferidoBox'); if (b) b.innerHTML = fieldsHtml('nc', null); }

  // Origen "Referido de Natalia" + paciente nuevo: se propone Natalia con el valor habitual.
  function suggestFromOrigin() {
    const sel = $('ncRefQuien');
    if (!sel || sel.dataset.manual) return;
    const tel = digits($('ncPhone')?.value), name = String($('ncName')?.value || '').trim().toLowerCase();
    const known = (allData.citas || []).some(c => c.estado !== 'Cancelada' && ((tel.length >= 7 && digits(c.telefono) === tel) || (name && String(c.nombre || '').trim().toLowerCase() === name)));
    const auto = $('ncOrigen')?.value === 'Referido-Natalia' && !known;
    const t = global.PanelTrainers?.trainerOfPatient?.($('ncName')?.value, $('ncPhone')?.value);
    $('ncReferidoBox').innerHTML = fieldsHtml('nc', t ? { quien: t.nombre, entrenadorId: t.id, tipo: t.tipo, valor: t.valor } : auto ? { quien: 'Natalia', tipo: 'valor', valor: DEFAULT_FEE } : null);
    onType('nc');
  }

  // ---------- detalle de la cita ----------
  function detailHtml(c) {
    const r = get(c.id), id = h(c.id), bonus = r?.tipo === 'plan' ? global.PanelTrainers?.planBonus?.(c) : null;
    const inner = _editing === String(c.id)
      ? `<b style="font-size:.84rem">🤝 ¿Quién lo refirió y cuánto se le da?</b><div style="margin:8px 0">${fieldsHtml('det', r)}</div><button type="button" class="btn btn-teal btn-sm" onclick="PanelReferralPayments.saveDetail('${id}')">Guardar</button> <button type="button" class="btn btn-ghost btn-sm" onclick="PanelReferralPayments.edit('')">Cancelar</button>`
      : `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;font-size:.84rem"><span>${r ? `🤝 <b>Referido por ${h(nameOf(r))}</b> · se le da ${money(amountOf(c, r))}${r.tipo === 'pct' ? ` (${h(r.valor)}%)` : r.tipo === 'plan' ? ' (plan de aliados)' : ''}${bonus ? ` + ${money(bonus.monto)} porque compró un plan` : ''} · te queda ${money(Math.max(0, num(c.precio) - amountOf(c, r)))}` : '🤝 Sin pago por referido'}</span><button type="button" class="btn btn-ghost btn-sm" onclick="PanelReferralPayments.edit('${id}')">${r ? 'Cambiar' : 'Agregar'}</button></div>`;
    return `<div id="refBox" data-cita="${id}" style="margin-top:10px;padding:10px 12px;background:rgba(124,58,237,.05);border:1px solid rgba(124,58,237,.22);border-radius:8px">${inner}</div>`;
  }
  function refresh() { const b = $('refBox'), c = b && citaById(b.dataset.cita); if (c) b.outerHTML = detailHtml(c); }
  function edit(citaId) { _editing = citaId; refresh(); }
  function saveDetail(citaId) {
    const r = read('det');
    if (!r.ok) { notify(r.error, 'err'); return; }
    put(citaId, r.value);
    _editing = ''; refresh();
    notify(r.value ? 'Pago por referido guardado' : 'Esta cita queda sin pago por referido');
    try { initDashboard(); } catch (_) {}
    try { if ($('finResumenMes')?.getClientRects().length) renderFinanzas(); } catch (_) {}
    try { global.PanelGoalsBoard?.render?.(); } catch (_) {}
  }

  // ---------- resumen para Finanzas ----------
  function financeHtml(m, y) {
    const list = deductions(...monthBounds(m, y, true));
    if (!list.length) return '';
    const by = {};
    // Dos entrenadores con el mismo nombre no se mezclan.
    list.forEach(x => { const k = x.quien + '|' + x.entrenadorId; (by[k] = by[k] || []).push(x); });
    const who = k => { const t = by[k][0].entrenadorId && global.PanelTrainers?.byId?.(by[k][0].entrenadorId); return t ? global.PanelTrainers.label(t) : by[k][0].quien; };
    return `<details style="font-size:.82rem;padding:8px 10px;background:rgba(124,58,237,.05);border-radius:8px"><summary style="cursor:pointer;font-weight:700">🤝 A quién se le paga por referidos</summary>${Object.keys(by).sort().map(q => `<div style="margin-top:8px"><b>${h(who(q))}: ${money(by[q].reduce((s, x) => s + x.monto, 0))}</b>${by[q].map(x => `<div style="color:var(--muted)">${h(fmtDate(x.fecha))} · ${h(x.cita.nombre)}${x.paquete ? ' (compró plan)' : x.extra ? ' (monto agregado)' : x.auto ? ' (paciente nuevo del equipo)' : ''} · ${money(x.monto)}${x.tipo === 'pct' ? ` (${h(x.valor)}%)` : ''}${x.pagada ? '' : ' · <span style="color:#b45309">el paciente no ha pagado</span>'}</div>`).join('')}</div>`).join('')}<button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="PanelTrainers.open()">Pagos a entrenadores</button></details>`;
  }

  function init() { resetNew(); ['pointerover', 'focusin'].forEach(ev => document.addEventListener(ev, freshOptions)); ['change', 'click'].forEach(ev => document.addEventListener(ev, e => { if ($('ncRefQuien')?.value && e.target?.closest?.('#formCita') && !e.target.closest('#ncReferidoBox')) setTimeout(() => onType('nc'), 0); })); $('ncOrigen')?.addEventListener('change', suggestFromOrigin); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  global.PanelReferralPayments = Object.freeze({ get, put, amountOf, items, total, monthTotal, read, resetNew, onWho, onType, registerTrainer, suggestFromOrigin, detailHtml, edit, saveDetail, financeHtml });
})(window);
