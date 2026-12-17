/* Cuidándote Fisioterapia — pacientes para reactivar y citas sin profesional.
 *
 * Se calcula con las citas ya cargadas en el panel (sin consultas extra):
 *  - Pacientes para reactivar: 60 días o más desde su última cita atendida y
 *    sin ninguna cita futura. Si el paciente vuelve a agendar, sale solo.
 *  - "Contactado" guarda la fecha en AdminKV (reactivacion_contactos_v1). Un
 *    contacto anterior a la última visita no cuenta.
 *  - M7 · Reactivación de la semana: cada lunes 10 pacientes de esa lista,
 *    rotando (sin repetir los de las últimas semanas). Meta: contactar a los
 *    10 y que al menos 3 agenden. Lista guardada en reactivacion_semanal_v1.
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
  const OMIT_KEY = 'reactivacion_omitidos_v1';
  let _showOmitted = false;
  let _omitAsk = '';
  function omitted() { try { const raw = global.kvGet?.(OMIT_KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; } }
  function saveOmitted(v) { global.kvSet?.(OMIT_KEY, JSON.stringify(v)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); }
  function userName() { try { return (currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || ''; } catch (_) { return ''; } }
  function patientKey(c) { const p = digits(c.telefono).slice(-10); return p.length >= 7 ? 'p:' + p : 'n:' + plain(c.nombre); }
  function isRegistro(c) { return plain(c.servicio).startsWith('registro'); }

  // Pacientes para reactivar (sin los omitidos, salvo que se pidan).
  function list(includeOmitted) {
    const now = todayStr();
    const skip = includeOmitted ? {} : omitted();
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
    return Object.values(map).filter(p => p.last && !p.future && !skip[p.key]).map(p => {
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
  function refresh() { const box = document.getElementById('reactivationBox'); if (box) box.outerHTML = renderSection(box.open); refreshWeek(); }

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
        <label class="rx-check"><input type="checkbox" ${p.contact ? 'checked' : ''} onchange="PanelReactivation.setContacted('${escHtml(p.key)}', this.checked)"> Contactado${p.contact ? ` el ${escHtml(fmt(p.contact.fecha))}` : ''}</label>
        <button type="button" class="btn btn-ghost btn-sm" title="No volver a mostrarlo en reactivación" onclick="PanelReactivation.omitPatient('${escHtml(p.key)}')">Omitir</button></div>
    </div>`;
  }

  // Omitir: el paciente deja de salir en reactivación (lista completa y
  // listas semanales) hasta que se restaure.
  function omitPatient(key, silent) {
    const all = omitted();
    const p = list(true).find(x => x.key === key) || {};
    all[key] = { fecha: todayStr(), por: userName(), nombre: p.nombre || '' };
    saveOmitted(all);
    if (!silent) { refresh(); notify('Paciente omitido: ya no saldrá en reactivación'); }
  }
  function restorePatient(key) {
    const all = omitted();
    delete all[key];
    saveOmitted(all);
    refresh();
    notify('Paciente restaurado');
  }
  function toggleOmitted() { _showOmitted = !_showOmitted; refresh(); }
  function omittedBlock() {
    const all = omitted();
    const keys = Object.keys(all);
    if (!keys.length) return '';
    const btn = `<button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="PanelReactivation.toggleOmitted()">${_showOmitted ? 'Ocultar omitidos' : `Ver omitidos (${keys.length})`}</button>`;
    if (!_showOmitted) return btn;
    const rows = keys.map(k => `<div class="rx-row rx-done"><div class="rx-main"><strong>${escHtml(all[k].nombre || k)}</strong><span class="rx-muted">Omitido el ${escHtml(fmt(all[k].fecha))}${all[k].por ? ' por ' + escHtml(all[k].por) : ''}</span></div><div class="rx-actions"><button type="button" class="btn btn-ghost btn-sm" onclick="PanelReactivation.restorePatient('${escHtml(k)}')">Restaurar</button></div></div>`).join('');
    return rows + btn;
  }

  function renderSection(open) {
    const all = list();
    const pending = all.filter(p => !p.contact);
    const done = all.filter(p => p.contact);
    const shown = _showContacted ? all : pending;
    const body = shown.length ? shown.map(row).join('') : `<div class="daily-empty">${all.length ? 'Ya contactaste a todos los pacientes de la lista.' : 'No hay pacientes con 60 días o más sin venir.'}</div>`;
    return `<details class="daily-group" id="reactivationBox" ${open ? 'open' : ''}>
      <summary><span>Todos los pacientes para reactivar</span><strong>${pending.length}</strong></summary>
      <div class="daily-group-body">
        <p class="rx-help">Lista completa: pacientes con ${DAYS} días o más desde su última cita atendida y sin cita agendada. Salen solos cuando vuelven a agendar. La tarea de cada semana es la lista "M7 · Reactivación de la semana" (10 pacientes).</p>
        ${body}
        ${done.length ? `<button type="button" class="btn btn-ghost btn-sm" style="margin-top:8px" onclick="PanelReactivation.toggleContacted()">${_showContacted ? 'Ocultar contactados' : `Ver contactados (${done.length})`}</button>` : ''}
        ${omittedBlock()}
      </div>
    </details>`;
  }

  // ── M7 · Reactivación semanal ──────────────────────────────────────────
  // Cada lunes se arma una lista de 10 pacientes inactivos distintos a los de
  // las semanas anteriores. Meta: contactar a los 10 y que al menos 3 agenden.
  // La lista de la semana se guarda en AdminKV para que no cambie si alguien
  // agenda o se actualizan los datos, y para que todo el equipo vea la misma.
  const WEEK_KEY = 'reactivacion_semanal_v1';
  const WEEK_SIZE = 10;
  const WEEK_GOAL = 3;
  const ROTATE_WEEKS = 12;   // no repetir pacientes de las últimas 12 semanas
  const RECENT_CONTACT = 60; // ni a quien se contactó hace menos de 60 días

  // Turno semanal de la tarea, en este orden, empezando la semana del 14-dic-2026.
  const TURNOS = ['Michelle', 'Natalia', 'Jessica'];
  const TURNO_INICIO = '2026-12-14';
  function turnFor(week) {
    const n = Math.round((new Date(week + 'T12:00:00') - new Date(TURNO_INICIO + 'T12:00:00')) / (7 * 86400000));
    return TURNOS[((n % TURNOS.length) + TURNOS.length) % TURNOS.length];
  }
  function addDays(d, n) { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); }
  function mondayOf(d) { const x = new Date((d || todayStr()) + 'T12:00:00'); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x.toISOString().slice(0, 10); }
  function weeks() { try { const raw = global.kvGet?.(WEEK_KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; } }
  function saveWeeks(v) {
    const keys = Object.keys(v).sort();
    keys.slice(0, Math.max(0, keys.length - 40)).forEach(k => delete v[k]);
    global.kvSet?.(WEEK_KEY, JSON.stringify(v));
    global.PanelStorage?._flushKV?.()?.catch?.(() => null);
  }

  // Prioridad: 60 a 365 días sin venir primero (los más recientes responden
  // mejor), después los de más de un año.
  function candidates(week, all) {
    const saved = contacts();
    const used = new Set();
    Object.keys(all).filter(w => w < week && w >= addDays(week, -7 * ROTATE_WEEKS)).forEach(w => (all[w].pacientes || []).forEach(p => used.add(p.key)));
    const cutoff = addDays(week, -RECENT_CONTACT);
    const pool = list().filter(p => !used.has(p.key) && !(saved[p.key] && saved[p.key].fecha >= cutoff) && p.telefono.length >= 7);
    const near = pool.filter(p => p.dias <= 365).sort((a, b) => a.dias - b.dias);
    const far = pool.filter(p => p.dias > 365).sort((a, b) => a.dias - b.dias);
    return near.concat(far);
  }

  function snapshot(p) { return { key: p.key, nombre: p.nombre, telefono: p.telefono, ultima: p.last.fecha, servicio: p.last.servicio || '', dias: p.dias }; }

  function ensureWeek(week) {
    week = week || mondayOf();
    const all = weeks();
    if (all[week] && Array.isArray(all[week].pacientes)) return all[week];
    if (!citas().length) return null; // aún no cargan los datos
    // Solo se arma la lista cuando ya llegaron las preferencias compartidas;
    // si no, otro dispositivo podría armar una lista distinta para la semana.
    if (global.PanelStorage?.isKVLoaded && !global.PanelStorage.isKVLoaded()) return null;
    let who = '';
    try { who = (currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || ''; } catch (_) {}
    all[week] = { creada: todayStr(), por: who, responsable: turnFor(week), pacientes: candidates(week, all).slice(0, WEEK_SIZE).map(snapshot) };
    saveWeeks(all);
    return all[week];
  }

  // Agendó = tiene una cita (no cancelada) creada para esta semana o después.
  function bookedKeys(week) {
    const keys = new Set();
    citas().forEach(c => {
      if (!c || c._esEvento || isRegistro(c) || !c.nombre) return;
      const estado = plain(c.estado);
      if (SKIP.some(s => estado.includes(s)) || c.estadoCita === 'CANCELADA') return;
      if (day(c.fecha) >= week) keys.add(patientKey(c));
    });
    return keys;
  }

  function weekStatus(week) {
    week = week || mondayOf();
    const w = week === mondayOf() ? ensureWeek(week) : weeks()[week];
    if (!w) return null;
    const saved = contacts();
    const booked = bookedKeys(week);
    const rows = (w.pacientes || []).map(p => {
      const c = saved[p.key] && saved[p.key].fecha >= week ? saved[p.key] : null;
      return { ...p, contact: c, agendo: booked.has(p.key) };
    });
    return { week, responsable: w.responsable || turnFor(week), rows, contactados: rows.filter(r => r.contact || r.agendo).length, agendados: rows.filter(r => r.agendo).length, total: rows.length, meta: WEEK_GOAL, size: WEEK_SIZE };
  }

  // Omitir en la lista de la semana: siempre entra otro paciente en su lugar.
  // forever = además no vuelve a salir en reactivación.
  function askOmitWeek(key) { _omitAsk = _omitAsk === key ? '' : key; refreshWeek(); }
  function omitWeekPatient(key, forever) {
    _omitAsk = '';
    if (forever) omitPatient(key, true);
    replaceWeekPatient(key, true);
  }
  function replaceWeekPatient(key, noConfirm) {
    const week = mondayOf();
    const all = weeks();
    const w = all[week];
    if (!w) return;
    if (!noConfirm && !confirm('¿Quitar a este paciente de la lista de la semana y poner otro?')) return;
    const next = candidates(week, all).find(p => !(w.pacientes || []).some(x => x.key === p.key));
    w.pacientes = (w.pacientes || []).filter(p => p.key !== key).concat(next ? [snapshot(next)] : []);
    (w.quitados = w.quitados || []).push(key);
    saveWeeks(all);
    refresh();
    notify(next ? 'Paciente omitido: entró otro en su lugar' : 'Paciente omitido (no hay más pacientes disponibles)');
  }

  function setWeekContacted(key, checked) { setContacted(key, checked); }
  function refreshWeek() { const box = document.getElementById('reactivationWeekBox'); if (box) box.outerHTML = renderWeekSection(box.open); }

  function weekRow(p) {
    const phone = p.telefono.length === 10 ? '57' + p.telefono : p.telefono;
    const msg = message({ nombre: p.nombre, dias: Math.floor((Date.now() - new Date(p.ultima + 'T12:00:00').getTime()) / 86400000), last: { servicio: p.servicio } });
    const wa = phone.length >= 9 ? `<a class="btn btn-sm rx-wa" href="https://wa.me/${phone}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp</a>` : '<span class="rx-muted">Sin teléfono</span>';
    const k = escHtml(p.key);
    const state = p.agendo ? '<span class="rx-ok">✓ Agendó</span>' : '';
    return `<div class="rx-row${p.contact || p.agendo ? ' rx-done' : ''}">
      <div class="rx-main"><strong>${escHtml(p.nombre)} ${state}</strong>
        <span class="rx-muted">${escHtml(p.telefono || '—')} · última visita ${escHtml(fmt(p.ultima))} · ${escHtml(p.servicio || '—')}</span></div>
      <div class="rx-actions">${p.agendo ? '' : wa}
        ${p.agendo ? '' : `<label class="rx-check"><input type="checkbox" ${p.contact ? 'checked' : ''} onchange="PanelReactivation.setWeekContacted('${k}', this.checked)"> Contactado${p.contact ? ` el ${escHtml(fmt(p.contact.fecha))}` : ''}</label>`}
        ${p.agendo ? '' : `<button type="button" class="btn btn-ghost btn-sm" title="Número equivocado, no desea contacto, etc." onclick="PanelReactivation.askOmitWeek('${k}')">Omitir</button>`}</div>
      ${_omitAsk === p.key ? `<div class="rx-omit">Omitir a ${escHtml(p.nombre)} y poner otro paciente:
        <button type="button" class="btn btn-sm" onclick="PanelReactivation.omitWeekPatient('${k}', false)">Solo esta semana</button>
        <button type="button" class="btn btn-sm" onclick="PanelReactivation.omitWeekPatient('${k}', true)">No volver a mostrarlo</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="PanelReactivation.askOmitWeek('${k}')">Cancelar</button></div>` : ''}
    </div>`;
  }

  function goalBar(label, value, goal, color) {
    const pct = goal ? Math.min(100, value / goal * 100) : 0;
    return `<div class="rx-goal"><div class="rx-goal-top"><span>${label}</span><strong>${value} / ${goal}</strong></div><div class="rx-bar"><div style="width:${pct}%;background:${value >= goal ? '#15803d' : color}"></div></div></div>`;
  }

  function renderWeekSection(open) {
    const s = weekStatus();
    if (!s) return '';
    const isMonday = new Date(todayStr() + 'T12:00:00').getDay() === 1;
    const prev = weekStatus(addDays(s.week, -7));
    const done = s.contactados >= s.size && s.agendados >= s.meta;
    const head = `<div class="rx-today">👤 Esta semana le toca a <b>${escHtml(s.responsable)}</b>${isMonday && s.contactados < s.size ? ' · 📅 hoy es lunes: contacta a los pacientes de esta lista' : ''}. Siguiente: ${escHtml(turnFor(addDays(s.week, 7)))}.</div>`;
    const prevTxt = prev && prev.total ? `<p class="rx-help">Semana pasada (${escHtml(prev.responsable)}): ${prev.contactados} de ${prev.total} contactados y ${prev.agendados} agendaron ${prev.agendados >= prev.meta ? '✅' : '(meta 3)'}.</p>` : '';
    const body = s.rows.length ? s.rows.map(weekRow).join('') : '<div class="daily-empty">No hay pacientes inactivos nuevos para esta semana: todos los de la lista se rotaron en las últimas semanas.</div>';
    return `<details class="daily-group rx-week" id="reactivationWeekBox" ${open !== false ? 'open' : ''}>
      <summary><span>M7 · Reactivación de la semana</span><strong>${done ? '✅' : `${s.contactados}/${s.size} · ${s.agendados}/${s.meta}`}</strong></summary>
      <div class="daily-group-body">
        ${head}
        <p class="rx-help">Lunes ${escHtml(fmt(s.week))}: contactar a estos ${s.size} pacientes inactivos y lograr que al menos ${s.meta} agenden. La lista y la persona a cargo cambian cada lunes (${TURNOS.join(' → ')}); no se repiten pacientes de las últimas ${ROTATE_WEEKS} semanas. "Agendó" se marca solo cuando el paciente tiene una cita desde esta semana.</p>
        ${goalBar('Contactados', s.contactados, s.size, '#2563eb')}
        ${goalBar('Agendaron', s.agendados, s.meta, '#eab308')}
        ${body}
        ${prevTxt}
      </div>
    </details>`;
  }

  // Resumen por semana para un mes (YYYY-MM), para el tablero de metas.
  function monthWeeks(month) {
    const all = weeks();
    // Una semana cuenta en el mes de su lunes.
    return Object.keys(all).filter(w => w.slice(0, 7) === month).sort().map(w => weekStatus(w)).filter(Boolean);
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
.rx-alert>summary span{color:#b45309}
.rx-week>summary span{color:#1d4ed8}
.rx-today{background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:10px;padding:8px 12px;font-size:.82rem;font-weight:600;margin:0 0 10px}
.rx-goal{margin:0 0 8px}
.rx-goal-top{display:flex;justify-content:space-between;font-size:.8rem;margin-bottom:3px}
.rx-bar{height:7px;border-radius:6px;background:var(--border);overflow:hidden}
.rx-bar>div{height:100%;border-radius:6px}
.rx-omit{flex-basis:100%;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:.8rem;background:var(--surface-2,#f8fafc);border-radius:8px;padding:8px 10px}
.rx-ok{font-size:.74rem;font-weight:700;color:#15803d;margin-left:6px}`;
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyles); else injectStyles();

  global.PanelReactivation = Object.freeze({ list, renderSection, renderWeekSection, weekStatus, monthWeeks, mondayOf, setWeekContacted, replaceWeekPatient, askOmitWeek, omitWeekPatient, omitPatient, restorePatient, toggleOmitted, turnFor, TURNOS, WEEK_SIZE, WEEK_GOAL, renderUnassignedSection, unassigned, unpaid, renderUnpaidSection, setContacted, toggleContacted, message });
})(window);
