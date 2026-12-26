/* Cuidándote Fisioterapia — cómo cuentan los paquetes en el ingreso.
 *
 * Desde START, sin cambiar nada de lo anterior:
 *   - Paquete comprado desde START, o cargado después con sus abonos y fechas
 *     (porAbonos) aunque se haya comprado antes: cada abono cuenta el día que entra y sus
 *     citas no se suman aparte.
 *   - Paquete anterior guardado con precio: ya se sumó completo al comprarlo,
 *     así que sus citas desde START no se vuelven a sumar.
 *   - Paquete anterior sin precio: se sigue contando cita por cita hasta que
 *     termine; sus abonos no se suman, para no contarlo dos veces.
 *   - Pago por sesión: cada cita cuenta por su valor. Un abono marcado saldoFavor
 *     (también en un paquete anterior sin precio) cuenta el día que entra y paga las
 *     citas del plan desde esa fecha, en orden; esas citas ya no suman otra vez.
 *     Los abonos guardados antes sin esa marca siguen contando como siempre.
 * Solo calcula: no modifica paquetes ni citas.
 */
(function (global) {
  'use strict';

  const START = '2026-12-01';
  const num = v => Number(parsePrecio(v || 0)) || 0;
  const packages = () => { try { return global._getPkAsignados?.() || []; } catch (_) { return []; } };
  const boughtOn = p => (p.fechaCompra ? normDate(p.fechaCompra) : '') || '';
  const isNew = p => !!p.porAbonos || boughtOn(p) >= START;
  const perSession = p => p.modalidadPago === 'PAGO_POR_SESION';

  const byCredit = p => perSession(p) || (!isNew(p) && !num(p.precio));
  const citasAll = () => { try { return (typeof allData !== 'undefined' && allData.citas) || []; } catch (_) { return []; } };
  const linkedIds = p => new Set([...(p.consumoCitas || []), ...(p.reservasCitas || [])].map(x => String(x.id)));
  const favor = p => (p.abonos || []).filter(a => a.saldoFavor).map(a => ({ fecha: normDate(a.fecha), valor: Number(a.valor) || 0, noCubre: a.noCubre || [] })).filter(a => a.valor > 0 && a.fecha >= START);
  // Citas del plan que ya tienen un pago propio: un abono nuevo no las vuelve a pagar.
  function paidIds(p) {
    let rows = []; try { rows = operationsData.pagos || []; } catch (_) {}
    const mine = linkedIds(p);
    return [...new Set(rows.filter(r => mine.has(String(r.CitaID)) && ['PAGO_APROBADO', 'Aprobado'].includes(r.EstadoPago) && !/^Sin especificar/.test(r.MedioPago || '')).map(r => String(r.CitaID)))];
  }
  // Reparte el saldo a favor entre las citas, de la primera a la última.
  function creditOf(p) {
    const abonos = byCredit(p) ? favor(p) : [], covered = {}, sum = abonos.reduce((t, a) => t + a.valor, 0);
    if (!sum) return { covered, left: 0, total: 0 };
    const mine = linkedIds(p), skip = new Set(abonos.flatMap(a => a.noCubre));
    let left = sum;
    const pool = abonos.sort((a, b) => a.fecha.localeCompare(b.fecha)).map(a => ({ ...a }));
    citasAll().filter(c => mine.has(String(c.id)) && !skip.has(String(c.id)) && c.estadoCita !== 'CANCELADA' && !/cancel|no asisti/i.test(String(c.estado || '')))
      .sort((a, b) => (normDate(a.fecha) + (a.hora || '')).localeCompare(normDate(b.fecha) + (b.hora || '')))
      .forEach(c => {
        const price = Number(p.valorPorSesion) || num(c.precio); let need = price;
        pool.forEach(a => { if (need > 0 && a.valor > 0 && a.fecha <= normDate(c.fecha)) { const u = Math.min(need, a.valor); a.valor -= u; need -= u; left -= u; } });
        if (need < price) covered[String(c.id)] = { valor: price - need, completa: need === 0 };
      });
    return { covered, left, total: sum };
  }
  const coveredMap = () => Object.assign({}, ...packages().map(p => creditOf(p).covered));
  function abonoCovers(cita) { return coveredMap()[String(cita?.id)]?.valor || 0; }

  // Dinero que suma cada paquete, con su fecha.
  function entries(p) {
    if (byCredit(p)) return favor(p).map(a => ({ fecha: a.fecha, valor: a.valor }));
    if (!isNew(p)) { const v = num(p.precio); return v && boughtOn(p) ? [{ fecha: boughtOn(p), valor: v }] : []; }
    const out = (Array.isArray(p.abonos) ? p.abonos : []).map(a => ({ fecha: normDate(a.fecha), valor: Number(a.valor) || 0 })).filter(a => a.fecha && a.valor > 0);
    // El primer pago, hecho al crear el paquete, no queda en el historial de abonos.
    const rest = Number(p.abonado || 0) - out.reduce((s, a) => s + a.valor, 0);
    if (rest > 0) out.push({ fecha: boughtOn(p), valor: rest });
    // Lo recibido antes de START queda anotado, pero no cambia meses anteriores.
    return out.filter(a => a.fecha >= START);
  }
  function sum(list, from, to) {
    return list.reduce((s, p) => s + entries(p).filter(a => a.fecha >= from && a.fecha <= to).reduce((t, a) => t + a.valor, 0), 0);
  }
  // Los bonos regalo cuentan el día que se venden (PanelGiftVouchers).
  const gifts = (from, to) => global.PanelGiftVouchers?.received?.(from, to) || 0;
  function received(from, to) { return sum(packages(), from, to) + gifts(from, to); }
  // Inicio nunca sumó el precio de los paquetes anteriores: solo suma los nuevos.
  function receivedForHome(from, to) { return sum(packages().filter(p => isNew(p) || byCredit(p)), from, to) + gifts(from, to); }

  // Función que da el valor de cada cita como ingreso.
  function valuer(opts) {
    const ids = new Set();
    packages().forEach(p => {
      if (isNew(p) ? perSession(p) : (opts?.home || !num(p.precio))) return;
      [...(p.consumoCitas || []), ...(p.reservasCitas || [])].forEach(x => ids.add(String(x.id)));
    });
    // La cita pagada con un bono regalo ya entró cuando se vendió el bono.
    (global.PanelGiftVouchers?.coveredIds?.() || []).forEach(id => ids.add(String(id)));
    const credit = coveredMap();
    return c => {
      if (normDate(c.fecha) < START) return num(c.precio);
      const paid = credit[String(c.id)];
      return ids.has(String(c.id)) || paid?.completa ? 0 : Math.max(0, num(c.precio) - (paid?.valor || 0));
    };
  }

  global.PanelPackageIncome = Object.freeze({ START, entries, received, receivedForHome, valuer, byCredit, creditOf, abonoCovers, paidIds });
})(window);
