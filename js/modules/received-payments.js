/* Cuidándote Fisioterapia — pagos que entran por Bancolombia y Nequi.
 *
 * Pestaña "Pagos recibidos" dentro de Gestión financiera. El servidor lee los avisos
 * que llegan al Gmail de Jessica y propone los pagos; aquí ella los marca, corrige el
 * nombre y confirma. Se guardan en la hoja PagosRecibidos, con el id del correo.
 * Solo ingresos. No suma en Finanzas: es para comparar. Relacionar cada pago con su cita
 * está en received-payments-links.js.
 */
(function (global) {
  'use strict';

  const BANKS = [['bancolombia', 'Bancolombia'], ['nequi', 'Nequi']];
  const CHUNK = 25, MAX_PAGES = 40;
  const FORMS = { tarjeta: 'Tarjeta', venta: 'Venta', transferencia: 'Transferencia' };
  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = v => '$' + (Number(v) || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const sum = l => l.reduce((s, p) => s + (Number(p.valor) || 0), 0);
  const token = () => { try { return TOKEN || ''; } catch (_) { return ''; } };
  function isAssistant() { try { return plain(currentAdminUser?.rol).includes('aux'); } catch (_) { return false; } }
  // Hoy en Bogotá, aunque el equipo tenga otra zona.
  const bogotaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  let S = fresh('');
  let _run = 0;
  function fresh(month) {
    return { token: token(), month, loaded: false, busy: '', error: '', rows: new Map(), dudas: new Map(), checks: new Map(), names: new Map(), editing: '', query: '', searched: false, showDiscarded: false, relaciones: null };
  }

  // ---------- datos ----------
  const all = () => [...S.rows.values()];
  const by = estado => all().filter(p => p.estado === estado).sort((a, b) => (b.fecha + b.hora).localeCompare(a.fecha + a.hora));
  const twinKey = p => [p.banco, p.valor, p.fecha, p.hora, plain(p.nombre)].join('|');
  function twins() { const n = {}; all().filter(p => p.estado !== 'DESCARTADO').forEach(p => { const k = twinKey(p); n[k] = (n[k] || 0) + 1; }); return n; }
  const checked = (p, n) => S.checks.has(p.id) ? S.checks.get(p.id) : !p.propio && (n[twinKey(p)] || 0) < 2;
  const nameOf = p => S.names.has(p.id) ? S.names.get(p.id) : p.nombre;

  function get(action, extra) {
    const q = new URLSearchParams({ action, token: token(), ...extra });
    return global.PanelApi.fetchJsonWithTimeout(global.PanelConfig.APPS_SCRIPT_URL + '?' + q, {}, 90000);
  }
  function ok(d) { if (!d || !d.ok) throw new Error(d?.error || 'No se pudo completar. Intenta de nuevo.'); return d; }

  async function load(month) {
    const run = ++_run, query = S.month === month ? S.query : '';
    S = fresh(month); S.query = query; S.busy = 'Cargando…'; render();
    try {
      const d = ok(await get('pagosRecibidos', { mes: month }));
      if (run !== _run) return;
      d.pagos.forEach(p => S.rows.set(p.id, p)); S.relaciones = d.relaciones || null; S.loaded = true;
    } catch (e) { if (run !== _run) return; S.error = e.message; }
    S.busy = ''; render();
  }

  async function fetchNotices() {
    if (S.busy || !S.loaded) return;
    const run = _run; S.error = ''; S.dudas.clear();
    let found = 0;
    for (const [key, label] of BANKS) {
      let page = '', n = 0;
      try {
        do {
          S.busy = `Leyendo avisos de ${label}…${found ? ` ${found} encontrados` : ''}`; render();
          const d = ok(await get('pagosRecibidosBuscar', { mes: S.month, fuente: key, pagina: page }));
          if (run !== _run) return;
          d.propuestas.forEach(p => { if (!S.rows.has(p.id)) { S.rows.set(p.id, p); found++; } });
          d.dudas.forEach(x => S.dudas.set(x.id, x));
          page = d.siguiente; n++;
        } while (page && n < MAX_PAGES);
        if (page) S.error = `Hay más avisos de ${label} de los que se alcanzaron a leer. Vuelve a traerlos después de confirmar estos.`;
      } catch (e) {
        if (run !== _run) return;
        S.error = `${S.error ? S.error + ' ' : ''}${label}: ${e.message}`;
      }
    }
    S.busy = ''; S.searched = true; render();
    if (!S.error) notify(found ? `${found} ${found === 1 ? 'pago nuevo' : 'pagos nuevos'} por confirmar` : 'No hay pagos nuevos');
  }

  // list = [{id, estado, nombre?}]
  async function save(list, done) {
    if (S.busy || !list.length) return;
    const run = _run; let saved = 0; const failed = [];
    S.error = '';
    try {
      for (let i = 0; i < list.length; i += CHUNK) {
        S.busy = list.length > CHUNK ? `Guardando ${saved} de ${list.length}…` : 'Guardando…'; render();
        const part = list.slice(i, i + CHUNK);
        const d = ok(await global.PanelApi.fetchJsonWithTimeout(global.PanelConfig.APPS_SCRIPT_URL, {
          method: 'POST', body: JSON.stringify({ action: 'pagosRecibidosGuardar', token: token(), data: { pagos: part } })
        }, 90000));
        if (run !== _run) return;
        part.forEach(x => {
          if (!d.guardados.includes(x.id)) { failed.push(x.id); return; }
          const p = S.rows.get(x.id); if (!p) return;
          p.estado = x.estado; if ('nombre' in x) p.nombre = x.nombre;
          S.checks.delete(x.id); S.names.delete(x.id); saved++;
        });
      }
      S.editing = '';
      if (failed.length) S.error = `${failed.length} no se pudieron guardar. Siguen en la lista.`;
      else notify(done);
    } catch (e) {
      if (run !== _run) return;
      S.error = `${saved ? `Se guardaron ${saved}. ` : ''}${e.message}`;
    }
    S.busy = ''; render();
  }
  // Confirma y, en el mismo paso, relaciona cada pago con la cita que se veía elegida.
  async function confirmAll(list) {
    const S0 = S, rel = links()?.chosen(list.map(p => p.id)) || [];
    await save(list.map(x => item(x, 'CONFIRMADO')), list.length === 1 ? 'Pago confirmado' : `${list.length} pagos confirmados`);
    if (S !== S0) return;
    const go = rel.filter(r => S.rows.get(r.pago)?.estado === 'CONFIRMADO'); if (!go.length) return;
    const before = S.error, r = await links().linkMany(go); if (S !== S0) return;
    S.error = [before, r.bad.length ? `Los pagos quedaron confirmados, pero ${go.length - r.n} ${go.length - r.n === 1 ? 'no se pudo relacionar' : 'no se pudieron relacionar'}: ${r.bad[0]}` : ''].filter(Boolean).join(' ');
    if (!S.error) notify(`${r.n} ${r.n === 1 ? 'pago relacionado con su cita' : 'pagos relacionados con su cita'}`);
    render();
  }
  // Lo que usa received-payments-links.js para mostrar y guardar relaciones.
  const links = () => global.PanelPaymentLinks;
  const ctx = () => ({ S, render, notify, money, dayName, time, label, detail, today: bogotaToday, post: data => global.PanelApi.fetchJsonWithTimeout(global.PanelConfig.APPS_SCRIPT_URL, {
    method: 'POST', body: JSON.stringify({ action: 'pagosRecibidosRelacion', token: token(), data })
  }, 90000) });
  const clean = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const item = (p, estado) => ({ id: p.id, estado, nombre: clean(nameOf(p)) });

  // ---------- pantalla ----------
  function styles() {
    if ($('receivedPaymentsStyles')) return;
    const st = document.createElement('style'); st.id = 'receivedPaymentsStyles';
    st.textContent = `
      .rp-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
      .rp-month{font-family:var(--font-h);font-size:1.3rem;min-width:170px;text-align:center}
      .rp-month::first-letter{text-transform:uppercase}
      .rp-box{padding:16px;border-radius:16px;background:var(--s1);border:1px solid var(--border);margin-bottom:16px}
      .rp-box h2{font-family:var(--font-h);font-size:1.35rem;margin-bottom:4px}
      .rp-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--border)}
      .rp-row.simple{grid-template-columns:minmax(0,1fr) auto auto}
      .rp-row input[type=checkbox]{width:20px;height:20px;accent-color:var(--primary)}
      .rp-name{font-weight:600;overflow-wrap:anywhere}
      .rp-input{width:100%;max-width:340px;background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font:inherit;padding:7px 10px}
      .rp-value{font-family:var(--font-m);font-weight:600;white-space:nowrap}
      .rp-day{display:flex;justify-content:space-between;gap:10px;margin-top:16px;padding-bottom:6px;font-weight:600}
      .rp-tag{display:inline-block;font-size:.74rem;padding:2px 8px;border-radius:99px;background:rgba(217,119,6,.14);color:var(--warn);margin-top:3px}
      .rp-note{padding:11px 13px;border-radius:12px;margin-bottom:14px;font-size:.88rem;background:var(--s2)}
      .rp-note.err{background:rgba(220,38,38,.1);color:var(--err)}
      .rp-acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
      @media(max-width:640px){.rp-row{grid-template-columns:auto minmax(0,1fr) auto}.rp-row.simple{grid-template-columns:minmax(0,1fr) auto}.rp-acts{grid-column:1/-1}}
    `;
    document.head.appendChild(st);
  }
  const monthName = m => new Date(m + '-15T12:00:00').toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  const dayName = d => new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = t => { const m = /^(\d\d):(\d\d)$/.exec(t || ''); return m ? `${+m[1] % 12 || 12}:${m[2]} ${+m[1] < 12 ? 'a. m.' : 'p. m.'}` : 'Sin hora'; };
  function shift(n) { const [y, m] = S.month.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); }
  const detail = p => [time(p.hora), p.banco, FORMS[p.forma] || '', p.origen ? 'desde ' + p.origen : ''].filter(Boolean).map(h).join(' · ') + feeLine(p);
  const feeLine = p => { const t = global.PanelPaymentFees?.text(p); return t ? `<div class="rp-fee">${h(t)}</div>` : ''; };
  const label = p => p.nombre || (p.forma === 'tarjeta' ? 'Pago con tarjeta, sin nombre' : 'Sin nombre');
  const btn = (act, text, id, cls) => `<button type="button" class="btn ${cls || 'btn-ghost'} btn-sm" data-rp="${act}"${id ? ` data-id="${h(id)}"` : ''}${S.busy ? ' disabled' : ''}>${text}</button>`;

  function proposalsHtml() {
    const list = by('PENDIENTE'); if (!list.length) return S.searched && !S.error ? '<div class="rp-note">No hay pagos nuevos por confirmar en este mes.</div>' : '';
    const n = twins(), marked = list.filter(p => checked(p, n)), withCita = (links()?.chosen(marked.map(p => p.id)) || []).length;
    return `<div class="rp-box"><h2>Por confirmar</h2>
      <p class="team-muted">Revisa, corrige el nombre si hace falta y confirma. Nada se suma hasta que confirmes. Al confirmar, el pago queda relacionado con la cita elegida; las que no elijas las puedes relacionar después.</p>
      <div class="rp-acts" style="justify-content:flex-start;margin:10px 0">${btn('all', 'Marcar todos')}${btn('none', 'Quitar marcas')}</div>
      ${list.map(p => `<div class="rp-row">
        <input type="checkbox" data-rp-check="${h(p.id)}" aria-label="Marcar pago de ${h(label(p))}"${checked(p, n) ? ' checked' : ''}${S.busy ? ' disabled' : ''}>
        <div><input class="rp-input" data-rp-name="${h(p.id)}" value="${h(nameOf(p))}" maxlength="80" placeholder="¿Quién pagó?" aria-label="Nombre de quien pagó"${S.busy ? ' disabled' : ''}>
          <div class="team-muted">${h(dayName(p.fecha))} · ${detail(p)}</div>
          ${p.propio ? '<span class="rp-tag">Parece plata tuya pasada entre tus cuentas</span>' : ''}${n[twinKey(p)] > 1 ? '<span class="rp-tag">Puede estar repetido</span>' : ''}${links()?.suggest(p) || ''}</div>
        <div class="rp-value">${money(p.valor)}</div>
        <div class="rp-acts">${btn('discard', 'Descartar', p.id)}</div></div>`).join('')}
      <div class="rp-acts" style="margin-top:14px">${btn('confirm', `Confirmar ${marked.length} · ${money(sum(marked))}${withCita ? ` · ${withCita} con cita` : ''}`, '', 'btn-teal')}</div></div>`;
  }
  function doubtsHtml() {
    if (!S.dudas.size) return '';
    const list = [...S.dudas.values()].sort((a, b) => (b.fecha + b.hora).localeCompare(a.fecha + a.hora));
    return `<details class="rp-box"><summary><strong>${list.length} ${list.length === 1 ? 'aviso que no pude leer' : 'avisos que no pude leer'}</strong> · míralos en tu correo</summary>
      ${list.map(x => `<div class="rp-row simple"><div class="team-muted">${h(dayName(x.fecha))} · ${h(time(x.hora))} · ${h(x.banco)}</div>
        <a class="btn btn-ghost btn-sm" href="https://mail.google.com/mail/#all/${encodeURIComponent(x.id)}" target="_blank" rel="noopener noreferrer">Abrir correo</a></div>`).join('')}</details>`;
  }
  function confirmedListHtml() {
    const q = plain(S.query), digits = S.query.replace(/\D/g, '');
    const list = by('CONFIRMADO').filter(p => !q || plain([label(p), p.banco, p.origen, dayName(p.fecha)].join(' ')).includes(q) || (digits && !/[a-z]/.test(q) && String(p.valor).includes(digits)));
    if (!list.length) return `<div class="team-muted" style="padding:14px 0">${q ? 'Ningún pago coincide con la búsqueda.' : 'Todavía no hay pagos confirmados en este mes.'}</div>`;
    const days = [...new Set(list.map(p => p.fecha))];
    return (q ? `<div class="team-muted" style="margin-top:10px">${list.length} ${list.length === 1 ? 'pago' : 'pagos'} · ${money(sum(list))}</div>` : '') + days.map(d => {
      const l = list.filter(p => p.fecha === d);
      return `<div class="rp-day"><span>${h(dayName(d))}</span><span class="rp-value">${money(sum(l))}</span></div>` + l.map(p => `<div class="rp-row simple">
        <div>${S.editing === p.id ? `<input class="rp-input" data-rp-name="${h(p.id)}" value="${h(nameOf(p))}" maxlength="80" aria-label="Nombre de quien pagó">` : `<div class="rp-name">${h(label(p))}</div>`}
          <div class="team-muted">${detail(p)}</div></div>
        <div class="rp-value">${money(p.valor)}</div>
        <div class="rp-acts">${S.editing === p.id ? btn('saveName', 'Guardar', p.id, 'btn-teal') + btn('cancelName', 'Cancelar', p.id) : btn('edit', 'Editar nombre', p.id) + btn('discard', 'Descartar', p.id)}</div></div>`).join('');
    }).join('');
  }
  function discardedHtml() {
    const list = by('DESCARTADO'); if (!list.length) return '';
    return `<details class="rp-box" data-rp-discarded${S.showDiscarded ? ' open' : ''}><summary><strong>Descartados (${list.length})</strong> · no suman, los puedes recuperar</summary>
      ${list.map(p => `<div class="rp-row simple"><div><div class="rp-name">${h(label(p))}</div><div class="team-muted">${h(dayName(p.fecha))} · ${detail(p)}</div></div>
        <div class="rp-value">${money(p.valor)}</div><div class="rp-acts">${btn('recover', 'Recuperar', p.id)}</div></div>`).join('')}</details>`;
  }
  function render() {
    const box = $('receivedPaymentsPanel'); if (!box) return;
    if (isAssistant()) { box.innerHTML = '<div class="rp-note">Esta sección es solo para Jessica.</div>'; return; }
    const ready = links()?.sync(ctx());
    const good = by('CONFIRMADO'), day = bogotaToday(), current = S.month === day.slice(0, 7);
    const stat = (t, v) => `<div class="team-stat"><small>${t}</small><strong>${v}</strong></div>`;
    box.innerHTML = `
      <div class="rp-bar"><button type="button" class="btn btn-ghost btn-sm" data-rp="prev" aria-label="Mes anterior">‹</button>
        <div class="rp-month">${h(monthName(S.month))}</div>
        <button type="button" class="btn btn-ghost btn-sm" data-rp="next" aria-label="Mes siguiente"${current ? ' disabled' : ''}>›</button>
        <button type="button" class="btn btn-teal" data-rp="fetch"${S.busy || !S.loaded ? ' disabled' : ''}>Traer de Bancolombia y Nequi</button></div>
      <div role="status" aria-live="polite">${S.busy ? `<div class="rp-note">${h(S.busy)}</div>` : ''}${S.error ? `<div class="rp-note err">${h(S.error)}${S.loaded ? '' : ' ' + btn('reload', 'Reintentar')}</div>` : ''}</div>
      ${S.loaded ? `<div class="team-stats">${current ? stat('Hoy', money(sum(good.filter(p => p.fecha === day)))) : ''}${stat('Total del mes', money(sum(good)))}${BANKS.map(b => stat(b[1], money(sum(good.filter(p => p.banco === b[1]))))).join('')}</div>
      ${global.PanelPaymentFees?.monthHtml(good) || ''}${proposalsHtml()}${doubtsHtml()}${links()?.html(ready) || ''}
      <div class="rp-box"><h2>Pagos confirmados</h2>
        <p class="team-muted" style="margin-bottom:10px">Confirmar un pago no marca citas como pagadas ni cambia el Resumen de Finanzas.</p>
        <input class="rp-input" type="search" data-rp-search placeholder="Buscar por nombre, banco o valor..." aria-label="Buscar pagos" value="${h(S.query)}" style="max-width:none">
        <div id="receivedPaymentsList">${confirmedListHtml()}</div></div>${discardedHtml()}` : ''}`;
  }

  // ---------- acciones ----------
  function onClick(e) {
    if (e.target.closest('[data-rl]')) return void links()?.onClick(e);
    const b = e.target.closest('[data-rp]'); if (!b || b.disabled) return;
    const act = b.dataset.rp, p = S.rows.get(b.dataset.id);
    if (act === 'prev' || act === 'next') {
      if (/^Guardando/.test(S.busy)) return;
      return void load(shift(act === 'prev' ? -1 : 1));
    }
    if (act === 'reload') return void load(S.month);
    if (act === 'fetch') return void fetchNotices();
    if (act === 'all' || act === 'none') { by('PENDIENTE').forEach(x => S.checks.set(x.id, act === 'all')); return render(); }
    if (act === 'confirm') {
      const n = twins(), list = by('PENDIENTE').filter(x => checked(x, n));
      if (!list.length) { notify('Marca al menos un pago', 'err'); return; }
      return void confirmAll(list);
    }
    if (!p) return;
    if (act === 'discard') return void save([item(p, 'DESCARTADO')], 'Descartado. Lo puedes recuperar abajo');
    if (act === 'recover') return void save([item(p, 'PENDIENTE')], 'Volvió a Por confirmar');
    if (act === 'edit') { S.names.delete(S.editing); S.editing = p.id; render(); $('receivedPaymentsPanel').querySelector('#receivedPaymentsList [data-rp-name]')?.focus(); return; }
    if (act === 'cancelName') { S.names.delete(p.id); S.editing = ''; return render(); }
    if (act === 'saveName') return void save([item(p, 'CONFIRMADO')], 'Nombre guardado');
  }
  function onInput(e) {
    const d = e.target.dataset;
    if ('rlSearch' in d) return void links()?.onInput(e);
    if (d.rpName) S.names.set(d.rpName, e.target.value);
    if ('rpSearch' in d) { S.query = e.target.value; $('receivedPaymentsList').innerHTML = confirmedListHtml(); }
  }
  function onChange(e) { links()?.onChange(e); if (e.target.dataset.rpCheck) { S.checks.set(e.target.dataset.rpCheck, e.target.checked); const id = e.target.dataset.rpCheck; render(); document.querySelector(`[data-rp-check="${CSS.escape(id)}"]`)?.focus(); } }

  function open() {
    document.querySelectorAll('[data-finance-hub-tab]').forEach(b => {
      const on = b.dataset.financeHubTab === 'recibidos';
      b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('[data-finance-hub-panel]').forEach(p => {
      const on = p.dataset.financeHubPanel === 'recibidos';
      p.classList.toggle('active', on); p.hidden = !on;
    });
    // Otra sesión en la misma pestaña no hereda lo que se veía.
    if (S.token !== token()) { _run++; S = fresh(''); }
    if (isAssistant()) return render();
    if (!S.month || (!S.loaded && !S.busy)) return void load(S.month || bogotaToday().slice(0, 7));
    render();
  }

  // Se agrega a las pestañas de Gestión financiera (finance-hub.js), que se cargan después.
  function attach() {
    const tabs = document.querySelector('#vFinanzas .finance-hub-tabs');
    if (!tabs) return false;
    if (tabs.querySelector('[data-finance-hub-tab="recibidos"]')) return true;
    styles();
    const tab = document.createElement('button');
    tab.type = 'button'; tab.className = 'finance-hub-tab'; tab.dataset.financeHubTab = 'recibidos';
    tab.setAttribute('role', 'tab'); tab.tabIndex = -1; tab.textContent = 'Pagos recibidos';
    tab.addEventListener('click', open);
    const first = tabs.querySelector('[data-finance-hub-tab="resumen"]');
    if (first) first.insertAdjacentElement('afterend', tab); else tabs.appendChild(tab);
    const panel = document.createElement('div');
    panel.className = 'finance-hub-panel'; panel.id = 'receivedPaymentsPanel'; panel.dataset.financeHubPanel = 'recibidos';
    panel.setAttribute('role', 'tabpanel'); panel.hidden = true;
    panel.addEventListener('click', onClick); panel.addEventListener('input', onInput); panel.addEventListener('change', onChange);
    panel.addEventListener('toggle', e => { if (e.target.matches?.('[data-rp-discarded]')) S.showDiscarded = e.target.open; links()?.onToggle(e); }, true);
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

  // Hoy guardó algo: la próxima vez que se abra, vuelve a cargar.
  const forget = () => { if (!S.busy) { _run++; S = fresh(''); } };
  global.PanelReceivedPayments = Object.freeze({ open, forget });
})(window);
