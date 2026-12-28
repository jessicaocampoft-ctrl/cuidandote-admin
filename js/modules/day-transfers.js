/* Cuidándote Fisioterapia — las transferencias que entraron ese día, junto a cada cita de Hoy.
 *
 * Se piden después de mostrar las citas y solo para Jessica. Nada se guarda sin su toque:
 * "Sí, es este" confirma el pago, lo relaciona y lo anota en la cita (una sola vez, en el
 * servidor). Las propuestas salen de received-payments-match.js.
 */
(function (global) {
  'use strict';
  const FRESH = 10 * 60 * 1000, NO_KEY = 'hoy_no_es_v1';
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const attr = v => encodeURIComponent(String(v == null ? '' : v)).replace(/'/g, '%27');
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const time = t => { const m = /^(\d\d):(\d\d)$/.exec(t || ''); return m ? `${+m[1] % 12 || 12}:${m[2]} ${+m[1] < 12 ? 'a. m.' : 'p. m.'}` : ''; };
  const hour = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? `${+m[1]}:${m[2]}` : ''; };
  const dayName = d => new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const token = () => { try { return TOKEN || ''; } catch (_) { return ''; } };
  const rerender = () => global.PanelDailyControl?.renderDailyControl?.();
  const allowed = () => !!token() && !(typeof global.isAuxAdmin === 'function' && global.isAuxAdmin());
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

  const _days = {};            // fecha -> {pagos, dudas, fallas, at, busy, error, token}
  let _rel = [], _old = false, _saving = '', _calc = { key: null, data: null };

  // ---------- "No es" se recuerda en este equipo ----------
  function noes() { try { return JSON.parse(localStorage.getItem(NO_KEY) || '[]'); } catch (_) { return []; } }
  function addNo(k) { try { localStorage.setItem(NO_KEY, JSON.stringify([...noes().filter(x => x !== k), k].slice(-300))); } catch (_) {} _calc.key = null; }

  // ---------- cargar ----------
  async function load(date) {
    const tk = token(), d = _days[date] = { pagos: [], ...(_days[date]?.token === tk ? _days[date] : {}), busy: true, error: '', token: tk };
    try {
      const q = new URLSearchParams({ action: 'pagosRecibidosDia', dia: date, token: tk });
      const r = await global.PanelApi.fetchJsonWithTimeout(APPS_SCRIPT_URL + '?' + q, {}, 60000);
      if (tk !== token()) return;
      if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudieron buscar las transferencias.');
      if (r.dia !== date) { _old = true; return; }   // el servidor publicado aún no sabe buscar por día
      // Si un banco no respondió, se conserva lo que ya se había visto de ese banco.
      const lost = (r.fallas || []).map(x => x.split(':')[0]), ids = new Set(r.pagos.map(p => p.id));
      Object.assign(d, { pagos: [...r.pagos, ...d.pagos.filter(p => lost.includes(p.banco) && !ids.has(p.id))], dudas: r.dudas, fallas: r.fallas || [], loaded: true });
      _rel = r.relaciones || [];
    } catch (e) { d.error = e.message || 'No se pudieron buscar las transferencias.'; }
    finally { d.busy = false; d.at = Date.now(); _calc.key = null; rerender(); }
  }
  function day(date) {
    if (_old || !allowed()) return null;
    const d = _days[date], stale = !d || d.token !== token() || (!d.busy && date === today() && !_saving && Date.now() - d.at > FRESH);
    if (stale) { if (!d || d.token !== token()) _days[date] = { pagos: [], busy: true, token: token(), at: Date.now() }; setTimeout(() => load(date), d ? 0 : 600); }
    return _days[date];
  }

  // ---------- proponer ----------
  const cita = id => (allData.citas || []).find(c => String(c.id) === String(id));
  function noted(c) { const e = global.PanelDayCash.estado(c); return e.tipo !== 'pago' || !e.falta || e.partes.some(p => p.medio !== 'Quedó debiendo'); }
  function sameMedio(c, p) { const e = global.PanelDayCash.estado(c), m = p.forma === 'tarjeta' ? 'Tarjeta' : p.banco; return [...(e.partes || []), ...(e.otros || [])].some(x => x.medio === m); }
  function proposals(date) {
    const d = day(date); if (!d) return null;
    const citas = (allData.citas || []).filter(c => normDate(c.fecha) === date);
    const key = [date, d.at, _rel.length, noes().length, citas.map(c => c.id + c.estado + c.estadoPago + c.precio).join()].join('|');
    let pay; try { pay = operationsData.pagos; } catch (_) {}
    if (_calc.key === key && _calc.pay === pay) return _calc.data;
    const used = new Set(_rel.map(r => r.pago)), no = new Set(noes()), byCita = {}, rest = [];
    const libres = d.pagos.filter(p => p.estado !== 'DESCARTADO' && !p.propio && !used.has(p.id));
    let found = {};
    if (libres.length) { const all = global.PanelPaymentLinks.collect(); found = global.PanelPaymentMatch.match({ pagos: libres, citas: all.citas.filter(c => !c.noAsistio), paquetes: all.paquetes, sesiones: all.sesiones, relaciones: _rel, conPagadas: true }); }
    libres.forEach(p => {
      const ops = (found[p.id]?.opciones || []).filter(o => o.exact || o.salida || o.who === 'si' || o.who === 'memoria');
      const here = ops.filter(o => o.destinos.every(x => x.tipo === 'cita' && normDate(cita(x.id)?.fecha) === date));
      const open = here.filter(o => o.destinos.every(x => cita(x.id) && !noted(cita(x.id)) && !no.has(p.id + '|' + x.id)));
      open.forEach(o => o.destinos.forEach(x => (byCita[x.id] = byCita[x.id] || []).push({ p, o, otras: open.filter(q => q !== o) })));
      if (open.length) return;
      // Lo que ella ya anotó a mano: primero las citas marcadas con el mismo medio de este pago.
      const hechas = here.filter(o => (o.exact || o.destinos.length > 1) && o.destinos.every(x => noted(cita(x.id)) && !no.has(p.id + '|' + x.id)));
      const ya = hechas.find(o => o.destinos.every(x => sameMedio(cita(x.id), p))) || hechas.find(o => o.destinos.length === 1);
      rest.push({ p, ya, otra: ya ? null : ops.find(o => !here.includes(o)) });
    });
    _calc = { key, pay, data: { byCita, rest, propios: d.pagos.filter(p => p.propio && p.estado !== 'DESCARTADO' && !used.has(p.id)).length } };
    return _calc.data;
  }

  // ---------- pantalla ----------
  const how = p => p.forma === 'tarjeta' ? `con tarjeta (${global.PanelPaymentFees?.names[p.metodo] || 'Nequi'})` : `por ${p.banco}`;
  const said = p => `Entró <b>${money(p.valor)}</b> ${h(how(p))}${p.hora ? ' a las ' + time(p.hora) : ''}${p.nombre ? ', de <b>' + h(p.nombre) + '</b>' : ', sin nombre'}`;
  const fee = p => { const t = global.PanelPaymentFees?.text(p); return t ? `<small>${h(t)}</small>` : ''; };
  const btn = (fn, text, cls) => `<button type="button" class="dt-btn ${cls || ''}" ${_saving ? 'disabled' : ''} onclick="PanelDayTransfers.${fn}">${text}</button>`;
  const who = id => { const c = cita(id); return c ? `${h(c.nombre)} (${hour(c.hora)})` : 'otra cita'; };
  const first = id => h(String(cita(id)?.nombre || '').split(/\s+/).slice(0, 2).join(' '));
  function dif(o, p) {
    const s = o.destinos.reduce((t, x) => t + x.valor, 0);
    if (p.valor > s) return ` Sobran ${money(p.valor - s)}.`;
    return o.dif < 0 ? ` Faltarían ${money(-o.dif)}.` : '';
  }
  function line(c) {
    styles();
    const id = String(c.id), list = proposals(normDate(c.fecha))?.byCita[id] || []; if (!list.length) return '';
    const seen = new Map(); list.forEach(x => { if (!seen.has(x.p.id)) seen.set(x.p.id, []); seen.get(x.p.id).push(x); });
    return [...seen.values()].map(xs => {
      const p = xs[0].p, single = xs.find(x => x.o.destinos.length === 1), combo = xs.find(x => x.o.destinos.length > 1);
      const others = [...new Set(xs.flatMap(x => x.otras).filter(o => o.destinos.length === 1 && o.destinos[0].id !== id && !(combo && combo.o.destinos.some(y => y.id === o.destinos[0].id))).map(o => o.destinos[0].id))];
      if (_saving === p.id) return '<span class="dt"><span>Guardando…</span></span>';
      let text = said(p) + '.', acts = '';
      if (combo) {
        const sum = combo.o.destinos.reduce((t, x) => t + x.valor, 0);
        text += ` Puede cubrir ${combo.o.destinos.map(x => who(x.id)).join(' y ')}: suman ${money(sum)}.${dif(combo.o, p)}`;
        acts += btn(`yes('${attr(p.id)}','${attr(combo.o.destinos.map(x => x.id).join('|'))}')`, combo.o.destinos.length === 2 ? 'Sí, es de los dos' : `Sí, es de los ${combo.o.destinos.length}`, 'yes');
        if (single) acts += btn(`yes('${attr(p.id)}','${attr(id)}')`, `Solo de ${first(id)}`);
      } else {
        if (single.o.hora) text += ` ${single.o.hora.charAt(0).toUpperCase() + single.o.hora.slice(1)}.`;
        if (!single.o.exact && single.o.dif) text += single.o.dif > 0 ? ' El valor es mayor: puede ser de dos personas o de un plan.' : ' El valor no coincide.';
        text += dif(single.o, p);
        if (others.length) text += ` También puede ser de ${others.map(who).join(' o de ')}: elige tú.`;
        acts += btn(`yes('${attr(p.id)}','${attr(id)}')`, others.length ? `Es de ${first(id)}` : 'Sí, es este', others.length ? '' : 'yes');
      }
      return `<span class="dt" data-dt="${h(p.id)}"><span>💸 ${text}${fee(p)}</span><span class="dt-acts">${acts}${btn(`no('${attr(p.id)}','${attr(id)}')`, 'No es')}</span></span>`;
    }).join('');
  }
  function rest(date) {
    styles();
    const d = day(date); if (!d) return '';
    const again = `<button type="button" class="dt-btn" ${d.busy || _saving ? 'disabled' : ''} onclick="PanelDayTransfers.reload('${date}')">Buscar otra vez</button>`;
    if (d.busy && !d.loaded) return '<div class="dt-box"><span class="dt-hint">Buscando las transferencias de este día…</span></div>';
    if (d.error) return `<div class="dt-box"><span class="dt-hint">${h(d.error)}</span> ${again}</div>`;
    const r = proposals(date), mine = d.pagos.filter(p => _rel.some(x => x.pago === p.id && x.destinos.some(y => normDate(cita(y.id)?.fecha) === date)));
    const row = ({ p, ya, otra }) => {
      let t = 'No encontré su cita en este día.', a = '';
      if (ya) { const id = ya.destinos[0].id; t = `Parece el que ya anotaste en la cita de ${ya.destinos.map(x => who(x.id)).join(' y en la de ')}. No se suma otra vez.`; a = btn(`yes('${attr(p.id)}','${attr(ya.destinos.map(x => x.id).join('|'))}',true)`, 'Es ese mismo') + btn(`no('${attr(p.id)}','${attr(id)}')`, 'No es'); }
      else if (otra) { const x = otra.destinos[0], c = x.tipo === 'cita' && cita(x.id); t = x.tipo === 'paquete' ? 'Puede ser un abono a un plan. Relaciónalo en Pagos recibidos.' : c ? `Puede ser de ${h(c.nombre)}, ${h(dayName(normDate(c.fecha)))}.` : t; }
      return `<li data-dt="${h(p.id)}"><span>${said(p)}. ${t}${fee(p)}</span>${a ? `<span class="dt-acts">${a}</span>` : ''}</li>`;
    };
    const done = mine.map(p => { const x = _rel.find(y => y.pago === p.id); return `<li><span>✓ ${said(p)}: ${x.destinos.map(y => who(y.id)).join(' y ')}.${fee(p)}</span><span class="dt-acts">${btn(`undo('${attr(p.id)}')`, 'Deshacer')}</span></li>`; }).join('');
    const nada = !r.rest.length && !done;
    return `<div class="dt-box"><div class="dt-head"><b>Transferencias de este día</b>${again}</div>
      ${(d.fallas || []).map(f => `<p class="dt-hint warn">${h(f)}</p>`).join('')}
      ${r.rest.length ? `<p class="dt-hint">Sin cita asignada (${r.rest.length}):</p><ul>${r.rest.map(row).join('')}</ul>` : ''}${done ? `<p class="dt-hint">Ya relacionadas:</p><ul>${done}</ul>` : ''}
      ${nada ? `<p class="dt-hint">${d.pagos.length ? 'No quedan transferencias sin cita.' : 'No entraron transferencias este día.'}</p>` : ''}${d.dudas ? `<p class="dt-hint">${d.dudas} ${d.dudas === 1 ? 'aviso que no pude leer' : 'avisos que no pude leer'}: míralos en tu correo.</p>` : ''}
      ${r.propios ? `<p class="dt-hint">${r.propios === 1 ? 'Un movimiento parece plata tuya entre tus cuentas' : r.propios + ' movimientos parecen plata tuya entre tus cuentas'} y no se propone.</p>` : ''}</div>`;
  }

  // ---------- guardar ----------
  const post = data => global.PanelApi.fetchJsonWithTimeout(APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action: 'pagosRecibidosRelacion', token: token(), data }) }, 90000);
  function apply(r, ids) {
    (r.citas || []).forEach(x => {
      const c = cita(x.id); if (c) { Object.assign(c, { estado: x.estado, estadoPago: x.estadoPago, estadoCita: x.estadoCita }); if ('pago' in c) c.pago = x.estadoPago; }
      const k = 'no_pago_' + x.id, on = !!kvGet(k);
      if (x.noPago === true && !on) kvSet(k, JSON.stringify({ at: new Date().toISOString(), por: 'Pagos recibidos' })); else if (x.noPago === false && on) kvRemove(k);
    });
    if (r.pagos) { operationsData.pagos = [...r.pagos, ...(operationsData.pagos || []).filter(p => !ids.includes(String(p.CitaID || '')))]; global.PanelPayments?.keepOperationsData?.(); }
    if (r.relaciones) _rel = r.relaciones;
    global.PanelReceivedPayments?.forget?.();
  }
  async function send(p, data, ids, done) {
    _saving = p.id; rerender();
    try {
      const r = await post(data);
      if (!r || !r.ok) throw new Error((r && r.error) || 'No se pudo guardar. Intenta de nuevo.');
      apply(r, ids); if (data.op === 'anotar') p.estado = 'CONFIRMADO';
      notify(r.avisos?.length ? r.avisos.join(' ') : done, r.avisos?.length ? 'warn' : undefined);
    } catch (e) { notify(e.message, 'err'); } finally { _saving = ''; _calc.key = null; rerender(); }
  }
  const find = raw => { const id = decodeURIComponent(raw); for (const d of Object.values(_days)) { const p = d.pagos.find(x => x.id === id); if (p) return p; } return null; };
  function yes(raw, rawIds, solo) {
    const p = find(raw), ids = decodeURIComponent(rawIds).split('|'); if (!p || _saving) return;
    const date = normDate(cita(ids[0])?.fecha), data = proposals(date); if (!data) return;
    const o = solo ? data.rest.find(x => x.p === p)?.ya : (data.byCita[ids[0]] || []).find(x => x.p === p && x.o.destinos.map(y => y.id).sort().join('|') === ids.slice().sort().join('|'))?.o;
    if (!o) { notify('La propuesta cambió. Mírala otra vez.', 'warn'); return rerender(); }
    const destinos = o.destinos.map(x => ({ id: x.id, valor: x.valor, cubierto: Number(global.PanelPackageIncome?.abonoCovers?.(cita(x.id)) || 0) }));
    return send(p, { op: 'anotar', pago: p.id, destinos, solo: !!solo }, ids, solo ? 'Relacionado. No se sumó otro pago' : ids.length > 1 ? 'Pago anotado en las dos citas' : 'Pago anotado');
  }
  function no(raw, rawId) { addNo(decodeURIComponent(raw) + '|' + decodeURIComponent(rawId)); rerender(); }
  function undo(raw) {
    const p = find(raw), r = p && _rel.find(x => x.pago === p.id); if (!r || _saving) return;
    return send(p, { op: 'deshacer', pago: p.id }, r.destinos.map(x => String(x.id)), 'Deshecho');
  }
  function reload(date) { const d = _days[date]; if (d?.busy) return; load(date); rerender(); }

  function styles() {
    if (document.getElementById('dayTransfersStyles')) return; const s = document.createElement('style'); s.id = 'dayTransfersStyles';
    s.textContent = `.dt{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;font-size:.8rem;color:var(--text);background:rgba(4,120,87,.09);border-radius:10px;padding:9px 12px}.dt>span:first-child,.dt-box li>span:first-child{flex:1 1 280px;overflow-wrap:anywhere}.dt small,.dt-box small{display:block;color:var(--muted);margin-top:2px;font-size:.74rem}
      .dt-acts{display:flex;flex-wrap:wrap;gap:6px}.dt-btn{border:1.5px solid var(--border);background:var(--s1);color:var(--text);border-radius:99px;padding:7px 13px;font:600 .74rem var(--font-b);cursor:pointer}.dt-btn.yes{background:#047857;border-color:#047857;color:#fff}.dt-btn:disabled{opacity:.55;cursor:default}
      .dt-box{border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-top:8px;font-size:.8rem}.dt-head{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}.dt-box ul{list-style:none;margin:0;padding:0}.dt-box li{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;padding:8px 0;border-top:1px dashed var(--border)}.dt-hint{color:var(--muted);font-size:.76rem;margin:6px 0}.dt-hint.warn{color:#b45309}
      .rp-fee{font-size:.78rem;color:var(--muted)}`;
    document.head.appendChild(s);
  }
  global.PanelDayTransfers = Object.freeze({ line, rest, yes, no, undo, reload, _state: () => ({ days: _days, rel: _rel }) });
})(typeof window !== 'undefined' ? window : globalThis);
