/* Cuidándote Fisioterapia — edición y estados de citas. */
(function (global) {
  'use strict';

const EDIT_RETRY_DELAY_MS = 900;

async function saveEditWithRetry(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {cache: 'no-store'});
      const body = await response.text();
      if (!response.ok) {
        const error = new Error(`El servidor respondió ${response.status}.`);
        error.retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        throw error;
      }
      let payload;
      try { payload = JSON.parse(body); }
      catch (_) {
        const error = new Error('El servidor devolvió una respuesta inválida.');
        error.retryable = true;
        throw error;
      }
      if (payload && payload.ok) return payload;

      // Errores de validación, permisos o disponibilidad no se repiten: el
      // usuario debe ver el motivo real en vez de esperar innecesariamente.
      const error = new Error((payload && payload.error) || 'El servidor no confirmó el guardado.');
      error.retryable = false;
      throw error;
    } catch (error) {
      lastError = error;
      const retryable = error && error.retryable !== false;
      if (attempt === 0 && retryable) {
        await new Promise(resolve => setTimeout(resolve, EDIT_RETRY_DELAY_MS));
        continue;
      }
    }
  }
  throw lastError || new Error('No se pudo confirmar el guardado.');
}

function toggleReagendar(id) {
  const panel = document.getElementById('reagendarPanel_' + id);
  if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

function _refreshAfterAppointmentChange() {
  initDashboard(); renderAgenda(); renderCalendar(); renderIngresosDetalle(); renderCitasResumen();
  // La sincronización completa sirve para validar los datos contra Sheets y
  // Calendar, pero no debe congelar la respuesta visual del usuario.
  Promise.resolve(reload()).then(() => {
    initDashboard(); renderAgenda(); renderCalendar(); renderIngresosDetalle(); renderCitasResumen();
  }).catch(() => console.warn('No se pudo sincronizar en segundo plano la cita actualizada'));
}

async function moveAppointmentFromCalendar(id, fecha, hora) {
  const cita = allData.citas.find(item => item.id === id);
  if (!cita) { toast('No encontramos esa cita. Actualiza el calendario.', 'err'); return false; }
  if (!fecha || !hora || !validateNoMidnight(hora, 'mover la cita')) return false;
  const previous = { fecha:cita.fecha, hora:cita.hora };
  const data = encodeURIComponent(JSON.stringify({
    id, servicio:cita.servicio, modalidad:cita.modalidad, fecha, hora,
    precio:cita.precio, notas:cita.notas || ''
  }));
  try {
    await saveEditWithRetry(`${APPS_SCRIPT_URL}?action=editBooking&token=${encodeURIComponent(TOKEN)}&data=${data}`);
    Object.assign(cita, { fecha, hora });
    logChange('Cita movida desde calendario', `${cita.nombre} · ${previous.fecha} ${previous.hora} → ${fecha} ${hora}`);
    _refreshAfterAppointmentChange();
    toast(`Cita movida a ${fmtDate(fecha)} · ${hora}`, 'ok');
    return true;
  } catch (error) {
    toast('No se pudo mover la cita: ' + (error.message || 'intenta de nuevo.'), 'err');
    return false;
  }
}

async function confirmarReagendar(id) {
  const fecha = document.getElementById('rDate_' + id).value;
  const hora  = document.getElementById('rTime_' + id).value;
  if (!fecha || !hora) { toast('Selecciona fecha y hora', 'err'); return; }
  if (!validateNoMidnight(hora, 'reagendar')) return;
  const cita = allData.citas.find(c => c.id === id);
  if (!cita) return;
  const ok = await moveAppointmentFromCalendar(id, fecha, hora);
  if (ok) closeModal('modalDetalle');
}

async function guardarNotaAdmin(id) {
  const paraQuien = (document.getElementById('notaParaQuienInput').value||'').trim();
  const acuerdo = (document.getElementById('notaAcuerdoInput').value||'').trim();
  const otrasNotas = document.getElementById('notaAdminInput').value.trim();
  const partes = [];
  if (paraQuien) partes.push('[PARA: ' + paraQuien + ']');
  if (acuerdo) partes.push('[ACUERDO: ' + acuerdo + ']');
  if (otrasNotas) partes.push(otrasNotas);
  const nota = partes.join(' ');
  try {
    const data = encodeURIComponent(JSON.stringify({id, notaAdmin: nota}));
    const r = await fetch(`${APPS_SCRIPT_URL}?action=editBooking&token=${encodeURIComponent(TOKEN)}&data=${data}`);
    const d = await r.json();
    if (d.ok) {
      const cita = allData.citas.find(c => c.id === id);
      if (cita) cita.notaAdmin = nota;
      toast('Nota guardada');
    } else toast('Error al guardar nota', 'err');
  } catch(e) { toast('Error de conexión', 'err'); }
}

async function changeStatus(id, status) {
  const current = allData.citas.find(c => c.id === id);
  const financial = current && global.PanelPackages?.getAppointmentFinancialSummary?.(current);
  if (status === 'Atendida' && financial?.kind === 'package-session-due') {
    toast('Primero registra el pago de esta sesión del paquete; después podrás marcarla como atendida.', 'warn');
    return;
  }
  try {
    const r = await fetch(`${APPS_SCRIPT_URL}?action=updateStatus&token=${encodeURIComponent(TOKEN)}&id=${id}&status=${status}`);
    const d = await r.json();
    if (d.ok) {
      const cita = allData.citas.find(c => c.id === id);
      const estabaAtendida = cita?.estado === 'Atendida';
      if (cita) cita.estado = status;
      if (cita) logChange('Estado cambiado', `${cita.nombre} · ${cita.servicio} ${cita.fecha} → ${status}`);
      let paqueteMsg = '';
      if (cita && status === 'Atendida' && !estabaAtendida && global.PanelPackages?.consumeSessionForAppointment) {
        const consumo = global.PanelPackages.consumeSessionForAppointment(cita);
        if (consumo.ok && !consumo.already) paqueteMsg = ` · Paquete: sesión ${consumo.sesion} de ${consumo.paquete.sesiones}`;
      } else if (cita && estabaAtendida && status !== 'Atendida' && global.PanelPackages?.releaseSessionForAppointment) {
        const reverso = global.PanelPackages.releaseSessionForAppointment(cita);
        if (reverso.ok) paqueteMsg = ' · Sesión devuelta al paquete';
      }
      if (cita && status === 'Cancelada' && global.PanelPackages?.releaseReservedSessionForAppointment) {
        global.PanelPackages.releaseReservedSessionForAppointment(cita);
      }
      toast('Estado actualizado: ' + status + paqueteMsg);
      if (status === 'No asistió' && cita) {
        const t = String(cita.telefono||'').replace(/\D/g,'');
        const phone = t.length <= 10 ? '57'+t : t;
        if (t.length >= 7 && confirm('¿Enviarle mensaje de reagendamiento a ' + cita.nombre + '?')) {
          const msg = 'Hola ' + waNombre(cita.nombre) + '! \uD83D\uDE4F Vi que no pudiste venir hoy. Espero que todo este bien. Cuando quieras reagendamos, dime que dias te quedan mejor y coordinamos. \uD83D\uDE0A — Cuidándote Fisioterapia';
          window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(msg), '_blank');
        }
      }
      initDashboard();
      renderAgenda();
      updateBadge();
    } else toast('Error al actualizar', 'err');
  } catch(e) { toast('Error de conexión', 'err'); }
}

