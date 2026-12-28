/* Cuidándote Fisioterapia — "Cuadre del mes", primera pestaña de Gestión financiera.
 *
 * Jessica (28 dic 2026): diciembre es de prueba; desde enero cada mes se cuadra aquí.
 * Una sola pantalla: cuánto se atendió, cuánto entró (Bancolombia y Nequi desde los
 * avisos del correo + efectivo de la caja), qué falta por cuadrar y cuánto quedó.
 * Solo lee: no marca pagos ni cambia Finanzas. Cuadrar se hace en "Pagos recibidos"
 * y en el cierre de Hoy, como siempre.
 */
(function (global) {
  'use strict';

  // Metas de empresa aprobadas (comprometida), 10 dic 2026.
  const METAS = { '2026-12': 9500000, '2027-01': 11000000, '2027-02': 12000000, '2027-03': 13000000, '2027-04': 13500000, '2027-05': 14300000, '2027-06': 15000000 };
  const GASTOS_BASE = 8813000, ALERTA = 200000;
  const REPARTO = [['Reserva', 0.3], ['Reinversión', 0.2], ['Tu pago', 0.5]];

  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(Number(v) || 0)).toLocaleString('es-CO');
  const tel = v => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
  const token = () => { try { return TOKEN || ''; } catch (_) { return ''; } };
  const bogotaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const monthName = m => { const [y, n] = m.split('-'); return MESES[+n - 1] + ' de ' + y; };
  const shift = (m, d) => { const [y, n] = m.split('-').map(Number), t = new Date(y, n - 1 + d, 1); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0'); };

  let S = { month: '', bancos: null, relaciones: null, error: '', busy: false, run: 0, tok: '' };

  // ---------- datos ----------
  async function loadBanks(month) {
    const run = ++S.run;
    S.busy = true; S.error = ''; S.bancos = null; S.relaciones = null; render();
    try {
      const q = new URLSearchParams({ action: 'pagosRecibidos', token: token(), mes: month });
      const d = await global.PanelApi.fetchJsonWithTimeout(global.PanelConfig.APPS_SCRIPT_URL + '?' + q, {}, 90000);
      if (run !== S.run) return;
      if (!d || !d.ok) throw new Error((d && d.error) || 'No se pudieron traer los pagos del banco');
      S.bancos = (d.pagos || []).filter(p => p.estado === 'CONFIRMADO');
      S.relaciones = d.relaciones || null;
    } catch (e) { if (run !== S.run) return; S.error = e.message || 'No se pudieron traer los pagos del banco'; }
    S.busy = false; render();
  }
  function daysOf(month, hasta) {
    const out = [], [y, n] = month.split('-').map(Number), last = new Date(y, n, 0).getDate();
    for (let d = 1; d <= last; d++) { const s = month + '-' + String(d).padStart(2, '0'); if (s <= hasta) out.push(s); }
    return out;
  }
  function efectivo(month, hasta) {
    const cash = global.PanelDayCash?.cash;
    if (typeof cash !== 'function') return null;
    try { return daysOf(month, hasta).reduce((s, d) => s + cash(d).reduce((t, x) => t + (Number(x.valor) || 0), 0), 0); } catch (_) { return null; }
  }
  function atendido(month) {
    const [y, n] = month.split('-').map(Number);
    try { return Number(global.PanelFinance?.calcCobradoMes?.(n, y)) || 0; } catch (_) { return 0; }
  }
  function gastos(month) {
    let reg = 0;
    try { reg = (typeof getEgresos === 'function' ? getEgresos() : []).filter(e => String(e.fecha || '').startsWith(month)).reduce((s, e) => s + (Number(e.monto) || 0), 0); } catch (_) {}
    return reg > 0 ? { valor: reg, texto: 'Gastos registrados del mes' } : { valor: GASTOS_BASE, texto: 'Gastos fijos de base (no hay gastos registrados este mes)' };
  }
  // Citas ya pasadas del mes que no figuran pagadas ni cubiertas por un plan o bono.
  function sinPago(month, hasta) {
    let citas = [];
    try { citas = citasReales(); } catch (_) { return []; }
    return citas.filter(c => {
      const f = normDate(c.fecha);
      if (!c.id || c._esEvento || f.slice(0, 7) !== month || f > hasta) return false;
      if (/cancel/i.test(c.estado || '') || c.estadoCita === 'NO_ASISTIO' || c.estadoPago === 'NO_REQUIERE_PAGO') return false;
      return true;
    }).map(c => {
      let s = {};
      try { s = global.PanelPackages.getAppointmentFinancialSummary({ ...c, estado: '', estadoCita: '', pago: '' }); } catch (_) {}
      if (s.giftVoucher || ['paid', 'package-session-paid', 'package-covered', 'package-balance', 'under-review'].includes(s.kind)) return null;
      const falta = Number(s.appointmentBalance ?? s.price) || 0;
      return falta > 0 ? { id: c.id, nombre: c.nombre || 'Sin nombre', tel: tel(c.telefono), fecha: normDate(c.fecha), servicio: c.servicio || '', falta } : null;
    }).filter(Boolean).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }
  function sinCita() {
    if (!S.bancos || !S.relaciones) return null;
    const rel = new Set(S.relaciones.map(r => String(r.pago)));
    return S.bancos.filter(p => !rel.has(String(p.id))).sort((a, b) => (b.fecha + (b.hora || '')).localeCompare(a.fecha + (a.hora || '')));
  }

  // ---------- vista ----------
  function cobrarUrl(x) {
    if (!x.tel) return '';
    const first = String(x.nombre).trim().split(/\s+/)[0];
    const txt = `Hola ${first}! Te escribe el equipo de Cuidándote Fisioterapia 💙 Estamos cuadrando los pagos del mes y nos aparece pendiente tu ${x.servicio || 'cita'} del ${fmtDate(x.fecha)} por ${money(x.falta)}. Si ya lo pagaste, ¿nos compartes el comprobante? Si no, te dejo los datos para transferir. ¡Gracias!`;
    return `https://wa.me/57${x.tel}?text=${encodeURIComponent(txt)}`;
  }
  const card = (label, value, sub, tone) => `<div class="fc-card${tone ? ' fc-' + tone : ''}"><span>${h(label)}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  function render() {
    const panel = $('financeClosePanel'); if (!panel) return;
    const hoy = bogotaToday(), month = S.month || hoy.slice(0, 7), hasta = month === hoy.slice(0, 7) ? hoy : month + '-31';
    const at = atendido(month), ef = efectivo(month, hasta);
    const banco = S.bancos ? S.bancos.reduce((s, p) => s + (Number(p.valor) || 0), 0) : null;
    const porBanco = b => (S.bancos || []).filter(p => p.banco === b).reduce((s, p) => s + (Number(p.valor) || 0), 0);
    const entro = banco == null ? null : banco + (ef || 0);
    const falta = entro == null ? null : at - entro;
    const meta = METAS[month] || 0, pctMeta = meta ? Math.min(100, Math.round(at * 100 / meta)) : 0;
    const pend = sinPago(month, hasta), pendTotal = pend.reduce((s, x) => s + x.falta, 0), huerf = sinCita();
    const g = gastos(month), quedo = entro == null ? null : entro - g.valor;
    const verde = falta != null && Math.abs(falta) <= ALERTA && !pend.length;
    panel.innerHTML = `<div class="fc">
      <div class="fc-top"><button type="button" class="btn btn-ghost btn-sm" data-fc="prev" aria-label="Mes anterior">‹</button><h3>${h(monthName(month).replace(/^./, c => c.toUpperCase()))}</h3><button type="button" class="btn btn-ghost btn-sm" data-fc="next" aria-label="Mes siguiente">›</button>
        <button type="button" class="btn btn-teal btn-sm" data-fc="reload"${S.busy ? ' disabled' : ''}>Actualizar</button>${month <= '2026-12' ? '<span class="fc-tag">Mes de prueba</span>' : ''}</div>
      ${S.busy ? '<div class="fc-note">Trayendo los pagos de Bancolombia y Nequi…</div>' : ''}${S.error ? `<div class="fc-note fc-err">${h(S.error)}</div>` : ''}
      <div class="fc-grid">
        ${card('Atendido', money(at), 'Valor de las citas, paquetes y eventos del mes (la cifra de Finanzas)')}
        ${card('Entró', entro == null ? '…' : money(entro), banco == null ? '' : `Bancolombia ${money(porBanco('Bancolombia'))} · Nequi ${money(porBanco('Nequi'))} · Efectivo ${ef == null ? 'sin datos' : money(ef)}`)}
        ${card('Falta por cuadrar', falta == null ? '…' : money(falta), falta == null ? '' : falta > ALERTA ? 'Se atendió más de lo que entró: revisa las listas de abajo' : falta < -ALERTA ? 'Entró más de lo atendido: hay pagos sin cita' : 'Dentro de lo normal', falta == null ? '' : Math.abs(falta) > ALERTA ? 'bad' : 'ok')}
        ${card('Meta del mes', meta ? pctMeta + ' %' : '—', meta ? `<span class="fc-bar"><i style="width:${pctMeta}%"></i></span>${money(at)} de ${money(meta)}` : 'Sin meta cargada para este mes')}
      </div>
      <div class="fc-sema ${verde ? 'fc-ok' : 'fc-bad'}">${verde ? '🟢 El mes cuadra.' : `🔴 Por cuadrar: ${pend.length} cita${pend.length === 1 ? '' : 's'} sin pago${huerf ? ` y ${huerf.length} pago${huerf.length === 1 ? '' : 's'} sin cita` : ''}.`} Revisión: cada viernes, 15 minutos.</div>
      <div class="fc-two">
        <section><h4>Atendidas sin pago <small>${pend.length} · ${money(pendTotal)}</small></h4>
          ${pend.length ? `<ul class="fc-list">${pend.slice(0, 60).map(x => `<li><span><b>${h(x.nombre)}</b><small>${h(fmtDate(x.fecha))} · ${h(x.servicio)}</small></span><span class="fc-r"><b>${money(x.falta)}</b>${cobrarUrl(x) ? `<a class="btn btn-sm rx-wa" href="${h(cobrarUrl(x))}" target="_blank" rel="noopener">Cobrar</a>` : ''}</span></li>`).join('')}</ul>${pend.length > 60 ? `<p class="fc-hint">Y ${pend.length - 60} más.</p>` : ''}` : '<p class="fc-hint">Todas las citas del mes figuran pagadas o cubiertas.</p>'}
          <p class="fc-hint">Si pagó y no está marcado, márcalo en el cierre de Hoy o relaciona la transferencia en Pagos recibidos.</p></section>
        <section><h4>Pagos sin cita <small>${huerf == null ? '' : huerf.length + ' · ' + money(huerf.reduce((s, p) => s + (Number(p.valor) || 0), 0))}</small></h4>
          ${huerf == null ? `<p class="fc-hint">${S.busy ? 'Cargando…' : 'Sin datos del banco todavía.'}</p>` : huerf.length ? `<ul class="fc-list">${huerf.slice(0, 60).map(p => `<li><span><b>${h(p.nombre || 'Sin nombre')}</b><small>${h(fmtDate(p.fecha))} · ${h(p.banco || '')}</small></span><span class="fc-r"><b>${money(p.valor)}</b></span></li>`).join('')}</ul>` : '<p class="fc-hint">Cada transferencia del mes ya está relacionada.</p>'}
          <button type="button" class="btn btn-ghost btn-sm" data-fc="recibidos">Relacionar en Pagos recibidos</button></section>
      </div>
      <div class="fc-res"><h4>Resultado del mes</h4>
        ${quedo == null ? '<p class="fc-hint">Aparece cuando lleguen los pagos del banco.</p>' : `<div class="fc-rows"><div><span>Entró</span><b>${money(entro)}</b></div><div><span>${h(g.texto)}</span><b>− ${money(g.valor)}</b></div><div class="fc-total"><span>Quedó</span><b class="${quedo < 0 ? 'fc-neg' : ''}">${money(quedo)}</b></div></div>
        ${quedo > 0 ? `<div class="fc-grid fc-split">${REPARTO.map(([n, p]) => card(n + ' · ' + Math.round(p * 100) + ' %', money(quedo * p), '')).join('')}</div><p class="fc-hint">Propuesta para separar lo que quedó. Tu pago sale de aquí, como sueldo fijo, no de la caja del día.</p>` : '<p class="fc-hint">Este mes lo que entró no cubre los gastos: no hay nada para repartir.</p>'}`}
        <p class="fc-hint">Datáfono y Mercado Pago solo cuentan aquí si llegan por correo de Bancolombia o Nequi o se anotan en la caja.</p></div>
    </div>`;
  }
  function onClick(e) {
    const b = e.target.closest('[data-fc]'); if (!b) return;
    const a = b.dataset.fc;
    if (a === 'prev' || a === 'next') { S.month = shift(S.month || bogotaToday().slice(0, 7), a === 'prev' ? -1 : 1); loadBanks(S.month); }
    else if (a === 'reload') loadBanks(S.month || bogotaToday().slice(0, 7));
    else if (a === 'recibidos') global.PanelReceivedPayments?.open?.();
  }
  function open() {
    document.querySelectorAll('[data-finance-hub-tab]').forEach(b => { const on = b.dataset.financeHubTab === 'cuadre'; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    document.querySelectorAll('[data-finance-hub-panel]').forEach(p => { const on = p.dataset.financeHubPanel === 'cuadre'; p.classList.toggle('active', on); p.hidden = !on; });
    if (S.tok !== token()) { S = { month: '', bancos: null, relaciones: null, error: '', busy: false, run: S.run + 1, tok: token() }; }
    if (!S.month) S.month = bogotaToday().slice(0, 7);
    if (!S.bancos && !S.busy) loadBanks(S.month); else render();
  }
  function styles() {
    if ($('financeCloseStyles')) return;
    const st = document.createElement('style'); st.id = 'financeCloseStyles';
    st.textContent = `.fc-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}.fc-top h3{font-family:var(--font-h);font-size:1.4rem;margin:0}
      .fc-tag{font-size:.72rem;font-weight:700;color:#b45309;background:rgba(245,158,11,.12);border-radius:99px;padding:4px 10px}
      .fc-note{font-size:.84rem;color:var(--muted);margin-bottom:10px}.fc-err{color:#b91c1c}
      .fc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:14px}
      .fc-card{background:var(--s1);border:1px solid var(--border);border-radius:14px;padding:16px 18px;display:flex;flex-direction:column;gap:4px}
      .fc-card span{font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}.fc-card b{font-family:var(--font-h);font-size:1.7rem;color:var(--primary-h)}
      .fc-card small{font-size:.76rem;color:var(--muted);line-height:1.4}.fc-card.fc-bad b{color:#b91c1c}.fc-card.fc-ok b{color:#15803d}
      .fc-bar{display:block;height:7px;background:var(--s2);border-radius:99px;overflow:hidden;margin:4px 0 2px}.fc-bar i{display:block;height:100%;background:var(--primary)}
      .fc-sema{border-radius:12px;padding:12px 16px;font-weight:700;font-size:.9rem;margin-bottom:14px}.fc-sema.fc-ok{background:rgba(21,128,61,.08);color:#15803d}.fc-sema.fc-bad{background:rgba(185,28,28,.07);color:#b91c1c}
      .fc-two{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}.fc-two section,.fc-res{background:var(--s1);border:1px solid var(--border);border-radius:14px;padding:16px 18px}
      .fc h4{font-family:var(--font-h);font-size:1.15rem;margin:0 0 10px;display:flex;justify-content:space-between;gap:8px}.fc h4 small{font-family:var(--font-b);font-size:.8rem;color:var(--muted)}
      .fc-list{list-style:none;margin:0 0 8px;padding:0;max-height:420px;overflow:auto}.fc-list li{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:7px 0;border-top:1px solid var(--border)}
      .fc-list li span{display:flex;flex-direction:column}.fc-list small{font-size:.76rem;color:var(--muted)}.fc-r{flex-direction:row!important;gap:8px;align-items:center}
      .fc-hint{font-size:.78rem;color:var(--muted);margin:6px 0}.fc-rows div{display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--border);font-size:.9rem}
      .fc-total b{font-family:var(--font-h);font-size:1.4rem;color:var(--primary-h)}.fc-neg{color:#b91c1c!important}.fc-split{margin-top:10px}
      @media(max-width:760px){.fc-two{grid-template-columns:1fr}}`;
    document.head.appendChild(st);
  }
  function attach() {
    const tabs = document.querySelector('#vFinanzas .finance-hub-tabs');
    if (!tabs) return false;
    if (tabs.querySelector('[data-finance-hub-tab="cuadre"]')) return true;
    styles();
    const tab = document.createElement('button');
    tab.type = 'button'; tab.className = 'finance-hub-tab'; tab.dataset.financeHubTab = 'cuadre';
    tab.setAttribute('role', 'tab'); tab.tabIndex = -1; tab.textContent = 'Cuadre del mes';
    tab.addEventListener('click', open);
    tabs.prepend(tab);
    const panel = document.createElement('div');
    panel.className = 'finance-hub-panel'; panel.id = 'financeClosePanel'; panel.dataset.financeHubPanel = 'cuadre';
    panel.setAttribute('role', 'tabpanel'); panel.hidden = true;
    panel.addEventListener('click', onClick);
    $('vFinanzas').appendChild(panel);
    return true;
  }
  function init() {
    if (attach()) return;
    const box = $('vFinanzas'); if (!box) return;
    const watch = new MutationObserver(() => { if (attach()) watch.disconnect(); });
    watch.observe(box, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  global.PanelFinanceClose = Object.freeze({ open, render });
})(window);
