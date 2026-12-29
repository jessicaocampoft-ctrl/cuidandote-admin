/* Cuidándote Fisioterapia — revisión de planes (paquetes de sesiones).
 *
 *  - confirmSecondPlan: pregunta antes de crearle un segundo plan activo a la misma persona.
 *  - En Paquetes, "Revisar planes": citas de pacientes con plan que no quedaron unidas
 *    a su plan (cuentan como ingreso aparte y no descuentan sesión) y personas con
 *    más de un plan. Nada se corrige solo: Jessica decide cada caso.
 */
(function (global) {
  'use strict';

  const START = '2026-12-01';
  const IGNORE_KEY = 'revision_planes_ignorar_v1';
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const plain = v => String(v || '').trim().toLocaleLowerCase('es-CO').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  const tel = v => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-10) : ''; };
  const day = v => (typeof normDate === 'function' ? normDate(v) : String(v || '').slice(0, 10));
  const P = () => global.PanelPackages;
  const plans = () => { try { return P()?._getPkAsignados?.() || []; } catch (_) { return []; } };
  const citas = () => { try { return (allData && allData.citas) || []; } catch (_) { return []; } };
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const ignored = () => { try { return JSON.parse((typeof kvGet === 'function' && kvGet(IGNORE_KEY)) || '{}') || {}; } catch (_) { return {}; } };
  const samePerson = (p, c) => (tel(p.telefono) && tel(p.telefono) === tel(c.telefono)) || (plain(p.paciente) && plain(p.paciente) === plain(c.nombre || c.paciente));
  const isCancelled = c => c.estadoCita === 'CANCELADA' || c.estadoCita === 'NO_ASISTIO' || /cancel|reserva vencida|reembols|no asisti/i.test(String(c.estado || ''));
  const linkedIds = () => { const s = new Set(); plans().forEach(p => [...(p.consumoCitas || []), ...(p.reservasCitas || [])].forEach(x => s.add(String(x.id)))); return s; };

  // ---------- segundo plan ----------
  function confirmSecondPlan(paciente, telefono) {
    const act = P()?.getActivePackagesForPatient?.({ nombre: paciente, telefono }) || [];
    if (!act.length) return true;
    const lista = act.map(p => { const k = P().getPackageSessionCounts(p); return `• ${p.nombre || 'Plan'}: ${p.abierto ? 'sin número fijo' : k.available + ' sesiones disponibles'}`; }).join('\n');
    return confirm(`${paciente} ya tiene ${act.length === 1 ? 'un plan activo' : act.length + ' planes activos'}:\n${lista}\n\n¿Seguro que quieres crearle otro plan? Si es el mismo, cancela para no duplicarlo.`);
  }

  // ---------- revisión ----------
  function unlinked() {
    const linked = linkedIds(), ign = ignored(), list = plans();
    const out = [];
    citas().forEach(c => {
      if (!c || c._esEvento || !c.id || linked.has(String(c.id)) || c.packageId || ign['c_' + c.id]) return;
      const f = day(c.fecha);
      if (!f || f < START || isCancelled(c) || /registro|valoraci/i.test(String(c.servicio || '')) || /registro/i.test(String(c.estado || ''))) return;
      if ([...(global.PanelGiftVouchers?.coveredIds?.() || [])].map(String).includes(String(c.id))) return;
      const cand = list.filter(p => samePerson(p, c) && (!p.fechaCompra || f >= day(p.fechaCompra)) && (!p.vencimiento || f <= p.vencimiento));
      if (cand.length) out.push({ cita: c, planes: cand });
    });
    return out.sort((a, b) => (day(a.cita.fecha) + (a.cita.hora || '')).localeCompare(day(b.cita.fecha) + (b.cita.hora || '')));
  }
  function repeated() {
    const groups = {}, ign = ignored();
    plans().forEach(p => { const k = tel(p.telefono) || 'n:' + plain(p.paciente); (groups[k] = groups[k] || []).push(p); });
    return Object.values(groups).filter(g => g.length > 1)
      .map(g => g.filter(p => P().getPackageSessionCounts(p).available > 0 || P().getPackageSessionCounts(p).reserved > 0))
      .filter(g => g.length > 1 && !ign['p_' + g.map(p => p.id).sort().join('|')]);
  }

  function link(citaId, planId) {
    const c = citas().find(x => String(x.id) === String(citaId)), p = P()?.getPackageById?.(planId);
    if (!c || !p) return;
    const k = P().getPackageSessionCounts(p);
    if (!confirm(`¿Unir la cita de ${c.nombre} del ${day(c.fecha)} al plan "${p.nombre || 'Plan'}"?\n\nVa a usar una sesión del plan y esa cita deja de contar como ingreso aparte, porque ya entró con el plan.${k.available <= 0 ? '\n\nOjo: el plan no tiene sesiones disponibles.' : ''}`)) return;
    const done = /atendid|cerrada/i.test(String(c.estado || '')) || c.estadoCita === 'ATENDIDA';
    const r = done ? P().consumeSessionForAppointment({ ...c, packageId: p.id }) : P().reserveSessionForAppointment({ ...c, packageId: p.id });
    if (!r || !r.ok) { notify(r && r.agotado ? 'El plan ya no tiene sesiones disponibles' : 'No se pudo unir la cita al plan', 'err'); return; }
    notify(`Cita unida al plan · sesión ${r.sesion}`);
    render(true);
  }
  function ignore(key) {
    const all = ignored(); all[key] = { por: (() => { try { return currentAdminUser.nombre || ''; } catch (_) { return ''; } })(), at: new Date().toISOString() };
    if (typeof kvSet === 'function') kvSet(IGNORE_KEY, JSON.stringify(all));
    render(true);
  }

  let _sig = '';
  function render(force) {
    const el = $('pkRevision');
    if (!el || !el.offsetParent) return;
    const u = unlinked(), r = repeated();
    const sig = JSON.stringify([u.map(x => x.cita.id), r.map(g => g.map(p => p.id))]);
    if (!force && sig === _sig) return;
    _sig = sig;
    if (!u.length && !r.length) { el.innerHTML = `<div class="card" style="margin-bottom:20px"><div class="card-title" style="margin-bottom:4px">🔎 Revisar planes</div><div style="font-size:.85rem;color:var(--muted)">Todo en orden: no hay citas de pacientes con plan sin unir a su plan, ni planes repetidos.</div></div>`; return; }
    const btn = 'class="btn btn-ghost btn-sm" style="padding:4px 10px"';
    const rowsU = u.map(x => { const c = x.cita; return `<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;padding:8px 0;border-top:1px solid var(--border)">
      <div><b>${esc(c.nombre)}</b> · ${esc(day(c.fecha))} ${esc(c.hora || '')} · ${esc(c.servicio || '')} · ${esc(c.precio || '')} <small style="color:var(--muted)">(${esc(c.estado || '')})</small></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${x.planes.map(p => `<button ${btn} onclick="PanelPlanReview.link('${esc(c.id)}','${esc(p.id)}')">Unir a "${esc(p.nombre || 'Plan')}"</button>`).join('')}<button ${btn} onclick="PanelPlanReview.ignore('c_${esc(c.id)}')">No es del plan</button></div></div>`; }).join('');
    const rowsR = r.map(g => `<div style="padding:8px 0;border-top:1px solid var(--border)"><b>${esc(g[0].paciente)}</b> tiene ${g.length} planes activos:
      ${g.map(p => { const k = P().getPackageSessionCounts(p); return `<div style="font-size:.82rem;margin-left:8px">• ${esc(p.nombre || 'Plan')} · comprado ${esc(day(p.fechaCompra) || '—')} · ${k.used} usadas, ${k.reserved} reservadas, ${k.available} disponibles · abonado $${Number(p.abonado || 0).toLocaleString('es-CO')}</div>`; }).join('')}
      <div style="font-size:.78rem;color:var(--muted);margin-top:4px">Si es el mismo plan repetido, bórralo en "Paquetes asignados". <button ${btn} onclick="PanelPlanReview.ignore('p_${esc(g.map(p => p.id).sort().join('|'))}')">Son planes distintos</button></div></div>`).join('');
    el.innerHTML = `<div class="card" style="margin-bottom:20px;border-color:rgba(217,119,6,.4)"><div class="card-title" style="margin-bottom:4px">🔎 Revisar planes</div>
      <div style="font-size:.82rem;color:var(--muted);margin-bottom:8px">Para que la plata y las sesiones no se cuenten dos veces. Nada cambia solo: tú decides cada caso.</div>
      ${u.length ? `<div style="font-weight:600;margin-top:6px">Citas de pacientes con plan que no están unidas a su plan (${u.length})</div><div style="font-size:.78rem;color:var(--muted)">Hoy cuentan como ingreso aparte y no descuentan sesión. Si eran del plan, únelas.</div>${rowsU}` : ''}
      ${r.length ? `<div style="font-weight:600;margin-top:12px">Personas con más de un plan activo (${r.length})</div>${rowsR}` : ''}</div>`;
  }
  setInterval(() => { try { render(false); } catch (_) {} }, 1500);

  global.PanelPlanReview = Object.freeze({ confirmSecondPlan, unlinked, repeated, link, ignore, render });
})(window);
