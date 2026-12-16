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
 *   - Pago por sesión: cada cita cuenta por su valor.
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

  // Dinero que suma cada paquete, con su fecha.
  function entries(p) {
    if (!isNew(p)) { const v = num(p.precio); return v && boughtOn(p) ? [{ fecha: boughtOn(p), valor: v }] : []; }
    if (perSession(p)) return [];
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
  function receivedForHome(from, to) { return sum(packages().filter(isNew), from, to) + gifts(from, to); }

  // Función que da el valor de cada cita como ingreso.
  function valuer(opts) {
    const ids = new Set();
    packages().forEach(p => {
      if (isNew(p) ? perSession(p) : (opts?.home || !num(p.precio))) return;
      [...(p.consumoCitas || []), ...(p.reservasCitas || [])].forEach(x => ids.add(String(x.id)));
    });
    // La cita pagada con un bono regalo ya entró cuando se vendió el bono.
    (global.PanelGiftVouchers?.coveredIds?.() || []).forEach(id => ids.add(String(id)));
    return c => ids.has(String(c.id)) && normDate(c.fecha) >= START ? 0 : num(c.precio);
  }

  global.PanelPackageIncome = Object.freeze({ START, entries, received, receivedForHome, valuer });
})(window);
