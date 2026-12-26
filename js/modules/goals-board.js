/* Cuidándote Fisioterapia — tablero de metas por persona y cierre mensual.
 *
 * Vive en Comisiones, encima de lo que ya existía. Calcula todo con las citas
 * cargadas en el panel (origen, profesional, estado y pago de cada cita) y con
 * los pagos del entrenamiento funcional. No crea pagos: el cierre es un
 * registro que Jessica aprueba.
 *
 * Reglas:
 *  - Barras: rojo bajo el mínimo, amarillo entre mínimo y objetivo, verde al
 *    objetivo y verde oscuro al sobresaliente. El mínimo no paga bono.
 *  - Si las ventas del mes no llegan al tope (11,5 M), los bonos quedan en $0;
 *    las comisiones se pagan igual.
 *  - Cada paciente nuevo se comisiona una sola vez, a una sola persona, según
 *    el origen de su primera cita, cuando esa primera cita está pagada.
 */
(function (global) {
  'use strict';

  const CFG_KEY = 'goals_board_config_v1';
  const MANUAL_KEY = 'goals_board_manual_v1';
  const CLOSE_KEY = 'goals_board_close_v1';

  const DEFAULTS = {
    salesGate: 11500000,
    newPatientFee: 15000,
    natAddPct: 15,
    michTicketPct: 10,
    michTicketCap: 150000,
    michBonusCap: 400000,
    fixed: { Natalia: 1500000, Miguel: 350000, Michelle: 500000 },
    gift: { deadline: '2026-12-15', goal: 100, base: 100000, extra: 2000 },
    // [mínimo, objetivo, sobresaliente, bono objetivo, bono sobresaliente]
    goals: {
      michelle: {
        citas: [150, 165, 180, 50000, 100000],
        ventas: [11500000, 12500000, 14000000, 75000, 150000],
        captados: [3, 6, 10, 50000, 100000],
        cancelacion: [16, 14, 12, 25000, 50000],
        // El ticket no paga bono por nivel: paga el 10 % del aumento sobre $80.000 por atención (michTicketPct, tope michTicketCap).
        ticket: [80000, 85000, 90000, 0, 0]
      },
      natalia: {
        atenciones: [27, 40, 48, 100000, 200000],
        adicionales: [4, 8, 12, 0, 0]
      },
      miguel: {
        redes: [3, 6, 10, 100000, 200000]
      }
    },
    monthOverrides: {
      // Diciembre de 2026 se mide con las metas de enero (decisión de Jessica, 25 de diciembre).
    }
  };

  const LABELS = {
    michelle: { citas: 'Citas del mes', ventas: 'Valor de ventas', captados: 'Pacientes captados (pagaron 1.ª cita)', cancelacion: 'Cancelación', ticket: 'Ticket promedio (bono: 10 % del aumento sobre $80.000, tope $150.000)' },
    natalia: { atenciones: 'Atenciones', adicionales: 'Servicios adicionales' },
    miguel: { redes: 'Pacientes de redes (pagaron 1.ª cita)' }
  };
  const MONEY_GOALS = ['ventas', 'ticket'];
  const LOWER_IS_BETTER = ['cancelacion'];
  const PEOPLE = [
    { key: 'michelle', name: 'Michelle', role: 'Captación directa y agenda', origin: 'Captación directa-Michelle' },
    { key: 'natalia', name: 'Natalia', role: 'Fisioterapeuta', origin: 'Referido-Natalia' },
    { key: 'miguel', name: 'Miguel', role: 'Redes sociales', origin: 'Redes-Miguel' }
  ];

  // ---------- utilidades ----------
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const plain = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const num = v => (typeof global.parsePrecio === 'function' ? global.parsePrecio(v) : Number(String(v || 0).replace(/[^0-9.-]/g, '')) || 0);
  const ym = d => String(d || '').slice(0, 7);
  const clone = o => JSON.parse(JSON.stringify(o));
  const get = (k, f) => { try { const raw = global.kvGet?.(k); return raw ? JSON.parse(raw) : f; } catch (_) { return f; } };
  const put = (k, v) => { global.kvSet?.(k, JSON.stringify(v)); global.PanelStorage?._flushKV?.()?.catch?.(() => null); };
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  function actor() { try { const u = (typeof currentAdminUser !== 'undefined' && currentAdminUser) || {}; return String(u.nombre || u.name || 'Administración'); } catch (_) { return 'Administración'; } }
  function canApprove() { try { const u = (typeof currentAdminUser !== 'undefined' && currentAdminUser) || {}; return /jessica|administracion/.test(plain(actor())) || /superadministradora/i.test(String(u.rol || '')); } catch (_) { return true; } }
  function citas() { try { return (allData && allData.citas) || []; } catch (_) { return []; } }
  function prevMonth(m) { const d = new Date(m + '-15T12:00:00'); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); }
  function currentMonth() { return $('comisMes')?.value || new Date().toISOString().slice(0, 7); }

  function config() {
    const saved = get(CFG_KEY, {}) || {};
    const c = clone(DEFAULTS);
    ['salesGate', 'newPatientFee', 'natAddPct', 'michTicketPct', 'michTicketCap', 'michBonusCap'].forEach(k => { if (saved[k] != null && saved[k] !== '') c[k] = Number(saved[k]); });
    c.fixed = { ...c.fixed, ...(saved.fixed || {}) };
    c.gift = { ...c.gift, ...(saved.gift || {}) };
    if (saved.goals) Object.keys(saved.goals).forEach(p => { c.goals[p] = { ...c.goals[p], ...saved.goals[p] }; });
    if (saved.monthOverrides) Object.keys(saved.monthOverrides).forEach(m => {
      c.monthOverrides[m] = c.monthOverrides[m] || {};
      Object.keys(saved.monthOverrides[m]).forEach(p => { c.monthOverrides[m][p] = { ...(c.monthOverrides[m][p] || {}), ...saved.monthOverrides[m][p] }; });
    });
    return c;
  }
  function goalsFor(c, month) {
    const g = clone(c.goals);
    const o = c.monthOverrides[month] || {};
    Object.keys(o).forEach(p => { g[p] = { ...g[p], ...o[p] }; });
    return g;
  }
  function manual(month) { return { bonosNavidad: 0, natAdicionales: 0, natAdicionalesValor: 0, ...((get(MANUAL_KEY, {}) || {})[month] || {}) }; }

  // ---------- clasificación de citas ----------
  function isRegistro(c) { return plain(c.servicio).startsWith('registro') || plain(c.estado) === 'registro'; }
  function isCancelled(c) { return c.estadoCita === 'CANCELADA' || /cancel|reserva vencida|reembols/.test(plain(c.estado)); }
  function isNoShow(c) { return c.estadoCita === 'NO_ASISTIO' || /no asisti/.test(plain(c.estado)); }
  function isCourtesy(c) { return c.estadoPago === 'NO_REQUIERE_PAGO' || /cortesia/.test(plain(c.estado)); }
  function isAttended(c) { return c.estadoCita === 'ATENDIDA' || ['atendida', 'sesion atendida', 'cerrada'].includes(plain(c.estado)); }
  function isPaid(c) { return c.estadoPago === 'PAGO_APROBADO'; }
  function patientKey(c) { const p = String(c.telefono || '').replace(/\D/g, '').slice(-10); return p.length >= 7 ? 'p:' + p : 'n:' + plain(c.nombre); }
  function proName(c) {
    if (c.profesional) return c.profesional;
    return (global.PanelProfessionals?.byId?.(c.profesionalId) || {}).nombre || '';
  }
  const ORIGINS = ['Redes-Miguel', 'Captación directa-Michelle', 'Referido-Natalia', 'Institucional'];
  function originOf(c) { return ORIGINS.includes(c.origen) ? c.origen : 'Institucional'; }

  // Primera cita válida de cada paciente (de toda la historia).
  function firstVisits(all) {
    const first = {};
    all.forEach(c => {
      if (!c || c._esEvento || isRegistro(c) || isCancelled(c) || isNoShow(c) || !c.fecha || !c.nombre) return;
      const k = patientKey(c);
      const prev = first[k];
      if (!prev || String(c.fecha) + (c.hora || '') < String(prev.fecha) + (prev.hora || '')) first[k] = c;
    });
    return first;
  }

  // ---------- métricas del mes ----------
  function metrics(month) {
    const all = citas().filter(c => c && !c._esEvento && !isRegistro(c));
    const inMonth = all.filter(c => ym(c.fecha) === month);
    const valid = inMonth.filter(c => !isCancelled(c) && !isNoShow(c) && !isCourtesy(c));
    const cancelled = inMonth.filter(isCancelled);
    const ventasCitas = valid.reduce((s, c) => s + num(c.precio), 0);
    const adic = global.PanelAdditionalServices?.monthSummary?.(month) || { total: 0, items: [] };
    // Ventas = citas + servicios adicionales. El ticket se mide solo con las citas.
    const ventas = ventasCitas + adic.total;
    const withPrice = valid.filter(c => num(c.precio) > 0);
    const ticket = withPrice.length ? ventasCitas / withPrice.length : 0;
    const natAdic = global.PanelAdditionalServices?.forProfessionalName?.(month, /natalia/i) || { count: 0, valor: 0 };
    const denom = inMonth.filter(c => !isCourtesy(c)).length;
    const cancelacion = denom ? cancelled.length / denom * 100 : 0;

    const referidos = global.PanelReferralPayments?.items?.(month + '-01', month + '-31')?.filter(x => !x.extra) || [];
    const first = firstVisits(all);
    const nuevos = Object.values(first).filter(c => ym(c.fecha) === month).map(c => {
      // Origen: el de la primera cita; si no lo tiene, el que tenga otra cita del paciente.
      let origen = c.origen;
      if (!ORIGINS.includes(origen)) {
        const k = patientKey(c);
        const other = all.find(x => patientKey(x) === k && ORIGINS.includes(x.origen));
        origen = other ? other.origen : 'Institucional';
      }
      // Si en sus citas del mes ya se anotó un pago por referido, ese pago reemplaza la comisión automática.
      const k2 = patientKey(c);
      const conReferido = referidos.find(x => patientKey(x.cita) === k2) || null;
      return { cita: c, nombre: c.nombre, fecha: c.fecha, origen, pagada: isPaid(c), conReferido };
    });
    const nuevosPagados = nuevos.filter(n => n.pagada);
    const byOrigin = o => nuevosPagados.filter(n => n.origen === o);
    const autoFee = o => byOrigin(o).filter(n => !n.conReferido).length;
    const referidoDe = name => referidos.filter(x => x.quien === name && !x.entrenadorId && x.pagada);

    const isNat = c => /natalia/i.test(proName(c));
    const natAtendidas = inMonth.filter(c => isNat(c) && isAttended(c));
    const natBienestar = natAtendidas.filter(c => { const d = new Date(String(c.fecha).slice(0, 10) + 'T12:00:00').getDay(); return d === 2 || d === 4; });

    const prev = prevMonth(month);
    const prevValid = all.filter(c => ym(c.fecha) === prev && !isCancelled(c) && !isNoShow(c) && !isCourtesy(c) && num(c.precio) > 0);
    const prevTicket = prevValid.length ? prevValid.reduce((s, c) => s + num(c.precio), 0) / prevValid.length : 0;

    return {
      month, citas: valid.length, ventas, ventasCitas, adicionalesTotal: adic.total, natAdic, ticket, prevTicket, conPrecio: withPrice.length,
      cancelacion, canceladas: cancelled.length, totalCitas: denom,
      nuevos, nuevosPagados, byOrigin, autoFee, referidoDe,
      natAtenciones: natAtendidas.length, natBienestar: natBienestar.length,
      sinOrigen: inMonth.filter(c => !c.origen).length,
      sinProfesional: inMonth.filter(c => !c.profesionalId && !isCancelled(c)).length
    };
  }

  // Nivel alcanzado frente a [mín, obj, sob, bonoObj, bonoSob].
  function level(value, g, lower) {
    const reach = t => (lower ? value <= t : value >= t);
    if (reach(g[2])) return { key: 'sob', label: 'Sobresaliente', color: '#15803d', bonus: Number(g[4]) || 0 };
    if (reach(g[1])) return { key: 'obj', label: 'Objetivo', color: '#22c55e', bonus: Number(g[3]) || 0 };
    if (reach(g[0])) return { key: 'min', label: 'Mínimo', color: '#eab308', bonus: 0 };
    return { key: 'bajo', label: 'Bajo el mínimo', color: '#dc2626', bonus: 0 };
  }

  // ---------- cálculo completo (metas, comisiones, liquidación) ----------
  function compute(month) {
    const c = config();
    const g = goalsFor(c, month);
    const m = metrics(month);
    const man = manual(month);
    const gate = m.ventas >= c.salesGate;
    // Ticket: 10 % del aumento sobre $80.000 por cada atención, con tope mensual. Es un bono: depende de las ventas mínimas.
    const TICKET_BASE = 80000;
    const ticketBonus = Math.min(c.michTicketCap, Math.round(Math.max(0, m.ticket - TICKET_BASE) * m.conPrecio * c.michTicketPct / 100));

    const values = {
      michelle: { citas: m.citas, ventas: m.ventas, captados: m.byOrigin('Captación directa-Michelle').length, cancelacion: m.cancelacion, ticket: m.ticket },
      natalia: { atenciones: m.natAtenciones, adicionales: m.natAdic.count + (Number(man.natAdicionales) || 0) },
      miguel: { redes: m.byOrigin('Redes-Miguel').length }
    };
    const rows = [];
    PEOPLE.forEach(p => Object.keys(g[p.key]).forEach(k => {
      const goal = g[p.key][k];
      const lv = level(values[p.key][k], goal, LOWER_IS_BETTER.includes(k));
      if (p.key === 'michelle' && k === 'ticket') lv.bonus = ticketBonus;
      rows.push({ person: p.name, pkey: p.key, key: k, label: LABELS[p.key][k], value: values[p.key][k], goal, lower: LOWER_IS_BETTER.includes(k), money: MONEY_GOALS.includes(k), pct: k === 'cancelacion', level: lv, bonus: lv.bonus });
    }));

    // Bonos navideños (Michelle, solo el mes del plazo).
    let gift = null;
    if (ym(c.gift.deadline) === month) {
      const units = Number(man.bonosNavidad) || 0;
      gift = { units, goal: c.gift.goal, deadline: c.gift.deadline, amount: units >= c.gift.goal ? c.gift.base + (units - c.gift.goal) * c.gift.extra : 0 };
    }

    const sumBonus = key => rows.filter(r => r.pkey === key).reduce((s, r) => s + r.bonus, 0);
    const michBonusRaw = sumBonus('michelle') + (gift ? gift.amount : 0);
    const bonos = {
      Michelle: gate ? Math.min(c.michBonusCap, michBonusRaw) : 0,
      Natalia: gate ? sumBonus('natalia') : 0,
      Miguel: gate ? sumBonus('miguel') : 0
    };

    // Comisiones: siempre se pagan.
    const fee = c.newPatientFee;
    const ticketBase = m.prevTicket;
    const ticketIncrease = ticketBase > 0 ? Math.max(0, m.ticket - ticketBase) * m.conPrecio : 0;
    const comisiones = {
      Michelle: [
        { label: `Pacientes nuevos captados × ${money(fee)}`, count: m.autoFee('Captación directa-Michelle'), amount: m.autoFee('Captación directa-Michelle') * fee },
      ],
      Natalia: [
        { label: `Referidos que pagaron su 1.ª cita × ${money(fee)}`, count: m.autoFee('Referido-Natalia'), amount: m.autoFee('Referido-Natalia') * fee },
        { label: `${c.natAddPct}% de sus servicios adicionales`, detail: `Vendido: ${money(m.natAdic.valor + (Number(man.natAdicionalesValor) || 0))}${Number(man.natAdicionalesValor) ? ' (incluye lo anotado a mano)' : ''}`, amount: Math.round((m.natAdic.valor + (Number(man.natAdicionalesValor) || 0)) * c.natAddPct / 100) }
      ],
      Miguel: [
        { label: `Pacientes de redes que pagaron su 1.ª cita × ${money(fee)}`, count: m.autoFee('Redes-Miguel'), amount: m.autoFee('Redes-Miguel') * fee }
      ]
    };
    Object.keys(comisiones).forEach(name => {
      const list = m.referidoDe(name);
      if (list.length) comisiones[name].push({ label: 'Pagos por referido anotados en las citas', detail: list.map(x => x.cita.nombre).join(', '), count: list.length, amount: list.reduce((s, x) => s + x.monto, 0) });
    });

    const ft = global.PanelFunctionalTraining?.getMonthlyShare?.(month) || null;
    const funcional = ft ? ft.parteEntrenadora : 0;

    const payout = ['Michelle', 'Natalia', 'Miguel'].map(name => {
      const com = comisiones[name].reduce((s, x) => s + x.amount, 0);
      const fijo = Number(c.fixed[name]) || 0;
      const fun = name === 'Natalia' ? funcional : 0;
      return { name, fijo, bono: bonos[name], comision: com, funcional: fun, total: fijo + bonos[name] + com + fun };
    });

    return { month, c, g, m, man, gate, ticketBonus, rows, gift, bonos, michBonusRaw, comisiones, ft, payout };
  }

  // ---------- lo que Finanzas descuenta ----------
  // Comisión automática por paciente nuevo del equipo, en la fecha de su primera cita. No cambia meses anteriores a diciembre de 2026.
  const AUTO_START = '2026-12';
  function autoReferrals(from, to) {
    const out = [], fee = config().newPatientFee, day = c => String(c.fecha).slice(0, 10);
    let mo = ym(from) < AUTO_START ? AUTO_START : ym(from);
    const last = [ym(to), ...citas().map(c => ym(c.fecha)).filter(x => /^\d{4}-\d{2}$/.test(x))].reduce((a, b) => (b > a ? b : a), AUTO_START);
    for (; mo <= ym(to) && mo <= last; mo = nextMonth(mo)) metrics(mo).nuevosPagados.filter(n => !n.conReferido && day(n.cita) >= from && day(n.cita) <= to).forEach(n => {
      const p = PEOPLE.find(x => x.origin === n.origen);
      if (p && fee > 0) out.push({ auto: true, cita: n.cita, fecha: day(n.cita), quien: p.name, entrenadorId: '', tipo: 'valor', valor: fee, monto: fee, pagada: true });
    });
    return out;
  }
  function nextMonth(m) { const [y, n] = m.split('-').map(Number); return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`; }
  // Pago del mes al equipo, sin los referidos que ya se restaron del ingreso.
  function teamCost(month, until) {
    if (month < AUTO_START) return null;
    // Solo lo variable (bonos, comisiones y funcional): los sueldos fijos no se restan aquí.
    const d = compute(month), total = d.payout.reduce((s, p) => s + p.total - (Number(p.fijo) || 0), 0), names = d.payout.map(p => p.name);
    const allItems = global.PanelReferralPayments?.items?.(month + '-01', until) || [];
    const noted = allItems.filter(x => !x.extra && !x.entrenadorId && x.pagada && names.includes(x.quien));
    // Entrenadores y otras personas: ya se restan de lo que entró (no son parte del pago al equipo).
    const entrenadores = allItems.filter(x => !noted.includes(x)).map(x => ({ quien: x.quien, entrenador: !!x.entrenadorId || (k => !!k && !String(k).startsWith('n_'))(global.PanelTrainers?.keyOf?.(x)),
      concepto: x.extra ? (x.cita && x.cita.nombre) || 'Monto agregado' : x.tipo === 'plan' ? `Plan ${x.paquete || ''} de ${(x.cita && x.cita.nombre) || ''}`.replace(/\s+/g, ' ') : `Referido: ${(x.cita && x.cita.nombre) || ''}`,
      fecha: x.fecha || '', monto: x.monto }));
    const refs = autoReferrals(month + '-01', until).concat(noted);
    const already = refs.reduce((s, x) => s + x.monto, 0);
    // Detalle de lo que se descuenta, por persona y concepto (lo que da el total).
    const detail = d.payout.map(p => ({
      name: p.name,
      items: d.comisiones[p.name].filter(x => x.amount > 0).map(x => ({ concepto: 'Comisión: ' + x.label, detalle: [x.count ? `${x.count} paciente${x.count === 1 ? '' : 's'}` : '', x.detail || ''].filter(Boolean).join(' · '), monto: x.amount }))
        .concat(p.bono > 0 ? [{ concepto: 'Bono por metas del mes', detalle: '', monto: p.bono }] : [])
        .concat(p.funcional > 0 ? [{ concepto: 'Entrenamiento funcional (su parte)', detalle: '', monto: p.funcional }] : [])
    })).filter(p => p.items.length);
    const referidos = refs.map(x => ({ quien: x.quien, paciente: (x.cita && x.cita.nombre) || x.paciente || '', fecha: x.fecha || '', monto: x.monto }));
    // Metas y bonos del mes, con los mismos datos del tablero de metas.
    const metas = d.rows.map(r => ({ person: r.person, label: r.label, value: fmtVal(r), min: fmtGoal(r, r.goal[0]), obj: fmtGoal(r, r.goal[1]), sob: fmtGoal(r, r.goal[2]),
      bonoObj: Number(r.goal[3]) || 0, bonoSob: Number(r.goal[4]) || 0, nivel: r.level.label, color: r.level.color, bono: r.bonus }));
    if (d.gift) metas.push({ person: 'Michelle', label: `Bonos navideños (meta ${d.gift.goal} al ${d.gift.deadline.slice(8)} de dic.)`, value: String(d.gift.units), min: '', obj: String(d.gift.goal), sob: '', bonoObj: d.c.gift.base, bonoSob: 0, nivel: d.gift.amount > 0 ? 'Cumplida' : 'Pendiente', color: d.gift.amount > 0 ? '#22c55e' : '#dc2626', bono: d.gift.amount });
    return { total, already, rest: total - already, detail, referidos, entrenadores, metas, gate: d.gate, ventas: d.m.ventas, salesGate: d.c.salesGate };
  }

  // ---------- render ----------
  const fmtVal = r => r.money ? money(r.value) : r.pct ? (Math.round(r.value * 10) / 10) + '%' : String(r.value);
  const fmtGoal = (r, v) => r.money ? money(v) : r.pct ? '≤' + v + '%' : String(v);

  function bar(r) {
    const [min, obj, sob] = r.goal;
    let pct;
    if (r.lower) {
      // Cancelación: 0% es lo mejor; el mínimo aceptable queda a la mitad de la barra.
      const worst = min * 2;
      pct = Math.max(0, Math.min(100, (worst - r.value) / worst * 100));
    } else pct = sob > 0 ? Math.max(0, Math.min(100, r.value / sob * 100)) : 0;
    const mark = v => r.lower ? (min * 2 - v) / (min * 2) * 100 : v / sob * 100;
    const marks = [min, obj].map(v => `<span class="gb-mark" style="left:${Math.min(100, mark(v))}%"></span>`).join('');
    return `<div class="gb-bar"><div class="gb-fill" style="width:${pct}%;background:${r.level.color}"></div>${marks}</div>`;
  }

  function goalRow(r, gate) {
    const bonusTxt = r.bonus ? (gate ? money(r.bonus) : `<s>${money(r.bonus)}</s>`) : '—';
    return `<div class="gb-row">
      <div class="gb-row-top"><span>${esc(r.label)}</span><strong style="color:${r.level.color}">${esc(fmtVal(r))}</strong></div>
      ${bar(r)}
      <div class="gb-row-meta"><span>Mín. ${esc(fmtGoal(r, r.goal[0]))} · Obj. ${esc(fmtGoal(r, r.goal[1]))} · Sobres. ${esc(fmtGoal(r, r.goal[2]))}</span><span class="gb-chip" style="background:${r.level.color}1f;color:${r.level.color}">${esc(r.level.label)}</span><span>Bono: ${bonusTxt}</span></div>
    </div>`;
  }

  function personCard(p, d) {
    const rows = d.rows.filter(r => r.pkey === p.key).map(r => goalRow(r, d.gate)).join('');
    let extra = '';
    if (p.key === 'michelle' && d.gift) {
      const pct = Math.min(100, d.gift.units / d.gift.goal * 100);
      extra += `<div class="gb-row"><div class="gb-row-top"><span>🎁 Bonos navideños (meta ${d.gift.goal} al ${esc(d.gift.deadline.slice(8))} de dic.)</span><strong>${d.gift.units}</strong></div><div class="gb-bar"><div class="gb-fill" style="width:${pct}%;background:${d.gift.units >= d.gift.goal ? '#15803d' : '#eab308'}"></div></div><div class="gb-row-meta"><span>Se registran a mano abajo</span><span>Bono: ${d.gift.amount ? money(d.gift.amount) : '—'}</span></div></div>`;
    }
    if (p.key === 'michelle') {
      const conf = get('confirmaciones_citas_v1', {}) || {};
      let ok = 0, no = 0;
      citas().forEach(c => { const x = conf[c.id]; if (x && ym(c.fecha) === d.month) { if (x.estado === 'confirmo') ok++; else if (x.estado === 'cancelo') no++; } });
      extra += `<div class="gb-info"><span>📲 Recordatorios: confirmaron / cancelaron</span><strong>${ok} / ${no}</strong></div>`;
    }
    if (p.key === 'michelle' || p.key === 'natalia') {
      // M7: semanas de reactivación que le tocaron a esta persona (turno rotativo).
      const rx = (global.PanelReactivation?.monthWeeks ? global.PanelReactivation.monthWeeks(d.month) : []).filter(w => plain(w.responsable) === p.key);
      if (rx.length) {
        const hit = rx.filter(w => w.contactados >= w.size && w.agendados >= w.meta).length;
        const det = rx.map(w => `${w.week.slice(8)}/${w.week.slice(5, 7)}: ${w.contactados}/${w.size} · ${w.agendados} agend.`).join(' — ');
        extra += `<div class="gb-info" title="${esc(det)}"><span>🔁 M7 reactivación (sus semanas: 10 contactados y ≥3 agendan): cumplidas</span><strong>${hit} / ${rx.length}</strong></div>`;
      }
    }
    if (p.key === 'natalia') {
      extra += `<div class="gb-info"><span>🤝 Referidos que pagaron su 1.ª cita</span><strong>${d.m.byOrigin('Referido-Natalia').length}</strong></div>`;
      extra += `<div class="gb-info"><span>🧘 Atenciones de martes y jueves (bienestar)</span><strong>${d.m.natBienestar}</strong></div>`;
    }
    const pay = d.payout.find(x => x.name === p.name);
    return `<div class="gb-card">
      <div class="gb-card-head"><div><b>${esc(p.name)}</b><span>${esc(p.role)}</span></div><div class="gb-card-total">${money(pay.bono + pay.comision)}<small>bonos + comisiones</small></div></div>
      ${rows}${extra}
    </div>`;
  }

  function payoutTable(d) {
    const closed = (get(CLOSE_KEY, {}) || {})[d.month];
    const tr = p => `<tr><td><b>${esc(p.name)}</b></td><td>${money(p.fijo)}</td><td>${money(p.bono)}</td><td>${money(p.comision)}</td><td>${p.name === 'Natalia' ? money(p.funcional) : '—'}</td><td><b>${money(p.total)}</b></td></tr>`;
    const detail = Object.keys(d.comisiones).map(name => d.comisiones[name].map(x => `<div class="gb-det"><span>${esc(name)} · ${esc(x.label)}${x.detail ? ` <small>(${esc(x.detail)})</small>` : ''}</span><b>${money(x.amount)}</b></div>`).join('')).join('');
    const ft = d.ft ? `<div class="gb-det"><span>Natalia · 50% del entrenamiento funcional <small>(recibido en el mes ${money(d.ft.recibido)}, ${d.ft.pagos.length} pago${d.ft.pagos.length === 1 ? '' : 's'})</small></span><b>${money(d.ft.parteEntrenadora)}</b></div>` : '';
    const total = d.payout.reduce((s, p) => s + p.total, 0);
    const closeCtl = closed
      ? `<div class="gb-closed">✅ Mes cerrado el ${esc(new Date(closed.at).toLocaleString('es-CO'))} por ${esc(closed.by)} · total ${money(closed.total)}${canApprove() ? ` <button class="btn btn-ghost btn-sm" onclick="PanelGoalsBoard.reopen('${d.month}')">Reabrir</button>` : ''}</div>`
      : canApprove() ? `<button class="btn btn-teal btn-sm" onclick="PanelGoalsBoard.closeMonth('${d.month}')">Cerrar mes y guardar liquidación</button><span class="gb-muted"> Guarda estos valores como la liquidación aprobada. No crea pagos.</span>` : '<span class="gb-muted">Solo Jessica cierra el mes.</span>';
    return `<div class="gb-section">
      <h3>💵 Liquidación del mes ${d.closedNote || ''}</h3>
      ${d.gate ? `<div class="gb-ok">Ventas del mes ${money(d.m.ventas)}${d.m.adicionalesTotal ? ` (incluye ${money(d.m.adicionalesTotal)} de servicios adicionales)` : ''}: supera el mínimo de ${money(d.c.salesGate)}, así que se pagan bonos.</div>` : `<div class="gb-warn">Ventas del mes ${money(d.m.ventas)}, por debajo de ${money(d.c.salesGate)}: <b>los bonos quedan en $0</b>. Las comisiones se pagan igual.</div>`}
      <div style="overflow:auto"><table class="gb-table"><thead><tr><th>Persona</th><th>Fijo</th><th>Bonos</th><th>Comisiones</th><th>Funcional</th><th>Total</th></tr></thead><tbody>${d.payout.map(tr).join('')}<tr class="gb-tot"><td>Total</td><td colspan="4"></td><td>${money(total)}</td></tr></tbody></table></div>
      ${d.michBonusRaw > d.c.michBonusCap && d.gate ? `<div class="gb-muted">Los bonos de Michelle suman ${money(d.michBonusRaw)} y se limitan al tope de ${money(d.c.michBonusCap)}.</div>` : ''}
      <details class="gb-details"><summary>Ver detalle de comisiones</summary>${detail}${ft}</details>
      <div style="margin-top:10px">${closeCtl}</div>
    </div>`;
  }

  function newPatientsList(d) {
    if (!d.m.nuevos.length) return '<div class="gb-muted">No hay pacientes nuevos este mes.</div>';
    const who = { 'Redes-Miguel': 'Miguel', 'Captación directa-Michelle': 'Michelle', 'Referido-Natalia': 'Natalia', 'Institucional': '— (sin comisión)' };
    return d.m.nuevos.slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).map(n => `<div class="gb-det"><span><b>${esc(n.nombre)}</b> · ${esc(n.fecha)} · ${esc(global.PanelPatientOrigin?.label?.({ origen: n.origen, origenDetalle: n.cita.origenDetalle }) || n.origen)}${n.cita.origen ? '' : ' <small>(sin origen registrado)</small>'}</span><span>${n.conReferido ? `Pago por referido: <b>${esc(n.conReferido.quien)}</b> ${money(n.conReferido.monto)}${n.conReferido.pagada ? '' : ' (cuando pague la cita)'}` : n.pagada ? `Comisiona: <b>${esc(who[n.origen])}</b>` : '<span style="color:#b45309">1.ª cita sin pago aprobado</span>'} <button class="btn btn-ghost btn-sm" onclick="verDetalle && verDetalle('${esc(n.cita.id)}')">Ver</button></span></div>`).join('');
  }

  function manualForm(d) {
    const man = d.man;
    const dis = canApprove() ? '' : 'disabled';
    return `<details class="gb-details"><summary>✍️ Datos que se registran a mano este mes</summary>
      <div class="gb-form">
        ${d.gift ? `<label>Bonos navideños vendidos<input type="number" min="0" id="gbBonosNavidad" value="${Number(man.bonosNavidad) || 0}" ${dis}></label>` : ''}
        <label>Adicionales de Natalia fuera del panel (cantidad)<input type="number" min="0" id="gbNatAdd" value="${Number(man.natAdicionales) || 0}" ${dis}></label>
        <label>Valor de esos adicionales<input type="number" min="0" id="gbNatAddValor" value="${Number(man.natAdicionalesValor) || 0}" ${dis}></label>
        ${canApprove() ? `<button class="btn btn-teal btn-sm" onclick="PanelGoalsBoard.saveManual('${d.month}')">Guardar</button>` : ''}
      </div>
      <div class="gb-muted">Los servicios adicionales registrados en cada cita (detalle de la cita → Servicios adicionales) se suman solos. Aquí solo se anota lo que no quedó en una cita.</div>
    </details>`;
  }

  function configForm(d) {
    if (!canApprove()) return '';
    const inputs = PEOPLE.map(p => Object.keys(d.g[p.key]).map(k => {
      const g = d.g[p.key][k];
      return `<tr><td>${esc(p.name)} · ${esc(LABELS[p.key][k])}</td>${g.map((v, i) => `<td><input type="number" data-gb-goal="${p.key}.${k}.${i}" value="${v}"></td>`).join('')}</tr>`;
    }).join('')).join('');
    const c = d.c;
    return `<details class="gb-details"><summary>⚙️ Ajustar metas, bonos y reglas (${esc(d.month)})</summary>
      <div style="overflow:auto"><table class="gb-table gb-cfg"><thead><tr><th>Meta</th><th>Mínimo</th><th>Objetivo</th><th>Sobresaliente</th><th>Bono objetivo</th><th>Bono sobresal.</th></tr></thead><tbody>${inputs}</tbody></table></div>
      <div class="gb-form">
        <label>Ventas mínimas para pagar bonos<input type="number" id="gbGate" value="${c.salesGate}"></label>
        <label>Comisión por paciente nuevo<input type="number" id="gbFee" value="${c.newPatientFee}"></label>
        <label>% adicionales Natalia<input type="number" id="gbNatPct" value="${c.natAddPct}"></label>
        <label>% aumento de ticket Michelle<input type="number" id="gbTicketPct" value="${c.michTicketPct}"></label>
        <label>Tope comisión ticket<input type="number" id="gbTicketCap" value="${c.michTicketCap}"></label>
        <label>Tope bonos Michelle<input type="number" id="gbBonusCap" value="${c.michBonusCap}"></label>
        <label>Fijo Natalia<input type="number" id="gbFixNatalia" value="${c.fixed.Natalia}"></label>
        <label>Fijo Miguel<input type="number" id="gbFixMiguel" value="${c.fixed.Miguel}"></label>
        <label>Fijo Michelle<input type="number" id="gbFixMichelle" value="${c.fixed.Michelle}"></label>
      </div>
      <div class="gb-form"><button class="btn btn-teal btn-sm" onclick="PanelGoalsBoard.saveConfig('${d.month}', false)">Guardar solo para ${esc(d.month)}</button><button class="btn btn-ghost btn-sm" onclick="PanelGoalsBoard.saveConfig('${d.month}', true)">Guardar para todos los meses</button></div>
    </details>`;
  }

  function render() {
    const host = $('goalsBoardPanel');
    if (!host) return;
    const month = currentMonth();
    let d;
    try { d = compute(month); } catch (e) { host.innerHTML = `<div class="gb-warn">No se pudo calcular el tablero: ${esc(e.message)}</div>`; return; }
    const closed = (get(CLOSE_KEY, {}) || {})[month];
    const alerts = [];
    if (d.m.sinOrigen) alerts.push(`${d.m.sinOrigen} cita${d.m.sinOrigen === 1 ? '' : 's'} del mes sin origen (cuentan como Institucional)`);
    if (d.m.sinProfesional) alerts.push(`${d.m.sinProfesional} cita${d.m.sinProfesional === 1 ? '' : 's'} del mes sin profesional`);
    host.innerHTML = `<section class="gb-wrap">
      <div class="gb-head"><div><h2>🎯 Metas del equipo · ${esc(month)}</h2><p>Se calcula solo con las citas del panel: origen, profesional, estado y pago. Rojo: bajo el mínimo · amarillo: mínimo · verde: objetivo · verde oscuro: sobresaliente.</p></div>
        <div class="gb-actions"><button class="btn btn-ghost btn-sm" onclick="PanelGoalsBoard.exportCsv()">⬇ Descargar CSV</button></div></div>
      ${alerts.length ? `<div class="gb-warn">⚠️ ${alerts.map(esc).join(' · ')}. Corrígelas para que la liquidación quede bien.</div>` : ''}
      ${closed ? `<div class="gb-closed">Este mes ya está cerrado. Los valores de abajo son los actuales; la liquidación guardada es de ${money(closed.total)}.</div>` : ''}
      <div class="gb-grid">${PEOPLE.map(p => personCard(p, d)).join('')}</div>
      ${payoutTable(d)}
      <details class="gb-details"><summary>👥 Pacientes nuevos del mes y a quién comisionan (${d.m.nuevos.length})</summary>${newPatientsList(d)}</details>
      ${manualForm(d)}
      ${configForm(d)}
    </section>`;
  }

  // ---------- acciones ----------
  function saveManual(month) {
    if (!canApprove()) return;
    const all = get(MANUAL_KEY, {}) || {};
    all[month] = {
      bonosNavidad: Math.max(0, Number($('gbBonosNavidad')?.value) || 0),
      natAdicionales: Math.max(0, Number($('gbNatAdd')?.value) || 0),
      natAdicionalesValor: Math.max(0, Number($('gbNatAddValor')?.value) || 0),
      by: actor(), at: new Date().toISOString()
    };
    put(MANUAL_KEY, all);
    notify('Datos del mes guardados');
    render();
  }

  function saveConfig(month, allMonths) {
    if (!canApprove()) return;
    const saved = get(CFG_KEY, {}) || {};
    const target = {};
    document.querySelectorAll('[data-gb-goal]').forEach(inp => {
      const [p, k, i] = inp.dataset.gbGoal.split('.');
      target[p] = target[p] || {};
      target[p][k] = target[p][k] || [];
      target[p][k][Number(i)] = Number(inp.value) || 0;
    });
    if (allMonths) {
      saved.goals = target;
      if (saved.monthOverrides) delete saved.monthOverrides[month];
      // Un mes con metas propias por defecto (p. ej. diciembre) se respeta salvo que se guarde ese mes.
    } else {
      saved.monthOverrides = saved.monthOverrides || {};
      saved.monthOverrides[month] = target;
    }
    const n = id => Number($(id)?.value);
    saved.salesGate = n('gbGate'); saved.newPatientFee = n('gbFee'); saved.natAddPct = n('gbNatPct');
    saved.michTicketPct = n('gbTicketPct'); saved.michTicketCap = n('gbTicketCap'); saved.michBonusCap = n('gbBonusCap');
    saved.fixed = { Natalia: n('gbFixNatalia'), Miguel: n('gbFixMiguel'), Michelle: n('gbFixMichelle') };
    saved.updatedBy = actor(); saved.updatedAt = new Date().toISOString();
    put(CFG_KEY, saved);
    notify('Metas y reglas guardadas');
    render();
  }

  function closeMonth(month) {
    if (!canApprove()) return;
    const d = compute(month);
    const total = d.payout.reduce((s, p) => s + p.total, 0);
    if (!confirm(`¿Cerrar ${month} con una liquidación total de ${money(total)}? Se guarda como registro; no se crean pagos.`)) return;
    const all = get(CLOSE_KEY, {}) || {};
    all[month] = { at: new Date().toISOString(), by: actor(), total, gate: d.gate, ventas: d.m.ventas, payout: d.payout, metas: d.rows.map(r => ({ persona: r.person, meta: r.label, valor: r.value, nivel: r.level.label, bono: r.bonus })) };
    put(CLOSE_KEY, all);
    notify('Mes cerrado y liquidación guardada');
    render();
  }

  function reopen(month) {
    if (!canApprove() || !confirm(`¿Reabrir ${month}? Se borra el cierre guardado (la liquidación se vuelve a calcular).`)) return;
    const all = get(CLOSE_KEY, {}) || {};
    const prev = all[month];
    delete all[month];
    all._history = (all._history || []).concat(prev ? [{ month, reopenedAt: new Date().toISOString(), by: actor(), previous: prev }] : []).slice(-50);
    put(CLOSE_KEY, all);
    render();
  }

  function csv(month) {
    const d = compute(month);
    const q = v => { const s = String(v == null ? '' : v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [['Mes', 'Persona', 'Indicador', 'Resultado', 'Minimo', 'Objetivo', 'Sobresaliente', 'Nivel', 'Bono'].join(';')];
    d.rows.forEach(r => lines.push([month, r.person, r.label, r.pct ? Math.round(r.value * 10) / 10 : Math.round(r.value), r.goal[0], r.goal[1], r.goal[2], r.level.label, d.gate ? r.bonus : 0].map(q).join(';')));
    if (d.gift) lines.push([month, 'Michelle', 'Bonos navidenos', d.gift.units, '', d.gift.goal, '', d.gift.units >= d.gift.goal ? 'Objetivo' : 'En curso', d.gate ? d.gift.amount : 0].map(q).join(';'));
    lines.push('');
    lines.push(['Mes', 'Persona', 'Fijo', 'Bonos', 'Comisiones', 'Funcional', 'Total'].join(';'));
    d.payout.forEach(p => lines.push([month, p.name, p.fijo, p.bono, p.comision, p.funcional, p.total].map(q).join(';')));
    lines.push('');
    lines.push(['Ventas del mes', Math.round(d.m.ventas), 'Bonos habilitados', d.gate ? 'Si' : 'No'].map(q).join(';'));
    return lines.join('\r\n');
  }

  function exportCsv() {
    const month = currentMonth();
    const blob = new Blob(['﻿' + csv(month)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `metas_equipo_${month}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function injectStyles() {
    if ($('goalsBoardStyles')) return;
    const s = document.createElement('style');
    s.id = 'goalsBoardStyles';
    s.textContent = `.gb-wrap{background:var(--s1);border:1px solid var(--border);border-radius:14px;padding:18px;margin-bottom:18px}
.gb-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.gb-head h2{margin:0;font-family:var(--font-h);font-size:1.1rem}.gb-head p{font-size:.76rem;color:var(--muted);margin:5px 0 12px;max-width:720px}
.gb-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:12px}
.gb-card{border:1px solid var(--border);border-radius:12px;padding:12px;background:var(--s2)}
.gb-card-head{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px}.gb-card-head span{display:block;font-size:.72rem;color:var(--muted)}
.gb-card-total{text-align:right;font-weight:800;color:var(--teal,#0f766e)}.gb-card-total small{display:block;font-size:.65rem;font-weight:400;color:var(--muted)}
.gb-row{padding:8px 0;border-top:1px solid var(--border)}.gb-row-top{display:flex;justify-content:space-between;font-size:.8rem;gap:8px}
.gb-bar{position:relative;height:9px;border-radius:99px;background:rgba(148,163,184,.25);margin:6px 0;overflow:hidden}.gb-fill{height:100%;border-radius:99px}
.gb-mark{position:absolute;top:0;bottom:0;width:2px;background:rgba(15,23,42,.35)}
.gb-row-meta{display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:.68rem;color:var(--muted);align-items:center}
.gb-chip{padding:2px 7px;border-radius:99px;font-weight:700}
.gb-info{display:flex;justify-content:space-between;font-size:.78rem;padding:7px 0;border-top:1px solid var(--border)}
.gb-section{margin-top:16px;border:1px solid var(--border);border-radius:12px;padding:12px}.gb-section h3{margin:0 0 8px;font-size:.95rem}
.gb-table{width:100%;border-collapse:collapse;font-size:.8rem}.gb-table th{text-align:left;color:var(--muted);font-weight:600;padding:6px}.gb-table td{padding:6px;border-top:1px solid var(--border)}
.gb-tot td{font-weight:800}.gb-cfg input{width:100px;padding:5px;border:1px solid var(--border);border-radius:6px;background:var(--s2);color:var(--text)}
.gb-det{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:.78rem;padding:6px 0;border-top:1px solid var(--border);align-items:center}.gb-det small{color:var(--muted)}
.gb-details{margin-top:12px}.gb-details>summary{cursor:pointer;font-size:.82rem;font-weight:700}
.gb-form{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-top:10px}.gb-form label{display:grid;gap:4px;font-size:.74rem;color:var(--muted)}
.gb-form input{padding:7px;border:1px solid var(--border);border-radius:7px;background:var(--s2);color:var(--text);width:170px}
.gb-muted{font-size:.74rem;color:var(--muted);margin-top:6px}
.gb-warn{background:rgba(217,119,6,.08);border:1px solid rgba(217,119,6,.3);color:#b45309;border-radius:9px;padding:8px 11px;font-size:.78rem;margin:8px 0}
.gb-ok{background:rgba(21,128,61,.07);border:1px solid rgba(21,128,61,.25);color:#15803d;border-radius:9px;padding:8px 11px;font-size:.78rem;margin:8px 0}
.gb-closed{background:rgba(37,99,235,.07);border:1px solid rgba(37,99,235,.25);color:#1d4ed8;border-radius:9px;padding:8px 11px;font-size:.78rem;margin:8px 0}`;
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectStyles); else injectStyles();

  const prior = global.renderComisiones;
  if (typeof prior === 'function') {
    global.renderComisiones = function () { const out = prior.apply(this, arguments); setTimeout(render, 0); return out; };
  }

  global.PanelGoalsBoard = Object.freeze({ autoReferrals, teamCost, render, compute, metrics, csv, exportCsv, saveManual, saveConfig, closeMonth, reopen, DEFAULTS });
})(window);
