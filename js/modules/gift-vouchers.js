/* Cuidándote Fisioterapia — bonos regalo.
 *
 * Alguien compra sesiones para regalárselas a otra persona. El bono queda
 * registrado con quién lo compró y para quién es; en "Hoy" se ven los bonos
 * pendientes por usar. Al agendar al beneficiario en Nueva cita el panel avisa
 * que tiene un bono, lo vincula a la cita y en Google Calendar el evento queda
 * con "Bono regalo <código> · regalo de <comprador>".
 *
 * El dinero cuenta el día que se vendió el bono (PanelPackageIncome lo suma) y
 * la cita del bono no se vuelve a sumar. Cada bono va en su propia clave de
 * AdminKV (bono_regalo_<id>) para que dos personas no se pisen los cambios.
 */
(function (global) {
  'use strict';

  const PREFIX = 'bono_regalo_';
  const START = '2026-12-01';
  const METHODS = ['Transferencia', 'Efectivo', 'Nequi', 'Daviplata', 'Tarjeta', 'Otro'];
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.84rem;padding:7px 9px;outline:none';
  const FSW = FS + ';width:100%;box-sizing:border-box;min-width:0';
  let _form = false, _showUsed = false, _busy = false, _selected = '', _dismissed = false, _marking = '';

  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const num = v => Math.max(0, Math.round(Number(String(v || '').replace(/[^\d]/g, '')) || 0));
  const digits = v => String(v || '').replace(/\D/g, '').slice(-10);
  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const dateOf = v => (typeof normDate === 'function' ? normDate(v) : String(v || '').slice(0, 10)) || '';
  function actor() { try { return String((currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || 'Administración'); } catch (_) { return 'Administración'; } }
  function citas() { try { return (global.allData && global.allData.citas) || (typeof allData !== 'undefined' ? allData.citas : []) || []; } catch (_) { return []; } }
  function citaById(id) { return citas().find(c => String(c.id) === String(id)) || null; }
  const cancelled = c => /cancel/i.test(String((c && (c.estadoCita || c.estado)) || ''));

  // ---------- datos ----------
  function kv() { return global.PanelStorage || { kvGet: k => localStorage.getItem(k), kvSet: (k, v) => localStorage.setItem(k, v) }; }
  function get(id) { try { const r = JSON.parse(kv().kvGet(PREFIX + id) || 'null'); return r && r.id ? r : null; } catch (_) { return null; } }
  function put(b) { kv().kvSet(PREFIX + b.id, JSON.stringify(b)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); }
  function all() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) { const r = get(k.slice(PREFIX.length)); if (r) out.push(r); }
    }
    return out.sort((a, b) => String(b.fechaCompra || '').localeCompare(String(a.fechaCompra || '')) || String(b.at || '').localeCompare(String(a.at || '')));
  }
  function newId() {
    const used = new Set(all().map(b => b.id));
    let id;
    do { id = 'BR-' + Date.now().toString(36).toUpperCase().slice(-4) + Math.floor(Math.random() * 36).toString(36).toUpperCase(); } while (used.has(id));
    return id;
  }

  // Usos que siguen en pie: una cita cancelada devuelve la sesión al bono.
  function activeUses(b) { return (b.usos || []).filter(u => { const c = citaById(u.citaId); return !c || !cancelled(c); }); }
  function remaining(b) { return Math.max(0, Number(b.sesiones || 1) - activeUses(b).length); }
  function status(b) {
    if (b.estado === 'ANULADO') return 'ANULADO';
    if (remaining(b) > 0) return b.vence && dateOf(b.vence) < todayStr() ? 'VENCIDO' : 'PENDIENTE';
    const t = todayStr();
    return activeUses(b).every(u => { const c = citaById(u.citaId); return dateOf(c ? c.fecha : u.fecha) <= t; }) ? 'USADO' : 'AGENDADO';
  }
  const LABEL = { PENDIENTE: 'Pendiente por usar', VENCIDO: 'Vencido sin usar', AGENDADO: 'Agendado', USADO: 'Usado', ANULADO: 'Anulado' };
  const COLOR = { PENDIENTE: '#b45309', VENCIDO: '#b91c1c', AGENDADO: '#2563eb', USADO: '#047857', ANULADO: '#64748b' };
  const perSession = b => Math.round(Number(b.valor || 0) / Math.max(1, Number(b.sesiones || 1)));

  function matches(b, p) {
    const tel = digits(p && p.telefono), name = plain(p && p.nombre);
    const bt = digits(b.beneficiario && b.beneficiario.telefono), bn = plain(b.beneficiario && b.beneficiario.nombre);
    return (tel.length >= 7 && tel === bt) || (!!name && name === bn);
  }
  function forBeneficiary(p) { return all().filter(b => b.estado !== 'ANULADO' && remaining(b) > 0 && matches(b, p)); }
  function forAppointment(cita) {
    if (!cita) return null;
    const id = String(cita.id);
    return all().find(b => b.estado !== 'ANULADO' && (b.usos || []).some(u => String(u.citaId) === id)) || null;
  }

  function use(id, cita) {
    const b = get(id);
    if (!b || !cita || !cita.id) return { ok: false, error: 'Bono no encontrado' };
    if ((b.usos || []).some(u => String(u.citaId) === String(cita.id))) return { ok: true, bono: b };
    if (remaining(b) <= 0) return { ok: false, error: `El bono ${b.id} ya no tiene sesiones disponibles` };
    b.usos = [...(b.usos || []), { citaId: String(cita.id), fecha: dateOf(cita.fecha || cita.date), hora: cita.hora || cita.time || '', at: new Date().toISOString(), por: actor() }];
    put(b);
    return { ok: true, bono: b };
  }
  function unlink(id, citaId) {
    const b = get(id); if (!b) return;
    if (!confirm(`¿Quitar esta cita del bono ${b.id}? La sesión vuelve a quedar disponible.`)) return;
    b.usos = (b.usos || []).filter(u => String(u.citaId) !== String(citaId));
    put(b); refresh(); refreshDetail(citaId);
    notify('Cita desvinculada del bono');
  }

  // ---------- marcar como usado a mano ----------
  // Citas ya hechas de quien recibe o de quien compró, desde la compra. Vincular la cita evita sumar dos veces el dinero.
  function doneAppointments(b) {
    const from = dateOf(b.fechaCompra), to = todayStr();
    return citas().filter(c => { const f = dateOf(c.fecha); return f && f >= from && f <= to && !cancelled(c) && !/no.?(asisti|show)/i.test(String(c.estadoCita || c.estado || '')) && !forAppointment(c) && (matches(b, c) || matches({ beneficiario: b.comprador }, c)); })
      .sort((x, y) => (dateOf(x.fecha) + (x.hora || '')).localeCompare(dateOf(y.fecha) + (y.hora || '')));
  }
  function startMark(id) { _marking = id || ''; refresh(); }
  function markWithAppointment(id, citaId) {
    const r = use(id, citaById(citaId));
    if (!r.ok) { notify(r.error, 'err'); return; }
    _marking = ''; refresh(); notify(`Bono ${id} marcado como usado`);
  }
  function markUsed(id) {
    const fecha = dateOf($('grUsoFecha')?.value), b = get(id); if (!b) return;
    if (!fecha || fecha > todayStr() || fecha < dateOf(b.fechaCompra)) { notify('Revisa la fecha en que se usó', 'err'); return; }
    const r = use(id, { id: 'manual-' + Date.now().toString(36), fecha });
    if (!r.ok) { notify(r.error, 'err'); return; }
    _marking = ''; refresh(); notify(`Bono ${id} marcado como usado`);
    if (typeof logChange === 'function') logChange('Bono regalo', `${id} marcado como usado el ${fecha}`);
  }
  const isManual = u => String(u.citaId).startsWith('manual-');
  function undoUsed(id, useId) {
    const b = get(id); if (!b || !confirm('¿Deshacer? El bono vuelve a quedar sin usar.')) return;
    b.usos = (b.usos || []).filter(u => String(u.citaId) !== String(useId)); put(b); refresh();
  }
  function markHtml(b) {
    const list = doneAppointments(b);
    return `<div style="flex-basis:100%;padding:10px;border:1px solid var(--border);border-radius:9px;background:var(--s2);font-size:.8rem">
      ${list.length ? `<b>¿En qué cita lo usó?</b><div style="display:flex;gap:6px;flex-wrap:wrap;margin:7px 0 10px">${list.map(c => `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelGiftVouchers.markWithAppointment('${h(b.id)}','${h(c.id)}')">${h(dateOf(c.fecha))} ${h(c.hora || '')} · ${h(c.nombre)} · ${h(c.servicio || '')}</button>`).join('')}</div><b>Si no es ninguna, ¿qué día lo usó?</b>` : '<b>¿Qué día lo usó?</b>'}
      <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center;margin-top:7px"><input type="date" id="grUsoFecha" aria-label="Fecha en que se usó" value="${todayStr()}" min="${h(dateOf(b.fechaCompra))}" max="${todayStr()}" style="${FS}"><button type="button" class="btn btn-teal btn-sm" onclick="PanelGiftVouchers.markUsed('${h(b.id)}')">Guardar como usado</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelGiftVouchers.startMark('')">Cancelar</button></div>
    </div>`;
  }

  // ---------- ingreso (lo usa PanelPackageIncome) ----------
  function entries(b) {
    const f = dateOf(b.fechaCompra), v = Number(b.valor || 0);
    return b.estado !== 'ANULADO' && f >= START && v > 0 ? [{ fecha: f, valor: v }] : [];
  }
  function received(from, to) { return all().reduce((s, b) => s + entries(b).filter(a => a.fecha >= from && a.fecha <= to).reduce((t, a) => t + a.valor, 0), 0); }
  // Citas pagadas con un bono vendido desde START: su valor ya entró con el bono.
  function coveredIds() {
    const ids = new Set();
    all().forEach(b => { if (entries(b).length) (b.usos || []).forEach(u => ids.add(String(u.citaId))); });
    return ids;
  }
  function financialSummary(cita) {
    const b = forAppointment(cita); if (!b) return null;
    return { kind: 'paid', label: `Bono regalo ${b.id} · regalo de ${b.comprador?.nombre || '—'}`, price: perSession(b), paidAmount: perSession(b), appointmentBalance: 0, giftVoucher: b };
  }

  // ---------- registrar ----------
  function serviceOptions(sel) {
    const opts = [...document.querySelectorAll('#ncServiceMain option')].map(o => o.value).filter(v => v && v !== '__planes__');
    const list = opts.length ? opts : ['Descarga Muscular Completa', 'Ritual Cuidándote', 'Cuidándote Profundo Premium', 'Pausa Cuidándote', 'Valoración Funcional'];
    if (sel && !list.includes(sel)) list.unshift(sel);
    return list.map(v => `<option value="${h(v)}"${v === sel ? ' selected' : ''}>${h(v)}</option>`).join('');
  }
  function formHtml() {
    const L = (t, inner) => `<label style="font-size:.74rem;color:var(--muted);display:grid;gap:3px">${t}${inner}</label>`;
    const FS = FSW;
    return `<div style="margin:8px 0 12px;padding:12px;border:1px solid rgba(234,179,8,.45);border-radius:10px;background:#fffbeb">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:9px">
        ${L('Compró (nombre) *', `<input id="grCompNom" style="${FS}" placeholder="Quien paga el bono">`)}
        ${L('Teléfono de quien compró', `<input id="grCompTel" inputmode="tel" style="${FS}" placeholder="3xx xxx xxxx">`)}
        ${L('Para (beneficiario) *', `<input id="grBenNom" style="${FS}" placeholder="Quien recibe el regalo">`)}
        ${L('Teléfono del beneficiario', `<input id="grBenTel" inputmode="tel" style="${FS}" placeholder="Para invitarle a agendar">`)}
        ${L('Servicio *', `<select id="grServ" style="${FS}">${serviceOptions('')}</select>`)}
        ${L('Sesiones', `<input id="grSes" type="number" min="1" max="20" value="1" style="${FS}">`)}
        ${L('Valor pagado *', `<input id="grVal" inputmode="numeric" style="${FS}" placeholder="$0">`)}
        ${L('Medio de pago', `<select id="grMedio" style="${FS}">${METHODS.map(m => `<option>${m}</option>`).join('')}</select>`)}
        ${L('Fecha de compra', `<input id="grFecha" type="date" value="${todayStr()}" style="${FS}">`)}
        ${L('Vence (opcional)', `<input id="grVence" type="date" style="${FS}">`)}
      </div>
      ${L('Mensaje o nota (opcional)', `<input id="grNota" style="${FS};margin-top:9px" placeholder="Ej: Feliz Navidad, mamá">`)}
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button type="button" class="btn btn-primary btn-sm" onclick="PanelGiftVouchers.save()">Guardar bono</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelGiftVouchers.openForm(false)">Cancelar</button></div>
    </div>`;
  }
  function save() {
    if (_busy) return;
    const comp = { nombre: $('grCompNom').value.trim(), telefono: digits($('grCompTel').value) };
    const ben = { nombre: $('grBenNom').value.trim(), telefono: digits($('grBenTel').value) };
    const valor = num($('grVal').value), sesiones = Math.max(1, parseInt($('grSes').value || '1', 10) || 1);
    if (!comp.nombre) { notify('Escribe quién compró el bono', 'err'); return; }
    if (!ben.nombre) { notify('Escribe para quién es el bono', 'err'); return; }
    if (!valor) { notify('Escribe cuánto pagó por el bono', 'err'); return; }
    _busy = true;
    try {
      const b = { id: newId(), comprador: comp, beneficiario: ben, servicio: $('grServ').value, sesiones, valor, medioPago: $('grMedio').value, fechaCompra: $('grFecha').value || todayStr(), vence: $('grVence').value || '', nota: $('grNota').value.trim(), estado: 'ACTIVO', usos: [], creadoPor: actor(), at: new Date().toISOString() };
      put(b);
      _form = false; refresh();
      notify(`🎁 Bono ${b.id} registrado para ${ben.nombre}`);
      if (typeof logChange === 'function') logChange('Bono regalo', `${b.id} · ${comp.nombre} → ${ben.nombre} · ${b.servicio} · ${money(valor)}`);
    } finally { _busy = false; }
  }
  function annul(id) {
    const b = get(id); if (!b) return;
    if (!confirm(`¿Anular el bono ${b.id} de ${b.beneficiario?.nombre}? Deja de contar en Finanzas.`)) return;
    put({ ...b, estado: 'ANULADO', anuladoPor: actor(), anuladoAt: new Date().toISOString() });
    refresh();
  }

  // ---------- WhatsApp ----------
  function waUrl(phone, msg) { const d = digits(phone); return d.length === 10 ? `https://wa.me/57${d}?text=${encodeURIComponent(msg)}` : ''; }
  function inviteUrl(b) {
    const first = String(b.beneficiario?.nombre || '').split(/\s+/)[0] || '';
    const ses = Number(b.sesiones || 1) > 1 ? `${remaining(b)} sesiones de *${b.servicio}*` : `una sesión de *${b.servicio}*`;
    return waUrl(b.beneficiario?.telefono, `Hola ${first}! 🎁 ${b.comprador?.nombre || 'Alguien especial'} te regaló ${ses} en Cuidándote Fisioterapia.${b.nota ? `\n\n"${b.nota}"` : ''}\n\nCuéntanos qué día y hora te queda bien para agendarla 😊${b.vence ? `\nTu bono es válido hasta el ${dateOf(b.vence)}.` : ''}\n\nCódigo: ${b.id}`);
  }
  function buyerUrl(b) {
    const first = String(b.comprador?.nombre || '').split(/\s+/)[0] || '';
    return waUrl(b.comprador?.telefono, `Hola ${first}! 😊 Te confirmamos tu bono regalo ${b.id} para ${b.beneficiario?.nombre}: ${b.servicio}${Number(b.sesiones) > 1 ? ` (${b.sesiones} sesiones)` : ''}. ¡Gracias por regalar bienestar! — Cuidándote Fisioterapia`);
  }

  // ---------- Hoy ----------
  function row(b) {
    const st = status(b), left = remaining(b);
    const uses = activeUses(b).map(u => { if (isManual(u)) return `${h(dateOf(u.fecha))} (marcado a mano${u.por ? ' por ' + h(u.por) : ''}) <a href="#" onclick="event.preventDefault();PanelGiftVouchers.undoUsed('${h(b.id)}','${h(u.citaId)}')" style="color:var(--muted)">Deshacer</a>`; const c = citaById(u.citaId); return `${dateOf(c ? c.fecha : u.fecha)} ${h(c ? c.hora : u.hora || '')}`; });
    const inv = inviteUrl(b), buy = buyerUrl(b);
    return `<div style="border:1px solid var(--border);border-left:3px solid ${COLOR[st]};border-radius:9px;padding:10px;margin-top:8px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
      <div style="min-width:220px;flex:1">
        <b>🎁 ${h(b.beneficiario?.nombre)}</b> <span style="font-size:.72rem;color:${COLOR[st]};font-weight:700">· ${LABEL[st]}</span>
        <div style="font-size:.76rem;color:var(--muted);margin-top:3px">Regalo de <b>${h(b.comprador?.nombre)}</b>${b.comprador?.telefono ? ' · ' + h(b.comprador.telefono) : ''} · ${h(b.id)}</div>
        <div style="font-size:.76rem;margin-top:3px">${h(b.servicio)} · ${Number(b.sesiones || 1) > 1 ? `${left} de ${b.sesiones} sesiones por usar` : (left ? 'sin usar' : '1 sesión')} · ${money(b.valor)} (${h(b.medioPago || '')}, ${h(dateOf(b.fechaCompra))})${b.vence ? ' · vence ' + h(dateOf(b.vence)) : ''}</div>
        ${uses.length ? `<div style="font-size:.74rem;color:#2563eb;margin-top:3px">Usos: ${uses.join(', ')}</div>` : ''}
        ${b.nota ? `<div style="font-size:.72rem;color:var(--muted);margin-top:3px;font-style:italic">"${h(b.nota)}"</div>` : ''}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${left > 0 && st !== 'ANULADO' ? `<button type="button" class="btn btn-primary btn-sm" onclick="PanelGiftVouchers.schedule('${h(b.id)}')">📅 Agendar</button>` : ''}
        ${left > 0 && st !== 'ANULADO' ? `<button type="button" class="btn btn-teal btn-sm" onclick="PanelGiftVouchers.startMark('${h(b.id)}')">✓ Ya se usó</button>` : ''}
        ${left > 0 && inv && st !== 'ANULADO' ? `<a class="btn btn-ghost btn-sm" href="${h(inv)}" target="_blank" rel="noopener">WhatsApp beneficiario</a>` : ''}
        ${buy && st !== 'ANULADO' ? `<a class="btn btn-ghost btn-sm" href="${h(buy)}" target="_blank" rel="noopener">WhatsApp comprador</a>` : ''}
        ${st !== 'ANULADO' && !activeUses(b).length ? `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelGiftVouchers.annul('${h(b.id)}')">Anular</button>` : ''}
      </div>
      ${_marking === b.id && left > 0 ? markHtml(b) : ''}
    </div>`;
  }
  function renderSection(open) {
    const list = all(), pend = list.filter(b => ['PENDIENTE', 'VENCIDO'].includes(status(b)));
    const rest = list.filter(b => !['PENDIENTE', 'VENCIDO'].includes(status(b)));
    return `<details class="daily-group" id="giftVoucherBox" ${open || pend.length || _form ? 'open' : ''}>
      <summary><span>🎁 Bonos regalo pendientes</span><strong>${pend.length}</strong></summary>
      <div class="daily-group-body">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><span style="font-size:.76rem;color:var(--muted)">Sesiones regaladas que aún no se usan. Al agendar al beneficiario se vinculan solas.</span><span style="display:flex;gap:6px"><button type="button" class="btn btn-ghost btn-sm" onclick="PanelGiftVouchers.sync(true)">Actualizar</button><button type="button" class="btn btn-primary btn-sm" onclick="PanelGiftVouchers.openForm(true)">+ Registrar bono</button></span></div>
        ${_form ? formHtml() : ''}
        ${pend.length ? pend.map(row).join('') : '<div class="daily-empty">No hay bonos regalo pendientes.</div>'}
        ${rest.length ? `<button type="button" class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="PanelGiftVouchers.toggleUsed()">${_showUsed ? 'Ocultar' : 'Ver'} agendados, usados y anulados (${rest.length})</button>${_showUsed ? rest.map(row).join('') : ''}` : ''}
      </div>
    </details>`;
  }
  function refresh() { const b = $('giftVoucherBox'); if (b) b.outerHTML = renderSection(b.open); }
  function openForm(on) { _form = !!on; refresh(); if (on) setTimeout(() => $('grCompNom')?.focus(), 30); }
  function toggleUsed() { _showUsed = !_showUsed; refresh(); }
  async function sync(manual) {
    if (global.PanelStorage?._flushKV && await global.PanelStorage._flushKV() === false) { if (manual) notify('No hay conexión para actualizar', 'err'); return; }
    await global.PanelStorage?.loadAdminKV?.();
    if (manual || (!_form && !_marking)) refresh();
  }

  // ---------- Nueva cita ----------
  function ensureBookingBox() {
    let wrap = $('ncGiftWrap');
    if (wrap) return wrap;
    const anchor = $('ncPackageWrap'); if (!anchor) return null;
    wrap = document.createElement('div');
    wrap.className = 'field'; wrap.id = 'ncGiftWrap'; wrap.style.display = 'none';
    wrap.innerHTML = '<label>🎁 Bono regalo</label><div id="ncGiftChoices" style="display:grid;gap:7px"></div><p id="ncGiftHelp" style="font-size:.74rem;color:var(--muted);margin-top:5px"></p>';
    anchor.insertAdjacentElement('afterend', wrap);
    return wrap;
  }
  function refreshForBooking() {
    const wrap = ensureBookingBox(); if (!wrap) return;
    const p = { nombre: ($('ncName')?.value || '').trim(), telefono: ($('ncPhone')?.value || '').trim() };
    const list = (p.nombre || p.telefono) ? forBeneficiary(p) : [];
    if (_selected && !list.some(b => b.id === _selected)) _selected = '';
    // Igual que con los paquetes: si tiene un solo bono, se vincula solo.
    if (!_selected && !_dismissed && list.length === 1 && !$('ncPackageLink')?.value) { selectForBooking(list[0].id); return; }
    const choices = $('ncGiftChoices');
    choices.innerHTML = list.map(b => `<button type="button" class="package-link-option" data-gift-id="${h(b.id)}" onclick="PanelGiftVouchers.selectForBooking(this.dataset.giftId)" style="text-align:left;padding:10px 12px;border:1px solid ${_selected === b.id ? '#ca8a04' : 'rgba(234,179,8,.5)'};border-radius:9px;background:${_selected === b.id ? '#fef3c7' : '#fffbeb'};color:var(--ink);cursor:pointer">
        <strong>🎁 Tiene un bono regalo de ${h(b.comprador?.nombre)}</strong><br>
        <span>${h(b.servicio)} · ${remaining(b)} sesión${remaining(b) === 1 ? '' : 'es'} por usar · ${h(b.id)} · ${_selected === b.id ? 'Se usará en esta cita' : 'Clic para usarlo en esta cita'}</span>
      </button>`).join('')
      + (list.length ? `<button type="button" class="package-link-option" onclick="PanelGiftVouchers.selectForBooking('')" style="text-align:left;padding:8px 12px;border:1px dashed var(--border);border-radius:10px;background:transparent;color:var(--muted);font:600 .78rem var(--font-b);cursor:pointer">No usar bono en esta cita</button>` : '');
    wrap.style.display = list.length ? 'block' : 'none';
    $('ncGiftHelp').textContent = _selected ? 'La cita queda pagada con el bono y en Google Calendar se anota quién lo regaló.' : (list.length ? 'Elige el bono si esta cita es la sesión regalada.' : '');
  }
  function selectForBooking(id) {
    _selected = id || '';
    _dismissed = !_selected;
    const b = _selected ? get(_selected) : null;
    if (b) {
      const pkg = $('ncPackageLink');
      if (pkg && pkg.value && global.PanelAppointmentCreate?.selectPackageForAppointment) global.PanelAppointmentCreate.selectPackageForAppointment('');
      const sel = $('ncServiceMain');
      if (sel && [...sel.options].some(o => o.value === b.servicio) && sel.value !== b.servicio) { sel.value = b.servicio; try { global.onServiceMainChange?.(); } catch (_) {} }
      const price = $('ncPrice'); if (price) { price.value = money(perSession(b)); try { global.calcDescuento?.(); } catch (_) {} }
    }
    refreshForBooking();
  }
  function selectedForBooking() { const b = _selected ? get(_selected) : null; return b && remaining(b) > 0 ? b : null; }
  function bookingNotes(b, notes) { return [`🎁 Bono regalo ${b.id} · regalo de ${b.comprador?.nombre || ''}${b.comprador?.telefono ? ' (' + b.comprador.telefono + ')' : ''}`, notes].filter(Boolean).join(' · '); }
  function resetBooking() { _selected = ''; _dismissed = false; _lastKey = ''; const w = $('ncGiftWrap'); if (w) { w.style.display = 'none'; $('ncGiftChoices').innerHTML = ''; } }
  function schedule(id) {
    const b = get(id); if (!b) return;
    const ac = global.PanelAppointmentCreate;
    if (!ac?.agendarDesdePacienteRec && typeof global.agendarDesdePaciente !== 'function') { notify('Abre Nueva cita para agendar', 'err'); return; }
    (ac?.agendarDesdePacienteRec || global.agendarDesdePaciente)(encodeURIComponent(b.beneficiario?.nombre || ''), encodeURIComponent(b.beneficiario?.telefono || ''), '');
    setTimeout(() => selectForBooking(b.id), 60);
  }

  // ---------- detalle de la cita ----------
  function detailHtml(c) {
    const b = forAppointment(c);
    if (b) return `<div id="grBox" style="margin-top:10px;padding:10px 12px;border:1px solid rgba(234,179,8,.5);background:#fffbeb;border-radius:9px;font-size:.82rem;line-height:1.55"><strong>🎁 Bono regalo ${h(b.id)}</strong> · regalo de <b>${h(b.comprador?.nombre)}</b>${b.comprador?.telefono ? ' (' + h(b.comprador.telefono) + ')' : ''}<br>${h(b.servicio)} · pagado ${money(b.valor)} el ${h(dateOf(b.fechaCompra))}${Number(b.sesiones) > 1 ? ` · ${remaining(b)} de ${b.sesiones} sesiones por usar` : ''} <button type="button" class="btn btn-ghost btn-sm" style="margin-left:6px" onclick="PanelGiftVouchers.unlink('${h(b.id)}','${h(c.id)}')">Quitar de esta cita</button></div>`;
    const list = cancelled(c) ? [] : forBeneficiary({ nombre: c.nombre, telefono: c.telefono });
    if (!list.length) return '<div id="grBox"></div>';
    return `<div id="grBox" style="margin-top:10px;padding:10px 12px;border:1px dashed rgba(202,138,4,.6);background:#fffbeb;border-radius:9px;font-size:.82rem">${list.map(b => `🎁 ${h(c.nombre)} tiene un bono regalo de <b>${h(b.comprador?.nombre)}</b> (${h(b.servicio)}, ${h(b.id)}) <button type="button" class="btn btn-primary btn-sm" style="margin-left:6px" onclick="PanelGiftVouchers.linkExisting('${h(b.id)}','${h(c.id)}')">Usar en esta cita</button>`).join('<br>')}</div>`;
  }
  function refreshDetail(citaId) { const box = $('grBox'), c = citaById(citaId); if (box && c) box.outerHTML = detailHtml(c); }
  function linkExisting(id, citaId) {
    const c = citaById(citaId), r = use(id, c);
    if (!r.ok) { notify(r.error, 'err'); return; }
    refreshDetail(citaId); refresh();
    notify(`Cita vinculada al bono ${id}. (El evento ya creado en Google Calendar no cambia.)`);
  }

  // Si se escribe el nombre o el teléfono a mano en Nueva cita, también avisa.
  let _lastKey = '';
  document.addEventListener('change', e => {
    if (!['ncName', 'ncPhone'].includes(e.target && e.target.id)) return;
    const key = plain($('ncName')?.value) + '|' + digits($('ncPhone')?.value);
    if (key === _lastKey) return;
    _lastKey = key; _dismissed = false; refreshForBooking();
  });

  global.PanelGiftVouchers = Object.freeze({
    START, all, get, remaining, status, forBeneficiary, forAppointment, use, unlink, entries, received, coveredIds, financialSummary,
    renderSection, refresh, openForm, toggleUsed, sync, save, annul, schedule, startMark, markUsed, markWithAppointment, undoUsed,
    refreshForBooking, selectForBooking, selectedForBooking, bookingNotes, resetBooking,
    detailHtml, linkExisting, _test: { put, inviteUrl, buyerUrl, perSession }
  });
})(window);