// Marca una cita para gestión de cobro sin registrar dinero ni modificar los
// pagos reales. Así la cita entra a la lista de Pagos pendientes y puede ser
// revisada por la auxiliar.
async function marcarPagoPendiente(id) {
  const cita = allData.citas.find(c => String(c.id) === String(id));
  if (!cita) { toast('No encontré la cita. Actualiza e inténtalo de nuevo.', 'err'); return; }
  if (cita.estado === 'Pendiente de pago') { toast('Esta cita ya está marcada como pago pendiente.'); return; }
  const confirmar = confirm(
    `¿Marcar como pago pendiente la cita de ${cita.nombre}?\n\n` +
    'La cita quedará en la lista de cobros pendientes para revisarla después. ' +
    'No se registrará ningún pago ni se borrará información existente.'
  );
  if (!confirmar) return;
  try {
    const r = await saveEditWithRetry(`${APPS_SCRIPT_URL}?action=updateStatus&token=${encodeURIComponent(TOKEN)}&id=${encodeURIComponent(id)}&status=${encodeURIComponent('Pendiente de pago')}`);
    if (!r?.ok) throw new Error(r?.error || 'El servidor no confirmó el cambio.');
    cita.estado = 'Pendiente de pago';
    logChange('Pago pendiente marcado', `${cita.nombre} · ${cita.servicio} · ${cita.fecha} ${cita.hora}`);
    toast('✓ Pago pendiente marcado. Ya aparece en la gestión de pagos.', 'ok');
    verDetalle(id);
    _refreshAfterAppointmentChange();
  } catch (error) {
    toast('No se pudo marcar el pago pendiente: ' + (error.message || 'intenta de nuevo.'), 'err');
  }
}

