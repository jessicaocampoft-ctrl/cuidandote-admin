/* Cuidándote Fisioterapia — lo que descuenta Nequi Negocios y lo que llega. Solo informa.
 *
 * Es un estimado para mirar: la cita queda pagada por el valor completo y aquí no se crea
 * ningún gasto ni cambian ingresos, comisiones del equipo, metas o incentivos.
 * Si Nequi cambia las tarifas, se AGREGA otra entrada con su fecha en RATES: los pagos
 * anteriores siguen con la que tenían.
 */
(function (global) {
  'use strict';
  const RATES = [
    { desde: '2026-10-01', iva: 0.19, retencion: 0.015, // la retención solo aplica a tarjeta
      comision: { breb: 0, datafono: 0.0199, link_tarjeta: 0.0199, link_cuenta: 0.015, link_pse: 0.0269 } }
  ];
  const CARD = ['datafono', 'link_tarjeta'];
  const NAMES = { breb: 'QR o llave', datafono: 'datáfono', link_tarjeta: 'link de pago', link_cuenta: 'link de pago', link_pse: 'link de pago (PSE)' };
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');

  // null = no aplica (no entró por Nequi) · {conocido:false} = no se sabe el descuento, no se supone cero.
  function calc(p) {
    if (!p || p.banco !== 'Nequi') return null;
    const cobrado = Number(p.valor) || 0, rate = RATES.filter(r => r.desde <= String(p.fecha || '')).sort((a, b) => b.desde.localeCompare(a.desde))[0];
    const pct = rate && Object.prototype.hasOwnProperty.call(rate.comision, p.metodo || '') ? rate.comision[p.metodo] : null;
    if (pct == null) return { conocido: false, cobrado };
    const comision = Math.round(cobrado * pct * (1 + rate.iva)), retencion = CARD.includes(p.metodo) ? Math.round(cobrado * rate.retencion) : 0;
    return { conocido: true, cobrado, comision, retencion, llega: cobrado - comision - retencion };
  }
  function text(p) {
    const f = calc(p); if (!f) return '';
    if (!f.conocido) return 'Descuento de Nequi por confirmar';
    if (!f.comision && !f.retencion) return 'Sin descuento de Nequi';
    return `Te llegan ${money(f.llega)} (estimado): comisión con IVA ${money(f.comision)}${f.retencion ? ` y retención ${money(f.retencion)}` : ''}`;
  }
  function total(list) {
    const t = { cobrado: 0, comision: 0, retencion: 0, llega: 0, dudosos: 0, conDescuento: 0 };
    list.forEach(p => { const f = calc(p); if (!f) return; if (!f.conocido) { t.dudosos++; return; } ['cobrado', 'comision', 'retencion', 'llega'].forEach(k => { t[k] += f[k]; }); if (f.comision || f.retencion) t.conDescuento++; });
    return t;
  }
  function monthHtml(list) {
    const t = total(list); if (!t.cobrado && !t.dudosos) return '';
    const cell = (a, b) => `<div class="team-stat"><small>${a}</small><strong>${b}</strong></div>`;
    return `<div class="rp-box" id="nequiFeesBox"><h2>Descuentos de Nequi este mes</h2>
      <p class="team-muted" style="margin-bottom:10px">Estimado sobre los pagos confirmados. No cambia tus ingresos ni crea gastos.</p>
      <div class="team-stats">${cell('Cobrado por Nequi', money(t.cobrado))}${cell('Comisión con IVA', money(t.comision))}${cell('Retención', money(t.retencion))}${cell('Te llega', money(t.llega))}</div>
      <p class="team-muted">La retención es un anticipo de tu impuesto, no un costo. La comisión puede volver: Nequi avisó que devolvió la de noviembre.${t.dudosos ? ` Hay ${t.dudosos} ${t.dudosos === 1 ? 'pago' : 'pagos'} con descuento por confirmar, sin sumar aquí.` : ''}</p></div>`;
  }
  global.PanelPaymentFees = Object.freeze({ calc, text, total, monthHtml, names: NAMES });
})(typeof window !== 'undefined' ? window : globalThis);
