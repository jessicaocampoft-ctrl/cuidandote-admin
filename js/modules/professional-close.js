/* Cuidándote Fisioterapia — cierre del día: quién atendió cada cita.
 *
 * Se muestra dentro de "Hoy" (Control diario). Jessica marca, por cada
 * paciente del día, qué profesional la atendió o si no vino, y guarda todo
 * con un solo botón. La profesional queda guardada en el backend
 * (CitaEquipo + HistorialProfesionalCita); el estado de la cita se cambia con
 * la misma lógica de la agenda (Atendida / No asistió).
 */
(function (global) {
  'use strict';

  const NO_SHOW = 'no_vino';
  const SKIP_STATES = ['cancelada', 'cancelada a tiempo', 'cancelacion tardia', 'reprogramada', 'reserva vencida', 'reembolsada', 'registro'];
  const ATTENDED_STATES = ['atendida', 'sesion atendida', 'cerrada'];
  const PALETTE = ['#0f9f94', '#7c3aed', '#d97706', '#2563eb', '#db2777', '#059669'];

  let _date = '';
  let _data = null;          // {profesionales, asignaciones}
  let _loadedFor = '';
  let _loading = false;
  let _saving = false;
  let _error = '';
  const _choices = {};       // citaId -> profesionalId | 'no_vino'

  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const attr = v => encodeURIComponent(String(v == null ? '' : v));
  const dec = v => { try { return decodeURIComponent(String(v || '')); } catch (_) { return String(v || ''); } };
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const fmt = d => (typeof fmtDate === 'function' ? fmtDate(d) : d);
  const escHtml = v => (typeof esc === 'function' ? esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])));
  const notify = (msg, type) => { if (typeof toast === 'function') toast(msg, type); };

  function currentDate() { return _date || todayStr(); }
  function isAttended(c) { return ATTENDED_STATES.includes(plain(c.estado)); }
  function isNoShow(c) { return plain(c.estado) === 'no asistio'; }

  function appointmentsFor(date) {
    let list = [];
    try { list = Array.isArray(allData && allData.citas) ? allData.citas : []; } catch (_) { list = []; }
    const seen = new Set();
    return list.filter(c => {
      if (!c || !c.id || String(c.fecha || '').slice(0, 10) !== date) return false;
      if (SKIP_STATES.includes(plain(c.estado))) return false;
      try { if (typeof esRegistroServ === 'function' && esRegistroServ(c.servicio)) return false; } catch (_) {}
      if (!c.hora) return false;
      const key = plain(c.nombre) + '|' + c.hora;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
  }

  function professionals() { return (_data && _data.profesionales) || []; }
  function colorFor(id) {
    const idx = professionals().findIndex(p => p.id === id);
    return PALETTE[(idx < 0 ? 0 : idx) % PALETTE.length];
  }
  function savedFor(c) {
    const a = _data && _data.asignaciones && _data.asignaciones[c.id];
    if (a && a.fuente === 'guardado') return global.PanelProfessionals?.isJoint?.({ id: c.id, profesionalId: a.profesionalId }) ? 'j:' + global.PanelProfessionals.jointWith(c.id) : a.profesionalId;
    if (isNoShow(c)) return NO_SHOW;
    return '';
  }
  function suggestionFor(c) {
    const a = _data && _data.asignaciones && _data.asignaciones[c.id];
    return a && a.fuente !== 'guardado' ? a : null;
  }
  // Una fila está lista cuando tiene profesional guardada y la cita ya está
  // como atendida, o cuando quedó como "No vino".
  function isDone(c) {
    const saved = savedFor(c);
    if (saved === NO_SHOW) return true;
    return Boolean(saved) && isAttended(c);
  }
  function choiceFor(c) {
    if (Object.prototype.hasOwnProperty.call(_choices, c.id)) return _choices[c.id];
    const saved = savedFor(c);
    if (saved) return saved;
    // Una sugerencia solo se preselecciona cuando la cita ya pasó, para no
    // marcar como atendida una cita que todavía no ocurre.
    // Si no hay sugerencia, Jessica, que atiende por defecto.
    const s = suggestionFor(c);
    if (!hasStarted(c)) return '';
    return s ? s.profesionalId : (c._proDefecto ? String(c.profesionalId) : '');
  }
  function hasStarted(c) {
    const date = String(c.fecha || '').slice(0, 10);
    if (date !== todayStr()) return date < todayStr();
    const now = new Date();
    const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    return String(c.hora || '') <= hhmm;
  }
  function pendingChanges(list) {
    return list.filter(c => {
      const choice = choiceFor(c);
      if (!choice) return false;
      if (choice === NO_SHOW) return !isNoShow(c);
      return choice !== savedFor(c) || !isAttended(c);
    });
  }

  async function load(force) {
    const date = currentDate();
    if (_loading || (!force && _loadedFor === date && _data)) return;
    if (typeof TOKEN === 'undefined' || !TOKEN) return;
    _loading = true; _error = '';
    rerender();
    try {
      const url = `${APPS_SCRIPT_URL}?action=professionalCloseData&token=${encodeURIComponent(TOKEN)}&fecha=${encodeURIComponent(date)}`;
      const d = await fetch(url, { cache: 'no-store' }).then(r => r.json());
      if (!d || !d.ok) throw new Error((d && d.error) || 'No se pudo cargar el cierre del día');
      _data = d; _loadedFor = date;
    } catch (e) {
      _error = e.message || 'No se pudo cargar el cierre del día';
    } finally {
      _loading = false;
      rerender();
    }
  }

  function rerender() {
    if (global.PanelDailyControl && typeof global.PanelDailyControl.renderDailyControl === 'function') {
      global.PanelDailyControl.renderDailyControl();
    }
  }

  function summary() {
    const list = appointmentsFor(currentDate());
    const done = list.filter(isDone).length;
    return { total: list.length, done, pending: list.length - done, closedToday: currentDate() === todayStr() ? done : 0 };
  }

  function rowHtml(c) {
    const choice = choiceFor(c);
    const done = isDone(c) && choice === savedFor(c);
    const suggestion = suggestionFor(c);
    const buttons = professionals().map(p => {
      const active = choice === p.id;
      const color = colorFor(p.id);
      const first = String(p.nombre || '').split(/\s+/)[0];
      return `<button type="button" class="pc-pill${active ? ' active' : ''}" style="--pc:${color}" aria-pressed="${active}" title="${escHtml(p.nombre)}" onclick="PanelProfessionalClose.choose('${attr(c.id)}','${attr(p.id)}')">${escHtml(first)}</button>`;
    }).join('') + (global.PanelProfessionals?.jointOptions?.(professionals()) || []).map(o => {
      const active = choice === o.value;
      return `<button type="button" class="pc-pill${active ? ' active' : ''}" style="--pc:${colorFor(o.id)}" aria-pressed="${active}" title="Atendieron juntas" onclick="PanelProfessionalClose.choose('${attr(c.id)}','${attr(o.value)}')">${escHtml(o.label)}</button>`;
    }).join('');
    const noShow = `<button type="button" class="pc-pill pc-noshow${choice === NO_SHOW ? ' active' : ''}" aria-pressed="${choice === NO_SHOW}" onclick="PanelProfessionalClose.choose('${attr(c.id)}','${NO_SHOW}')">No vino</button>`;
    let note = '';
    if (done) note = '<span class="pc-ok">✓ Listo</span>';
    else if (suggestion && !Object.prototype.hasOwnProperty.call(_choices, c.id)) note = `<span class="pc-hint">Sugerido: ${escHtml(String(suggestion.nombre || '').split(/\s+/)[0])} (${suggestion.fuente === 'tablet' ? 'agenda de la tablet' : 'dato de la cita'})${hasStarted(c) ? '' : ' · se marca cuando pase la hora'}</span>`;
    else if (c._proDefecto && choice === String(c.profesionalId) && !Object.prototype.hasOwnProperty.call(_choices, c.id)) note = '<span class="pc-hint">Por defecto: Jessica. Cámbiala si la atendió otra persona.</span>';
    else if (!choice) note = '<span class="pc-hint warn">Sin asignar</span>';
    return `<div class="pc-row${done ? ' done' : ''}">
      <strong class="pc-hour">${escHtml(c.hora || '—')}</strong>
      <div class="pc-who"><b>${escHtml(c.nombre || 'Paciente')}</b><span>${escHtml(c.servicio || '')}${c.estado ? ' · ' + escHtml(c.estado) : ''}</span>${note}${packageLine(c)}</div>
      <div class="pc-pills" role="group" aria-label="¿Quién atendió a ${escHtml(c.nombre || 'esta persona')}?">${buttons}${noShow}</div>
      ${isNoShow(c) || choice === NO_SHOW ? '' : (global.PanelDayCash?.payLine(c) || '') + (global.PanelDayTransfers?.line(c) || '')}
    </div>`;
  }

  function renderSection() {
    injectStyles();
    const date = currentDate();
    if (_loadedFor !== date && !_loading && !_error) setTimeout(() => load(false), 0);
    const list = appointmentsFor(date);
    const done = list.filter(isDone).length;
    const changes = pendingChanges(list).length;
    const isToday = date === todayStr();
    const yesterday = (() => { const d = new Date(todayStr() + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })();
    let body;
    if (_error) body = `<div class="daily-empty">${escHtml(_error)} <button class="daily-btn" type="button" onclick="PanelProfessionalClose.reload()">Reintentar</button></div>`;
    else if (_loading && !_data) body = '<div class="daily-empty">Cargando profesionales…</div>';
    else if (!list.length) body = `<div class="daily-empty">No hay citas ${isToday ? 'hoy' : 'ese día'} para cerrar.</div>`;
    else {
      body = list.map(rowHtml).join('') + `<div class="pc-actions">
        <span class="pc-count">${done} de ${list.length} listas${changes ? ` · ${changes} cambio${changes === 1 ? '' : 's'} sin guardar` : ''}</span>
        <button type="button" class="daily-btn primary" ${changes && !_saving ? '' : 'disabled'} onclick="PanelProfessionalClose.save()">${_saving ? 'Guardando…' : 'Guardar cierre'}</button>
      </div>`;
    }
    const legend = professionals().map(p => `<span class="pc-legend" style="--pc:${colorFor(p.id)}">${escHtml(p.nombre)}</span>`).join('');
    return `<details class="daily-group pc-group" open>
      <summary><span>¿Quién atendió ${isToday ? 'hoy' : 'el ' + escHtml(fmt(date))}?</span><strong>${list.length ? `${done}/${list.length}` : '0'}</strong></summary>
      <div class="daily-group-body">
        <div class="pc-toolbar">
          <div class="pc-dates">
            <button type="button" class="daily-btn${isToday ? ' primary' : ''}" onclick="PanelProfessionalClose.setDate('${todayStr()}')">Hoy</button>
            <button type="button" class="daily-btn${date === yesterday ? ' primary' : ''}" onclick="PanelProfessionalClose.setDate('${yesterday}')">Ayer</button>
            <input type="date" class="pc-date" value="${escHtml(date)}" max="${todayStr()}" onchange="PanelProfessionalClose.setDate(this.value)" aria-label="Elegir otro día">
          </div>
          <div class="pc-legends">${legend}</div>
        </div>
        ${body}
        ${global.PanelDayTransfers?.rest(date) || ''}
        ${global.PanelDayCash?.renderCaja(date) || ''}
      </div>
    </details>`;
  }

  // ── Horas diarias por aprobar ─────────────────────────────────────────
  function pendingHours() { return (_data && Array.isArray(_data.horasPendientes)) ? _data.horasPendientes : []; }
  const _reviewing = new Set();

  function renderHoursSection() {
    const items = pendingHours();
    if (!items.length) return '';
    const H = global.PanelProfessionalHours;
    const h12 = t => (H ? H.hours12(t) : t);
    const ht = n => (H ? H.hoursText(n) : n + ' h');
    const rows = items.map(h => {
      const id = attr(h.id);
      const first = String(h.profesional || 'Colaboradora').split(/\s+/)[0];
      return `<div class="pc-row pc-hours-row">
        <strong class="pc-hour">${escHtml(ht(h.horas))}</strong>
        <div class="pc-who"><b>${escHtml(first)} · ${escHtml(fmt(h.fecha))}</b><span>${h.entrada2 ? escHtml(H ? H.slotsText(h.entrada, h.salida, h.entrada2, h.salida2) : '') : `Llegó ${escHtml(h12(h.entrada))} · se fue ${escHtml(h12(h.salida))}`}${h.observacion ? ' · ' + escHtml(h.observacion) : ''}</span></div>
        <div class="pc-pills">
          <input type="time" class="pc-date" id="pcIn-${escHtml(h.id)}" value="${escHtml(h.entrada)}" aria-label="Hora de llegada">
          <input type="time" class="pc-date" id="pcOut-${escHtml(h.id)}" value="${escHtml(h.salida)}" aria-label="Hora de salida">
          ${h.entrada2 ? `<span>y</span>
          <input type="time" class="pc-date" id="pcIn2-${escHtml(h.id)}" value="${escHtml(h.entrada2)}" aria-label="Segunda llegada">
          <input type="time" class="pc-date" id="pcOut2-${escHtml(h.id)}" value="${escHtml(h.salida2)}" aria-label="Segunda salida">` : ''}
          <button type="button" class="daily-btn primary" ${_reviewing.has(h.id) ? 'disabled' : ''} onclick="PanelProfessionalClose.acceptHours('${id}')">${_reviewing.has(h.id) ? 'Guardando…' : 'Aceptar'}</button>
        </div>
      </div>`;
    }).join('');
    return `<details class="daily-group pc-group" open>
      <summary><span>Horas del equipo por aprobar</span><strong>${items.length}</strong></summary>
      <div class="daily-group-body">
        <div class="pc-count">Si la hora no es correcta, cámbiala antes de aceptar: quedará como "Aceptada con ajuste".</div>
        ${rows}
      </div>
    </details>`;
  }

  // Historial de horas aceptadas, por colaboradora y mes, en AdminKV
  // (horas_<nombre>_<AAAA-MM>): [fecha, entrada, salida, horas, ajustada]
  // y, si hubo segunda franja, [..., entrada2, salida2]. Las horas son el total del día.
  function hoursKey(nombre, month) { return 'horas_' + plain(nombre).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_' + month; }
  function saveAcceptedHours(rec, entrada, salida, horas, estado, entrada2, salida2) {
    const S = global.PanelStorage;
    if (!S || typeof S.kvGet !== 'function' || !rec.fecha) return;
    const key = hoursKey(rec.profesional || 'colaboradora', String(rec.fecha).slice(0, 7));
    let list = [];
    try { list = JSON.parse(S.kvGet(key) || '[]'); } catch (_) { list = []; }
    if (!Array.isArray(list)) list = [];
    list = list.filter(r => r[0] !== rec.fecha);
    list.push([rec.fecha, entrada, salida, Math.round((Number(horas) || 0) * 100) / 100, /ajuste/i.test(String(estado || '')) ? 1 : 0].concat(entrada2 ? [entrada2, salida2] : []));
    list.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    S.kvSet(key, JSON.stringify(list));
  }
  function acceptedHours(nombre, month) {
    const S = global.PanelStorage;
    if (!S || typeof S.kvGet !== 'function') return [];
    try { const l = JSON.parse(S.kvGet(hoursKey(nombre, month)) || '[]'); return Array.isArray(l) ? l : []; } catch (_) { return []; }
  }

  async function acceptHours(encodedId) {
    const id = dec(encodedId);
    if (_reviewing.has(id)) return;
    const entrada = document.getElementById('pcIn-' + id)?.value || '';
    const salida = document.getElementById('pcOut-' + id)?.value || '';
    const in2 = document.getElementById('pcIn2-' + id), entrada2 = in2?.value || '', salida2 = document.getElementById('pcOut2-' + id)?.value || '';
    _reviewing.add(id); rerender();
    try {
      const params = new URLSearchParams({ action: 'reviewDailyHours', token: TOKEN, id, entrada, salida });
      if (in2) { params.set('entrada2', entrada2); params.set('salida2', salida2); }
      const d = await fetch(`${APPS_SCRIPT_URL}?${params.toString()}`, { cache: 'no-store' }).then(r => r.json());
      if (!d || !d.ok) throw new Error((d && d.error) || 'No se pudieron aceptar las horas');
      const rec = (_data && Array.isArray(_data.horasPendientes)) ? _data.horasPendientes.find(h => h.id === id) : null;
      if (rec) saveAcceptedHours(rec, d.entrada || entrada || rec.entrada, d.salida || salida || rec.salida, d.horas != null ? d.horas : rec.horas, d.estado, d.entrada2 || '', d.salida2 || '');
      if (_data && Array.isArray(_data.horasPendientes)) _data.horasPendientes = _data.horasPendientes.filter(h => h.id !== id);
      notify(`${d.estado}: ${String(d.horas).replace('.', ',')} h`);
    } catch (e) {
      notify(e.message || 'No se pudieron aceptar las horas', 'err');
    } finally {
      _reviewing.delete(id);
      rerender();
    }
  }

  function choose(encodedId, encodedChoice) {
    const id = dec(encodedId), value = dec(encodedChoice);
    const pro = professionals().find(p => p.id === value);
    const cita = appointmentsFor(currentDate()).find(c => String(c.id) === id);
    if (pro && pro.sinValoracion && cita && plain(cita.servicio).includes('valoracion')) {
      const msg = `${pro.nombre} no realiza valoraciones. Asigna esta cita a otra profesional.`;
      if (typeof alert === 'function') alert(msg); else notify(msg, 'err');
      return;
    }
    _choices[id] = _choices[id] === value ? '' : value;
    rerender();
  }

  function setDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return;
    if (value > todayStr()) value = todayStr();
    _date = value === todayStr() ? '' : value;
    Object.keys(_choices).forEach(k => delete _choices[k]);
    _error = '';
    load(true);
  }

  // Paquetes pago por sesión: muestra "Sesión 2 de 5" y permite registrar el
  // pago de la sesión desde el cierre del día, sin ir a Finanzas.
  const METHODS = ['Efectivo', 'Transferencia', 'Nequi', 'Daviplata', 'Tarjeta'];
  const _paying = new Set();
  function packageLine(c) {
    const due = global.PanelPackages?.dueInstallmentForAppointment?.(c);
    if (due) {
      const left = Math.max(0, Number((global.PanelPackages?.getPackageSessionCounts?.(due.paquete) || {}).available ?? 0));
      const wa = installmentWhatsApp(c, due);
      if (!due.toca) return `<span class="pc-pkg">📦 Sesión ${due.sesion} de ${due.paquete.sesiones} · ${cuotaName(due)} pago de ${money(due.pendiente)} antes de la sesión ${due.sesionCobro}</span>${due.sesion === due.sesionCobro - 1 && wa ? `<span class="pc-pay"><a class="btn btn-sm pc-wa" href="${wa}" target="_blank" rel="noopener">Recordarle por WhatsApp</a></span>` : ''}`;
      const busy = _paying.has(String(c.id));
      return `<span class="pc-pkg due">📦 Sesión ${due.sesion} de ${due.paquete.sesiones} · toca el ${cuotaName(due)} pago: ${money(due.pendiente)} · le quedan ${left} sin agendar</span>
        <span class="pc-pay"><select id="pcPayMethod-${attr(c.id)}" aria-label="Medio de pago">${METHODS.map(m => `<option>${m}</option>`).join('')}</select>
        <button type="button" class="btn btn-teal btn-sm" ${busy ? 'disabled' : ''} onclick="PanelProfessionalClose.payInstallment('${attr(c.id)}')">${busy ? 'Guardando…' : `Pagó ${money(due.pendiente)}`}</button>${wa ? `<a class="btn btn-sm pc-wa" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</span>`;
    }
    const f = global.PanelPackages?.getAppointmentFinancialSummary?.(c);
    if (!f || !f.packageRecord) return '';
    const p = f.packageRecord;
    const counts = global.PanelPackages?.getPackageSessionCounts?.(p) || {};
    const left = Math.max(0, Number(counts.available ?? 0));
    const tail = p.abierto ? '' : ` · le quedan ${left} sin agendar`;
    if (f.kind === 'package-session-due' && !global.PanelDayCash?.activa()) {
      const amount = Math.round(Number(f.appointmentBalance ?? f.price ?? 0));
      const busy = _paying.has(String(c.id));
      return `<span class="pc-pkg due">📦 ${escHtml(String(f.label).replace(/^Paquete pago por sesión · /, ''))}${tail}</span>
        <span class="pc-pay"><select id="pcPayMethod-${attr(c.id)}" aria-label="Medio de pago">${METHODS.map(m => `<option>${m}</option>`).join('')}</select>
        <button type="button" class="btn btn-teal btn-sm" ${busy ? 'disabled' : ''} onclick="PanelProfessionalClose.payPackageSession('${attr(c.id)}')">${busy ? 'Guardando…' : `Pagó ${money(amount)}`}</button></span>`;
    }
    return `<span class="pc-pkg">📦 ${escHtml(f.label)}${tail}</span>`;
  }
  // Mensaje al paciente para recordarle el segundo pago del paquete.
  function cuotaName(due) { return Number(due.cuota?.numero) === 1 ? 'primer' : 'segundo'; }
  function installmentWhatsApp(c, due) {
    const tel = String(c.telefono || due.paquete.telefono || '').replace(/\D/g, '').slice(-10);
    if (tel.length < 10) return '';
    const first = String(c.nombre || due.paquete.paciente || '').trim().split(/\s+/)[0];
    const cuando = due.toca ? 'en tu sesión de hoy' : `en tu próxima sesión (la ${due.sesionCobro} de ${due.paquete.sesiones})`;
    const msg = `Hola ${first}! 😊 Te recordamos que ${cuando} corresponde el ${cuotaName(due)} pago de tu ${due.paquete.nombre || 'paquete'}: ${money(due.pendiente)}. Puedes pagarlo en la sesión o por transferencia y nos envías el comprobante. ¡Gracias! — Cuidándote Fisioterapia`;
    return `https://wa.me/57${tel}?text=${encodeURIComponent(msg)}`;
  }
  function money(v) { return '$' + Math.round(Number(v) || 0).toLocaleString('es-CO'); }

  async function payPackageSession(encodedId) {
    const id = decodeURIComponent(encodedId);
    const cita = (allData.citas || []).find(x => String(x.id) === id);
    const f = cita && global.PanelPackages?.getAppointmentFinancialSummary?.(cita);
    if (!f || f.kind !== 'package-session-due' || _paying.has(id)) return;
    const amount = Math.round(Number(f.appointmentBalance ?? f.price ?? 0));
    if (!(amount > 0)) { notify('Esta sesión no tiene valor para cobrar', 'err'); return; }
    const method = document.getElementById(`pcPayMethod-${attr(id)}`)?.value || 'Efectivo';
    _paying.add(id); rerender();
    try {
      const payload = { citaId:id, cliente:cita.nombre || '', servicioPlan:`${f.packageRecord.nombre || 'Paquete'} · ${cita.servicio || ''}`, valorEsperado:String(amount), valorRecibido:String(amount), medioPago:method, cuentaReceptora:'', fechaPago:todayStr(), comprobante:'', estadoPago:'PAGO_APROBADO', observaciones:'Pago de sesión de paquete registrado en el cierre del día.', approveNow:true };
      const d = await global.PanelApi.fetchJsonWithTimeout(APPS_SCRIPT_URL, { method:'POST', body:JSON.stringify({ action:'savePaymentAndApprove', token:TOKEN, data:payload }) }, 70000, true);
      if (!d || !d.ok) throw new Error((d && d.error) || 'No se pudo guardar el pago');
      cita.estadoPago = 'PAGO_APROBADO';
      try { await global.PanelPayments?.loadOperationsData?.({ force:true }); } catch (_) {}
      notify(`Pago de ${money(amount)} registrado. Ahora elige quién la atendió y guarda el cierre.`);
    } catch (e) {
      notify(e.message || 'No se pudo guardar el pago', 'err');
    } finally {
      _paying.delete(id); rerender();
    }
  }

  function payInstallment(encodedId) {
    const id = decodeURIComponent(encodedId);
    const cita = (allData.citas || []).find(x => String(x.id) === id);
    const due = cita && global.PanelPackages?.dueInstallmentForAppointment?.(cita);
    if (!due) return;
    const method = document.getElementById(`pcPayMethod-${attr(id)}`)?.value || 'Efectivo';
    const r = global.PanelPackages.payInstallment(due.paquete.id, due.pendiente, method);
    if (!r || !r.ok) { notify((r && r.error) || 'No se pudo registrar el pago', 'err'); return; }
    notify(`Segundo pago de ${money(due.pendiente)} registrado. El paquete quedó pagado.`);
    rerender();
  }

  async function setStatus(cita, status) {
    const financial = global.PanelPackages?.getAppointmentFinancialSummary?.(cita);
    if (status === 'Atendida' && financial?.kind === 'package-session-due') {
      return { ok: false, reason: 'package-payment' };
    }
    const url = `${APPS_SCRIPT_URL}?action=updateStatus&token=${encodeURIComponent(TOKEN)}&id=${encodeURIComponent(cita.id)}&status=${encodeURIComponent(status)}`;
    const d = await fetch(url, { cache: 'no-store' }).then(r => r.json());
    if (!d || !d.ok) return { ok: false, reason: (d && d.error) || 'error' };
    const wasAttended = cita.estado === 'Atendida';
    cita.estado = status;
    try { if (typeof logChange === 'function') logChange('Estado cambiado', `${cita.nombre} · ${cita.servicio} ${cita.fecha} → ${status} (cierre del día)`); } catch (_) {}
    if (status === 'Atendida' && !wasAttended) global.PanelPackages?.consumeSessionForAppointment?.(cita);
    else if (wasAttended && status !== 'Atendida') global.PanelPackages?.releaseSessionForAppointment?.(cita);
    return { ok: true };
  }

  async function save() {
    if (_saving) return;
    const list = appointmentsFor(currentDate());
    const changes = pendingChanges(list);
    if (!changes.length) return;
    _saving = true; rerender();
    const problems = [];
    try {
      const P = global.PanelProfessionals, split = v => (P?.parse ? P.parse(v) : { proId: v, joint: false });
      const assign = changes.filter(c => choiceFor(c) !== NO_SHOW).map(c => ({ citaId: c.id, profesionalId: split(choiceFor(c)).proId, joint: split(choiceFor(c)).joint }));
      if (assign.length) {
        const data = encodeURIComponent(JSON.stringify({ fecha: currentDate(), items: assign.map(({ citaId, profesionalId }) => ({ citaId, profesionalId })) }));
        const d = await fetch(`${APPS_SCRIPT_URL}?action=saveProfessionalClose&token=${encodeURIComponent(TOKEN)}&data=${data}`, { cache: 'no-store' }).then(r => r.json());
        if (!d || !d.ok) throw new Error((d && d.error) || 'No se pudo guardar el profesional');
        (d.results || []).forEach(r => { if (!r.ok) problems.push(r.error || 'Cita sin guardar'); });
        const failed = new Set((d.results || []).filter(r => !r.ok).map(r => String(r.citaId || '')));
        assign.forEach(a => { if (!failed.has(String(a.citaId))) P?.setJoint?.(a.citaId, a.joint); });
        // Mantiene el campo "Atendido por" de la cita alineado con el cierre.
        assign.forEach(a => {
          const pro = professionals().find(p => p.id === a.profesionalId);
          if (pro) global.PanelAppointmentProvider?.set?.(a.citaId, String(pro.nombre).split(/\s+/)[0]);
        });
      }
      for (const c of changes) {
        const choice = choiceFor(c);
        if (choice === NO_SHOW && !isNoShow(c)) {
          const r = await setStatus(c, 'No asistió');
          if (!r.ok) problems.push(`${c.nombre}: no se pudo marcar "No vino"`);
        } else if (choice && choice !== NO_SHOW && !isAttended(c)) {
          const r = await setStatus(c, 'Atendida');
          if (!r.ok && r.reason === 'package-payment') problems.push(`${c.nombre}: falta registrar el pago de la sesión del paquete; quedó con profesional pero no como atendida`);
          else if (!r.ok) problems.push(`${c.nombre}: no se pudo marcar como atendida`);
        }
      }
      Object.keys(_choices).forEach(k => delete _choices[k]);
      await load(true);
      if (problems.length) notify(`Cierre guardado con avisos: ${problems.join(' · ')}`, 'warn');
      else notify('Cierre del día guardado');
      try { if (typeof initDashboard === 'function') initDashboard(); } catch (_) {}
      try { if (typeof updateBadge === 'function') updateBadge(); } catch (_) {}
    } catch (e) {
      notify(e.message || 'No se pudo guardar el cierre', 'err');
    } finally {
      _saving = false;
      rerender();
    }
  }

  function injectStyles() {
    if (document.getElementById('professionalCloseStyles')) return;
    const style = document.createElement('style');
    style.id = 'professionalCloseStyles';
    style.textContent = `
      .pc-toolbar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:2px}
      .pc-dates{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      .pc-date{background:var(--bg);border:1px solid var(--border);border-radius:8px;color:var(--text);padding:6px 8px;font:600 .72rem var(--font-b)}
      .pc-legends{display:flex;gap:10px;flex-wrap:wrap}
      .pc-legend{font-size:.72rem;color:var(--muted);display:inline-flex;align-items:center;gap:5px}
      .pc-legend::before{content:'';width:9px;height:9px;border-radius:50%;background:var(--pc)}
      .pc-row{display:grid;grid-template-columns:54px minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg);font-size:.8rem}
      .pc-row.done{opacity:.78}
      .pc-pkg{display:block;font-size:.74rem;font-weight:700;color:#047857;margin-top:3px}.pc-pkg.due{color:#b45309}
      .pc-wa{background:#25D366;color:#fff;border:none;text-decoration:none}
      .pc-pay{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:5px}.pc-pay select{padding:5px 8px;border:1px solid var(--border);border-radius:7px;background:var(--s2);color:var(--text);font-size:.78rem}
      .pc-hour{font-family:var(--font-m)}
      .pc-who{display:grid;gap:2px;min-width:0}
      .pc-who span{color:var(--muted);font-size:.72rem}
      .pc-hint{font-size:.68rem!important;color:var(--muted)}
      .pc-hint.warn{color:var(--warn)!important;font-weight:700}
      .pc-ok{font-size:.7rem!important;color:var(--primary)!important;font-weight:700}
      .pc-pills{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
      .pc-pill{--pc:var(--primary);border:1.5px solid var(--pc);background:transparent;color:var(--pc);border-radius:99px;padding:7px 14px;font:700 .74rem var(--font-b);cursor:pointer;min-width:74px}
      .pc-pill.active{background:var(--pc);color:#fff}
      .pc-pill.pc-noshow{--pc:#94a3b8}
      .pc-pill.pc-noshow.active{--pc:#64748b}
      .pc-actions{display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:4px;flex-wrap:wrap}
      .pc-count{font-size:.75rem;color:var(--muted)}
      .pc-actions .daily-btn[disabled]{opacity:.5;cursor:default}
      @media(max-width:760px){.pc-row{grid-template-columns:46px minmax(0,1fr)}.pc-pills{grid-column:1 / -1;justify-content:flex-start}.pc-pill{flex:1}}
    `;
    document.head.appendChild(style);
  }

  global.PanelProfessionalClose = Object.freeze({ date: currentDate, payPackageSession, payInstallment,
    renderSection, renderHoursSection, acceptHours, acceptedHours, summary, choose, setDate, save,
    reload: () => { _error = ''; return load(true); },
    colorFor, professionals
  });
})(window);
