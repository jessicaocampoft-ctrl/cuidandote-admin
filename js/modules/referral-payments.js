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
  function amountOf(c, r) { r = r || get(c.id); return !r ? 0 : r.tipo === 'pct' ? Math.round(num(c.precio) * r.valor / 100) : Math.round(r.valor); }
  const noShow = c => c.estadoCita === 'NO_ASISTIO' || /no asisti/i.test(String(c.estado || ''));

  // Pagos por referido de las citas que cuentan en Finanzas, entre dos fechas (incluidas).
  function items(from, to) {
    return citasReales().filter(c => { const f = normDate(c.fecha); return f && f >= from && f <= to && !noShow(c); })
      .map(c => { const r = get(c.id); return r ? { cita: c, quien: r.quien, tipo: r.tipo, valor: r.valor, monto: amountOf(c, r), pagada: c.estadoPago === 'PAGO_APROBADO' } : null; })
      .filter(x => x && x.monto > 0);
  }
  function total(from, to) { return items(from, to).reduce((s, x) => s + x.monto, 0); }
  function monthBounds(m, y, untilToday) {
    const p = `${y}-${String(m).padStart(2, '0')}`, end = `${p}-31`;
    return [`${p}-01`, untilToday && today() < end ? today() : end];
  }
  function monthTotal(m, y, untilToday) { return total(...monthBounds(m, y, untilToday)); }

  // ---------- campos (Nueva cita y detalle) ----------
  function fieldsHtml(p, r) {
    const other = r && !TEAM.includes(r.quien);
    return `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <select id="${p}RefQuien" onchange="PanelReferralPayments.onWho('${p}')" style="${FS}"><option value="">Nadie</option>${TEAM.map(t => `<option${r && r.quien === t ? ' selected' : ''}>${t}</option>`).join('')}<option value="${OTHER}"${other ? ' selected' : ''}>Otra persona…</option></select>
      <input id="${p}RefOtra" maxlength="60" placeholder="Nombre" value="${other ? h(r.quien) : ''}" style="${FS};width:150px;display:${other ? '' : 'none'}">
      <span id="${p}RefMontoWrap" style="display:${r ? 'inline-flex' : 'none'};gap:6px"><select id="${p}RefTipo" style="${FS}"><option value="valor">$ fijo</option><option value="pct"${r && r.tipo === 'pct' ? ' selected' : ''}>% de la cita</option></select>
      <input id="${p}RefValor" inputmode="decimal" value="${r ? h(r.valor) : DEFAULT_FEE}" style="${FS};width:95px"></span></div>`;
  }
  function onWho(p) {
    const v = $(p + 'RefQuien').value;
    $(p + 'RefOtra').style.display = v === OTHER ? '' : 'none';
    $(p + 'RefMontoWrap').style.display = v ? 'inline-flex' : 'none';
    $(p + 'RefQuien').dataset.manual = '1';
  }
  // {ok, value}: value es null cuando nadie refirió.
  function read(p) {
    const sel = $(p + 'RefQuien');
    if (!sel || !sel.value) return { ok: true, value: null };
    const quien = sel.value === OTHER ? $(p + 'RefOtra').value.trim() : sel.value;
    const tipo = $(p + 'RefTipo').value, raw = $(p + 'RefValor').value;
    const valor = tipo === 'pct' ? Number(String(raw).replace('%', '').replace(',', '.').trim()) : Math.round(num(raw));
    if (!quien) return { ok: false, error: 'Escribe quién refirió al paciente' };
    if (!(valor > 0)) return { ok: false, error: 'Escribe cuánto se le da a quien refirió' };
    if (tipo === 'pct' && valor > 100) return { ok: false, error: 'El porcentaje no puede pasar de 100' };
    return { ok: true, value: { quien, tipo, valor } };
  }
  function resetNew() { const b = $('ncReferidoBox'); if (b) b.innerHTML = fieldsHtml('nc', null); }

  // Origen "Referido de Natalia" + paciente nuevo: se propone Natalia con el valor habitual.
  function suggestFromOrigin() {
    const sel = $('ncRefQuien');
    if (!sel || sel.dataset.manual) return;
    const tel = digits($('ncPhone')?.value), name = String($('ncName')?.value || '').trim().toLowerCase();
    const known = (allData.citas || []).some(c => c.estado !== 'Cancelada' && ((tel.length >= 7 && digits(c.telefono) === tel) || (name && String(c.nombre || '').trim().toLowerCase() === name)));
    const auto = $('ncOrigen')?.value === 'Referido-Natalia' && !known;
    $('ncReferidoBox').innerHTML = fieldsHtml('nc', auto ? { quien: 'Natalia', tipo: 'valor', valor: DEFAULT_FEE } : null);
  }

  // ---------- detalle de la cita ----------
  function detailHtml(c) {
    const r = get(c.id), id = h(c.id);
    const inner = _editing === String(c.id)
      ? `<b style="font-size:.84rem">🤝 ¿Quién lo refirió y cuánto se le da?</b><div style="margin:8px 0">${fieldsHtml('det', r)}</div><button type="button" class="btn btn-teal btn-sm" onclick="PanelReferralPayments.saveDetail('${id}')">Guardar</button> <button type="button" class="btn btn-ghost btn-sm" onclick="PanelReferralPayments.edit('')">Cancelar</button>`
      : `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;font-size:.84rem"><span>${r ? `🤝 <b>Referido por ${h(r.quien)}</b> · se le da ${money(amountOf(c, r))}${r.tipo === 'pct' ? ` (${h(r.valor)}%)` : ''} · te queda ${money(Math.max(0, num(c.precio) - amountOf(c, r)))}` : '🤝 Sin pago por referido'}</span><button type="button" class="btn btn-ghost btn-sm" onclick="PanelReferralPayments.edit('${id}')">${r ? 'Cambiar' : 'Agregar'}</button></div>`;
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
    const list = items(...monthBounds(m, y, true));
    if (!list.length) return '';
    const by = {};
    list.forEach(x => { (by[x.quien] = by[x.quien] || []).push(x); });
    return `<details style="font-size:.82rem;padding:8px 10px;background:rgba(124,58,237,.05);border-radius:8px"><summary style="cursor:pointer;font-weight:700">🤝 A quién se le paga por referidos</summary>${Object.keys(by).sort().map(q => `<div style="margin-top:8px"><b>${h(q)}: ${money(by[q].reduce((s, x) => s + x.monto, 0))}</b>${by[q].map(x => `<div style="color:var(--muted)">${h(fmtDate(normDate(x.cita.fecha)))} · ${h(x.cita.nombre)} · ${money(x.monto)}${x.tipo === 'pct' ? ` (${h(x.valor)}%)` : ''}${x.pagada ? '' : ' · <span style="color:#b45309">el paciente no ha pagado</span>'}</div>`).join('')}</div>`).join('')}</details>`;
  }

  function init() { resetNew(); $('ncOrigen')?.addEventListener('change', suggestFromOrigin); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  global.PanelReferralPayments = Object.freeze({ get, put, amountOf, items, total, monthTotal, read, resetNew, onWho, suggestFromOrigin, detailHtml, edit, saveDetail, financeHtml });
})(window);
