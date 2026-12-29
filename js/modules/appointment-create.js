/* Cuidándote Fisioterapia — creación de citas. */
(function (global) {
  'use strict';

function bookWaitPatient(id) {
  const p = _getWaitList().find(x => x.id === id); if (!p) return;
  global._bookingWaitlistId = id;
  showView('nueva');
  document.getElementById('ncName').value = p.nombre;
  document.getElementById('ncPhone').value = p.telefono;
  if (p.servicio) document.getElementById('ncService').value = p.servicio;
  toast('Pendiente cargado. Completa fecha, hora y servicio para agendarlo.');
}

function agendarHoy() { showView('nueva'); document.getElementById('ncDate').value = today(); }

function calcAbono() {
  const monto   = parsePrecio(document.getElementById('ncAbonoMonto').value);
  const fecha   = document.getElementById('ncAbonoFecha').value;
  const sesiones = Number(document.getElementById('ncAbonoSesiones')?.value || 0);
  const precio  = parsePrecio(getPrecioFinal());
  const resumen = document.getElementById('abonoResumen');
  if (!monto || !fecha) { resumen.style.display = 'none'; return; }
  const pct     = precio ? Math.round((monto / precio) * 100) : 0;
  const restante= precio ? precio - monto : 0;
  const pctRest = 100 - pct;
  const [y,m,d] = fecha.split('-');
  const fechaLeg= d + '/' + m + '/' + y;
  let html = `💰 Abonó <strong>${formatPrecio(monto)}</strong> el ${fechaLeg}`;
  if (precio) html += ` · <span style="color:#059669;font-weight:700">${pct}% pagado</span> · Restante: <strong>${formatPrecio(restante)}</strong> <span style="color:#dc2626">(${pctRest}%)</span>`;
  if (sesiones > 0) html += ` · Plan de <strong>${sesiones} ${sesiones === 1 ? 'sesión' : 'sesiones'}</strong>`;
  resumen.innerHTML = html;
  resumen.style.display = 'block';
}

function _isCourtesyBooking() {
  return document.getElementById('ncCourtesy')?.checked === true;
}

function _buildAdminNote() {
  const paraQuien = (document.getElementById('ncParaQuien')?.value || '').trim();
  const abono = getAbonoNota();
  return [
    _isCourtesyBooking() ? '[CORTESÍA]' : '',
    paraQuien ? '[PARA: ' + paraQuien + ']' : '',
    abono
  ].filter(Boolean).join(' ');
}

function toggleCourtesyBooking() {
  const active = _isCourtesyBooking();
  const price = document.getElementById('ncPrice');
  const help = document.getElementById('ncCourtesyHelp');
  const packageLink = document.getElementById('ncPackageLink');
  if (price) {
    if (active) {
      if (!price.dataset.priceBeforeCourtesy) price.dataset.priceBeforeCourtesy = price.value;
      price.value = '$0';
      price.readOnly = true;
      price.style.opacity = '.6';
    } else {
      price.readOnly = false;
      price.style.opacity = '';
      if (price.dataset.priceBeforeCourtesy) price.value = price.dataset.priceBeforeCourtesy;
      delete price.dataset.priceBeforeCourtesy;
    }
  }
  if (active && packageLink) {
    packageLink.value = '';
    document.querySelectorAll('#ncPackageChoices .package-link-option').forEach(button => button.classList.remove('selected'));
  }
  if (help) help.textContent = active
    ? 'Cortesía: queda visible en agenda, sin cobro y fuera de los indicadores de citas.'
    : 'Se agenda normalmente, pero no cuenta como cita ni genera cobro.';
  calcDescuento();
}

function validateNoMidnight(time, contexto='la cita') {
  if (!isMidnightTime(time)) return true;
  toast(`Esa hora es de medianoche. Para ${contexto} al mediodía usa 12:00.`, 'err');
  return false;
}

function _addOptimisticAppointment(data, result) {
  if (!Array.isArray(allData?.citas) || !result?.id) return;
  if (allData.citas.some(cita => cita.id === result.id)) return;
  allData.citas.unshift({
    id: result.id,
    nombre: data.name,
    telefono: data.phone || '',
    email: data.email || '',
    servicio: data.service,
    modalidad: data.modality,
    fecha: data.date,
    hora: data.time,
    precio: data.priceP || 'A convenir',
    direccion: data.address || '',
    notas: data.notes || '',
    notaAdmin: data.notaAdmin || '',
    estado: 'Confirmada',
    pago: '',
    packageId: data.packageId || '',
    profesionalId: data.profesionalId || '',
    profesional: (global.PanelProfessionals?.byId?.(data.profesionalId) || {}).nombre || ''
  });
}

function refreshPackageLinkForPatient() {
  const wrap = document.getElementById('ncPackageWrap');
  const link = document.getElementById('ncPackageLink');
  const choices = document.getElementById('ncPackageChoices');
  if (!wrap || !link || !choices) return;
  const paciente = {nombre:(document.getElementById('ncName')?.value || '').trim(), telefono:(document.getElementById('ncPhone')?.value || '').trim()};
  global.PanelPatientOrigin?.prefillForPatient?.('nc');
  global.PanelReferralPayments?.suggestFromOrigin?.();
  const paquetes = global.PanelPackages?.getActivePackagesForPatient?.(paciente) || [];
  link.value = '';
  delete link.dataset.declined;
  choices.innerHTML = paquetes.map(p => {
    const conteo = global.PanelPackages?.getPackageSessionCounts?.(p) || {};
    const restantes = Math.max(0, Number(conteo.available ?? (Number(p.sesiones || 0) - Number(p.consumidas || 0))));
    const reservadas = Number(conteo.reserved || 0);
    const pago = p.modalidadPago === 'PAGO_POR_SESION' ? ` · ${fmtPeso(p.valorPorSesion || 0)} por sesión` : '';
    return `<button type="button" class="package-link-option" data-package-id="${esc(p.id)}" onclick="PanelAppointmentCreate.selectPackageForAppointment(this.dataset.packageId)" style="text-align:left;padding:10px 12px;border:1px solid rgba(27,191,176,.42);border-radius:9px;background:#f0faf9;color:var(--ink);cursor:pointer">
      <strong>📦 ${p.abierto ? `Paquete sin número fijo · ${Number(conteo.used || 0)} realizadas` : `Tiene ${restantes} ${restantes === 1 ? 'sesión pendiente' : 'sesiones pendientes'}`}</strong>
      <span>${esc(p.nombre || 'Paquete')}${pago} · ${reservadas} reservada${reservadas === 1 ? '' : 's'} · Clic para usar este paquete</span>
    </button>`;
  }).join('');
  if (paquetes.length) choices.innerHTML += `<button type="button" class="package-link-option" data-package-id="" onclick="PanelAppointmentCreate.selectPackageForAppointment('')" style="text-align:left;padding:8px 12px;border:1px dashed var(--border);border-radius:10px;background:transparent;color:var(--muted);font:600 .78rem var(--font-b);cursor:pointer">No usar paquete en esta cita</button>`;
  wrap.style.display = paquetes.length ? 'block' : 'none';
  const help = document.getElementById('ncPackageHelp');
  if (help) help.textContent = paquetes.length ? 'Elige el paquete que deseas usar para esta cita.' : '';
  // Si el paciente tiene un solo paquete con sesiones disponibles, se vincula
  // solo; se puede quitar con "No usar paquete en esta cita".
  const usable = paquetes.filter(p => {
    const conteo = global.PanelPackages?.getPackageSessionCounts?.(p) || {};
    return Number(conteo.available ?? (Number(p.sesiones || 0) - Number(p.consumidas || 0))) > 0;
  });
  if (usable.length === 1 && !document.getElementById('ncNewPackage')?.checked) selectPackageForAppointment(usable[0].id);
  global.PanelGiftVouchers?.refreshForBooking?.();
}

// Paquete nuevo desde "Nueva cita": se crea al guardar la cita y esta cita
// queda como sesión 1. Las siguientes citas del paciente se vinculan solas.
function _newPackageData() {
  if (!document.getElementById('ncNewPackage')?.checked) return null;
  const abierto = !!document.getElementById('ncNpAbierto')?.checked;
  const sesiones = abierto ? (global.PanelPackages?.OPEN_PACKAGE_LIMIT || 200) : parseInt(document.getElementById('ncNpSesiones')?.value || '0', 10);
  // Sin número fijo solo tiene sentido pagando cada sesión.
  const modo = abierto ? 'PAGO_POR_SESION' : (document.getElementById('ncNpModo')?.value || 'PAGO_POR_SESION');
  const valor = parsePrecio(document.getElementById('ncNpValor')?.value || '');
  const abono = modo === 'PAGO_POR_SESION' ? 0 : parsePrecio(document.getElementById('ncNpAbono')?.value || '');
  // Segundo pago a la mitad: antes de la sesión siguiente a la mitad (5 → sesión 3).
  const sesionSegundoPago = Math.min(sesiones, Math.floor(sesiones / 2) + 1);
  return { sesiones, modo, valor, abono, sesionSegundoPago, abierto };
}
function updateNewPackage() {
  const d = _newPackageData();
  const help = document.getElementById('ncNpHelp');
  const label = document.getElementById('ncNpValorLabel');
  const abonoWrap = document.getElementById('ncNpAbonoWrap');
  const abiertoOn = !!document.getElementById('ncNpAbierto')?.checked;
  const modoSel = document.getElementById('ncNpModo');
  const sesionesEl = document.getElementById('ncNpSesiones');
  if (modoSel) { if (abiertoOn) modoSel.value = 'PAGO_POR_SESION'; modoSel.disabled = abiertoOn; }
  if (sesionesEl) sesionesEl.disabled = abiertoOn;
  const porSesion = (modoSel?.value || 'PAGO_POR_SESION') === 'PAGO_POR_SESION';
  if (label) label.textContent = porSesion ? 'Valor por sesión *' : 'Valor total del paquete *';
  if (abonoWrap) abonoWrap.style.display = porSesion ? 'none' : 'block';
  if (!d || !help) return;
  const abonoEl = document.getElementById('ncNpAbono');
  if (d.modo === 'MITAD_Y_MITAD' && abonoEl && !abonoEl.dataset.touched && d.valor > 0) { abonoEl.value = fmtPeso(Math.round(d.valor / 2)); d.abono = Math.round(d.valor / 2); }
  if (porSesion && d.valor > 0) {
    const precio = document.getElementById('ncPrice');
    if (precio) { precio.value = fmtPeso(d.valor); try { calcDescuento(); } catch (_) {} }
  }
  help.textContent = d.sesiones >= 2 && d.valor > 0
    ? (d.abierto
      ? `Paquete sin número fijo · paga ${fmtPeso(d.valor)} cada sesión · esta cita será la sesión 1. Lo cierras en Paquetes cuando termine el tratamiento.`
      : porSesion
      ? `Paquete de ${d.sesiones} sesiones · paga ${fmtPeso(d.valor)} cada sesión · esta cita será la sesión 1 de ${d.sesiones}.`
      : d.modo === 'MITAD_Y_MITAD'
        ? `Paquete de ${d.sesiones} sesiones · total ${fmtPeso(d.valor)} · paga ${fmtPeso(d.abono)} hoy y ${fmtPeso(Math.max(0, d.valor - d.abono))} antes de la sesión ${d.sesionSegundoPago}. El panel te lo recuerda ese día.`
        : `Paquete de ${d.sesiones} sesiones · total ${fmtPeso(d.valor)} · abonó ${fmtPeso(d.abono)} · debe ${fmtPeso(Math.max(0, d.valor - d.abono))} · esta cita será la sesión 1 de ${d.sesiones}.`)
    : 'Escribe cuántas sesiones tiene y el valor.';
}
function toggleNewPackage() {
  const on = !!document.getElementById('ncNewPackage')?.checked;
  const panel = document.getElementById('ncNewPackagePanel');
  if (panel) panel.style.display = on ? 'block' : 'none';
  if (on && document.getElementById('ncPackageLink')?.value) selectPackageForAppointment('');
  if (on && !document.getElementById('ncNpValor')?.value) {
    const actual = parsePrecio(document.getElementById('ncPrice')?.value || '');
    if (actual > 0 && document.getElementById('ncNpValor')) document.getElementById('ncNpValor').value = fmtPeso(actual);
  }
  updateNewPackage();
}
function _createPackageFromBooking(d, name, phone, serv, fecha, adjust) {
  const pk = global.PanelPackages;
  if (!pk?._getPkAsignados || !pk?._savePkAsignados) throw new Error('El módulo de paquetes no está disponible');
  const porSesion = d.modo === 'PAGO_POR_SESION';
  const venc = new Date((fecha || today()) + 'T12:00:00'); venc.setDate(venc.getDate() + 90);
  const record = {
    id:'pk_' + Date.now(), paciente:name, telefono:String(phone || '').replace(/\D/g, ''),
    nombre: d.abierto ? `Paquete sin número fijo · ${serv}` : `Paquete ${d.sesiones} sesiones · ${serv}`, sesiones:d.sesiones, abierto: !!d.abierto, consumidas:0, sesionesIniciales:0,
    consumoCitas:[], reservasCitas:[], precio:'',
    valorTotal: d.abierto ? 0 : porSesion ? d.valor * d.sesiones : d.valor, abonado: porSesion ? 0 : Math.min(d.abono, d.valor),
    modalidadPago: porSesion ? 'PAGO_POR_SESION' : 'PAQUETE_COMPLETO', planCuotas: d.modo === 'MITAD_Y_MITAD' ? 'DOS_CUOTAS' : 'UNA_CUOTA',
    cuotas: porSesion ? [] : d.modo === 'MITAD_Y_MITAD'
      ? [
        {numero:1, valor:Math.min(d.abono, d.valor), pagado:Math.min(d.abono, d.valor), estado:'PAGADA', concepto:'Primera cuota', fechaPago:today()},
        {numero:2, valor:Math.max(0, d.valor - d.abono), pagado:0, estado:d.valor - d.abono > 0 ? 'PENDIENTE' : 'PAGADA', concepto:`Segunda cuota · antes de sesión ${d.sesionSegundoPago}`, cobrarAntesSesion:d.sesionSegundoPago}
      ]
      : [{numero:1, valor:d.valor, pagado:Math.min(d.abono, d.valor), estado:d.abono >= d.valor ? 'PAGADA' : 'PENDIENTE', concepto:'Pago del paquete'}],
    valorPorSesion: porSesion ? d.valor : 0, fechaCompra: today(), vencimiento: venc.toISOString().slice(0, 10),
    creadoDesde:'Nueva cita'
  };
  if (typeof adjust === 'function') adjust(record);
  const all = pk._getPkAsignados();
  all.push(record);
  pk._savePkAsignados(all);
  return record;
}
function _removePackage(id) {
  const pk = global.PanelPackages;
  if (!pk?._getPkAsignados || !id) return;
  pk._savePkAsignados(pk._getPkAsignados().filter(p => String(p.id) !== String(id)), [id]);
}

function applySelectedPackage() {
  const id = document.getElementById('ncPackageLink')?.value;
  const help = document.getElementById('ncPackageHelp');
  const paquete = id ? global.PanelPackages?.getPackageById?.(id) : null;
  if (!paquete) { if (help) help.textContent = id === '' && document.querySelector('#ncPackageChoices .package-link-option') ? 'Esta cita no usará paquete.' : 'Elige el paquete que deseas usar para esta cita.'; return; }
  const conteo = global.PanelPackages?.getPackageSessionCounts?.(paquete) || {};
  const restantes = Math.max(0, Number(conteo.available ?? (Number(paquete.sesiones || 0) - Number(paquete.consumidas || 0))));
  if (paquete.modalidadPago === 'PAGO_POR_SESION' && Number(paquete.valorPorSesion || 0) > 0) {
    document.getElementById('ncPrice').value = '$' + Number(paquete.valorPorSesion).toLocaleString('es-CO');
  }
  if (help) help.textContent = `Vinculada a ${paquete.nombre || 'paquete'} · ${paquete.abierto ? 'sin número fijo' : `${restantes} sesiones disponibles`} · esta cita queda reservada${paquete.modalidadPago === 'PAGO_POR_SESION' ? ' · pago por sesión' : ''}.`;
}

function aplicarPrecioPaquete() {
  const precio = document.getElementById('ncPrice');
  if (!precio) return;
  precio.value = '$50.000';
  calcDescuento();
}

function selectPackageForAppointment(id) {
  const link = document.getElementById('ncPackageLink');
  if (!link) return;
  link.value = id || '';
  if (id) delete link.dataset.declined; else link.dataset.declined = '1';
  if (id && global.PanelGiftVouchers?.selectedForBooking?.()) global.PanelGiftVouchers.selectForBooking('');
  document.querySelectorAll('#ncPackageChoices .package-link-option').forEach(button => {
    const selected = button.dataset.packageId === link.value;
    button.classList.toggle('selected', selected);
    button.style.background = selected ? '#d8f7f2' : '#f0faf9';
    button.style.borderColor = selected ? 'var(--primary)' : 'rgba(27,191,176,.42)';
  });
  applySelectedPackage();
}

function _refreshPanelAfterBooking() {
  clearTimeout(global._bookingRefreshTimer);
  global._bookingRefreshTimer = setTimeout(async () => {
    await reload();
    renderAgenda();
    initDashboard();
    if (document.getElementById('vCalendario')?.style.display !== 'none') renderCalendar();
  }, 1800);
}

// Todas las altas administrativas pasan por esta única ruta. A diferencia de
// fetch directo, PanelApi reintenta y utiliza el despliegue de respaldo si Apps
// Script está despertando o responde con un 404 temporal.
async function createAdminBooking(data) {
  if (!global.PanelApi?.fetchJsonWithTimeout) {
    throw new Error('La conexión segura para guardar citas no está disponible. Actualiza la página e inténtalo de nuevo.');
  }
  const url = `${APPS_SCRIPT_URL}?action=adminBook&token=${encodeURIComponent(TOKEN)}&data=${encodeURIComponent(JSON.stringify(data))}`;
  const result = await global.PanelApi.fetchJsonWithTimeout(url, {}, 70000, true);
  if (!result?.ok) {
    const error = new Error(result?.error || 'El servidor no confirmó la cita.');
    error.sessionExpired = /sin permiso|sesión vencida/i.test(error.message);
    throw error;
  }
  return result;
}

// Guarda la profesional responsable de la cita recién creada. Si falla, la
// cita queda creada como "Sin asignar" y se avisa para asignarla después.
async function _assignProfessional(citaId, proId, problems) {
  if (!citaId || !proId) return;
  try {
    const r = await global.PanelProfessionals?.assign?.(citaId, proId, 'Nueva cita');
    if (!r || !r.ok) problems.push('La cita se creó pero quedó sin profesional: ' + ((r && r.error) || 'asígnala desde Editar'));
  } catch (_) {
    problems.push('La cita se creó pero quedó sin profesional: asígnala desde Editar');
  }
}

// Guarda el origen del paciente en la cita recién creada (por defecto Institucional).
async function _saveOrigin(citaId, origen, problems) {
  if (!citaId || !global.PanelPatientOrigin) return;
  try {
    const r = await global.PanelPatientOrigin.save(citaId, origen);
    if (!r || !r.ok) problems.push('La cita se creó pero no se guardó el origen: ' + ((r && r.error) || 'corrígelo desde Editar'));
  } catch (_) {
    problems.push('La cita se creó pero no se guardó el origen: corrígelo desde Editar');
  }
}

// ---------- acompañante (esposo, hijo…) a la misma hora ----------
// El servidor no crea dos citas con el mismo nombre, día y hora: el acompañante necesita su propio nombre.
const _RELATIONS = /^(?:(?:su|mi|el|la|un|una)\s+)?(espos[oa]|novi[oa]|pareja|hij[oa]|herman[oa]|mam[aá]|pap[aá]|madre|padre|ti[oa]|prim[oa]|abuel[oa]|niet[oa]|sobrin[oa]|suegr[oa]|cuñad[oa]|yerno|nuera|amig[oa]|acompañante|familiar)$/i;
function _companionName(raw, main) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return `Acompañante de ${main}`;
  const rel = text.match(_RELATIONS);
  if (!rel) return text;
  const word = rel[1].toLowerCase();
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} de ${main}`;
}
function _isRelation(raw) { return _RELATIONS.test(String(raw || '').replace(/\s+/g, ' ').trim()); }
function _alreadyBooked(name, date, time) {
  const n = String(name || '').toLowerCase().trim();
  return (allData.citas || []).some(c => c.estado !== 'Cancelada' && c.estadoCita !== 'CANCELADA' && !esRegistroServ(c.servicio)
    && String(c.nombre || '').toLowerCase().trim() === n && normDate(c.fecha) === date && c.hora === time);
}
let _duoSameTime = false;
function setDuoSameTime(on) {
  _duoSameTime = !!on;
  [['ncDuoAfter', !_duoSameTime], ['ncDuoSame', _duoSameTime]].forEach(([id, active]) => {
    const b = document.getElementById(id); if (!b) return;
    b.style.background = active ? '#7c3aed' : 'transparent'; b.style.color = active ? '#fff' : '#7c3aed'; b.setAttribute('aria-pressed', String(active));
  });
  _updateDuoTime();
}

async function submitAdminBookingMulti() {
  if (_submittingBooking) return;

  let name = document.getElementById('ncName').value.trim();
  const serv = document.getElementById('ncService').value;
  const mod  = document.getElementById('ncMod').value;
  if (!name || !serv) { toast('Completa los campos obligatorios (*)','err'); return; }
  const proSel = document.getElementById('ncAtendidoPor')?.value || '';
  const proId = global.PanelProfessionals?.parse ? global.PanelProfessionals.parse(proSel).proId : proSel;
  // Sin profesional se puede agendar: queda "Sin asignar" y se elige después.
  const referido = global.PanelReferralPayments?.read?.('nc') || { ok: true, value: null };
  if (!referido.ok) { toast(referido.error, 'err'); return; }
  const proError = proSel ? global.PanelProfessionals?.validate?.(proSel, serv) : '';
  if (proError) { alert(proError); return; }

  // Reunir fechas según modo
  let fechas = [];
  if (_scheduleMode === 'unica') {
    const date = document.getElementById('ncDate').value;
    const time = document.getElementById('ncTime').value;
    if (!date || !time) { toast('Selecciona fecha y hora', 'err'); return; }
    if (!validateNoMidnight(time, 'agendar')) { updateTimeHelp('ncTime','ncTimeHelp'); return; }
    fechas = [{ date, time }];
  } else if (_scheduleMode === 'multiple') {
    if (_multiDates.length === 0) { toast('Agrega al menos una fecha', 'err'); return; }
    if (_multiDates.some(d => isMidnightTime(d.time))) { toast('Hay una fecha entre 00:00 y 00:59 (medianoche). Cámbiala a 12:00 si es mediodía.', 'err'); return; }
    fechas = [..._multiDates];
  } else {
    if (isMidnightTime(document.getElementById('recHora')?.value)) { updateTimeHelp('recHora','recTimeHelp'); toast('Esa hora es de medianoche. Para citas al mediodía usa 12:00.', 'err'); return; }
    fechas = _calcRecDates();
    if (fechas.length === 0) { toast('Configura la recurrencia', 'err'); return; }
  }

  // La misma persona ya tiene cita a esa hora: puede ser para un acompañante.
  const repetidas = fechas.filter(f => _alreadyBooked(name, f.date, f.time));
  if (repetidas.length) {
    const cuando = repetidas.map(f => `${f.date} a las ${f.time}`).join(', ');
    const quien = prompt(`${name} ya tiene cita el ${cuando}.\n\nSi esta es para un acompañante, escribe su nombre o quién es (por ejemplo: Esposo).`, '');
    if (quien === null) { toast('No se guardó: ' + name + ' ya tiene cita a esa hora', 'warn'); return; }
    const titular = name, acompanante = _companionName(quien, titular);
    if (fechas.some(f => _alreadyBooked(acompanante, f.date, f.time))) { toast(`${acompanante} también tiene cita a esa hora. Escribe otro nombre.`, 'err'); return; }
    name = acompanante;
    document.getElementById('ncName').value = name;
    const conPaquete = !!document.getElementById('ncPackageLink')?.value, conBono = !!global.PanelGiftVouchers?.selectedForBooking?.();
    if ((conPaquete || conBono) && !confirm(`Esta cita está usando ${conPaquete ? 'el paquete' : 'el bono'} de ${titular}.\n\n¿Descontar también de ahí la sesión de ${name}?`)) {
      if (conPaquete) selectPackageForAppointment('');
      if (conBono) global.PanelGiftVouchers.selectForBooking('');
      toast('Quité el paquete o bono. Revisa el precio y vuelve a guardar.', 'warn'); return;
    }
  }

  _submittingBooking = true;
  const btn = document.getElementById('ncSubmitBtn');
  const label = document.getElementById('ncSubmitLabel');
  const origLabel = label.textContent;
  btn.disabled = true;

  const restoreSubmitButton = () => {
    _submittingBooking = false;
    btn.disabled = false;
    label.textContent = origLabel;
  };

  // Datos base de la cita
  const phone = document.getElementById('ncPhone').value.trim();
  const isCourtesy = _isCourtesyBooking();
  const gymSel = document.getElementById('ncConvenio').value;
  let gimnasioData = {};
  if (gymSel) {
    const descValor = parseFloat(document.getElementById('ncConvDescValor').value) || 0;
    const descTipo  = document.getElementById('ncConvDescTipo').value;
    const comValor  = parseFloat(document.getElementById('ncConvComValor').value)  || 0;
    const comTipo   = document.getElementById('ncConvComTipo').value;
    const precioNormal = parsePrecioNum(document.getElementById('ncPrice').value);
    const descuento  = descTipo==='pct' ? precioNormal*descValor/100 : descValor;
    const clientePaga = precioNormal - descuento;
    const comision   = comTipo==='pct' ? clientePaga*comValor/100 : comValor;
    const ingresoReal = clientePaga - comision;
    const costoReal   = costosReales[serv] || 0;
    const utilidad    = ingresoReal - costoReal;
    const margen      = ingresoReal>0 ? Math.round((utilidad/ingresoReal)*100) : 0;
    gimnasioData = { gimnasio:gymSel, descuentoCliente:fmtPeso(descuento), comisionGym:fmtPeso(comision), ingresoReal:fmtPeso(ingresoReal), margenPct:margen+'%' };
  }

  const giftVoucher = isCourtesy ? null : (global.PanelGiftVouchers?.selectedForBooking?.() || null);
  const newPackage = (isCourtesy || giftVoucher) ? null : _newPackageData();
  // Paciente con plan activo y la cita sin plan: cobraría aparte y no descontaría sesión.
  if (!isCourtesy && !giftVoucher && !newPackage && !(document.getElementById('ncPackageLink')?.value) && document.getElementById('ncPackageLink')?.dataset.declined !== '1') {
    const act = global.PanelPackages?.getActivePackagesForPatient?.({ nombre: name, telefono: phone }) || [];
    if (act.length && !confirm(`${name} tiene un plan activo (${act.map(p => p.nombre || 'Plan').join(', ')}) y esta cita no lo está usando.\n\nSi la guardas así, se cobra aparte y no descuenta sesión del plan.\n\n¿Guardar sin usar el plan? (Cancela para elegir el plan arriba.)`)) { restoreSubmitButton(); return; }
  }
  if (newPackage && !global.PanelPlanReview?.confirmSecondPlan?.(name, phone) && global.PanelPlanReview) { restoreSubmitButton(); return; }
  if (newPackage) {
    if (!(newPackage.sesiones >= 2) || !(newPackage.valor > 0)) { toast('Completa las sesiones y el valor del paquete nuevo', 'err'); restoreSubmitButton(); return; }
    if (newPackage.modo === 'PAQUETE_COMPLETO' && newPackage.abono > newPackage.valor) { toast('El abono no puede superar el valor del paquete', 'err'); restoreSubmitButton(); return; }
  }

  const baseData = {
    name, phone,
    email:     document.getElementById('ncEmail').value.trim(),
    service:   serv, modality: mod,
    priceP:    isCourtesy ? '$0' : (getPrecioFinal() || 'A convenir'),
    priceD:    isCourtesy ? '$0' : (getPrecioFinal() || 'A convenir'),
    address:   document.getElementById('ncAddress').value.trim(),
    // Con bono regalo, la nota llega a la descripción del evento en Google Calendar.
    notes:     giftVoucher ? global.PanelGiftVouchers.bookingNotes(giftVoucher, document.getElementById('ncNotes').value.trim()) : document.getElementById('ncNotes').value.trim(),
    notaAdmin: [_buildAdminNote(), giftVoucher ? `[BONO REGALO ${giftVoucher.id} · DE ${giftVoucher.comprador?.nombre || ''}]` : ''].filter(Boolean).join(' '),
    canal:     document.getElementById('nuevaCitaCanal').value || 'Directo',
    packageId: (isCourtesy || giftVoucher) ? '' : (document.getElementById('ncPackageLink')?.value || ''),
    profesionalId: proId,
    ...gimnasioData
  };

  // Validar segunda persona si está activa
  let duoData = null;
  if (_duoActive) {
    const raw2   = (document.getElementById('nc2Name').value||'').trim();
    const serv2  = document.getElementById('nc2Service').value;
    const time2  = document.getElementById('nc2Time').value;
    const mismaHora = fechas.some(f => f.time === time2);
    let name2 = raw2 || name;
    if (_isRelation(raw2) || (mismaHora && name2.toLowerCase() === name.toLowerCase())) name2 = _companionName(_isRelation(raw2) ? raw2 : '', name);
    if (time2 && fechas.some(f => _alreadyBooked(name2, f.date, time2))) {
      toast(`${name2} ya tiene cita a esa hora. Cambia el nombre o la hora de la segunda persona.`, 'err');
      restoreSubmitButton(); return;
    }
    if (!serv2 || !time2) {
      toast('Completa servicio y hora de la segunda persona', 'err');
      _submittingBooking = false; btn.disabled = false;
      document.getElementById('ncSubmitLabel').textContent = origLabel;
      return;
    }
    duoData = {
      name:      name2,
      phone:     (document.getElementById('nc2Phone').value||'').trim(),
      email:     (document.getElementById('nc2Email').value||'').trim(),
      service:   serv2,
      modality:  mod,
      priceP:    isCourtesy ? '$0' : (document.getElementById('nc2Price').value || 'A convenir'),
      priceD:    isCourtesy ? '$0' : (document.getElementById('nc2Price').value || 'A convenir'),
      address:   document.getElementById('ncAddress').value.trim(),
      notes:     document.getElementById('ncNotes').value.trim(),
      notaAdmin: [isCourtesy ? '[CORTESÍA]' : '', '[PAREJA DE ' + name + ']'].filter(Boolean).join(' '),
      canal:     document.getElementById('nuevaCitaCanal').value || 'Directo',
      profesionalId: proId,
    };
  }

  let creadas = 0, errores = 0;
  const erroresDetalle = [];
  const avisosProfesional = [];
  const origen = global.PanelPatientOrigin?.read?.('nc') || { origen: 'Institucional', detalle: '', nota: '' };
  let paqueteNuevo = null;
  if (newPackage) {
    try {
      paqueteNuevo = _createPackageFromBooking(newPackage, name, phone, serv, fechas[0]?.date);
      baseData.packageId = paqueteNuevo.id;
      if (paqueteNuevo.modalidadPago === 'PAGO_POR_SESION') { baseData.priceP = fmtPeso(newPackage.valor); baseData.priceD = fmtPeso(newPackage.valor); }
    } catch (e) {
      toast(e.message || 'No se pudo crear el paquete', 'err'); restoreSubmitButton(); return;
    }
  }
  for (let i = 0; i < fechas.length; i++) {
    document.getElementById('ncSubmitLabel').textContent = `Creando ${i+1}/${fechas.length}...`;
    const data = { ...baseData, date: fechas[i].date, time: fechas[i].time };
    try {
      const d = await createAdminBooking(data);
      creadas++;
      _addOptimisticAppointment(data, d);
      await _assignProfessional(d.id, proSel, avisosProfesional);
      await _saveOrigin(d.id, origen, avisosProfesional);
      // Con varias fechas, el referido se paga una sola vez: en la primera cita creada.
      // Salvo el entrenador al que se le paga por cada cita.
      if (referido.value && d.id && (creadas === 1 || global.PanelTrainers?.everyVisit?.(referido.value))) global.PanelReferralPayments.put(d.id, referido.value);
      const creada = (allData.citas || []).find(c => String(c.id) === String(d.id));
      if (data.packageId && creada) global.PanelPackages?.reserveSessionForAppointment?.(creada);
      if (giftVoucher && d.id) { const g = global.PanelGiftVouchers.use(giftVoucher.id, creada || { id: d.id, fecha: data.date, hora: data.time }); if (!g.ok) avisosProfesional.push(g.error); }
    } catch(e) {
      errores++;
      erroresDetalle.push(e && e.message ? e.message : 'Error de conexión con el servidor.');
    }

    // Segunda persona: usa la misma fecha pero la hora calculada
    if (_duoActive && duoData) {
      const time2  = document.getElementById('nc2Time').value;
      const data2  = { ...duoData, date: fechas[i].date, time: time2 };
      document.getElementById('ncSubmitLabel').textContent = `Creando turno 2/${fechas.length}...`;
      try {
        const d2 = await createAdminBooking(data2);
        creadas++;
        _addOptimisticAppointment(data2, d2);
        await _assignProfessional(d2.id, proSel, avisosProfesional);
        await _saveOrigin(d2.id, origen, avisosProfesional);
      } catch(e) {
        errores++;
        erroresDetalle.push(e && e.message ? e.message : 'Error de conexión con el servidor.');
      }
    }
  }

  restoreSubmitButton();
  if (paqueteNuevo && creadas === 0) _removePackage(paqueteNuevo.id);
  else if (paqueteNuevo) setTimeout(() => toast(paqueteNuevo.abierto ? `📦 Paquete sin número fijo creado para ${name}` : `📦 Paquete de ${paqueteNuevo.sesiones} sesiones creado para ${name}`, 'ok'), 1200);
  if (avisosProfesional.length) setTimeout(() => toast([...new Set(avisosProfesional)].join(' · '), 'warn'), 2500);

  if (errores > 0) {
    const detalle = [...new Set(erroresDetalle.filter(Boolean))].join(' · ') || 'El servidor no explicó el motivo.';
    const sessionExpired = detalle.toLowerCase().includes('sin permiso');
    if (creadas === 0) {
      toast(sessionExpired
        ? 'No se creó la cita porque tu sesión venció. Cierra sesión, vuelve a ingresar y crea la cita una sola vez.'
        : 'No se creó la cita: ' + detalle, 'err');
    } else {
      toast(`${creadas} cita${creadas!==1?'s':''} creada${creadas!==1?'s':''} · ${errores} sin crear: ${detalle}`, 'warn');
    }
  } else {
    const personas = _duoActive ? ' (2 personas)' : '';
    toast(`✓ ${creadas} cita${creadas!==1?'s':''} creada${creadas!==1?'s':''} correctamente${personas}`, 'ok');
    logChange('Nueva cita', `${name}${_duoActive ? ' + '+duoData.name : ''} · ${serv} · ${creadas} turno${creadas!==1?'s':''}`);
    // La cita aparece de inmediato. La actualización completa se hace en
    // segundo plano para no detener el flujo por Google Calendar/Sheets.
    renderAgenda(); initDashboard();
    if (creadas > 0 && global._bookingWaitlistId) {
      const pendingId = global._bookingWaitlistId;
      global._bookingWaitlistId = '';
      global.PanelWaitlist?.removeWaitPatient?.(pendingId);
    }
    _calGCeventsWeek = '';
    _refreshPanelAfterBooking();
    if (_scheduleMode !== 'unica') { _multiDates = []; _renderMultiChips(); }
    clearNuevaCita();
  }
}

function agendarDesdePaciente(encNombre, encTel, encEmail) {
  const nombre  = decodeURIComponent(encNombre);
  const telefono= decodeURIComponent(encTel);
  const email   = decodeURIComponent(encEmail);
  closeModal('modalHistorial');
  showView('nueva');
  document.getElementById('ncName').value  = nombre;
  document.getElementById('ncPhone').value = telefono;
  document.getElementById('ncEmail').value = email;
  document.getElementById('pacSearch').value = nombre + (telefono ? ' — ' + telefono : '');
  refreshPackageLinkForPatient();
  toast('Datos de ' + nombre.split(' ')[0] + ' cargados. Completa fecha, hora y servicio.');
}

function toggleNcAddress() {
  const m = document.getElementById('ncMod').value;
  document.getElementById('ncAddrWrap').style.display = m==='Domicilio' ? 'block' : 'none';
}

function _updateDuoTime() {
  if (!_duoActive) return;
  const time1 = document.getElementById('ncTime').value;
  const serv1 = document.getElementById('ncService').value;
  const mod1  = document.getElementById('ncMod').value;
  const wrap  = document.getElementById('ncDuoTimeWrap');
  if (!time1 || !serv1) { if (wrap) wrap.style.display = 'none'; return; }

  const durMins = _getServiceDurationJS(serv1) + (mod1 === 'Domicilio' ? 30 : 0);
  const [h, m] = time1.split(':').map(Number);
  const total   = h * 60 + m + (_duoSameTime ? 0 : durMins);
  const h2 = Math.floor(total / 60) % 24;
  const m2 = total % 60;
  const t2 = `${String(h2).padStart(2,'0')}:${String(m2).padStart(2,'0')}`;

  document.getElementById('nc2Time').value = t2;
  document.getElementById('ncDuoTimeDisplay').textContent = t2;
  if (wrap) wrap.style.display = 'block';
}

function checkDomicilioWarn() {
  const serv = document.getElementById('ncService').value;
  const mod  = document.getElementById('ncMod').value;
  const warn = document.getElementById('ncDomicilioWarn');
  if (warn) warn.style.display = (mod === 'Domicilio' && soloPresencial.includes(serv)) ? 'block' : 'none';
}

function updateSesionesInfo() {
  const serv   = document.getElementById('ncService').value;
  const nombre = (document.getElementById('ncName').value||'').trim().toLowerCase();
  const el     = document.getElementById('ncSesionesInfo');
  if (!el) return;
  const n = sesionesPorPaquete[serv];
  if (n) {
    let html = `📦 Este paquete incluye ${n} sesiones.`;
    if (nombre && allData && allData.citas) {
      const hechas = allData.citas.filter(c =>
        (c.nombre||'').toLowerCase().trim() === nombre &&
        c.servicio === serv && c.estado !== 'Cancelada'
      ).length;
      if (hechas > 0) {
        const rest  = Math.max(0, n - hechas);
        const color = rest === 0 ? '#dc2626' : rest === 1 ? '#d97706' : '#059669';
        html += `<br><span style="color:${color};font-weight:700">📊 ${hechas} realizadas · ${rest} restantes de ${n}</span>`;
      }
    }
    el.innerHTML = html;
    el.style.display = 'block';
  } else {
    el.style.display = 'none';
  }
}

function calcConvenio() {
  const gym = document.getElementById('ncConvenio').value;
  if (!gym) return;

  const descValor = parseFloat(document.getElementById('ncConvDescValor').value) || 0;
  const descTipo  = document.getElementById('ncConvDescTipo').value;
  const comValor  = parseFloat(document.getElementById('ncConvComValor').value)  || 0;
  const comTipo   = document.getElementById('ncConvComTipo').value;

  if (convenios[gym]) {
    convenios[gym].descValor = descValor;
    convenios[gym].descTipo  = descTipo;
    convenios[gym].comValor  = comValor;
    convenios[gym].comTipo   = comTipo;
  }

  const serv        = document.getElementById('ncService').value;
  const precioStr   = document.getElementById('ncPrice').value;
  const precioNormal = parsePrecioNum(precioStr);
  const resumen     = document.getElementById('ncConvenioResumen');

  if (!precioNormal) { resumen.style.display = 'none'; return; }

  const descuento  = descTipo === 'pct' ? precioNormal * descValor / 100 : descValor;
  const clientePaga = precioNormal - descuento;
  const comision   = comTipo === 'pct' ? clientePaga * comValor / 100 : comValor;
  const ingresoReal = clientePaga - comision;
  const costoReal   = costosReales[serv] || 0;
  const utilidad    = ingresoReal - costoReal;
  const margen      = ingresoReal > 0 ? Math.round((utilidad / ingresoReal) * 100) : 0;

  let margenColor = '#16a34a';
  if (margen < 35) margenColor = '#dc2626';
  else if (margen < 45) margenColor = '#d97706';

  let alertaHtml = '';
  if (utilidad < 0) {
    alertaHtml = '<div style="margin-top:8px;color:#dc2626;font-weight:600;font-size:.80rem">⚠️ PÉRDIDA: esta cita te genera pérdida.</div>';
  } else if (margen < 35) {
    alertaHtml = '<div style="margin-top:8px;color:#dc2626;font-size:.80rem">⚠️ Margen bajo. Revisa el descuento o la comisión antes de confirmar.</div>';
  }

  const row = (label, val, bold, color) =>
    `<div style="display:flex;justify-content:space-between;padding:3px 0;${bold?'font-weight:600;':''}${color?'color:'+color+';':''}">
      <span style="color:var(--muted)">${label}</span><span>${val}</span></div>`;

  resumen.innerHTML =
    row('Precio normal:', fmtPeso(precioNormal)) +
    row('Descuento al cliente:', descuento > 0 ? '−' + fmtPeso(descuento) : 'Sin descuento al cliente') +
    row('Cliente paga:', fmtPeso(clientePaga), true) +
    '<div style="border-top:1px solid var(--border);margin:6px 0"></div>' +
    row('Comisión ' + gym + ':', comision > 0 ? fmtPeso(comision) : 'Sin comisión a este gimnasio') +
    (costoReal ? row('Costo real del servicio:', fmtPeso(costoReal)) : '') +
    row('Tu ingreso real:', fmtPeso(ingresoReal), true) +
    (costoReal ? row('Tu utilidad:', fmtPeso(utilidad), false, utilidad < 0 ? '#dc2626' : '') : '') +
    (costoReal ? row('Tu margen:', margen + '%', true, margenColor) : '') +
    alertaHtml;
  resumen.style.display = 'block';
}

function autoFillPrice() {
  const mod   = document.getElementById('ncMod').value;
  const servs = _selectedServices.length > 0 ? _selectedServices : [document.getElementById('ncService').value];
  if (!servs[0]) return;

  if (_isCourtesyBooking()) {
    document.getElementById('ncPrice').value = '$0';
    checkDomicilioWarn();
    updateSesionesInfo();
    return;
  }

  // Los paquetes se registran con el valor acordado por sesión. No deben
  // heredar el precio total del catálogo cuando se agregan al formulario.
  if (servs.length === 1 && /^paquete\b/i.test(String(servs[0]).trim())) {
    document.getElementById('ncPrice').value = '$50.000';
  } else if (_selectedServices.length > 1) {
    // Sumar precios de todos los servicios
    const total = servs.reduce((sum, s) => sum + _getPrecioServicio(s, mod), 0);
    if (total > 0) {
      document.getElementById('ncPrice').value = '$' + total.toLocaleString('es-CO');
    }
  } else {
    const serv  = servs[0];
    const total = _getPrecioServicio(serv, mod);
    if (total > 0) document.getElementById('ncPrice').value = '$' + total.toLocaleString('es-CO');
  }

  checkDomicilioWarn();
  updateSesionesInfo();
  calcConvenio();
  if (document.getElementById('ncAbonoCheck').checked) calcAbono();
}

async function submitAdminBooking() {
  if (_submittingBooking) return;
  const name  = document.getElementById('ncName').value.trim();
  const phone = document.getElementById('ncPhone').value.trim();
  const serv  = document.getElementById('ncService').value;
  const mod   = document.getElementById('ncMod').value;
  const date  = document.getElementById('ncDate').value;
  const time  = document.getElementById('ncTime').value;
  if (!name||!serv||!date||!time) { toast('Completa los campos obligatorios (*)','err'); return; }
  if (!validateNoMidnight(time, 'agendar')) { updateTimeHelp('ncTime','ncTimeHelp'); return; }
  const isCourtesy = _isCourtesyBooking();
  const packagePrice = global.PanelPackages?.getSpecialSessionPrice?.({nombre:name, telefono:phone}) || 0;
  const appointmentPrice = isCourtesy ? '$0' : (packagePrice ? ('$' + packagePrice.toLocaleString('es-CO')) : (getPrecioFinal() || 'A convenir'));

  _submittingBooking = true;
  const btn = document.getElementById('ncSubmitBtn');
  btn.textContent = 'Creando...'; btn.disabled = true;

  // Calcular campos de convenio para guardar
  const gymSel = document.getElementById('ncConvenio').value;
  let gimnasioData = {};
  if (gymSel) {
    const descValor = parseFloat(document.getElementById('ncConvDescValor').value) || 0;
    const descTipo  = document.getElementById('ncConvDescTipo').value;
    const comValor  = parseFloat(document.getElementById('ncConvComValor').value)  || 0;
    const comTipo   = document.getElementById('ncConvComTipo').value;
    const precioNormal = parsePrecioNum(document.getElementById('ncPrice').value);
    const descuento  = descTipo === 'pct' ? precioNormal * descValor / 100 : descValor;
    const clientePaga = precioNormal - descuento;
    const comision   = comTipo === 'pct' ? clientePaga * comValor / 100 : comValor;
    const ingresoReal = clientePaga - comision;
    const costoReal   = costosReales[serv] || 0;
    const utilidad    = ingresoReal - costoReal;
    const margen      = ingresoReal > 0 ? Math.round((utilidad / ingresoReal) * 100) : 0;
    gimnasioData = {
      gimnasio:         gymSel,
      descuentoCliente: fmtPeso(descuento),
      comisionGym:      fmtPeso(comision),
      ingresoReal:      fmtPeso(ingresoReal),
      margenPct:        margen + '%',
    };
  }

  const data = {
    name, phone,
    email: document.getElementById('ncEmail').value.trim(),
    service: serv, modality: mod, date, time,
    priceP: appointmentPrice,
    priceD: appointmentPrice,
    address: document.getElementById('ncAddress').value.trim(),
    notes:   document.getElementById('ncNotes').value.trim(),
    notaAdmin: _buildAdminNote(),
    canal: document.getElementById('nuevaCitaCanal').value || 'Directo',
    ...gimnasioData
  };

  const isRecurring   = document.getElementById('ncRecurring').checked;
  const totalSessions = isRecurring ? (parseInt(document.getElementById('ncSessions').value) || 1) : 1;
  const scheduledSlots = [{date, time}];

  try {
    const d = await createAdminBooking(data);

    // Crear sesiones adicionales si es recurrente
    if (isRecurring && totalSessions > 1) {
      btn.textContent = 'Creando sesiones...';
      const baseDate = new Date(date + 'T12:00:00');
      let created = 1;
      let errors  = 0;
      for (let s = 1; s < totalSessions; s++) {
        baseDate.setDate(baseDate.getDate() + 7);
        const nextData = { ...data, date: toDateStr(baseDate) };
        scheduledSlots.push({date: nextData.date, time});
        try {
          await createAdminBooking(nextData);
          created++;
        } catch(ex) { errors++; }
      }
      if (errors > 0) toast(`${created} de ${totalSessions} sesiones creadas (${errors} fallaron)`, 'warn');
      else toast(`${created} de ${totalSessions} sesiones recurrentes creadas`);
      logChange('Nueva cita', `${name} · ${serv} · ${totalSessions} sesiones recurrentes desde ${date} ${time}`);
    } else {
      toast('Cita creada y agregada a Google Calendar');
      logChange('Nueva cita', `${name} · ${serv} · ${date} ${time}`);
    }

    clearNuevaCita();
    await reload();
    // El paquete conserva el consecutivo desde el momento de agendar. Esto no
    // descuenta la sesión todavía: solo evita que varias citas pendientes se
    // muestren con el mismo “5 de 11”.
    const reservas = scheduledSlots.map(slot => (allData.citas || []).find(c =>
      String(c.nombre || '').trim().toLocaleLowerCase('es-CO') === name.toLocaleLowerCase('es-CO') &&
      c.servicio === serv && normDate(c.fecha) === slot.date && String(c.hora || '').slice(0, 5) === String(slot.time || '').slice(0, 5)
    )).filter(Boolean);
    let sesionesReservadas = 0;
    reservas.forEach(cita => {
      const reserva = global.PanelPackages?.reserveSessionForAppointment?.(cita);
      if (reserva?.ok && !reserva.already) sesionesReservadas++;
    });
    if (sesionesReservadas && document.getElementById('pkLista')) global.PanelPackages?.renderPaquetes?.();
    initDashboard();
    // Ir a la agenda filtrada por el paciente para que la cita recién creada sea visible
    document.getElementById('fSearch').value = name;
    document.getElementById('fDesde').value  = '';
    document.getElementById('fHasta').value  = '';
    document.getElementById('fStatus').selectedIndex  = 0;
    document.getElementById('fMod').selectedIndex     = 0;
    document.getElementById('fService').selectedIndex = 0;
    sessionStorage.removeItem('agendaFilters');
    showView('agenda');
  } catch(e) {
    toast(e?.sessionExpired
      ? 'No se creó la cita porque tu sesión venció. Vuelve a ingresar y tus datos seguirán en el formulario.'
      : 'No se creó la cita: ' + (e?.message || 'Error de conexión.'), 'err');
  }
  finally {
    _submittingBooking = false;
    btn.textContent = 'Crear cita'; btn.disabled = false;
  }
}

function fillPatient(p) {
  document.getElementById('ncName').value    = p.nombre  || '';
  document.getElementById('ncPhone').value   = p.telefono|| '';
  document.getElementById('ncEmail').value   = p.email   || '';
  if (p.ultimaDir) document.getElementById('ncAddress').value = p.ultimaDir;
  document.getElementById('pacSearch').value = p.nombre + ' — ' + (p.telefono||'');
  document.getElementById('pacDropdown').style.display = 'none';
  refreshPackageLinkForPatient();
  const packagePrice = global.PanelPackages?.getSpecialSessionPrice?.({nombre:p.nombre, telefono:p.telefono}) || 0;
  if (packagePrice) {
    document.getElementById('ncPrice').value = '$' + packagePrice.toLocaleString('es-CO');
    toast(`Paquete pago por sesión: se aplicó ${fmtPeso(packagePrice)} a esta cita`);
  }
  else toast('Datos de ' + p.nombre + ' cargados');
  updateSesionesInfo();
}

function clearNuevaCita() {
  ['ncName','ncPhone','ncEmail','ncPrice','ncAddress','ncNotes','ncParaQuien','pacSearch'].forEach(id => {
    const el = document.getElementById(id); if(el) el.value='';
  });
  document.getElementById('ncPrice').value = '$50.000';
  const courtesy = document.getElementById('ncCourtesy');
  if (courtesy) courtesy.checked = false;
  const courtesyPrice = document.getElementById('ncPrice');
  if (courtesyPrice) {
    courtesyPrice.readOnly = false;
    courtesyPrice.style.opacity = '';
    delete courtesyPrice.dataset.priceBeforeCourtesy;
  }
  const courtesyHelp = document.getElementById('ncCourtesyHelp');
  if (courtesyHelp) courtesyHelp.textContent = 'Se agenda normalmente, pero no cuenta como cita ni genera cobro.';
  document.getElementById('ncService').value='';
  document.getElementById('ncServiceMain').selectedIndex=0;
  _selectedServices = [];
  _renderServiceChips();
  _clearDuo();
  setDuoSameTime(false);
  document.getElementById('ncAbonoCheck').checked = false;
  document.getElementById('ncAbonoMonto').value   = '';
  document.getElementById('ncAbonoFecha').value   = '';
  document.getElementById('ncAbonoSesiones').value = '';
  document.getElementById('abonoPanel').style.display   = 'none';
  document.getElementById('abonoResumen').style.display = 'none';
  const planSel = document.getElementById('ncServicePlan');
  planSel.selectedIndex=0; planSel.style.display='none';
  const packageWrap = document.getElementById('ncPackageWrap');
  const packageLink = document.getElementById('ncPackageLink');
  const packageChoices = document.getElementById('ncPackageChoices');
  if (packageWrap) packageWrap.style.display = 'none';
  if (packageLink) packageLink.value = '';
  if (packageChoices) packageChoices.innerHTML = '';
  document.getElementById('ncMod').value='Presencial';
  const atendidoPor = document.getElementById('ncAtendidoPor');
  if (atendidoPor) atendidoPor.value = global.PanelProfessionals?.defaultId?.() || '';
  global.PanelPatientOrigin?.reset?.('nc');
  global.PanelReferralPayments?.resetNew?.();
  global.PanelGiftVouchers?.resetBooking?.();
  const newPk = document.getElementById('ncNewPackage');
  if (newPk) { newPk.checked = false; ['ncNpValor','ncNpAbono'].forEach(id => { const el = document.getElementById(id); if (el) { el.value = ''; delete el.dataset.touched; } }); const s = document.getElementById('ncNpSesiones'); if (s) s.value = '5'; const ab = document.getElementById('ncNpAbierto'); if (ab) ab.checked = false; toggleNewPackage(); }
  _cobrarDesplazamiento = true;
  const _dWrap = document.getElementById('ncDesplazamientoWrap');
  if (_dWrap) _dWrap.style.display = 'none';
  document.getElementById('ncDate').value='';
  document.getElementById('ncTime').value='';
  document.getElementById('ncAddrWrap').style.display='none';
  const dd = document.getElementById('pacDropdown');
  if (dd) dd.style.display='none';
  quitarDescuento();
  document.getElementById('descuentoPanel').style.display = 'none';
  // Reset modo de agendamiento
  _multiDates = [];
  _renderMultiChips();
  switchScheduleMode('unica');
  const recPrev = document.getElementById('recPreview');
  if (recPrev) recPrev.innerHTML = '';
  const rFecha = document.getElementById('recFechaInicio');
  const rHora  = document.getElementById('recHora');
  const rCant  = document.getElementById('recCantidad');
  if (rFecha) rFecha.value = '';
  if (rHora)  rHora.value  = '';
  if (rCant)  rCant.value  = '4';
  updateTimeHelp('ncTime','ncTimeHelp');
  updateTimeHelp('multiTime','multiTimeHelp');
  updateTimeHelp('recHora','recTimeHelp');
}

function checkTimeConflict() {
  const date = document.getElementById('ncDate').value;
  const time = document.getElementById('ncTime').value;
  const warn = document.getElementById('ncConflictWarn');
  if (!date || !time) { warn.style.display = 'none'; return; }
  if (isMidnightTime(time)) {
    warn.style.background = 'rgba(239,68,68,.1)';
    warn.style.borderColor = 'rgba(239,68,68,.4)';
    warn.style.color = '#991b1b';
    warn.innerHTML = '⚠️ Esa hora está en la franja 00:00–00:59 (medianoche). Si la cita es a las 12 del mediodía, selecciona 12:00.';
    warn.style.display = 'block';
    return;
  }
  const serv = document.getElementById('ncService')?.value || '';
  const mod = document.getElementById('ncMod')?.value || '';
  const start = adminTimeToMinutes(time);
  const duration = _getServiceDurationJS(serv) + (mod === 'Domicilio' ? 30 : 0);
  const fitsSchedule = adminScheduleRanges(date).some(([from, to]) => {
    return start >= adminTimeToMinutes(from) && start + duration <= adminTimeToMinutes(to);
  });
  if (!fitsSchedule) {
    warn.style.background = 'rgba(245,158,11,.12)';
    warn.style.borderColor = 'rgba(245,158,11,.45)';
    warn.style.color = '#92400e';
    warn.innerHTML = '⚠️ Horario fuera de la jornada habitual. Puedes guardarlo como cita manual especial; quedará visible en agenda y reportes.';
    warn.style.display = 'block';
    return;
  }

  const conflicts = allData.citas.filter(c =>
    c.estado !== 'Cancelada' && !esRegistroServ(c.servicio) &&
    normDate(c.fecha) === date && c.hora === time
  );

  if (conflicts.length) {
    const lista = conflicts.map(c => `<strong>${esc(c.nombre)}</strong> (${esc(c.servicio)})`).join(', ');
    warn.style.background = 'rgba(27,191,176,.12)';
    warn.style.borderColor = 'rgba(27,191,176,.45)';
    warn.style.color = '#0d7a70';
    warn.innerHTML = `ℹ️ A las ${time} ya está agendada: ${lista}. Puedes guardar esta cita a la misma hora.`;
    warn.style.display = 'block';
  } else {
    warn.style.display = 'none';
  }
}

function openNuevaCitaFromCal(dateStr, hour) {
  showView('nueva');
  document.getElementById('ncDate').value = dateStr;
  document.getElementById('ncTime').value = pad(hour) + ':00';
  checkTimeConflict();
  // Scroll al inicio del formulario
  const form = document.querySelector('.nc-form');
  if (form) setTimeout(() => form.scrollIntoView({behavior:'smooth', block:'start'}), 80);
}

function agendarDesdePacienteRec(encNombre, encTel, encEmail) {
  const nombre   = decodeURIComponent(encNombre);
  const telefono = decodeURIComponent(encTel);
  const email    = decodeURIComponent(encEmail);
  showView('nueva');
  document.getElementById('ncName').value  = nombre;
  document.getElementById('ncPhone').value = telefono;
  document.getElementById('ncEmail').value = email;
  document.getElementById('pacSearch').value = nombre + (telefono ? ' — ' + telefono : '');
  toast('Datos de ' + nombre.split(' ')[0] + ' cargados. Completa fecha, hora y servicio.');
}

function agendarDesdeSeg(encNombre, encTel, encEmail) {
  showView('nueva');
  document.getElementById('ncName').value  = decodeURIComponent(encNombre);
  document.getElementById('ncPhone').value = decodeURIComponent(encTel);
  document.getElementById('ncEmail').value = decodeURIComponent(encEmail);
  document.getElementById('pacSearch').value = decodeURIComponent(encNombre);
  toast('Datos cargados. Completa fecha, hora y servicio.');
}

  global.PanelAppointmentCreate = Object.freeze({
    toggleNewPackage,
    createPackageRecord: _createPackageFromBooking,
    updateNewPackage,
    bookWaitPatient,
    agendarHoy,
    calcAbono,
    toggleCourtesyBooking,
    validateNoMidnight,
    createAdminBooking,
    submitAdminBookingMulti,
    agendarDesdePaciente,
    toggleNcAddress,
    _updateDuoTime,
    setDuoSameTime,
    checkDomicilioWarn,
    updateSesionesInfo,
    calcConvenio,
    autoFillPrice,
    submitAdminBooking,
    fillPatient,
    refreshPackageLinkForPatient,
    applySelectedPackage,
    aplicarPrecioPaquete,
    selectPackageForAppointment,
    clearNuevaCita,
    checkTimeConflict,
    openNuevaCitaFromCal,
    agendarDesdePacienteRec,
    agendarDesdeSeg
  });
})(window);
