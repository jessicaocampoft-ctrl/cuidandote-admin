/* Cuidándote Fisioterapia — paquete recomendado en la atención.
 *
 * Quien atiende recomienda el paquete desde el detalle de la cita. En "Hoy"
 * queda en "Paquetes por cerrar": administración lo crea con esos datos,
 * registra el abono y agenda. Cada recomendación va en su propia clave de
 * AdminKV (paquete_rec_<cita>) para que dos personas no se pisen los cambios.
 */
(function (global) {
  'use strict';

  const PREFIX = 'paquete_rec_';
  const PHONE_KEY = 'michelle_whatsapp_v1';
  const MODES = { PAGO_POR_SESION: 'Paga cada sesión', MITAD_Y_MITAD: '50% al inicio y 50% a la mitad', PAQUETE_COMPLETO: 'Completo (o con abonos)' };
  const METHODS = ['Transferencia', 'Efectivo', 'Nequi', 'Daviplata', 'Tarjeta'];
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.84rem;padding:7px 9px;outline:none';
  // Resultado de la valoración. Planes aprobados por Jessica el 28 dic 2026:
  // la valoración queda incluida (15 % de descuento sobre la suma) si el plan
  // se toma dentro de los 5 días siguientes. Precios de hoy (sede / domicilio);
  // "paga" es lo que falta después de la valoración ya pagada.
  const TIPOS = { READAPTACION: '🟢 Necesita readaptación', DESCARGAS: '🔵 Necesita descargas', CONTROL: '⚪ Mantenimiento o control', REMISION: '🟣 Remisión' };
  const VALOR_SESION_PLAN = 50000, VALOR_SESION_PLAN_CASA = 65000, VALORACION = 80000, VALORACION_CASA = 95000, DIAS_OFERTA = 5;
  const CLUB_LINK = 'https://mpago.la/2p6ao2r', CLUB_LINK_CASA = 'https://mpago.la/2rhJDjp';
  const PLANES = {
    ARR_CUELLO: { tipo: 'DESCARGAS', nombre: 'Arranque descarga cuello y espalda', incluye: 'valoración + 2 descargas en 14 días', sesiones: 2, total: [191000, 233000] },
    ARR_COMPLETA: { tipo: 'DESCARGAS', nombre: 'Arranque descarga completa', incluye: 'valoración + 2 descargas completas en 14 días', sesiones: 2, total: [255000, 293000] },
    MIXTO: { tipo: 'READAPTACION', nombre: 'Plan mixto', incluye: 'valoración + 1 descarga + 2 readaptación en 14 días', sesiones: 3, total: [250000, 301000] },
    R4: { tipo: 'READAPTACION', nombre: 'Readaptación 4', incluye: 'valoración + 4 sesiones en 4 semanas', sesiones: 4, total: [306000, 370000] },
    R8: { tipo: 'READAPTACION', nombre: 'Readaptación 8', incluye: '8 sesiones en 8 semanas, mitad al empezar y mitad a la mitad del plan', sesiones: 8, porSesion: [VALOR_SESION_PLAN, VALOR_SESION_PLAN_CASA] }
  };
  const SUBS = { DESCARGAS: ['ARR_CUELLO', 'ARR_COMPLETA', 'CLUB'], READAPTACION: ['R4', 'MIXTO', 'R8'] };
  function esCasa(c) { return /domic|casa/i.test(String((c && c.modalidad) || '')); }
  function planPreset(key, casa) {
    const pl = PLANES[key], i = casa ? 1 : 0;
    if (pl.porSesion) return { tipo: pl.tipo, subtipo: key, sesiones: pl.sesiones, modo: 'MITAD_Y_MITAD', valor: pl.sesiones * pl.porSesion[i], abierto: false, nota: `${pl.nombre} (${casa ? 'domicilio' : 'sede'}): ${pl.incluye}. ${money(pl.porSesion[i])} por sesión.` };
    const val = casa ? VALORACION_CASA : VALORACION, paga = pl.total[i] - val;
    return { tipo: pl.tipo, subtipo: key, sesiones: pl.sesiones, modo: 'PAQUETE_COMPLETO', valor: paga, abierto: false, nota: `${pl.nombre} (${casa ? 'domicilio' : 'sede'}): ${pl.incluye}. Total ${money(pl.total[i])} con la valoración incluida; ya pagó ${money(val)}, paga ${money(paga)} completo al aceptar. Válido ${DIAS_OFERTA} días después de la valoración.` };
  }
  function preset(key, casa) {
    if (PLANES[key]) return planPreset(key, casa);
    if (key === 'READAPTACION') return planPreset('R4', casa);
    if (key === 'DESC_CUELLO' || key === 'DESCARGAS') return planPreset('ARR_CUELLO', casa);
    if (key === 'CLUB') return { tipo: 'DESCARGAS', subtipo: 'CLUB', sesiones: 0, modo: 'PAGO_POR_SESION', valor: casa ? 90000 : 75000, abierto: true, nota: `Club cuello y espalda ${casa ? '$90.000' : '$75.000'} al mes, cobro automático. Link: ${casa ? CLUB_LINK_CASA : CLUB_LINK}` };
    if (key === 'CONTROL') return { tipo: 'CONTROL', sesiones: 0, modo: 'PAGO_POR_SESION', valor: casa ? 90000 : 75000, abierto: true, nota: 'Mantenimiento: ofrecer el Club o agendar descarga o control con fecha.' };
    if (key === 'REMISION') return { tipo: 'REMISION', subtipo: 'REMISION', sesiones: 0, modo: 'PAGO_POR_SESION', valor: 0, abierto: true, nota: 'Remitido a médico o imagen. Agendar control cuando tenga el resultado.' };
    return null;
  }
  function subLabel(key, casa) {
    if (key === 'CLUB') return `Club · ${casa ? '$90.000' : '$75.000'} al mes`;
    const pl = PLANES[key], i = casa ? 1 : 0;
    return pl.porSesion ? `${pl.nombre} · ${money(pl.sesiones * pl.porSesion[i])}` : `${pl.nombre} · ${money(pl.total[i])} · paga ${money(pl.total[i] - (casa ? VALORACION_CASA : VALORACION))}`;
  }
  let _editPhone = false, _form = '', _busy = false, _lastSync = 0, _preset = null;

  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const num = v => Math.max(0, Math.round(Number(parsePrecio(v || 0)) || 0));
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const digits = v => String(v || '').replace(/\D/g, '').slice(-10);
  function actor() { try { return String((currentAdminUser && (currentAdminUser.nombre || currentAdminUser.name)) || 'Administración'); } catch (_) { return 'Administración'; } }
  function citaById(id) { return (allData.citas || []).find(c => String(c.id) === String(id)) || null; }
  function pk() { return global.PanelPackages; }

  function get(citaId) { try { const r = JSON.parse(kvGet(PREFIX + citaId) || 'null'); return r && r.citaId ? r : null; } catch (_) { return null; } }
  function put(rec) { kvSet(PREFIX + rec.citaId, JSON.stringify(rec)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); }
  function all() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) { const r = get(k.slice(PREFIX.length)); if (r) out.push(r); }
    }
    return out.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  }
  function pending() { return all().filter(r => r.estado === 'PENDIENTE'); }
  function withBalance() {
    return (pk()?._getPkAsignados?.() || []).filter(p => p.modalidadPago !== 'PAGO_POR_SESION')
      .map(p => ({ p, total: Number(p.valorTotal ?? parsePrecio(p.precio || 0)) || 0, pagado: Number(p.abonado || 0) }))
      .map(x => ({ ...x, saldo: Math.max(0, x.total - x.pagado) })).filter(x => x.saldo > 0);
  }
  function describe(r) {
    const pre = r.tipo && TIPOS[r.tipo] ? TIPOS[r.tipo] + ' · ' : '';
    if (r.subtipo === 'CLUB') return pre + 'Club de cuello y espalda · ' + money(r.valor || 75000) + ' al mes · cobro automático';
    if (r.tipo === 'CONTROL') return pre + 'Club, descarga o control con fecha';
    if (r.tipo === 'REMISION') return pre + 'Control cuando tenga el resultado';
    if (PLANES[r.subtipo]) return pre + PLANES[r.subtipo].nombre + ' · ' + describeBase(r);
    return pre + describeBase(r);
  }
  function describeBase(r) {
    if (!r.abierto && !r.sesiones && !r.valor) return 'Sesiones, valor y forma de pago por definir';
    const ses = r.abierto ? 'Sin número fijo de sesiones' : r.sesiones ? `${r.sesiones} sesiones` : 'Sesiones por definir';
    return `${ses} · ${r.valor ? money(r.valor) + (r.modo === 'PAGO_POR_SESION' ? ' por sesión' : ' en total') : 'valor por definir'} · ${MODES[r.modo] || ''}`;
  }
  function modeOptions(sel) { return Object.keys(MODES).map(k => `<option value="${k}"${k === sel ? ' selected' : ''}>${MODES[k]}</option>`).join(''); }

  // Campos compartidos por "recomendar" (cita) y "crear" (Hoy).
  function fieldsHtml(prefix, r) {
    return `<label style="font-size:.74rem;color:var(--muted)">Sesiones<br><input id="${prefix}Ses" type="number" min="2" max="60" oninput="PanelPackageRecommendations.autoValue('${prefix}')" value="${r.abierto ? '' : h(r.sesiones || '')}" ${r.abierto ? 'disabled' : ''} style="${FS};width:80px"></label>
      <label style="font-size:.74rem;color:var(--muted)">Forma de pago<br><select id="${prefix}Modo" ${r.abierto ? 'disabled' : ''} onchange="PanelPackageRecommendations.syncFields('${prefix}')" style="${FS}">${modeOptions(r.modo)}</select></label>
      <label style="font-size:.74rem;color:var(--muted)"><span id="${prefix}ValLabel">${r.modo === 'PAGO_POR_SESION' ? 'Valor por sesión' : 'Valor total'}</span><br><input id="${prefix}Val" inputmode="numeric" value="${r.valor ? h(money(r.valor)) : ''}" style="${FS};width:120px"></label>
      <label style="font-size:.78rem;display:flex;gap:5px;align-items:center;flex-basis:100%"><input id="${prefix}Abierto" type="checkbox" ${r.abierto ? 'checked' : ''} onchange="PanelPackageRecommendations.syncFields('${prefix}')"> Sin número fijo de sesiones</label>`;
  }
  // En readaptación el valor se calcula solo: sesiones × $50.000.
  function autoValue(prefix) {
    if (!_preset || _preset.subtipo !== 'R8' || $(prefix + 'Modo')?.value === 'PAGO_POR_SESION') return;
    const ses = parseInt($(prefix + 'Ses').value || '0', 10) || 0;
    if (ses >= 2 && $(prefix + 'Val')) $(prefix + 'Val').value = money(ses * (_preset.casa ? VALOR_SESION_PLAN_CASA : VALOR_SESION_PLAN));
  }
  function syncFields(prefix) {
    const abierto = $(prefix + 'Abierto').checked, modo = $(prefix + 'Modo');
    if (abierto) modo.value = 'PAGO_POR_SESION';
    modo.disabled = abierto; $(prefix + 'Ses').disabled = abierto;
    $(prefix + 'ValLabel').textContent = modo.value === 'PAGO_POR_SESION' ? 'Valor por sesión' : 'Valor total';
    const ab = $(prefix + 'AbonoWrap'); if (ab) ab.style.display = modo.value === 'PAGO_POR_SESION' ? 'none' : '';
  }
  function readFields(prefix) {
    const abierto = $(prefix + 'Abierto').checked;
    return { abierto, sesiones: abierto ? 0 : parseInt($(prefix + 'Ses').value || '0', 10) || 0, modo: abierto ? 'PAGO_POR_SESION' : $(prefix + 'Modo').value, valor: num($(prefix + 'Val').value) };
  }

  // ---------- aviso a Michelle por WhatsApp ----------
  function michellePhone() { const d = digits(kvGet(PHONE_KEY)); return /^3\d{9}$/.test(d) ? d : ''; }
  function michelleText(r) {
    return `Hola Michelle! 📦 Le recomendé un paquete a *${r.paciente}* (${r.servicio || 'cita'} del ${fmtDate(r.fecha)}).\n${describe(r)}${r.nota ? '\n📝 ' + r.nota : ''}\n\nYa lo tienes en el panel: Hoy → Paquetes por cerrar.`;
  }
  // Cambia solo el renglón del número para no perder lo que ya se escribió.
  function editPhone(citaId) {
    const keep = ['prSes', 'prModo', 'prVal', 'prNota'].map(k => [k, $(k)?.value]), ab = $('prAbierto')?.checked;
    _editPhone = true; refreshDetail(citaId);
    keep.forEach(([k, v]) => { if ($(k)) $(k).value = v; });
    if ($('prAbierto')) { $('prAbierto').checked = ab; syncFields('pr'); }
    $('prTel')?.focus();
  }
  // Con "voz" abre el chat vacío: la nota de voz se graba en WhatsApp.
  function notifyMichelle(citaId, how) {
    const r = get(citaId), tel = michellePhone();
    if (!r) return;
    if (!tel) { notify('Falta el WhatsApp de Michelle', 'err'); return; }
    global.open(`https://wa.me/57${tel}${how === 'voz' ? '' : '?text=' + encodeURIComponent(michelleText(r))}`, '_blank', 'noopener');
  }

  // ---------- detalle de la cita: recomendar ----------
  function detailHtml(c) {
    if (c.estado === 'Cancelada') return '';
    const r = get(c.id);
    const box = inner => `<div id="prBox" style="margin-top:10px;padding:10px 12px;background:rgba(27,191,176,.05);border:1px solid rgba(27,191,176,.25);border-radius:8px">${inner}</div>`;
    const id = h(c.id);
    if (r && r.estado === 'CREADO') return box(`<b style="font-size:.84rem">📦 Paquete creado</b><div style="font-size:.8rem;margin-top:4px">${h(describe(r))}</div>`);
    if (_form === 'rec:' + c.id) {
      const v = _preset || r || { sesiones: '', modo: 'MITAD_Y_MITAD', valor: 0, abierto: false };
      const tipo = v.tipo || '';
      const casa = esCasa(c);
      const subBtns = SUBS[tipo] ? `<div style="font-size:.74rem;color:var(--muted);margin-top:6px">Ofrece un solo plan, el que corresponde (${casa ? 'domicilio' : 'sede'}):</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${SUBS[tipo].map(k => `<button type="button" class="btn btn-sm ${v.subtipo === k ? 'btn-teal' : 'btn-ghost'}" onclick="PanelPackageRecommendations.pickResult('${id}','${k}')">${h(subLabel(k, casa))}</button>`).join('')}</div>` : '';
      return box(`<b style="font-size:.84rem">${tipo ? h(TIPOS[tipo]) : '📦 Recomendar paquete'}</b>${subBtns}
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px">${fieldsHtml('pr', v)}
        <textarea id="prNota" rows="2" maxlength="300" placeholder="Nota para Michelle (opcional)" style="${FS};flex-basis:100%;resize:vertical">${h(v.nota || '')}</textarea></div>
        <div style="font-size:.74rem;color:var(--muted);margin-top:6px">Si prefieres contarle por WhatsApp, deja todo vacío: Michelle completa los datos.</div>
        ${michellePhone() && _editPhone !== true ? `<div style="font-size:.74rem;color:var(--muted);margin-top:6px">WhatsApp de Michelle: ${h(michellePhone())} · <a href="#" onclick="event.preventDefault();PanelPackageRecommendations.editPhone('${id}')">Cambiar número</a></div>` : `<label style="font-size:.74rem;color:var(--muted);display:block;margin-top:6px">WhatsApp de Michelle (se guarda una sola vez)<br><input id="prTel" inputmode="tel" maxlength="16" value="${h(michellePhone())}" placeholder="300 000 0000" style="${FS};width:170px"></label>`}
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button type="button" class="btn btn-sm" style="background:#25d366;color:#fff" onclick="PanelPackageRecommendations.saveRecommendation('${id}','texto')">💬 Enviar por WhatsApp</button>
        <button type="button" class="btn btn-sm" style="background:#25d366;color:#fff" onclick="PanelPackageRecommendations.saveRecommendation('${id}','voz')">🎤 Grabar nota de voz</button>
        <button type="button" class="btn btn-teal btn-sm" onclick="PanelPackageRecommendations.saveRecommendation('${id}')">Solo al panel</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.openRecommend('${id}',false)">Cancelar</button></div>`);
    }
    if (r && r.estado === 'PENDIENTE') return box(`<b style="font-size:.84rem">📦 Paquete recomendado · Michelle lo tiene en Hoy</b><div style="font-size:.8rem;margin:4px 0 8px">${h(describe(r))}${r.nota ? '<br>📝 ' + h(r.nota) : ''}</div><div style="display:flex;gap:8px;flex-wrap:wrap">${michellePhone() ? `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.notifyMichelle('${id}','texto')">💬 WhatsApp</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.notifyMichelle('${id}','voz')">🎤 Nota de voz</button>` : ''}<button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.openRecommend('${id}',true)">Cambiar</button></div>`);
    if (/valoraci/i.test(c.servicio || '')) return box(`<b style="font-size:.84rem">🩺 Resultado de la valoración</b>${r ? '<div style="font-size:.78rem;color:var(--muted);margin-top:2px">El paciente no tomó lo recomendado. Puedes marcar otra opción.</div>' : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn btn-teal btn-sm" onclick="PanelPackageRecommendations.pickResult('${id}','READAPTACION')">${TIPOS.READAPTACION}</button>
      <button type="button" class="btn btn-sm" style="background:#2563eb;color:#fff" onclick="PanelPackageRecommendations.pickResult('${id}','ARR_CUELLO')">${TIPOS.DESCARGAS}</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.pickResult('${id}','CONTROL')">${TIPOS.CONTROL}</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.pickResult('${id}','REMISION')">${TIPOS.REMISION}</button></div>`);
    return box(`<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><span style="font-size:.8rem;color:var(--muted)">${r ? 'El paciente no tomó el paquete recomendado.' : '¿Necesita más sesiones? Michelle se encarga del paquete y los abonos.'}</span><button type="button" class="btn btn-teal btn-sm" onclick="PanelPackageRecommendations.openRecommend('${id}',true)">📦 Recomendar paquete</button></div>`);
  }
  function refreshDetail(citaId) { const b = $('prBox'), c = citaById(citaId); if (b && c) b.outerHTML = detailHtml(c); }
  function openRecommend(citaId, on) { _editPhone = false; _preset = null; _form = on ? 'rec:' + citaId : ''; refreshDetail(citaId); }
  function pickResult(citaId, key) {
    const casa = esCasa(citaById(citaId)), p = preset(key, casa); if (!p) return;
    _editPhone = false; _preset = { ...p, casa }; _form = 'rec:' + citaId; refreshDetail(citaId);
    if (p.abierto && $('prAbierto')) { $('prAbierto').checked = true; syncFields('pr'); }
  }
  function saveRecommendation(citaId, how) {
    const c = citaById(citaId); if (!c) return;
    const f = readFields('pr');
    if (!f.abierto && f.sesiones === 1) { notify('Un paquete tiene mínimo 2 sesiones', 'err'); return; }
    if (!how && !f.abierto && !f.sesiones && !(_preset && _preset.abierto)) { notify('Escribe las sesiones, o envíaselo a Michelle por WhatsApp', 'err'); return; }
    if ($('prTel') && (how || $('prTel').value.trim())) {
      const tel = digits($('prTel').value);
      if (!/^3\d{9}$/.test(tel)) { notify('Escribe el celular de Michelle (10 números)', 'err'); return; }
      kvSet(PHONE_KEY, tel);
      _editPhone = false;
    }
    const tp = _preset ? { tipo: _preset.tipo, subtipo: _preset.subtipo || '' } : {};
    put({ ...f, ...tp, citaId: String(c.id), paciente: c.nombre || '', telefono: digits(c.telefono), servicio: c.servicio || '', fecha: normDate(c.fecha), nota: $('prNota').value.trim(), estado: 'PENDIENTE', por: actor(), at: new Date().toISOString() });
    _form = ''; _preset = null;
    refreshDetail(citaId); refresh();
    if (how) notifyMichelle(citaId, how);
    notify('Listo: Michelle lo verá en Hoy, en "Paquetes por cerrar"');
  }

  // ---------- Hoy: paquetes por cerrar y abonos ----------
  function futureCitas(r) {
    const linked = new Set();
    (pk()?._getPkAsignados?.() || []).forEach(p => [...(p.reservasCitas || []), ...(p.consumoCitas || [])].forEach(x => linked.add(String(x.id))));
    const name = String(r.paciente || '').trim().toLowerCase();
    return (allData.citas || []).filter(c => String(c.id) !== String(r.citaId) && normDate(c.fecha) >= today()
      && !['Cancelada', 'Atendida'].includes(c.estado) && !/valoraci/i.test(c.servicio || '') && !c.packageId && !linked.has(String(c.id))
      && String(c.nombre || '').trim().toLowerCase() === name && (!r.telefono || !digits(c.telefono) || digits(c.telefono) === r.telefono))
      .sort((a, b) => (normDate(a.fecha) + a.hora).localeCompare(normDate(b.fecha) + b.hora));
  }
  function waUrl(r) {
    if (String(r.telefono || '').length !== 10) return '';
    const first = String(r.paciente || '').trim().split(/\s+/)[0];
    if (r.subtipo === 'CLUB') { const casa = Number(r.valor) === 90000; return `https://wa.me/57${r.telefono}?text=${encodeURIComponent(`Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Como hablamos en tu valoración, este es el link para inscribirte al Club: tu descarga de cuello y espalda cada mes por ${casa ? '$90.000' : '$75.000'}, con cobro automático. ${casa ? CLUB_LINK_CASA : CLUB_LINK} ¿Te ayudo a agendar tu primera cita?`)}`; }
    if (r.tipo === 'REMISION') return `https://wa.me/57${r.telefono}?text=${encodeURIComponent(`Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Cuando tengas el resultado de tu consulta o examen, escríbenos y te agendamos el control. ¿Ya tienes fecha?`)}`;
    if (PLANES[r.subtipo]) return `https://wa.me/57${r.telefono}?text=${encodeURIComponent(`Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Como hablamos en tu valoración, te recomendamos el plan ${PLANES[r.subtipo].nombre}: ${PLANES[r.subtipo].incluye}.${r.valor ? ` Te queda en ${money(r.valor)}${PLANES[r.subtipo].porSesion ? ' (mitad al empezar y mitad a la mitad del plan)' : ', porque tu valoración ya queda incluida'}.` : ''} ¿Te ayudo a agendar tus sesiones?`)}`;
    if (r.tipo === 'CONTROL') return `https://wa.me/57${r.telefono}?text=${encodeURIComponent(`Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 ¿Agendamos tu próxima cita? Tengo estos horarios disponibles:`)}`;
    const plan = r.abierto ? 'continuar tu tratamiento por sesiones' : (r.sesiones ? `un paquete de ${r.sesiones} sesiones` : 'un paquete de sesiones');
    const val = r.valor ? ` El valor es ${money(r.valor)}${r.modo === 'PAGO_POR_SESION' ? ' por sesión' : ''}.` : '';
    return `https://wa.me/57${r.telefono}?text=${encodeURIComponent(`Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Según tu atención, te recomendamos ${plan}.${val} ¿Te ayudo a agendar tus sesiones?`)}`;
  }
  // Seguimiento de Michelle (Jessica, 15 dic 2026): 24 h, 3 días y al día 7 pasa a Reactivación.
  const DAY = 86400000;
  function daysSince(r) { const t = Date.parse(r.at || ''); return isNaN(t) ? 0 : Math.floor((Date.now() - t) / DAY); }
  function segStep(r) {
    const d = daysSince(r), sent = Array.isArray(r.seg) ? r.seg.length : 0;
    if (d >= 7) return { n: 3, due: true, label: 'Día 7 sin compra: ofrecer descarga suelta y pasar a Reactivación' };
    if (sent === 0) return { n: 1, due: d >= 1, label: d >= 1 ? 'Toca seguimiento 1 (24 horas)' : 'Seguimiento 1 mañana' };
    if (sent === 1) return { n: 2, due: d >= 3, label: d >= 3 ? 'Toca seguimiento 2 (día 3)' : 'Seguimiento 2 el día 3' };
    return { n: 0, due: false, label: 'Ya se le escribió 2 veces: esperar al día 7' };
  }
  function limitDate(r) { const t = Date.parse(r.at || ''); return isNaN(t) ? '' : fmtDate(new Date(t + DIAS_OFERTA * DAY).toISOString().slice(0, 10)); }
  function followText(r, n) {
    const first = String(r.paciente || '').trim().split(/\s+/)[0];
    const what = r.subtipo === 'CLUB' ? 'el Club de descargas' : (r.tipo === 'CONTROL' || r.tipo === 'REMISION') ? 'tu próxima cita' : 'el plan que te recomendamos en tu valoración';
    if (n === 3) return `Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Si por ahora no puedes empezar ${what}, te podemos agendar una descarga para que sigas cuidándote. ¿Qué día te sirve?`;
    if (n === 2) return `Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Te recuerdo que ${what} con la valoración incluida está disponible hasta el ${limitDate(r)}. ¿Te reservo un espacio esta semana?`;
    return `Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 ¿Pudiste revisar ${what}? Te guardo el valor con la valoración incluida hasta el ${limitDate(r)}. ¿Te ayudo a agendar?`;
  }
  function followUrl(r, n) { return String(r.telefono || '').length === 10 ? `https://wa.me/57${r.telefono}?text=${encodeURIComponent(followText(r, n))}` : ''; }
  function markFollow(citaId) {
    const r = get(citaId); if (!r) return;
    const seg = Array.isArray(r.seg) ? r.seg.slice() : [];
    seg.push({ at: new Date().toISOString(), por: actor() });
    put({ ...r, seg }); refresh(); notify('Seguimiento registrado');
  }
  function toReactivation(citaId) {
    const r = get(citaId); if (!r) return;
    if (!confirm(`¿Pasar a ${r.paciente} a Reactivación en Gestión comercial? Sale de "Paquetes por cerrar".`)) return;
    try {
      global.PanelCommercialSales?.importMany?.([{ patientName: r.paciente, phone: r.telefono, status: 'Reactivación', origin: 'WhatsApp', responsible: 'Michelle', capturedBy: 'Michelle', firstContact: today(), followUpAt: new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10) + 'T11:00', service: r.servicio || 'Valoración', nextAction: 'Ofrecer descarga suelta o Club. Agendó: Paciente activo.', notes: 'Valoración del ' + (r.fecha || '') + ' sin compra en 7 días. Recomendado: ' + describe(r) }]);
    } catch (_) {}
    put({ ...r, estado: 'NO_TOMO', motivo: 'REACTIVACION', cerradoPor: actor(), cerradoAt: new Date().toISOString() });
    refresh(); notify('Pasó a Reactivación');
  }
  function methodSelect(id) { return `<select id="${id}" style="${FS}">${METHODS.map(m => `<option>${m}</option>`).join('')}</select>`; }
  function recRow(r) {
    const id = h(r.citaId), wa = waUrl(r), st = segStep(r), fu = st.due ? followUrl(r, st.n) : '', segs = Array.isArray(r.seg) ? r.seg.length : 0;
    let form = '';
    if (_form === 'new:' + r.citaId) {
      const fut = futureCitas(r);
      form = `<div style="flex-basis:100%;display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px;padding:10px;border:1px solid rgba(27,191,176,.3);border-radius:8px">
        ${fieldsHtml('pc', r)}
        <span id="pcAbonoWrap" style="display:${r.modo === 'PAGO_POR_SESION' ? 'none' : ''}"><label style="font-size:.74rem;color:var(--muted)">¿Cuánto abonó hoy? (0 si nada)<br><input id="pcAbono" inputmode="numeric" placeholder="$0" style="${FS};width:130px"></label> ${methodSelect('pcMedio')}</span>
        ${fut.length ? `<label style="font-size:.78rem;flex-basis:100%"><input id="pcLink" type="checkbox" checked> Contar en el paquete ${fut.length === 1 ? 'la cita que ya tiene agendada' : `las ${fut.length} citas que ya tiene agendadas`}: ${fut.map(c => h(fmtDate(normDate(c.fecha)) + ' ' + c.hora + ' ' + (c.servicio || ''))).join(', ')}</label>` : ''}
        <button type="button" class="btn btn-primary btn-sm" onclick="PanelPackageRecommendations.createPackage('${id}')">Crear paquete</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.openForm('')">Cancelar</button></div>`;
    }
    return `<div class="rx-row" style="flex-wrap:wrap"><div class="rx-main"><strong>${h(r.paciente)}</strong><span class="rx-muted">${h(describe(r))}</span>
      <span class="rx-muted">Recomendado por ${h(r.por)} · cita del ${h(fmtDate(r.fecha))}</span>${r.nota ? `<span style="font-size:.8rem">📝 ${h(r.nota)}</span>` : ''}
      <span style="font-size:.8rem;font-weight:700;color:${st.due ? '#b45309' : 'var(--muted)'}">📲 ${h(st.label)}${segs ? ` · escrito ${segs} ${segs === 1 ? 'vez' : 'veces'}` : ''}</span>
      ${st.due ? `<span style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">${fu ? `<a class="btn btn-sm rx-wa" href="${h(fu)}" target="_blank" rel="noopener" onclick="${st.n === 3 ? '' : `setTimeout(()=>PanelPackageRecommendations.markFollow('${id}'),300)`}">WhatsApp de seguimiento</a>` : ''}${st.n === 3 ? `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.toReactivation('${id}')">Pasar a Reactivación</button>` : `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.markFollow('${id}')">Ya le escribí</button>`}</span>` : ''}</div>
      <div class="rx-actions">${wa ? `<a class="btn btn-sm rx-wa" href="${h(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
      ${r.subtipo === 'CLUB' || r.tipo === 'CONTROL' || r.tipo === 'REMISION' ? `<button type="button" class="btn btn-teal btn-sm" onclick="PanelPackageRecommendations.markDone('${id}')">${r.subtipo === 'CLUB' ? 'Se inscribió al Club' : 'Ya quedó agendado'}</button>` : `<button type="button" class="btn btn-teal btn-sm" onclick="PanelPackageRecommendations.openForm('new:${id}')">Aceptó: crear paquete</button>`}
      <button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.decline('${id}')">No lo tomó</button></div>${form}</div>`;
  }
  function balanceRow(x) {
    const p = x.p, id = h(p.id), c = pk().getPackageSessionCounts(p);
    const form = _form === 'pay:' + p.id ? `<div style="flex-basis:100%;display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px"><input id="paValor" inputmode="numeric" placeholder="¿Cuánto recibió?" style="${FS};width:150px">${methodSelect('paMedio')}<button type="button" class="btn btn-primary btn-sm" onclick="PanelPackageRecommendations.savePayment('${id}')">Guardar abono</button><button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.openForm('')">Cancelar</button></div>` : '';
    return `<div class="rx-row" style="flex-wrap:wrap"><div class="rx-main"><strong>${h(p.paciente)}</strong><span class="rx-muted">${h(p.nombre)} · ${c.used} de ${c.total} realizadas · ${c.reserved} agendadas</span>
      <span style="font-size:.8rem">Pagado ${money(x.pagado)} · <b style="color:#b45309">Debe ${money(x.saldo)}</b></span>${abonosHtml(p)}</div>
      <div class="rx-actions"><button type="button" class="btn btn-teal btn-sm" onclick="PanelPackageRecommendations.openForm('pay:${id}')">Registrar abono</button></div>${form}</div>`;
  }
  function abonosHtml(p) {
    const list = Array.isArray(p.abonos) ? p.abonos : [];
    return list.length ? `<span class="rx-muted">Abonos: ${list.map(a => `${h(fmtDate(a.fecha))} ${money(a.valor)}${a.medio ? ' (' + h(a.medio) + ')' : ''}`).join(' · ')}</span>` : '';
  }
  function renderSection(open) {
    const recs = pending(), bal = withBalance();
    return `<details class="daily-group" id="packageRecBox" ${open || recs.length ? 'open' : ''}>
      <summary><span>📦 Paquetes por cerrar y abonos</span><strong>${recs.length + bal.length}</strong></summary>
      <div class="daily-group-body">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><b style="font-size:.84rem">Recomendados en la atención (${recs.length})${recs.filter(r => segStep(r).due).length ? ` · <span style="color:#b45309">${recs.filter(r => segStep(r).due).length} seguimientos para hoy</span>` : ''}</b><button type="button" class="btn btn-ghost btn-sm" onclick="PanelPackageRecommendations.sync(true)">Actualizar</button></div>
        ${monthSummary()}
        ${recs.length ? recs.slice().sort((a, b) => (segStep(b).due - segStep(a).due) || String(a.at || '').localeCompare(String(b.at || ''))).map(recRow).join('') : '<div class="daily-empty">No hay paquetes por cerrar.</div>'}
        <b style="font-size:.84rem;display:block;margin-top:14px">Paquetes con saldo (${bal.length})</b>
        ${bal.length ? bal.map(balanceRow).join('') : '<div class="daily-empty">Ningún paquete tiene saldo pendiente.</div>'}
      </div></details>`;
  }
  function refresh() { const b = $('packageRecBox'); if (b) b.outerHTML = renderSection(b.open); }
  function openForm(key) { _form = key; refresh(); }
  function markDone(citaId) {
    const r = get(citaId); if (!r) return;
    put({ ...r, estado: 'CREADO', cerradoPor: actor(), cerradoAt: new Date().toISOString() });
    refresh(); notify(r.subtipo === 'CLUB' ? 'Socio del Club registrado' : 'Listo');
  }
  // Resumen del mes: cuántas valoraciones de cada tipo y cuántas compraron.
  function monthSummary() {
    const m = today().slice(0, 7), recs = all().filter(r => r.tipo && String(r.fecha || r.at || '').slice(0, 7) === m);
    if (!recs.length) return '';
    const ok = recs.filter(r => r.estado === 'CREADO').length, pct = Math.round(ok * 100 / recs.length);
    return `<div style="font-size:.78rem;color:var(--muted);margin:4px 0 8px"><b style="color:${pct >= 80 ? '#15803d' : '#b45309'}">Salieron con siguiente paso: ${ok} de ${recs.length} (${pct} %) · meta 80 %</b><br>` + Object.keys(TIPOS).map(t => {
      const g = recs.filter(r => r.tipo === t); return g.length ? `${TIPOS[t]} ${g.length} (${g.filter(r => r.estado === 'CREADO').length} tomaron)` : '';
    }).filter(Boolean).join(' · ') + '</div>';
  }
  function decline(citaId) {
    const r = get(citaId); if (!r || !confirm(`¿${r.paciente} no tomó el paquete? Sale de la lista.`)) return;
    put({ ...r, estado: 'NO_TOMO', cerradoPor: actor(), cerradoAt: new Date().toISOString() });
    refresh();
  }

  // Trae lo último que guardó la otra persona antes de mostrar o escribir.
  async function sync(manual) {
    if (await global.PanelStorage._flushKV() === false) { if (manual) notify('No hay conexión para actualizar', 'err'); return; }
    await Promise.all([global.PanelStorage.loadAdminKV(), pk().loadPackageMembershipsFromDatabase()]);
    _lastSync = Date.now();
    if (manual || !_form) refresh();
  }

  async function createPackage(citaId) {
    if (_busy) return;
    const f = readFields('pc');
    const abono = f.modo === 'PAGO_POR_SESION' ? 0 : num($('pcAbono').value);
    const medio = $('pcMedio').value, link = !!$('pcLink')?.checked;
    if (!f.abierto && f.sesiones < 2) { notify('Escribe cuántas sesiones tiene el paquete (mínimo 2)', 'err'); return; }
    if (!f.valor) { notify('Escribe el valor', 'err'); return; }
    if (abono > f.valor) { notify('El abono no puede superar el valor del paquete', 'err'); return; }
    _busy = true;
    try {
      await sync(false);
      const r = get(citaId);
      if (!r || r.estado !== 'PENDIENTE') { _form = ''; refresh(); notify('Este paquete ya lo había cerrado otra persona', 'warn'); return; }
      const sesiones = f.abierto ? pk().OPEN_PACKAGE_LIMIT : f.sesiones;
      const mitad = f.modo === 'MITAD_Y_MITAD', primera = Math.round(f.valor / 2), cobro = Math.min(sesiones, Math.floor(sesiones / 2) + 1);
      const paquete = global.PanelAppointmentCreate.createPackageRecord({ sesiones, abierto: f.abierto, modo: f.modo, valor: f.valor, abono: 0, sesionSegundoPago: cobro }, r.paciente, r.telefono, r.servicio && !/valoraci/i.test(r.servicio) ? r.servicio : 'Fisioterapia', today(), rec => {
        rec.creadoDesde = 'Recomendación'; rec.citaOrigen = r.citaId; rec.recomendadoPor = r.por;
        if (mitad) rec.cuotas = [
          { numero: 1, valor: primera, pagado: 0, estado: 'PENDIENTE', concepto: 'Primera cuota', cobrarAntesSesion: 1 },
          { numero: 2, valor: f.valor - primera, pagado: 0, estado: 'PENDIENTE', concepto: `Segunda cuota · antes de sesión ${cobro}`, cobrarAntesSesion: cobro }
        ];
      });
      if (abono) { const pay = pk().payInstallment(paquete.id, abono, medio); if (!pay.ok) notify(pay.error, 'err'); }
      let n = 0;
      if (link) futureCitas(r).forEach(c => { if (pk().reserveSessionForAppointment({ ...c, packageId: paquete.id }).ok) { c.packageId = paquete.id; n++; } });
      put({ ...r, ...f, estado: 'CREADO', packageId: paquete.id, cerradoPor: actor(), cerradoAt: new Date().toISOString() });
      _form = ''; refresh();
      notify(`Paquete de ${r.paciente} creado${n ? ` · ${n} cita${n === 1 ? '' : 's'} vinculada${n === 1 ? '' : 's'}` : ''}`);
      if (!n && confirm('Paquete creado. ¿Agendar ahora la primera sesión?')) {
        global.PanelAppointmentCreate.agendarDesdePacienteRec(encodeURIComponent(r.paciente), encodeURIComponent(r.telefono), encodeURIComponent((citaById(r.citaId) || {}).email || ''));
        global.PanelAppointmentCreate.refreshPackageLinkForPatient();
      }
    } catch (e) { notify(e.message || 'No se pudo crear el paquete', 'err'); } finally { _busy = false; }
  }
  async function savePayment(id) {
    if (_busy) return;
    const valor = num($('paValor').value), medio = $('paMedio').value;
    if (!valor) { notify('Escribe cuánto recibió', 'err'); return; }
    _busy = true;
    try {
      await sync(false);
      const r = pk().payInstallment(id, valor, medio);
      if (!r.ok) { notify(r.error, 'err'); return; }
      _form = ''; refresh();
      notify(r.saldo ? `Abono registrado. Debe ${money(r.saldo)}` : 'Abono registrado. El paquete quedó pagado');
    } finally { _busy = false; }
  }

  // Con Hoy a la vista, revisa cada 2 minutos (y al volver a la pestaña) si hay recomendaciones nuevas.
  function autoSync() {
    const box = $('packageRecBox');
    if (document.visibilityState !== 'visible' || !box || !box.getClientRects().length || _form || _busy || Date.now() - _lastSync < 110000) return;
    _lastSync = Date.now();
    sync(false).catch(() => null);
  }
  document.addEventListener('visibilitychange', autoSync);
  setInterval(autoSync, 30000);

  global.PanelPackageRecommendations = Object.freeze({ markFollow, toReactivation, segStep, get, all, pending, withBalance, detailHtml, openRecommend, pickResult, autoValue, markDone, monthSummary, saveRecommendation, notifyMichelle, editPhone, syncFields, renderSection, refresh, openForm, decline, sync, autoSync, createPackage, savePayment });
})(window);