async function copiarRecordatorioCita(id, timing) {
  const cita = allData.citas.find(c => String(c.id) === String(id));
  if (!cita) { toast('No encontré la cita. Actualiza e inténtalo de nuevo.', 'err'); return; }
  const texto = global.PanelWhatsAppTools?.waReminderText?.(
    cita.nombre, cita.fecha, cita.hora, cita.servicio, timing
  );
  if (!texto) { toast('No se pudo preparar el recordatorio.', 'err'); return; }
  try {
    await navigator.clipboard.writeText(texto);
  } catch (_) {
    const area = document.createElement('textarea');
    area.value = texto;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  if (typeof markWaSent === 'function') markWaSent(String(cita.id), 'reminder-' + timing);
  toast(`Recordatorio de ${timing === 'today' ? 'hoy' : 'mañana'} copiado. Pégalo en WhatsApp.`, 'ok');
}

function verDetalle(id) {
  const c = allData.citas.find(x => x.id === id);
  if (!c) return;
  const esCancelada = c.estado === 'Cancelada';
  const packageTools = global.PanelPackages;
  const financialSummary = packageTools?.getAppointmentFinancialSummary?.(c);
  const financialHtml = packageTools?.getAppointmentFinancialSummaryHtml?.(c) || '';
  const paymentUrl = packageTools?.appointmentPaymentWhatsAppUrl?.(c) || null;
  const paymentIsPending = ['appointment-balance','appointment-partial','package-balance','package-session-due'].includes(financialSummary?.kind);
  // La administración puede volver a enviar una cita a cobro aunque antes se
  // hubiera marcado como pagada. Esto no borra comprobantes ni pagos: solo
  // crea la tarea de revisión/cobro pendiente.
  const canMarkPaymentPending = !esCancelada && c.estado !== 'Pendiente de pago';
  const canConfirmAttendance = financialSummary?.kind !== 'started';
  const reminderTomorrowUrl = !esCancelada ? global.PanelWhatsAppTools?.waLinkReminder?.(c.telefono, c.nombre, c.fecha, c.hora, c.servicio, 'tomorrow') : null;
  const reminderTodayUrl = !esCancelada ? global.PanelWhatsAppTools?.waLinkReminder?.(c.telefono, c.nombre, c.fecha, c.hora, c.servicio, 'today') : null;
  const reminderButton = (url, timing, icon, label, title) => url
    ? `<a href="${url}" target="_blank" class="btn btn-ghost btn-sm" title="${title}" onclick="markWaSent('${esc(c.id)}','reminder-${timing}');this.style.opacity='.55'">${icon} ${label}</a>`
    : `<button type="button" class="btn btn-ghost btn-sm" title="No hay teléfono: copia el mensaje para enviarlo manualmente" onclick="window.PanelAppointmentEdit.copiarRecordatorioCita('${esc(c.id)}','${timing}')">${icon} ${label}</button>`;
  // La asignación desde el calendario se habilita únicamente después de que
  // pagos haya verificado la cita. Conservamos el mismo modal y validaciones
  // de Colaboradores para no duplicar la lógica de asignación.
  const puedeAsignarEquipo = ['Pago verificado','Autorizada para atender','Sesión iniciada','Sesión atendida','Cerrada'].includes(String(c.estado || ''));
  document.getElementById('modalDetalleContent').innerHTML = `
    <div style="display:grid;gap:12px">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        ${row('Paciente', esc(c.nombre))} ${row('Teléfono', esc(c.telefono||'—'))}
        ${row('Email', esc(c.email||'—'))} ${row('Servicio', esc(c.servicio))}
        ${row('Fecha', esc(fmtDate(c.fecha) + ' · ' + c.hora))} ${row('Modalidad', esc(c.modalidad))}
        ${row('Valor', esc(c.precio))} ${row('Estado', chipState(c.estado))}
        ${row('Profesional', c.profesional ? esc(c.profesional) : (global.PanelAppointmentProvider?.get?.(c) ? esc(global.PanelAppointmentProvider.get(c)) : '<span style="color:#d97706">Sin asignar</span>'))}
        ${row('Origen', global.PanelPatientOrigin?.detailHtml ? global.PanelPatientOrigin.detailHtml(c) : esc(c.origen || '—'))}
        ${c.direccion ? row('Dirección', esc(c.direccion)) : ''}
        ${c.notas ? row('Notas del paciente', esc(c.notas), true) : ''}
        ${row('ID cita', esc(c.id))}
      </div>
      ${financialHtml}
      ${global.PanelReferralPayments?.detailHtml && !esCancelada ? global.PanelReferralPayments.detailHtml(c) : ''}
      ${global.PanelPackageRecommendations?.detailHtml ? global.PanelPackageRecommendations.detailHtml(c) : ''}
      ${global.PanelAdditionalServices?.detailHtml ? global.PanelAdditionalServices.detailHtml(c) : ''}
      ${patientInsightHtml(c)}
      <!-- Notas internas editables -->
      <div style="margin-top:10px;padding:10px 12px;background:rgba(251,191,36,.07);border:1px solid rgba(251,191,36,.25);border-radius:8px">
        <div style="font-size:.75rem;color:#92400e;font-family:var(--font-m);margin-bottom:8px">📝 Nota interna (solo tú la ves)</div>
        <div style="margin-bottom:8px">
          <div style="font-size:.72rem;color:#a16207;margin-bottom:4px">👤 ¿La sesión es para otra persona? (afecta el mensaje de seguimiento)</div>
          <input type="text" id="notaParaQuienInput" value="${(()=>{ const m=(c.notaAdmin||'').match(/\[PARA:\s*([^\]]+)\]/i); if(m) return m[1].trim(); const prev=allData.citas.filter(x=>x.nombre===c.nombre&&x.id!==c.id&&x.notaAdmin).sort((a,b)=>(normDate(b.fecha)+b.hora).localeCompare(normDate(a.fecha)+a.hora)); for(const p of prev){const mp=p.notaAdmin.match(/\[PARA:\s*([^\]]+)\]/i);if(mp)return mp[1].trim();} return ''; })()}" placeholder="Ej: tu esposo, tu mamá, tu hijo... (dejar en blanco si es para quien llama)" style="width:100%;background:rgba(255,255,255,.15);border:none;border-bottom:1px solid rgba(251,191,36,.4);border-radius:0;padding:4px 0;outline:none;font-family:var(--font-b);font-size:.85rem;color:var(--text)">
        </div>
        <div style="margin-bottom:8px">
          <div style="font-size:.72rem;color:#a16207;margin-bottom:4px">💳 Acuerdo de sesiones, plan y pago</div>
          <textarea id="notaAcuerdoInput" rows="2" style="width:100%;background:rgba(255,255,255,.15);border:none;border-bottom:1px solid rgba(251,191,36,.4);border-radius:0;padding:4px 0;outline:none;font-family:var(--font-b);font-size:.85rem;color:var(--text);resize:vertical" placeholder="Ej: Le dejé las sesiones en $___; adquirió el plan ___ y pagará ___ hoy y ___ el ___.">${(()=>{ const m=(c.notaAdmin||'').match(/\[ACUERDO:\s*([^\]]+)\]/i); return m ? esc(m[1].trim()) : ''; })()}</textarea>
          <div style="font-size:.7rem;color:#a16207;margin-top:4px">Registra el valor acordado, el plan y la forma o fechas de pago.</div>
        </div>
        <div style="font-size:.72rem;color:#a16207;margin-bottom:4px">📋 Otras notas</div>
        <textarea id="notaAdminInput" rows="2" style="width:100%;background:transparent;border:none;outline:none;font-family:var(--font-b);font-size:.85rem;color:var(--text);resize:none" placeholder="Ej: Debe pagar saldo, viene en transporte...">${esc((c.notaAdmin||'').replace(/\[PARA:[^\]]*\]\s*/i,'').replace(/\[ACUERDO:[^\]]*\]\s*/i,'').trim())}</textarea>
        <button class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="guardarNotaAdmin('${c.id}')">Guardar nota</button>
      </div>
      <!-- Mini-historial -->
      ${(()=>{
        const prev = allData.citas.filter(x => x.nombre===c.nombre && x.id!==c.id).sort((a,b)=>(normDate(b.fecha)+b.hora).localeCompare(normDate(a.fecha)+a.hora)).slice(0,3);
        if (!prev.length) return '';
        return `<div style="margin-top:10px;border-top:1px solid var(--border);padding-top:10px">
          <div style="font-size:.75rem;color:var(--muted);font-family:var(--font-m);margin-bottom:8px">CITAS ANTERIORES DE ${esc(c.nombre.split(' ')[0].toUpperCase())}</div>
          ${prev.map(p=>`<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid rgba(27,191,176,.07);font-size:.82rem">
            <span style="font-family:var(--font-m);color:var(--primary);font-size:.75rem">${esc(fmtDate(p.fecha))} ${esc(p.hora)}</span>
            <span style="flex:1;margin:0 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.servicio)}</span>
            ${chipState(p.estado)}
          </div>`).join('')}
        </div>`;
      })()}
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
        ${canConfirmAttendance ? waBtn(c.telefono,c.nombre,c.fecha,c.hora,c.servicio,'WhatsApp confirmación',c.precio,c.modalidad) : '<span class="btn btn-ghost btn-sm" style="pointer-events:none;opacity:.65">No requiere confirmación</span>'}
        ${!esCancelada ? reminderButton(reminderTomorrowUrl, 'tomorrow', '📅', 'Recordatorio mañana', 'Enviar el recordatorio del día anterior') : ''}
        ${!esCancelada ? reminderButton(reminderTodayUrl, 'today', '⏰', 'Recordatorio hoy', 'Enviar el recordatorio del mismo día') : ''}
        ${paymentUrl ? `<a href="${paymentUrl}" target="_blank" class="btn btn-ghost btn-sm">💳 ${financialSummary?.kind === 'package-balance' ? 'Cobrar saldo del paquete' : financialSummary?.kind === 'appointment-partial' ? 'Cobrar saldo de cita' : 'Solicitar pago de cita'}</a>` : paymentIsPending ? '<span class="btn btn-ghost btn-sm" style="pointer-events:none;opacity:.65">📵 Sin teléfono para cobrar</span>' : '<span class="btn btn-ghost btn-sm" style="pointer-events:none;opacity:.65">💳 Sin cobro pendiente</span>'}
        ${canMarkPaymentPending ? `<button type="button" class="btn btn-ghost btn-sm" onclick="window.PanelAppointmentEdit.marcarPagoPendiente('${esc(c.id)}')">⏳ Marcar pago pendiente</button>` : c.estado === 'Pendiente de pago' ? '<span class="btn btn-ghost btn-sm" style="pointer-events:none;opacity:.7">⏳ Pago pendiente</span>' : ''}
        <button class="btn btn-ghost btn-sm" onclick="(function(){ const p=(document.getElementById('notaParaQuienInput').value||'').trim(); const nota=p?'[PARA: '+p+']':''; seguimientoWA('${esc(c.telefono||'')}','${esc(c.nombre)}','${esc(c.servicio)}',nota); })()">💬 Seguimiento</button>
        ${puedeAsignarEquipo ? `<button class="btn btn-teal btn-sm" onclick="closeModal('modalDetalle');abrirAsignarPro('${esc(c.id)}')">👥 Asignar colaborador</button>` : ''}
        ${waBtnPasaporte(c.telefono,c.nombre)}
        ${c.email ? `<a href="mailto:${c.email}" class="btn btn-ghost btn-sm">📧 Email</a>` : ''}
      </div>
      ${!esCancelada ? `
      <div style="display:flex;gap:8px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:12px;margin-top:10px">
        <button class="btn btn-edit btn-sm" onclick="editarCita('${esc(c.id)}')">✏️ Editar cita</button>
        <button class="btn btn-ghost btn-sm" onclick="toggleReagendar('${esc(c.id)}')">📅 Reagendar</button>
        <button class="btn btn-danger btn-sm" onclick="cancelarCita('${esc(c.id)}','${esc(c.nombre)}')">🚫 Cancelar cita</button>
      </div>
      <div id="reagendarPanel_${c.id}" style="display:none;margin-top:10px;background:rgba(27,191,176,.05);border:1px solid var(--border);border-radius:10px;padding:14px">
        <div style="font-size:.78rem;color:var(--muted);font-family:var(--font-m);margin-bottom:10px">NUEVA FECHA Y HORA</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
          <div class="field" style="flex:1;min-width:130px">
            <label>Fecha *</label>
            <input type="date" id="rDate_${c.id}" value="${c.fecha}">
          </div>
          <div class="field" style="flex:1;min-width:110px">
            <label>Hora *</label>
            <input type="time" id="rTime_${c.id}" value="${c.hora}">
          </div>
          <button class="btn btn-teal btn-sm" onclick="confirmarReagendar('${c.id}')">Confirmar</button>
          <button class="btn btn-ghost btn-sm" onclick="toggleReagendar('${c.id}')">Cancelar</button>
        </div>
      </div>` : ''}
    </div>`;
  openModal('modalDetalle');
}

function cancelarCita(id, nombre) {
  _cancelPendingId = id;
  document.getElementById('modalCancelarNombre').textContent = `Cita de: ${nombre}`;
  document.querySelectorAll('input[name="motivoCancel"]').forEach(r => r.checked = false);
  // Resaltar opción seleccionada al hacer click
  document.querySelectorAll('#motivoOpciones label').forEach(lbl => {
    lbl.style.borderColor = 'transparent';
    const inp = lbl.querySelector('input');
    inp.onchange = () => {
      document.querySelectorAll('#motivoOpciones label').forEach(l => l.style.borderColor = 'transparent');
      lbl.style.borderColor = 'var(--primary)';
    };
  });
  document.getElementById('modalCancelar').style.display = 'flex';
}

async function confirmarCancelacion() {
  const id = _cancelPendingId;
  if (!id) return;
  const sel = document.querySelector('input[name="motivoCancel"]:checked');
  if (!sel) { toast('Selecciona un motivo de cancelación', 'err'); return; }
  const motivo = sel.value;

  const btn = document.getElementById('btnConfirmarCancelar');
  btn.disabled = true; btn.textContent = 'Cancelando...';

  try {
    const r = await fetch(`${APPS_SCRIPT_URL}?action=cancelBooking&token=${encodeURIComponent(TOKEN)}&id=${id}`);
    const d = await r.json();
    if (d.ok) {
      const cita = allData.citas.find(c => c.id === id);
      if (cita) { cita.estado = 'Cancelada'; cita.motivoCancelacion = motivo; }
      if (cita && global.PanelPackages?.releaseReservedSessionForAppointment) global.PanelPackages.releaseReservedSessionForAppointment(cita);
      saveCancelMotivo(id, motivo);
      saveCancelRecoveryMeta(id);
      if (cita) logChange('Cita cancelada', `${cita.nombre} · ${cita.fecha} ${cita.hora} · ${motivo}`);
      toast(esCancelExcluida(motivo) ? `🧪 Cita cancelada (${motivo} — no afecta KPIs)` : `Cita cancelada: ${motivo}`, 'ok');
      document.getElementById('modalCancelar').style.display = 'none';
      closeModal('modalDetalle');
      initDashboard();
      renderAgenda();
    } else toast('Error al cancelar: ' + (d.error||''), 'err');
  } catch(e) { toast('Error de conexión', 'err'); }

  btn.disabled = false; btn.textContent = 'Confirmar cancelación';
  _cancelPendingId = null;
}

function getCancelMotivos() {
  try { return JSON.parse(kvGet('cancelMotivos') || '{}'); } catch { return {}; }
}

function saveCancelMotivo(id, motivo) {
  const map = getCancelMotivos();
  map[id] = motivo;
  kvSet('cancelMotivos', JSON.stringify(map));
}

function saveCancelRecoveryMeta(id) {
  let map = {};
  try { map = JSON.parse(kvGet('cancelRecoveryMeta') || '{}'); } catch (_) {}
  map[id] = new Date().toISOString();
  kvSet('cancelRecoveryMeta', JSON.stringify(map));
}

function getCancelMotivo(id) {
  return getCancelMotivos()[id] || null;
}

function esCancelExcluida(motivo) {
  return motivo === 'Prueba' || motivo === 'Error mío';
}

function marcarErrorMio(id) {
  const map = getCancelMotivos();
  if (map[id] === 'Error mío') {
    delete map[id]; // toggle: si ya estaba, lo quita
  } else {
    map[id] = 'Error mío';
  }
  kvSet('cancelMotivos', JSON.stringify(map));
  _renderCancelBreakdown();
  renderGestionMes();
}

function editarCita(id) {
  try {
    const c = allData.citas.find(x => x.id === id);
    if (!c) { toast('No se encontró la cita', 'err'); return; }

    document.getElementById('editId').value     = c.id;
    document.getElementById('editFecha').value  = normDate(c.fecha);
    document.getElementById('editPrecio').value = c.precio || '';
    document.getElementById('editNotas').value  = c.notas  || '';
    global.PanelProfessionals?.fillSelect?.(document.getElementById('editAtendidoPor'), c.profesionalId || '', 'Sin asignar');
    global.PanelPatientOrigin?.fill?.('edit', { origen: c.origen || '', detalle: c.origenDetalle || '', nota: c.origenNota || '', hint: c.origen ? '' : 'Esta cita no tenía origen registrado; queda Institucional si no lo cambias.' });

    // Servicio — buscar por texto (opciones con y sin optgroup)
    const ss = document.getElementById('editServicio');
    let found = false;
    for (let i = 0; i < ss.options.length; i++) {
      if (ss.options[i].value === c.servicio || ss.options[i].text.trim() === c.servicio) {
        ss.selectedIndex = i; found = true; break;
      }
    }
    if (!found) ss.value = ss.options[0].value; // fallback al primero

    // Modalidad
    document.getElementById('editModalidad').value = c.modalidad === 'Domicilio' ? 'Domicilio' : 'Presencial';

    // Hora
    document.getElementById('editHora').value = c.hora || '';

    quitarDescuentoEdit();
    document.getElementById('editDescuentoPanel').style.display = 'none';
    closeModal('modalDetalle');
    openModal('modalEditar');
  } catch(err) {
    toast('Error al abrir edición: ' + err.message, 'err');
  }
}

function toggleDescuentoEdit() {
  const panel = document.getElementById('editDescuentoPanel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  if (panel.style.display === 'block') calcDescuentoEdit();
}

function calcDescuentoEdit() {
  const base = parsePrecio(document.getElementById('editPrecio').value);
  if (!base) { document.getElementById('editDescuentoResult').style.display='none'; return; }
  const pct = parseFloat(document.getElementById('editDescPct').value) || 0;
  if (pct > 0) {
    document.getElementById('editDescMonto').value = '';
    const desc = Math.round(base * pct / 100);
    _showEditDescResult(base, base - desc, desc);
  } else { document.getElementById('editDescuentoResult').style.display='none'; }
}

function calcDescuentoMontoEdit() {
  const base = parsePrecio(document.getElementById('editPrecio').value);
  if (!base) { document.getElementById('editDescuentoResult').style.display='none'; return; }
  const monto = parsePrecio(document.getElementById('editDescMonto').value);
  if (monto > 0) {
    document.getElementById('editDescPct').value = '';
    _showEditDescResult(base, Math.max(0, base - monto), monto);
  } else { document.getElementById('editDescuentoResult').style.display='none'; }
}

function _showEditDescResult(base, final, desc) {
  document.getElementById('editDescOriginal').textContent = formatPrecio(base);
  document.getElementById('editDescFinal').textContent    = formatPrecio(final);
  document.getElementById('editDescuentoResult').style.display = 'block';
}

function quitarDescuentoEdit() {
  document.getElementById('editDescPct').value   = '';
  document.getElementById('editDescMonto').value = '';
  document.getElementById('editDescuentoResult').style.display = 'none';
}

function getPrecioFinalEdit() {
  const base  = parsePrecio(document.getElementById('editPrecio').value);
  if (!base) return document.getElementById('editPrecio').value.trim();
  const pct   = parseFloat(document.getElementById('editDescPct').value)   || 0;
  const monto = parsePrecio(document.getElementById('editDescMonto').value) || 0;
  if (pct > 0)   return formatPrecio(base - Math.round(base * pct / 100));
  if (monto > 0) return formatPrecio(Math.max(0, base - monto));
  return document.getElementById('editPrecio').value.trim();
}

async function guardarEdicion() {
  const id       = document.getElementById('editId').value;
  const anterior = allData.citas.find(c => c.id === id);
  const servicio = document.getElementById('editServicio').value;
  const modalidad= document.getElementById('editModalidad').value;
  const fecha    = document.getElementById('editFecha').value;
  const hora     = document.getElementById('editHora').value;
  const precio   = getPrecioFinalEdit();
  const notas    = document.getElementById('editNotas').value.trim();
  const atendidoPor = document.getElementById('editAtendidoPor').value;
  if (!fecha) { toast('Selecciona una fecha', 'err'); return; }
  if (!validateNoMidnight(hora, 'guardar la cita')) return;
  const origenNuevo = global.PanelPatientOrigin?.read?.('edit') || null;
  const origenChanged = Boolean(origenNuevo) && (origenNuevo.origen !== (anterior?.origen || '') || origenNuevo.detalle !== (anterior?.origenDetalle || '') || origenNuevo.nota !== (anterior?.origenNota || ''));
  const proChanged = Boolean(atendidoPor) && String(atendidoPor) !== String(anterior?.profesionalId || '');
  const proError = atendidoPor ? global.PanelProfessionals?.validate?.(atendidoPor, servicio) : '';
  if (proError) { alert(proError); return; }
  const btn = document.getElementById('editSaveBtn');
  btn.textContent = 'Guardando...'; btn.disabled = true;
  try {
    const data = encodeURIComponent(JSON.stringify({id, servicio, modalidad, fecha, hora, precio, notas}));
    await saveEditWithRetry(`${APPS_SCRIPT_URL}?action=editBooking&token=${encodeURIComponent(TOKEN)}&data=${data}`);
    if (proChanged) {
      const r = await global.PanelProfessionals?.assign?.(id, atendidoPor, 'Edición de cita');
      if (!r || !r.ok) toast('La cita se guardó, pero no la profesional: ' + ((r && r.error) || 'intenta de nuevo'), 'warn');
    }
    if (origenChanged) {
      const r = await global.PanelPatientOrigin.save(id, origenNuevo);
      if (!r || !r.ok) toast('La cita se guardó, pero no el origen: ' + ((r && r.error) || 'intenta de nuevo'), 'warn');
    }
    if (anterior) logChange('Cita editada', `${anterior.nombre} · ${anterior.fecha} ${anterior.hora} → ${fecha} ${hora} · ${servicio}`);
    // Reflejar la confirmación inmediatamente. La recarga completa queda en
    // segundo plano para no mantener el modal bloqueado por Sheets/Calendar.
    if (anterior) Object.assign(anterior, {servicio, modalidad, fecha, hora, precio, notas});
    closeModal('modalEditar');
    renderAgenda();
    renderCitasResumen();
    toast('Cita actualizada correctamente');

    Promise.resolve(reload()).then(() => {
      initDashboard();
      renderAgenda();
      renderCalendar();
      renderIngresosDetalle();
      renderCitasResumen();
    }).catch(() => {
      // La edición ya fue confirmada por el servidor; la siguiente apertura
      // volverá a sincronizar aunque falle esta actualización secundaria.
      console.warn('No se pudo recargar el panel después de editar la cita');
    });
  } catch(e) { toast('No se guardó la cita: ' + (e.message || 'intenta de nuevo.'), 'err'); }
  btn.textContent = 'Guardar cambios'; btn.disabled = false;
}

  global.PanelAppointmentEdit = Object.freeze({
    toggleReagendar,
    confirmarReagendar,
    guardarNotaAdmin,
    changeStatus,
    marcarPagoPendiente,
  copiarRecordatorioCita,
    verDetalle,
    cancelarCita,
    confirmarCancelacion,
    getCancelMotivos,
    saveCancelMotivo,
    getCancelMotivo,
    esCancelExcluida,
    marcarErrorMio,
    moveAppointmentFromCalendar,
    editarCita,
    toggleDescuentoEdit,
    calcDescuentoEdit,
    calcDescuentoMontoEdit,
    _showEditDescResult,
    quitarDescuentoEdit,
    getPrecioFinalEdit,
    guardarEdicion
  });
})(window);
