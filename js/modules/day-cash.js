/* Cuidándote Fisioterapia — "¿Cómo pagó?" y caja del día, dentro del cierre de Hoy.
 *
 * Los pagos salen de la hoja Pagos (una sola fuente); los abonos de paquetes, bonos regalo y
 * entrenamientos salen de donde ya se guardan. Aquí no se suma nada a Finanzas: el ingreso
 * se sigue calculando igual. Lo recibido en "Pagos recibidos" tampoco se vuelve a anotar.
 */
(function (global) {
  'use strict';

  const MEDIOS = ['Efectivo', 'Nequi', 'Bancolombia', 'Tarjeta'], DEBE = 'Quedó debiendo', PLAN = 'Plan', OBS = 'Cierre del día:';
  const _pick = {};      // citaId -> {partes:[{medio, valor}], dos}
  const _saving = new Set();
  let _caja = null, _cajaFor = '', _cajaBusy = false, _cajaError = '', _draft = null, _cajaOpen = false, _viejo = false;

  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const attr = v => encodeURIComponent(String(v == null ? '' : v)).replace(/'/g, '%27');
  const money = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(Number(v) || 0)).toLocaleString('es-CO');
  const num = v => Math.round(Number(parsePrecio(v == null ? 0 : v)) || 0);
  const digits = v => Number(String(v == null ? '' : v).replace(/[^\d]/g, '')) || 0;
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const rerender = () => global.PanelDailyControl?.renderDailyControl?.();
  const pagos = () => { try { return (operationsData && operationsData.pagos) || []; } catch (_) { return []; } };
  // La hoja puede devolver la fecha como texto (2026-12-26) o como fecha completa.
  const dayOf = v => { const s = String(v || ''); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10); const d = new Date(s); return s && !isNaN(d) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d) : ''; };
  const citaById = id => (allData.citas || []).find(c => String(c.id) === String(id));
  const packages = () => { try { return global._getPkAsignados?.() || []; } catch (_) { return []; } };
  const post = (action, data) => global.PanelApi.fetchJsonWithTimeout(APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action, token: TOKEN, data }) }, 70000, true);

  // ---------- cómo pagó cada cita ----------
  // {tipo:'no'|'plan'|'revision'|'pago', total, otros, faltaba, partes, sola}
  function estado(c) {
    const s = global.PanelPackages.getAppointmentFinancialSummary({ ...c, estado: '', estadoCita: '', pago: '' });
    if (s.giftVoucher || c.estadoPago === 'NO_REQUIERE_PAGO') return { tipo: 'no', texto: s.giftVoucher ? 'La cubre un bono regalo' : 'No requiere pago' };
    if (s.kind === 'package-covered' || s.kind === 'package-balance') return { tipo: 'plan', texto: 'Plan' };
    // Lo que pagó un abono del plan no se vuelve a cobrar en la cita.
    const cubre = Number(global.PanelPackageIncome?.abonoCovers?.(c) || 0);
    if (cubre && cubre >= num(s.price)) return { tipo: 'plan', texto: 'Pagada con abono' };
    const total = num(s.price) - cubre; if (!(total > 0)) return { tipo: 'no', texto: 'Sin valor para cobrar' };
    const rows = pagos().filter(p => String(p.CitaID || '') === String(c.id) && !/rechaz/i.test(p.EstadoPago || ''));
    const mine = p => String(p.Observaciones || '').startsWith(OBS), auto = p => /^Sin especificar/.test(p.MedioPago || '');
    const otherRows = rows.filter(p => !mine(p) && !auto(p));
    if (otherRows.some(p => !['PAGO_APROBADO', 'Aprobado'].includes(p.EstadoPago))) return { tipo: 'revision', texto: 'Comprobante en revisión: apruébalo en Pagos' };
    const otros = otherRows.map(p => ({ medio: p.MedioPago || 'Pago', valor: digits(p.ValorRecibido) })), suma = otros.reduce((t, p) => t + p.valor, 0);
    const partes = rows.filter(mine).map(p => ({ medio: p.MedioPago, valor: digits(p.ValorRecibido) }));
    const falta = Math.max(0, total - suma), pagado = partes.reduce((t, p) => t + p.valor, 0);
    let mark = null; try { mark = kvGet('no_pago_' + c.id); } catch (_) {}
    if (mark && pagado < falta && c.estadoPago !== 'PAGO_APROBADO') partes.push({ medio: DEBE, valor: falta - pagado });
    const debe = partes.filter(p => p.medio === DEBE).reduce((t, p) => t + p.valor, 0);
    return { tipo: 'pago', debe, total, otros, falta, partes, sola: !partes.length && falta > 0 && c.estadoPago === 'PAGO_APROBADO' };
  }

  function payLine(c) {
    if (_viejo) return '';
    const e = estado(c), id = attr(c.id);
    if (e.tipo !== 'pago') return `<span class="dc-pay"><b>¿Cómo pagó?</b> <span class="dc-done">${h(e.texto)}</span></span>`;
    const before = e.otros.length ? `<span class="dc-done">Ya anotado: ${e.otros.map(p => `${h(p.medio)} ${money(p.valor)}`).join(' + ')}</span>` : '';
    if (!e.falta) return `<span class="dc-pay"><b>¿Cómo pagó?</b> ${before}</span>`;
    const pick = _pick[c.id], cur = pick ? pick.partes : e.partes, busy = _saving.has(String(c.id)), two = pick ? pick.dos : cur.length === 2;
    const canPlan = !e.otros.length && !e.partes.some(p => p.medio !== DEBE);
    if (!pick && e.debe) {
      const paid = e.partes.filter(p => p.medio !== DEBE), b = (t, fn, cls) => `<button type="button" class="${cls}" ${busy ? 'disabled' : ''} onclick="${fn}">${t}</button>`;
      return `<span class="dc-pay"><b class="dc-debt">Quedó debiendo ${money(e.debe)}</b> ${before}${paid.length ? `<span class="dc-done">Pagó ${paid.map(p => `${h(p.medio)} ${money(p.valor)}`).join(' + ')}</span>` : ''}<span class="dc-pills" role="group" aria-label="Pago del saldo de ${h(c.nombre)}"><span>¿Ya lo pagó?</span>${MEDIOS.map(m => b(m, `PanelDayCash.paySaldo('${id}','${m}')`, 'dc-pill')).join('')}${b('Corregir', `PanelDayCash.fix('${id}')`, 'dc-two')}</span>${busy ? '<span class="dc-hint">Guardando…</span>' : ''}</span>`;
    }
    const planes = !canPlan ? [] : global.PanelPackages.getActivePackagesForPatient(c).filter(p => p.modalidadPago !== 'PAGO_POR_SESION');
    const pill = m => { const on = cur.some(p => p.medio === m); return `<button type="button" class="dc-pill${on ? ' on' : ''}${m === DEBE ? ' debe' : ''}" aria-pressed="${on}" ${busy ? 'disabled' : ''} onclick="PanelDayCash.pick('${id}','${m}')">${m}</button>`; };
    const split = pick && two && cur.length === 2 ? `<span class="dc-split">${cur.map((p, i) => `<label>${h(p.medio)} <input inputmode="numeric" data-dc-part="${i}" value="${p.valor || ''}" placeholder="$0" oninput="PanelDayCash.setPart('${id}',${i},this)" aria-label="Valor en ${h(p.medio)}"></label>`).join('')}<button type="button" class="btn btn-teal btn-sm" ${busy ? 'disabled' : ''} onclick="PanelDayCash.saveSplit('${id}')">Guardar</button></span>` : '';
    const corto = !pick && e.partes.length ? e.falta - e.partes.reduce((t, p) => t + p.valor, 0) : 0;
    const text = busy ? 'Guardando…' : pick && two && cur.length < 2 ? 'Elige los dos medios' : !pick && e.partes.length ? '✓ ' + e.partes.map(p => `${p.medio} ${money(p.valor)}`).join(' + ') + (corto > 0 ? ` · falta anotar ${money(corto)}` : '') : e.sola ? 'Se aprobó sola: falta el medio' : '';
    return `<span class="dc-pay"><b>¿Cómo pagó ${money(e.falta)}?</b> ${before}<span class="dc-pills" role="group" aria-label="Cómo pagó ${h(c.nombre)}">${MEDIOS.map(pill).join('')}${planes.length ? pill(PLAN) : ''}${pill(DEBE)}<button type="button" class="dc-two" ${busy ? 'disabled' : ''} onclick="PanelDayCash.toggleTwo('${id}')">${two ? 'Un solo medio' : 'Dos medios'}</button></span>${split}${text ? `<span class="${!pick && e.partes.length ? 'dc-done' : 'dc-hint'}">${h(text)}</span>` : ''}</span>`;
  }
  // El saldo entra a la caja del día en que se paga, no a la del día de la cita.
  function paySaldo(raw, medio) {
    const c = citaById(decodeURIComponent(raw)); if (!c || _saving.has(String(c.id))) return; const e = estado(c);
    if (e.debe) return save(c, [{ medio, valor: e.debe }], e, true);
  }
  function fix(raw) { _pick[decodeURIComponent(raw)] = { dos: false, partes: [] }; rerender(); }
  function toggleTwo(raw) {
    const id = decodeURIComponent(raw), c = citaById(id); if (!c) return;
    const e = estado(c), two = _pick[id] ? _pick[id].dos : e.partes.length === 2;
    if (two) _pick[id] = { dos: false, partes: [] }; else _pick[id] = { dos: true, partes: e.partes.slice(0, 1).map(p => ({ medio: p.medio, valor: 0 })) };
    rerender();
  }
  function pick(raw, medio) {
    const id = decodeURIComponent(raw), c = citaById(id); if (!c || _saving.has(id)) return;
    const e = estado(c), cur = _pick[id];
    if (medio === PLAN) return usePlan(c);
    if (!(cur ? cur.dos : e.partes.length === 2)) return save(c, [{ medio, valor: e.falta }], e);
    // Repartido: se eligen dos y se escribe cuánto fue en cada uno.
    const st = cur || (_pick[id] = { dos: true, partes: e.partes.slice(0, 2).map(p => ({ ...p })) }), at = st.partes.findIndex(p => p.medio === medio);
    if (at >= 0) st.partes.splice(at, 1); else if (st.partes.length < 2) st.partes.push({ medio, valor: 0 }); else { notify('Ya elegiste dos. Quita uno para cambiarlo.', 'warn'); return; }
    st.partes.sort((a, b) => (a.medio === DEBE) - (b.medio === DEBE));
    rerender();
  }
  function setPart(raw, i, input) {
    const id = decodeURIComponent(raw), st = _pick[id], c = citaById(id); if (!st || !c || !st.partes[i]) return;
    const e = estado(c); st.partes[i].valor = num(input.value);
    const other = st.partes[1 - i]; if (!other) return;
    other.valor = Math.max(0, e.falta - st.partes[i].valor);
    const box = input.closest('.dc-split')?.querySelector(`[data-dc-part="${1 - i}"]`); if (box) box.value = other.valor || '';
  }
  function saveSplit(raw) {
    const c = citaById(decodeURIComponent(raw)); if (!c) return; const e = estado(c), st = _pick[c.id];
    if (!st || st.partes.length !== 2 || st.partes.some(p => !(p.valor > 0)) || st.partes[0].valor + st.partes[1].valor !== e.falta) { notify(`Los dos valores deben sumar ${money(e.falta)}`, 'err'); return; }
    return save(c, st.partes, e);
  }
  async function save(c, partes, e, saldo) {
    const id = String(c.id); _saving.add(id); rerender();
    try {
      const r = await post('cierrePago', { citaId: id, partes, saldo: !!saldo, valorEsperado: e.total, fecha: global.PanelProfessionalClose.date() });
      if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo guardar cómo pagó');
      Object.assign(c, r.cita); if ('pago' in c) c.pago = r.cita.estadoPago;
      operationsData.pagos = [...r.pagos, ...pagos().filter(p => String(p.CitaID || '') !== id)];
      global.PanelPayments?.keepOperationsData?.(); // si no, otra pantalla recupera la lista de antes
      if (r.noPago) kvSet('no_pago_' + id, JSON.stringify({ at: new Date().toISOString(), por: 'Cierre del día' })); else if (kvGet('no_pago_' + id)) kvRemove('no_pago_' + id);
      delete _pick[id];
      notify(r.noPago ? 'Anotado: quedó debiendo. No se aprobará sola.' : 'Pago anotado');
    } catch (err) { notify(err.message || 'No se pudo guardar cómo pagó', 'err'); } finally { _saving.delete(id); rerender(); }
  }
  function usePlan(c) {
    const l = global.PanelPackages.getActivePackagesForPatient(c).filter(p => p.modalidadPago !== 'PAGO_POR_SESION');
    if (l.length !== 1) { notify(l.length ? 'Tiene más de un plan. Vincula la cita desde la agenda.' : 'No tiene un plan con sesiones disponibles', 'warn'); return; }
    const e = estado(c); if (e.otros.length || e.partes.some(p => p.medio !== DEBE)) { notify('Ya tiene un pago anotado. Corrígelo antes de pasarla al plan.', 'warn'); return; }
    if (!confirm(`¿Contar esta cita en "${l[0].nombre}" de ${l[0].paciente}? Usará una sesión del plan.`)) return;
    const attended = /^(atendida|sesi.n atendida|cerrada)$/i.test(String(c.estado || '')), P = global.PanelPackages, cita = { ...c, packageId: l[0].id };
    const r = attended ? P.consumeSessionForAppointment(cita) : P.reserveSessionForAppointment(cita);
    if (!r.ok) { notify('Ese plan no tiene sesiones disponibles', 'err'); return; }
    if (e.debe) kvRemove('no_pago_' + c.id);
    c.packageId = l[0].id; delete _pick[c.id]; notify(`Cita contada en el plan: sesión ${r.sesion}`); rerender();
  }

  // ---------- caja ----------
  // Todo el efectivo de un día, cada peso desde un solo lugar.
  function cash(date) {
    const isCash = m => /^efectivo$/i.test(String(m || '').trim()), out = [];
    pagos().forEach(p => { if (isCash(p.MedioPago) && ['PAGO_APROBADO', 'Aprobado'].includes(p.EstadoPago) && dayOf(p.FechaPago) === date) out.push({ quien: p.Cliente, de: p.ServicioPlan || 'Cita', valor: digits(p.ValorRecibido) }); });
    packages().forEach(p => (p.abonos || []).forEach(a => { if (isCash(a.medio) && normDate(a.fecha) === date) out.push({ quien: p.paciente, de: 'Abono a ' + (p.nombre || 'paquete'), valor: Number(a.valor) || 0 }); }));
    packages().forEach(p => { const rest = Math.round(Number(p.abonado || 0) - (p.abonos || []).reduce((s, a) => s + (Number(a.valor) || 0), 0)); if (rest > 0 && isCash(p.medioPrimerPago) && normDate(p.fechaCompra) === date) out.push({ quien: p.paciente, de: 'Primer pago de ' + (p.nombre || 'paquete'), valor: rest }); });
    (global.PanelGiftVouchers?.all?.() || []).forEach(b => { if (isCash(b.medioPago) && b.fechaCompra === date && b.estado !== 'ANULADO' && !b.anulado) out.push({ quien: b.comprador, de: 'Bono regalo', valor: Number(b.valor) || 0 }); });
    (global.PanelFunctionalTraining?.payments?.() || []).forEach(p => { if (isCash(p.method) && p.date === date) out.push({ quien: p.nombre || 'Entrenamiento', de: 'Entrenamiento', valor: Number(p.amount) || 0 }); });
    return out;
  }
  // Abonos de paquetes que no dicen el medio (el primer pago de un paquete se guarda sin él).
  function sinMedio(date) {
    const out = [];
    packages().filter(p => p.modalidadPago !== 'PAGO_POR_SESION').forEach(p => {
      const ab = p.abonos || [], rest = Math.round(Number(p.abonado || 0) - ab.reduce((s, a) => s + (Number(a.valor) || 0), 0));
      ab.forEach((a, i) => { if (!String(a.medio || '').trim() && normDate(a.fecha) === date) out.push({ id: p.id, i, quien: p.paciente, valor: Number(a.valor) || 0 }); });
      if (rest > 0 && !p.medioPrimerPago && normDate(p.fechaCompra) === date) out.push({ id: p.id, i: -1, quien: p.paciente, valor: rest });
    });
    return out;
  }
  function setMedio(raw, i, medio) {
    if (!global.PanelPackages.setPaymentMethod(decodeURIComponent(raw), i, medio)) { notify('No encontré ese abono. Actualiza el panel.', 'err'); return; }
    notify('Medio anotado'); rerender();
  }
  const readDraft = () => _draft || (_draft = _caja ? { base: _caja.base, contado: _caja.contado, nota: _caja.nota, salidas: _caja.salidas.map(s => ({ ...s })) } : { base: 0, contado: null, nota: '', salidas: [] });
  function totals(date) {
    const d = readDraft(), list = cash(date), entra = list.reduce((s, x) => s + x.valor, 0), sale = d.salidas.reduce((s, x) => s + (Number(x.valor) || 0), 0), esperado = Number(d.base || 0) + entra - sale;
    return { list, entra, sale, esperado, dif: d.contado == null ? null : d.contado - esperado };
  }
  async function loadCaja(date) {
    if (_cajaBusy || _cajaFor === date || typeof TOKEN === 'undefined' || !TOKEN) return;
    _cajaBusy = true; _cajaFor = date; _cajaError = ''; _draft = null; _caja = null;
    try {
      const r = await global.PanelApi.fetchJsonWithTimeout(`${APPS_SCRIPT_URL}?action=cajaDia&token=${encodeURIComponent(TOKEN)}&fecha=${date}`, {}, 30000);
      if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo cargar la caja');
      // Un servidor anterior no conoce la caja: se esconde todo en vez de fallar al guardar.
      if (r.fecha !== date) _viejo = true; else { _viejo = false; _caja = r.caja; }
    } catch (e) { _cajaError = e.message || 'No se pudo cargar la caja'; }
    _cajaBusy = false; rerender();
  }
  function result(t) {
    if (t.dif == null) return '<span class="dc-hint">Escribe cuánto contaste para comparar.</span>';
    return t.dif === 0 ? '<b class="dc-done">✓ La caja cuadra</b>' : `<b class="dc-bad">${t.dif < 0 ? 'Faltan' : 'Sobran'} ${money(Math.abs(t.dif))}</b>`;
  }
  function cajaHtml(date) {
    if (_cajaFor !== date) setTimeout(() => loadCaja(date), 0);
    if (_viejo) return '';
    if (_cajaError) return `<div class="daily-empty">${h(_cajaError)} <button class="daily-btn" type="button" onclick="PanelDayCash.reload()">Reintentar</button></div>`;
    if (_cajaBusy || _cajaFor !== date) return '<div class="daily-empty">Cargando la caja…</div>';
    const d = readDraft(), t = totals(date), box = (k, label, v, ph) => `<label>${label}<input inputmode="numeric" data-dc="${k}" value="${v == null || (v === 0 && k === 'base') ? '' : v}" placeholder="${ph}" oninput="PanelDayCash.edit()"></label>`;
    return `<details class="dc-caja" ${_cajaOpen ? 'open' : ''} ontoggle="PanelDayCash.toggleCaja(this.open)"><summary><b>💵 Caja del día</b><span>Debería haber <b data-dc-out="esperado">${money(t.esperado)}</b> en efectivo</span></summary>
      <div class="dc-grid">${box('base', 'Base con la que empezaste (opcional)', d.base, '$0')}<div class="dc-line"><span>Entró en efectivo</span><b>${money(t.entra)}</b></div></div>
      ${t.list.length ? `<ul class="dc-list">${t.list.map(x => `<li>${h(x.quien || 'Sin nombre')} · ${h(x.de)} <b>${money(x.valor)}</b></li>`).join('')}</ul>` : '<p class="dc-hint">Nadie ha pagado en efectivo este día.</p>'}
      ${sinMedio(date).map(x => `<div class="dc-ask"><span>El plan de <b>${h(x.quien)}</b> recibió ${money(x.valor)}. ¿Cómo pagó?</span><span class="dc-pills">${MEDIOS.map(m => `<button type="button" class="dc-pill" onclick="PanelDayCash.setMedio('${attr(x.id)}',${x.i},'${m}')">${m}</button>`).join('')}</span></div>`).join('')}
      ${d.salidas.map((s, i) => `<div class="dc-out"><input inputmode="numeric" data-dc-out-v="${i}" value="${s.valor || ''}" placeholder="$ que salió" aria-label="Valor que salió" oninput="PanelDayCash.edit()"><input data-dc-out-c="${i}" maxlength="80" value="${h(s.concepto || '')}" placeholder="¿Para qué?" aria-label="Para qué salió" oninput="PanelDayCash.edit()"><button type="button" class="btn btn-ghost btn-sm" onclick="PanelDayCash.removeOut(${i})">Quitar</button></div>`).join('')}
      <button type="button" class="dc-two" onclick="PanelDayCash.addOut()">+ Salió efectivo de la caja</button>
      ${d.salidas.length ? '<p class="dc-hint">Esto solo cuadra la caja. No se anota como gasto en Finanzas.</p>' : ''}
      <div class="dc-grid">${box('contado', '¿Cuánto contaste?', d.contado, 'Escribe 0 si no hay')}<div class="dc-line" data-dc-out="dif">${result(t)}</div></div>
      <label class="dc-note">Nota<input data-dc="nota" maxlength="300" value="${h(d.nota || '')}" placeholder="Opcional" oninput="PanelDayCash.edit()"></label>
      <div class="pc-actions"><span class="pc-count">${_caja ? `Guardada por ${h(_caja.quien)}` : 'Sin guardar'}</span><button type="button" class="daily-btn primary" onclick="PanelDayCash.saveCaja()">Guardar caja</button></div></details>`;
  }
  function edit() {
    const root = document.querySelector('.dc-caja'), d = readDraft(), v = k => root.querySelector(`[data-dc="${k}"]`).value.trim();
    d.base = num(v('base')); d.contado = v('contado') === '' ? null : num(v('contado')); d.nota = v('nota');
    d.salidas.forEach((s, i) => { s.valor = num(root.querySelector(`[data-dc-out-v="${i}"]`).value); s.concepto = root.querySelector(`[data-dc-out-c="${i}"]`).value; });
    const t = totals(_cajaFor); root.querySelector('[data-dc-out="esperado"]').textContent = money(t.esperado); root.querySelector('[data-dc-out="dif"]').innerHTML = result(t);
  }
  function addOut() { readDraft().salidas.push({ valor: 0, concepto: '' }); rerender(); }
  function removeOut(i) { readDraft().salidas.splice(i, 1); rerender(); }
  async function saveCaja() {
    if (_cajaBusy) return; const d = readDraft();
    if (d.salidas.some(s => !(s.valor > 0))) { notify('Escribe el valor de cada salida o quítala', 'err'); return; }
    _cajaBusy = true; const date = _cajaFor;
    try {
      const r = await post('cajaDiaGuardar', { fecha: date, ...d, esperado: Math.max(0, totals(date).esperado) });
      if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo guardar la caja');
      if (_cajaFor === date) { _caja = r.caja; _draft = null; } notify('Caja guardada');
    } catch (e) { notify(e.message, 'err'); } finally { _cajaBusy = false; rerender(); }
  }

  function styles() {
    if (document.getElementById('dayCashStyles')) return; const s = document.createElement('style'); s.id = 'dayCashStyles';
    s.textContent = `.dc-pay{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;font-size:.78rem;border-top:1px dashed var(--border);padding-top:8px;color:var(--text)}.dc-pills{align-items:center;display:flex;flex-wrap:wrap;gap:6px}
      .dc-pill{border:1.5px solid var(--border);background:var(--s1);color:var(--text);border-radius:99px;padding:6px 12px;font:600 .74rem var(--font-b);cursor:pointer}.dc-pill.on{background:#047857;border-color:#047857;color:#fff}.dc-pill.debe{color:#b45309}.dc-pill.debe.on{background:#b45309;border-color:#b45309;color:#fff}
      .dc-two{border:0;background:none;color:var(--primary-h,#0f766e);font:600 .74rem var(--font-b);text-decoration:underline;cursor:pointer;padding:6px 4px}.dc-split{display:flex;flex-wrap:wrap;gap:8px;align-items:center;flex-basis:100%}
      .dc-pay input,.dc-caja input{background:var(--s1);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:8px 10px;font:500 .8rem var(--font-b);min-width:0}.dc-split input{width:110px}.dc-done{color:#047857;font-weight:700}.dc-hint{color:var(--muted);font-size:.76rem;margin:4px 0}.dc-bad{color:#b91c1c}.dc-debt{color:#b45309}.dc-ask{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;justify-content:space-between;padding:8px 10px;margin:6px 0;border-left:3px solid #b45309;background:var(--s2)}
      .dc-caja{border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-top:8px;font-size:.8rem}.daily-group .dc-caja summary{padding:2px 0;cursor:pointer;display:flex;flex-wrap:wrap;gap:4px 12px;justify-content:space-between}.dc-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:end;margin:10px 0}.dc-caja label{display:grid;gap:4px;font-size:.76rem;color:var(--muted)}
      .dc-line{display:flex;gap:8px;justify-content:space-between;padding:8px 0}.dc-list{margin:0 0 6px;padding:0;list-style:none}.dc-list li{display:flex;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px dashed var(--border)}.dc-out{display:grid;grid-template-columns:110px minmax(0,1fr) auto;gap:6px;margin-bottom:6px}@media(max-width:560px){.dc-grid{grid-template-columns:1fr}}`;
    document.head.appendChild(s);
  }
  // Los pagos deben estar cargados antes de preguntar, para no pedir algo ya anotado.
  let _pagosReady = false, _pagosLoading = false, _pagosError = false;
  function ready() {
    if (_pagosReady) return true;
    if (!_pagosLoading && !_pagosError) { _pagosLoading = true; const before = operationsData; Promise.resolve(global.PanelPayments?.loadOperationsData?.({ force: true })).then(d => { _pagosReady = !!(d && d.ok && d !== before); _pagosError = !_pagosReady; }).catch(() => { _pagosError = true; }).finally(() => { _pagosLoading = false; rerender(); }); }
    return false;
  }
  global.PanelDayCash = Object.freeze({ payLine: c => { styles(); return ready() ? payLine(c) : ''; }, renderCaja: date => { styles(); return ready() ? cajaHtml(date) : _pagosError ? '<div class="daily-empty">No se pudieron cargar los pagos para la caja. <button class="daily-btn" type="button" onclick="PanelDayCash.reload()">Reintentar</button></div>' : ''; }, activa: () => _pagosReady && !_viejo, estado, cash, pick, paySaldo, fix, toggleTwo, setPart, saveSplit, setMedio, edit, addOut, removeOut, saveCaja,
    reload: () => { _cajaFor = ''; _pagosError = false; rerender(); }, toggleCaja: v => { _cajaOpen = !!v; } });
})(typeof window !== 'undefined' ? window : globalThis);
