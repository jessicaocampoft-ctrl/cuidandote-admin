/* Cuidándote Fisioterapia — relacionar cada pago recibido con su cita o paquete.
 *
 * Vive dentro de "Pagos recibidos" (received-payments.js le pasa sus datos).
 * Relacionar solo anota a qué corresponde el pago. Registrar el pago en la cita es
 * otro botón, aparece solo si la cita no figura pagada y siempre pide confirmación.
 */
(function (global) {
  'use strict';

  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const tel = v => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-10) : ''; };
  const num = v => Number(parsePrecio(v || 0)) || 0;
  const LEVELS = [['clara', 'Coincidencia clara'], ['dudosa', 'Dudosas: elige tú'], ['ninguna', 'Sin coincidencia']];
  const WARN = { disputada: 'Otro pago también coincide con esta cita. Revisa cuál es.', yaAnotado: 'Ese abono ya está anotado: no se suma otra vez.' };

  let X = null;                    // { S, render, post, notify, money, dayName, time, label, detail }
  let U = fresh();
  let _loading = null;
  function fresh() { return { key: '', data: null, props: {}, ready: false, warn: '', pick: {}, search: {}, chosen: {}, open: { clara: true, dudosa: true }, pend: {}, more: {} }; }

  // ---------- datos del panel ----------
  function pagosRegistrados() { try { return operationsData?.pagos || []; } catch (_) { return []; } }
  function collect() {
    const auto = new Set();
    pagosRegistrados().forEach(p => { if (/autom/i.test(p.MedioPago || '') && p.EstadoPago === 'PAGO_APROBADO') auto.add(String(p.CitaID)); });
    // Citas con algún pago anotado: en la hoja Pagos o con el medio escrito en la cita.
    const noted = new Set(pagosRegistrados().filter(p => !/rechaz/i.test(p.EstadoPago || '')).map(p => String(p.CitaID)));
    const method = v => v && !/^(pendiente|pago)[ _]|^comprobante|^no.requiere|^reembols/i.test(v);
    const citas = [], byId = new Map(), sesiones = [];
    const dura = c => { try { return Number(_getServiceDurationJS(c.servicio || '')) || 0; } catch (_) { return 0; } };
    citasReales().forEach(c => {
      if (!c.id || c._esEvento) return;
      // Se ignora si ya fue atendida: aquí solo importa lo del pago.
      const s = global.PanelPackages.getAppointmentFinancialSummary({ ...c, estado: '', estadoCita: '', pago: '' });
      if (s.giftVoucher || s.kind === 'package-covered' || s.kind === 'package-balance') { if (!s.giftVoucher && c.estadoCita !== 'NO_ASISTIO') sesiones.push({ paciente: c.nombre || '', fecha: normDate(c.fecha), hora: c.hora || '', dura: dura(c) }); return; }
      const paid = s.kind === 'paid' || s.kind === 'package-session-paid', review = s.kind === 'under-review';
      const x = { id: String(c.id), nombre: c.nombre || '', tel: tel(c.telefono), fecha: normDate(c.fecha), hora: c.hora || '', dura: c.estadoCita === 'NO_ASISTIO' ? 0 : dura(c), servicio: c.servicio || '', precio: Number(s.price) || 0,
        falta: paid ? 0 : review ? Number(s.price) || 0 : Number(s.appointmentBalance ?? s.price) || 0,
        pagada: !paid ? (review ? 'revision' : 'no') : auto.has(String(c.id)) || /autom/i.test(c.pago || '') ? 'auto' : 'si', anotado: noted.has(String(c.id)) || !!method(String(c.pago || '').trim()), noAsistio: c.estadoCita === 'NO_ASISTIO' };
      citas.push(x); byId.set(x.id, x);
    });
    const paquetes = global.PanelPackages._getPkAsignados().filter(p => p.modalidadPago !== 'PAGO_POR_SESION').map(p => {
      const total = num(p.valorTotal ?? p.precio), abonos = (p.abonos || []).map(a => ({ fecha: normDate(a.fecha), valor: Number(a.valor) || 0, ref: a.pagoRecibido || '' }));
      const first = Number(p.abonado || 0) - abonos.reduce((s, a) => s + a.valor, 0);
      if (first > 0 && p.fechaCompra) abonos.push({ fecha: normDate(p.fechaCompra), valor: first, ref: '' });
      const cuota = (p.cuotas || []).find(c => c.estado !== 'PAGADA');
      return { id: String(p.id), nombre: p.nombre || 'Paquete', paciente: p.paciente || '', tel: tel(p.telefono), total, saldo: Math.max(0, total - Number(p.abonado || 0)), cuota: cuota ? Math.max(0, Number(cuota.valor || 0) - Number(cuota.pagado || 0)) : 0, fecha: normDate(p.fechaCompra), abonos };
    }).filter(p => p.total > 0);
    return { citas, byId, sesiones, paquetes, pkById: new Map(paquetes.map(p => [p.id, p])) };
  }
  function linkedTo() { const m = {}; X.S.relaciones.forEach(r => r.destinos.forEach(d => { const k = d.tipo + '|' + d.id; m[k] = (m[k] || 0) + Number(d.valor || 0); })); return m; }
  // Al escribir o marcar solo cambia la pantalla: no hace falta volver a comparar todo.
  function repaint() { U.keep = true; X.render(); U.keep = false; }
  function refresh() {
    if (U.keep && U.data) return;
    U.data = collect();
    U.props = global.PanelPaymentMatch.match({ pagos: [...X.S.rows.values()].filter(p => p.estado === 'CONFIRMADO' || p.estado === 'PENDIENTE').map(p => X.S.names.has(p.id) ? { ...p, nombre: X.S.names.get(p.id) } : p), citas: U.data.citas, paquetes: U.data.paquetes, sesiones: U.data.sesiones, relaciones: X.S.relaciones });
  }
  async function prepare() {
    if (_loading) return _loading;
    _loading = (async () => {
      U.warn = '';
      try { await global.PanelPayments?.loadOperationsData?.({ force: true }); } catch (_) {}
      if (!pagosRegistrados().length) U.warn = 'No pude cargar los pagos que ya están registrados en las citas. Los saldos pueden salir mal; actualiza antes de registrar.';
      U.ready = true; _loading = null; X.render();
    })();
    return _loading;
  }

  // ---------- pantalla ----------
  const btn = (act, text, attrs, cls) => `<button type="button" class="btn ${cls || 'btn-ghost'} btn-sm" data-rl="${act}" ${attrs || ''}${X.S.busy ? ' disabled' : ''}>${text}</button>`;
  const PAID = { no: 'sin pagar', revision: 'comprobante en revisión', auto: 'figura pagada, aprobada sola por el sistema', si: 'ya figura pagada' };
  const paidText = c => c.pagada === 'si' && !c.anotado ? 'figura pagada, sin un pago anotado' : PAID[c.pagada];
  const difText = v => `Diferencia: pagó ${X.money(Math.abs(v))} ${v > 0 ? 'de más' : 'de menos'}`;
  const pad = t => String(t || '').padStart(5, '0');
  const range = c => { const m = /^(\d{1,2}):(\d{2})/.exec(c.hora || ''); if (!m || !c.dura) return X.time(pad(c.hora)); const e = +m[1] * 60 + +m[2] + c.dura; const a = X.time(pad(m[1] + ':' + m[2])), b = X.time(pad((Math.floor(e / 60) % 24) + ':' + String(e % 60).padStart(2, '0'))); return `de ${a.slice(-5) === b.slice(-5) ? a.slice(0, -6) : a} a ${b}`; };
  function destText(d) {
    if (d.tipo === 'paquete') { const k = U.data.pkById.get(d.id); return `<strong>${h(d.paciente || k?.paciente || 'Paquete')}</strong> · ${h(k?.nombre || 'Paquete')} · ${X.money(d.valor)}${k?.saldo > 0 ? ` · le faltan ${X.money(k.saldo)}` : ''}`; }
    const c = U.data.byId.get(d.id);
    return c ? `<strong>${h(c.nombre)}</strong> · ${h(X.dayName(c.fecha))}, ${h(range(c))} · ${h(c.servicio)} · ${X.money(d.valor)} · ${paidText(c)}` : `<strong>${h(d.paciente || 'Cita')}</strong> · ${X.money(d.valor)} · cita no visible en el panel`;
  }
  function optionText(o) {
    const paid = o.destinos.length && o.destinos.every(d => d.tipo === 'cita' && ['si', 'auto'].includes(U.data.byId.get(d.id)?.pagada));
    return `${o.destinos.map(d => `<div>${destText(d)}</div>`).join('')}<div class="team-muted">${h(o.motivo)}.</div>
      ${o.dif ? `<span class="rp-tag">${difText(o.dif)}</span>` : ''}${o.avisos.map(a => `<span class="rp-tag">${WARN[a]}</span>`).join('')}${paid ? '<span class="rp-tag">Ya figura pagada: solo se relaciona, sin cobrar otra vez.</span>' : ''}`;
  }
  const head = p => `<div class="rl-head"><div><div class="rp-name">${h(X.label(p))}</div><div class="team-muted">${h(X.dayName(p.fecha))} · ${X.detail(p)}</div></div><div class="rp-value">${X.money(p.valor)}</div></div>`;

  function searchHtml(p) {
    const q = plain(U.search[p.id]), used = linkedTo(), chosen = U.chosen[p.id] || [], isOn = k => chosen.includes(k);
    const left = p.valor - assign(p).reduce((s, d) => s + d.valor, 0);
    let rows = [];
    if (q.length >= 2 || chosen.length) {
      const far = c => Math.abs(Date.parse(c.fecha) - Date.parse(p.fecha));
      rows = [
        ...U.data.paquetes.filter(k => isOn('paquete|' + k.id) || (q.length >= 2 && plain(k.paciente).includes(q))).map(k => ({ k: 'paquete|' + k.id, html: `<strong>${h(k.paciente)}</strong> · ${h(k.nombre)} · ${k.saldo > 0 ? `le faltan ${X.money(k.saldo)}` : 'pagado'}` })),
        ...U.data.citas.filter(c => isOn('cita|' + c.id) || (q.length >= 2 && plain(c.nombre).includes(q) && c.precio - (used['cita|' + c.id] || 0) > 0)).sort((a, b) => far(a) - far(b)).slice(0, 12).map(c => ({ k: 'cita|' + c.id, html: `<strong>${h(c.nombre)}</strong> · ${h(X.dayName(c.fecha))}, ${h(X.time(c.hora))} · ${X.money(c.falta || c.precio)} · ${paidText(c)}` }))
      ];
    }
    return `<div class="rl-find"><input class="rp-input" type="search" data-rl-search="${h(p.id)}" value="${h(U.search[p.id] || '')}" placeholder="Busca al paciente…" aria-label="Buscar paciente para el pago de ${h(X.label(p))}">
      ${rows.map(r => `<label class="rl-opt"><input type="checkbox" data-rl-choose="${h(p.id)}" value="${h(r.k)}"${isOn(r.k) ? ' checked' : ''}><span>${r.html}</span></label>`).join('')}
      ${q.length >= 2 && !rows.length ? '<div class="team-muted">No encontré citas ni paquetes con ese nombre.</div>' : ''}
      ${chosen.length ? `<div class="team-muted">${left > 0 ? `Quedan ${X.money(left)} de este pago sin relacionar.` : 'El pago queda completo.'}</div>${btn('linkSearch', 'Relacionar', `data-id="${h(p.id)}"`, 'btn-teal')}` : ''}</div>`;
  }
  // Reparte el pago entre lo elegido, en el orden en que lo marcó.
  function assign(p) {
    let left = p.valor; const used = linkedTo();
    return (U.chosen[p.id] || []).map(k => {
      const i = k.indexOf('|'), tipo = k.slice(0, i), id = k.slice(i + 1), x = tipo === 'cita' ? U.data.byId.get(id) : U.data.pkById.get(id);
      const free = (tipo === 'cita' ? x.precio : x.total) - (used[k] || 0), v = Math.min(left, free, tipo === 'cita' && x.falta > 0 ? x.falta : free); left -= Math.max(0, v);
      return { tipo, id, valor: v };
    }).filter(d => d.valor > 0);
  }
  function openHtml(p, r) {
    const id = h(p.id), pick = U.pick[p.id], searching = p.id in U.search;
    if (r.nivel === 'clara') return `<div class="rl-item">${head(p)}<div class="rl-body">${optionText(r.opciones[0])}</div>${searching ? searchHtml(p) : ''}
      <div class="rp-acts">${btn('search', searching ? 'Cerrar búsqueda' : 'Es otra cita', `data-id="${id}"`)}${btn('link', 'Relacionar', `data-id="${id}" data-n="0"`, 'btn-teal')}</div></div>`;
    if (r.nivel === 'dudosa') return `<div class="rl-item">${head(p)}<div class="rl-body" role="radiogroup" aria-label="Opciones para ${h(X.label(p))}">
      ${r.opciones.map((o, n) => `<label class="rl-opt"><input type="radio" name="rl-${id}" data-rl-pick="${id}" value="${n}"${pick === n ? ' checked' : ''}><span>${optionText(o)}</span></label>`).join('')}</div>${searching ? searchHtml(p) : ''}
      <div class="rp-acts">${btn('search', searching ? 'Cerrar búsqueda' : 'Ninguna, buscar otra', `data-id="${id}"`)}${btn('linkPick', 'Relacionar la elegida', `data-id="${id}"${pick == null ? ' disabled' : ''}`, 'btn-teal')}</div></div>`;
    return `<div class="rl-item">${head(p)}${searchHtml(p)}</div>`;
  }
  // Un abono escrito a mano respalda un solo pago: dos pagos iguales no se tapan entre sí.
  function packageLogged(p, d) {
    const l = U.data.pkById.get(d.id)?.abonos || [], own = l.find(a => a.ref === p.id); if (own) return own;
    const twins = X.S.relaciones.filter(r => r.destinos.some(x => x.tipo === 'paquete' && x.id === d.id && x.valor === d.valor) && !l.some(a => a.ref === r.pago)).map(r => r.pago);
    return l.filter(a => !a.ref && a.valor === d.valor && Math.abs(Date.parse(a.fecha) - Date.parse(p.fecha)) <= 15 * 864e5)[Math.max(0, twins.indexOf(p.id))];
  }
  function stateHtml(p, r, d) {
    const attrs = `data-id="${h(p.id)}" data-dest="${h(d.id)}"`;
    if (d.tipo === 'paquete') {
      if (packageLogged(p, d)) return '<div class="team-muted">El abono ya está anotado en el paquete.</div>';
      return U.data.pkById.get(d.id)?.saldo >= d.valor ? `<div class="rl-todo">Falta anotarlo en el paquete. ${btn('regPackage', `Registrar abono de ${X.money(d.valor)}`, attrs)}</div>` : '';
    }
    if (r.registrados.includes(d.id)) return '<div class="team-muted">Registraste este pago en la cita.</div>';
    const c = U.data.byId.get(d.id); if (!c) return '';
    if (c.pagada === 'si') return '<div class="team-muted">La cita ya figuraba pagada. No se registró otro pago.</div>';
    if (c.pagada === 'auto') return '<div class="team-muted">La cita se aprobó sola; este pago la respalda. No se registró otro.</div>';
    return `<div class="rl-todo">La cita sigue sin pago. ${btn('register', `Registrar ${X.money(d.valor)} en la cita`, attrs)}</div>`;
  }
  // ---------- "Por confirmar": la cita propuesta debajo de cada pago ----------
  const optKey = o => o.destinos.map(d => d.tipo + '|' + d.id).join('+');
  function pendChoice(p) {   // lo que quedará relacionado al confirmar
    const c = U.pend[p.id], r = U.props[p.id]; if (!r || c === 'none') return null;
    if (c === 'search') { const l = assign(p); return l.length ? l : null; }
    const o = c ? r.opciones.find(x => optKey(x) === c) : r.nivel === 'clara' ? r.opciones[0] : null;
    return o ? o.destinos : null;
  }
  function pendText(p, o) {
    const who = o.destinos.map(d => {
      if (d.tipo === 'paquete') { const k = U.data.pkById.get(d.id); return `<strong>${h(k?.paciente || 'Plan')}</strong>, ${h(k?.nombre || 'plan')}`; }
      const c = U.data.byId.get(d.id); return c ? `<strong>${h(c.nombre)}</strong>, sesión ${h(range(c))}${c.fecha !== p.fecha ? ` del ${h(X.dayName(c.fecha))}` : ''}` : 'Cita';
    }).join(' y ');
    const cs = o.destinos.filter(d => d.tipo === 'cita').map(d => U.data.byId.get(d.id)), paid = cs.length && cs.length === o.destinos.length && cs.every(c => c && ['si', 'auto'].includes(c.pagada));
    const left = p.valor - o.destinos.reduce((s, d) => s + d.valor, 0);
    return `${who}${/\.$/.test(who) ? '' : '.'} ${h(o.motivo)}.${left > 0 ? ` Sobran ${X.money(left)}.` : o.dif < 0 ? ` Faltarían ${X.money(-o.dif)}.` : ''}${o.avisos.map(a => ` <span class="rp-tag">${WARN[a]}</span>`).join('')}${paid ? ' <span class="rp-tag">Ya figura pagada: solo se relaciona, sin cobrar otra vez.</span>' : ''}`;
  }
  function suggest(p) {
    if (!X?.S.relaciones || p.propio) return '';
    if (!U.ready || !U.data) return '<div class="team-muted">Buscando su cita…</div>';
    const r = U.props[p.id]; if (!r) return '';
    const id = h(p.id), c = U.pend[p.id], clear = r.nivel === 'clara', open = !!U.more[p.id] || (r.nivel === 'dudosa'), now = c || (clear ? optKey(r.opciones[0]) : '');
    const radio = (v, html) => `<label class="rl-opt"><input type="radio" name="rn-${id}" data-rl-pend="${id}" value="${h(v)}"${now === v ? ' checked' : ''}${X.S.busy ? ' disabled' : ''}><span>${html}</span></label>`;
    if (!open && clear) return `<div class="rl-sug ok"><div>✓ Parece de ${pendText(p, r.opciones[0])}</div>${btn('pendMore', 'Elegir otra', `data-id="${id}"`)}</div>`;
    if (!open) return `<div class="rl-sug"><div>No encontré su cita.</div>${btn('pendMore', 'Buscar la cita', `data-id="${id}"`)}</div>`;
    return `<div class="rl-sug list" role="radiogroup" aria-label="Cita del pago de ${h(X.label(p))}"><div><strong>${clear ? 'Elige la cita' : r.opciones.length ? '¿De quién es? Elige tú' : 'Busca la cita'}</strong></div>
      ${r.opciones.map(o => radio(optKey(o), pendText(p, o))).join('')}${radio('search', 'Otra cita o plan')}${now === 'search' ? pendSearch(p) : ''}${radio('none', 'Sin cita')}</div>`;
  }
  const pendSearch = p => searchHtml(p).replace(/<button[^>]*data-rl="linkSearch"[\s\S]*?<\/button>/, '');
  function chosen(ids) { return ids.map(id => X?.S.rows.get(id)).filter(p => p && U.ready).map(p => ({ pago: p.id, destinos: pendChoice(p) })).filter(x => x.destinos); }
  // Después de confirmar: relaciona lo elegido. El servidor revisa otra vez cada uno.
  async function linkMany(list) {
    let n = 0; const bad = [];
    for (let i = 0; i < list.length; i += 25) {
      const part = list.slice(i, i + 25).map(x => ({ pago: x.pago, destinos: x.destinos.map(({ tipo, id, valor }) => ({ tipo, id, valor })) }));
      const d = await send({ op: 'relacionar', relaciones: part }, 'Relacionando con las citas…');
      if (!d) { bad.push(X.S.error); break; }
      n += d.hechos.length; d.fallas.forEach(f => bad.push(f.error)); d.hechos.forEach(id => { delete U.pend[id]; delete U.more[id]; }); clearUi(d.hechos);
    }
    U.open.hechos = true;
    return { n, bad };
  }
  function linkedHtml(list) {
    if (!list.length) return '';
    const pending = list.filter(({ p, r }) => r.destinos.some(d => /rl-todo/.test(stateHtml(p, r, d)))).length;
    return section('hechos', `Relacionados (${list.length})${pending ? ` · ${pending} por registrar` : ''}`, list.map(({ p, r }) => {
      const rest = p.valor - r.destinos.reduce((s, d) => s + Number(d.valor), 0);
      return `<div class="rl-item">${head(p)}<div class="rl-body">${r.destinos.map(d => `<div>${destText(d)}</div>${stateHtml(p, r, d)}`).join('')}${rest > 0 ? `<span class="rp-tag">Quedan ${X.money(rest)} sin relacionar</span>` : ''}</div>
        <div class="rp-acts">${btn('undo', 'Deshacer relación', `data-id="${h(p.id)}"`)}</div></div>`;
    }).join(''));
  }
  const section = (k, title, inner) => `<details class="rl-sec" data-rl-sec="${k}"${U.open[k] ? ' open' : ''}><summary><strong>${title}</strong></summary>${inner}</details>`;
  function missingHtml() {
    const used = linkedTo(), day = X.today(), month = X.S.month;
    const list = U.data.citas.filter(c => c.fecha.slice(0, 7) === month && c.fecha <= day && !c.noAsistio && c.precio > 0 && !used['cita|' + c.id]).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
    const debt = list.filter(c => c.falta > 0), auto = list.filter(c => c.pagada === 'auto'), bare = list.filter(c => c.pagada === 'si' && !c.anotado), pk = U.data.paquetes.filter(k => k.saldo > 0);
    const row = (a, b, v) => `<div class="rp-row simple"><div><div class="rp-name">${h(a)}</div><div class="team-muted">${b}</div></div><div class="rp-value">${X.money(v)}</div></div>`;
    const cita = c => row(c.nombre, `${h(X.dayName(c.fecha))}, ${h(X.time(c.hora))} · ${h(c.servicio)}${c.pagada === 'revision' ? ' · comprobante en revisión' : ''}`, c.falta || c.precio);
    return `<div class="rp-box"><h2>Citas sin pago relacionado</h2>
      <p class="team-muted">Pudieron pagar en efectivo o por otro medio. Esta lista es para revisar, no significa que deban.</p>
      ${section('deben', `Con saldo pendiente (${debt.length})`, debt.map(cita).join('') || '<div class="team-muted" style="padding:8px 0">No hay citas con saldo pendiente en este mes.</div>')}
      ${auto.length ? section('solas', `Aprobadas solas por el sistema (${auto.length})`, '<p class="team-muted">Figuran pagadas porque nadie marcó "No pagó" al día siguiente. No hay un pago relacionado que lo respalde.</p>' + auto.map(cita).join('')) : ''}
      ${bare.length ? section('sinNota', `Figuran pagadas, sin un pago anotado (${bare.length})`, '<p class="team-muted">Ya están pagadas en tu panel. Solo falta saber cuándo o por qué medio pagaron.</p>' + bare.map(cita).join('')) : ''}
      ${pk.length ? section('paquetes', `Paquetes con saldo (${pk.length})`, pk.map(k => row(k.paciente, h(k.nombre), k.saldo)).join('')) : ''}</div>`;
  }
  function styles() {
    if (document.getElementById('paymentLinksStyles')) return;
    const st = document.createElement('style'); st.id = 'paymentLinksStyles';
    st.textContent = `
      .rl-sec{border-top:1px solid var(--border);padding:10px 0}.rl-sec>summary{cursor:pointer;padding:4px 0}
      .rl-item{border:1px solid var(--border);border-radius:12px;padding:12px;margin-top:10px;background:var(--s1)}
      .rl-head{display:flex;justify-content:space-between;gap:10px;margin-bottom:8px}
      .rl-body{font-size:.9rem;overflow-wrap:anywhere;margin-bottom:10px}
      .rl-opt{display:flex;gap:10px;align-items:flex-start;padding:9px 0;margin:0;cursor:pointer;font:inherit;font-size:.9rem;text-transform:none;letter-spacing:0;color:inherit;border-top:1px dashed var(--border)}
      .rl-opt input{width:18px;height:18px;flex:none;margin:2px 0 0;accent-color:var(--primary)}.rl-opt span{min-width:0}
      .rl-find{display:grid;gap:6px;margin-bottom:10px;justify-items:start}.rl-find .rl-opt{width:100%}
      .rl-sug{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin-top:8px;padding:9px 12px;border-radius:10px;background:var(--s2);font-size:.86rem;overflow-wrap:anywhere}.rl-sug>div:first-child{flex:1 1 240px;min-width:0}
      .rl-sug.ok{background:rgba(4,120,87,.09)}.rl-sug.list{display:block}.rl-sug .rl-opt{font-size:.86rem}
      .rl-todo{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0;color:var(--warn)}
    `;
    document.head.appendChild(st);
  }
  // Se llama antes de pintar: deja listas las propuestas de los pagos por confirmar y confirmados.
  function sync(ctx) {
    X = ctx; styles();
    if (!X.S.relaciones) return false;   // el servidor publicado todavía no sabe relacionar
    if (U.key !== X.S.token + '|' + X.S.month) { const was = U.ready; U = fresh(); U.key = X.S.token + '|' + X.S.month; U.ready = was; }
    let citas = false; try { citas = (allData?.citas || []).length > 0; } catch (_) {}
    if (![...X.S.rows.values()].some(p => p.estado === 'CONFIRMADO' || p.estado === 'PENDIENTE')) return true;
    if (!citas || !U.ready) { if (citas) prepare(); else setTimeout(() => X.render(), 1500); return false; }
    refresh(); return true;
  }
  function html(ok) {
    if (!X?.S.relaciones) return '';
    const good = [...X.S.rows.values()].filter(p => p.estado === 'CONFIRMADO');
    if (!good.length) return '';
    if (!ok) { return '<div class="rp-box"><h2>Relacionar con citas</h2><p class="team-muted">Cargando citas y saldos…</p></div>'; }
    const rel = new Map(X.S.relaciones.map(r => [r.pago, r])), sort = (a, b) => (b.fecha + b.hora).localeCompare(a.fecha + a.hora);
    const free = good.filter(p => !rel.has(p.id) && !p.propio).sort(sort), linked = good.filter(p => rel.has(p.id)).sort(sort).map(p => ({ p, r: rel.get(p.id) }));
    const groups = LEVELS.map(([k, title]) => { const l = free.filter(p => U.props[p.id]?.nivel === k); return l.length ? section(k, `${title} (${l.length})`, (k === 'clara' && l.length > 1 ? `<div style="margin-top:8px">${btn('linkAll', `Relacionar las ${l.length} claras`, '', 'btn-teal')}</div>` : '') + l.map(p => openHtml(p, U.props[p.id])).join('')) : ''; }).join('');
    return `<div class="rp-box" id="paymentLinksBox"><h2>Relacionar con citas</h2>
      <p class="team-muted" style="margin-bottom:8px">Relacionar solo anota a qué cita corresponde cada pago. Marcar una cita como pagada es otro botón.</p>
      ${U.warn ? `<div class="rp-note err">${U.warn} ${btn('retry', 'Actualizar')}</div>` : ''}
      ${groups || '<div class="rp-note">Todos los pagos confirmados de este mes están relacionados.</div>'}${linkedHtml(linked)}</div>${missingHtml()}`;
  }

  // ---------- acciones ----------
  async function send(data, busy, done) {
    if (X.S.busy) return null;
    const S = X.S; S.busy = busy; S.error = ''; X.render();
    let d = null;
    try {
      d = await X.post(data);
      if (S !== X.S) return null;
      if (!d?.ok) throw new Error(d?.error || 'No se pudo guardar. Intenta de nuevo.');
      S.relaciones = d.relaciones;
      if (d.fallas?.length) S.error = `${d.fallas.length} no se pudieron relacionar: ${d.fallas[0].error}`;
    } catch (e) { if (S !== X.S) return null; S.error = e.message; d = null; }
    S.busy = '';
    if (d && done) await done(d);
    X.render();
    return d;
  }
  const clearUi = ids => ids.forEach(id => { delete U.pick[id]; delete U.search[id]; delete U.chosen[id]; });
  function link(list) {
    if (!list.length || list.some(x => !x.destinos.length)) { X.notify('Elige una cita o un paquete', 'err'); return; }
    const slim = list.map(x => ({ pago: x.pago, destinos: x.destinos.map(({ tipo, id, valor }) => ({ tipo, id, valor })) }));
    return send({ op: 'relacionar', relaciones: slim.slice(0, 25) }, 'Relacionando…', async d => {
      clearUi(d.hechos); U.open.hechos = true;
      if (slim.length <= 25) { X.notify(d.hechos.length === 1 ? 'Pago relacionado' : `${d.hechos.length} pagos relacionados`); return; }
      setTimeout(() => link(slim.slice(25)), 0);
    });
  }
  function applyCita(x) { try { const c = allData.citas.find(k => String(k.id) === String(x.id)); if (c) Object.assign(c, { estado: x.estado, pago: x.pago, estadoPago: x.estadoPago, estadoCita: x.estadoCita });
      const k = 'no_pago_' + x.id, on = !!kvGet(k);
      if (x.noPago === true && !on) kvSet(k, JSON.stringify({ at: new Date().toISOString(), por: 'Pagos recibidos' })); else if (x.noPago === false && on) kvRemove(k); } catch (_) {} }
  async function reloadPayments() { X.S.busy = 'Actualizando saldos…'; X.render(); await prepare(); X.S.busy = ''; }

  async function onClick(e) {
    const b = e.target.closest('[data-rl]'); if (!b || b.disabled || !X) return false;
    const act = b.dataset.rl, p = X.S.rows.get(b.dataset.id), dest = b.dataset.dest;
    if (act === 'retry') { await reloadPayments(); X.render(); return true; }
    if (act === 'linkAll') {
      const l = Object.entries(U.props).filter(([, r]) => r.nivel === 'clara').map(([pago, r]) => ({ pago, destinos: r.opciones[0].destinos }));
      if (confirm(`¿Relacionar ${l.length} pagos con las citas que se ven en pantalla?\n\nNo marca citas como pagadas y lo puedes deshacer.`)) await link(l);
      return true;
    }
    if (!p) return true;
    if (act === 'pendMore') { U.more[p.id] = true; if (U.props[p.id]?.nivel === 'ninguna') { U.pend[p.id] = 'search'; U.search[p.id] = U.search[p.id] || ''; } repaint(); return true; }
    if (act === 'link') await link([{ pago: p.id, destinos: U.props[p.id].opciones[+b.dataset.n].destinos }]);
    if (act === 'linkPick') { const o = U.props[p.id].opciones[U.pick[p.id]]; if (o) await link([{ pago: p.id, destinos: o.destinos }]); }
    if (act === 'linkSearch') await link([{ pago: p.id, destinos: assign(p) }]);
    if (act === 'search') { if (p.id in U.search) { delete U.search[p.id]; delete U.chosen[p.id]; } else U.search[p.id] = ''; X.render(); document.querySelector(`[data-rl-search="${CSS.escape(p.id)}"]`)?.focus(); }
    const rel = X.S.relaciones.find(r => r.pago === p.id), d = rel?.destinos.find(x => x.id === dest);
    if (act === 'register' && d) {
      const c = U.data.byId.get(d.id); if (!c) return true;
      const rest = c.falta - d.valor;
      if (!confirm(`¿Registrar ${X.money(d.valor)} en la cita de ${c.nombre} del ${X.dayName(c.fecha)}?\n\n${rest > 0 ? `Queda como abono. Le faltarían ${X.money(rest)}.` : 'La cita quedará como pagada.'}`)) return true;
      const cubierto = global.PanelPackageIncome?.abonoCovers?.(allData.citas.find(x => String(x.id) === d.id)) || 0;
      await send({ op: 'registrar', pago: p.id, cita: d.id, cubierto }, 'Registrando el pago…', async r => { applyCita(r.cita); await reloadPayments(); X.notify(r.completa ? 'Pago registrado. La cita quedó pagada' : 'Abono registrado en la cita'); });
    }
    if (act === 'regPackage' && d) {
      const k = U.data.pkById.get(d.id);
      if (!k || !confirm(`¿Registrar un abono de ${X.money(d.valor)} en el paquete de ${k.paciente}?\n\nLe faltarían ${X.money(k.saldo - d.valor)}.`)) return true;
      const r = global.PanelPackages.payInstallment(d.id, d.valor, p.banco, { fecha: p.fecha, pagoRecibido: p.id });
      X.notify(r.ok ? 'Abono registrado en el paquete' : r.error, r.ok ? undefined : 'err'); X.render();
    }
    if (act === 'undo' && rel) {
      const reg = rel.registrados.length, pk = rel.destinos.filter(x => x.tipo === 'paquete' && U.data.pkById.get(x.id)?.abonos.some(a => a.ref === p.id));
      if (!confirm(`¿Deshacer la relación de este pago de ${X.money(p.valor)}?${reg || pk.length ? `\n\nTambién se quita el pago que registraste en ${reg ? 'la cita, que vuelve a quedar como estaba' : 'el paquete'}.` : ''}`)) return true;
      await send({ op: 'deshacer', pago: p.id }, 'Deshaciendo…', async r => {
        pk.forEach(x => global.PanelPackages.revertInstallment(x.id, p.id)); r.citas.forEach(applyCita);
        if (reg) await reloadPayments();
        if (r.avisos.length) X.S.error = r.avisos.join(' '); else X.notify('Relación deshecha');
      });
    }
    return true;
  }
  function onInput(e) {
    const id = e.target.dataset.rlSearch; if (!id || !X) return;
    U.search[id] = e.target.value; const at = e.target.selectionStart; repaint();
    const box = document.querySelector(`[data-rl-search="${CSS.escape(id)}"]`); if (box) { box.focus(); try { box.setSelectionRange(at, at); } catch (_) {} }
  }
  function onChange(e) {
    const t = e.target; if (!X) return;
    if (t.dataset.rlPend) { const id = t.dataset.rlPend; U.pend[id] = t.value; U.more[id] = true; if (t.value === 'search') U.search[id] = U.search[id] || ''; else { delete U.search[id]; delete U.chosen[id]; } repaint(); document.querySelector(`[data-rl-pend="${CSS.escape(id)}"][value="${CSS.escape(t.value)}"]`)?.focus(); }
    if (t.dataset.rlPick) { const id = t.dataset.rlPick; U.pick[id] = +t.value; repaint(); document.querySelector(`[data-rl-pick="${CSS.escape(id)}"][value="${CSS.escape(t.value)}"]`)?.focus(); }
    if (t.dataset.rlChoose) { const id = t.dataset.rlChoose, l = U.chosen[id] || []; U.chosen[id] = t.checked ? [...l, t.value] : l.filter(x => x !== t.value); repaint(); document.querySelector(`[data-rl-choose="${CSS.escape(id)}"][value="${CSS.escape(t.value)}"]`)?.focus(); }
  }
  function onToggle(e) { const k = e.target.dataset?.rlSec; if (k) U.open[k] = e.target.open; }

  global.PanelPaymentLinks = Object.freeze({ sync, html, suggest, chosen, linkMany, onClick, onInput, onChange, onToggle, collect });
})(window);
