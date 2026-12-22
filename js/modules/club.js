/* Club Cuidándote (Jessica, 22 dic 2026): socios del Club con débito mensual en Mercado Pago.
   - Registro de socios (nombre, teléfono, plan, día de cobro, estado).
   - "Por recordar hoy": el día del cobro se le escribe para agendar; desde el día 20,
     segundo recordatorio a quien aún no tiene cita en el mes.
   - Cada socio en su propia clave de AdminKV (club_socio_<id>) con un índice, para no
     pasar el límite de tamaño de una sola clave. */
(function (global) {
  'use strict';

  const IDX = 'club_socio_ids_v1';
  const PRE = 'club_socio_';
  const PLANES = [
    { id: 'cye-sede', label: 'Cuello y espalda · sede', precio: 75000, link: 'https://mpago.la/2p6ao2r' },
    { id: 'comp-sede', label: 'Descarga completa · sede', precio: 110000, link: 'https://mpago.la/2kPJkeE' },
    { id: 'cye-casa', label: 'Cuello y espalda · casa', precio: 90000, link: 'https://mpago.la/2rhJDjp' },
    { id: 'comp-casa', label: 'Descarga completa · casa', precio: 125000, link: 'https://mpago.la/1aEPz95' },
    { id: 'cye-pareja-sede', label: 'Cuello y espalda pareja · sede', precio: 150000, link: 'https://mpago.la/1KmNmUU' },
    { id: 'comp-pareja-sede', label: 'Completa pareja · sede', precio: 220000, link: 'https://mpago.la/2m66zkB' },
    { id: 'cye-pareja-casa', label: 'Cuello y espalda pareja · casa', precio: 165000, link: 'https://mpago.la/2BanbTP' },
    { id: 'comp-pareja-casa', label: 'Completa pareja · casa', precio: 235000, link: 'https://mpago.la/1jPvsHS' }
  ];
  const ESTADOS = ['Activo', 'Pausa', 'Cancelado'];

  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const digits = v => String(v || '').replace(/\D/g, '').replace(/^57(?=\d{10}$)/, '');
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const day = v => (typeof normDate === 'function' ? normDate(v) : String(v || '').slice(0, 10));
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const plan = id => PLANES.find(p => p.id === id) || PLANES[0];
  function kvG(k) { try { return typeof kvGet === 'function' ? kvGet(k) : localStorage.getItem(k); } catch (_) { return null; } }
  function kvS(k, v) { if (typeof kvSet === 'function') kvSet(k, v); else localStorage.setItem(k, v); }
  function kvR(k) { if (typeof kvRemove === 'function') kvRemove(k); else localStorage.removeItem(k); }
  function citas() { try { return (typeof allData !== 'undefined' && allData.citas) || []; } catch (_) { return []; } }

  function ids() { try { return JSON.parse(kvG(IDX) || '[]'); } catch (_) { return []; } }
  function get(id) { try { return JSON.parse(kvG(PRE + id) || 'null'); } catch (_) { return null; } }
  function all() { return ids().map(get).filter(Boolean); }
  function save(s) {
    kvS(PRE + s.id, JSON.stringify(s));
    const list = ids(); if (!list.includes(s.id)) { list.push(s.id); kvS(IDX, JSON.stringify(list)); }
  }

  // Día de cobro de este mes (si el mes es más corto, el último día).
  function cobroDate(s, ym) {
    const [y, m] = ym.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return `${ym}-${String(Math.min(Number(s.diaCobro) || 1, last)).padStart(2, '0')}`;
  }

  // ¿Tiene cita (no cancelada) en el mes?
  function citaDelMes(s, ym) {
    const tel = digits(s.telefono), nom = plain(s.nombre);
    return citas().find(c => {
      if (!day(c.fecha).startsWith(ym)) return false;
      if (/cancel/i.test(c.estado || '')) return false;
      return (tel && digits(c.telefono) === tel) || (nom && plain(c.nombre) === nom);
    }) || null;
  }

  function porRecordar() {
    const hoy = todayStr(), ym = hoy.slice(0, 7), dHoy = Number(hoy.slice(8, 10));
    const out = [];
    all().filter(s => s.estado === 'Activo' && (s.alta || '') <= hoy).forEach(s => {
      if (citaDelMes(s, ym)) return;
      const rec = (s.recordado || {})[ym] || 0;
      const cobro = cobroDate(s, ym);
      if (rec < 1 && hoy >= cobro) out.push({ s, n: 1 });
      else if (rec < 2 && dHoy >= 20 && hoy >= cobro) out.push({ s, n: 2 });
    });
    return out;
  }

  function waLink(s, n) {
    const p = plan(s.plan), nombre = String(s.nombre || '').split(' ')[0];
    const mes = new Date().toLocaleDateString('es-CO', { month: 'long' });
    const txt = n === 0
      ? `¡Hola ${nombre}! 🩵 Bienvenido al Club Cuidándote. Tu plan: ${p.label}. Cada mes te escribimos para agendar tu descarga, en cada visita te espera tu ritual de pies y te llega tu rutina en video. ¿Qué día te queda bien para tu primera descarga?`
      : n === 1
        ? `Hola ${nombre} 🩵 Ya está activa tu descarga de ${mes} del Club. ¿Qué día te queda bien esta semana?`
        : `Hola ${nombre} 🩵 Todavía tienes pendiente tu descarga de ${mes} del Club. ¿Te reservo un espacio esta semana?`;
    return `https://wa.me/57${digits(s.telefono)}?text=${encodeURIComponent(txt)}`;
  }

  function marcarRecordado(id, n) {
    const s = get(id); if (!s) return;
    const ym = todayStr().slice(0, 7);
    s.recordado = Object.assign({}, s.recordado, { [ym]: n });
    save(s); render(); notify('Recordatorio marcado');
  }

  function agregar() {
    const v = k => (document.getElementById(k) || {}).value || '';
    const nombre = v('clubNombre').trim(), telefono = v('clubTelefono').trim();
    if (!nombre || digits(telefono).length < 10) { notify('Escribe el nombre y un celular de 10 dígitos', 'err'); return; }
    const s = {
      id: 's' + Date.now().toString(36),
      nombre, telefono,
      plan: v('clubPlan') || PLANES[0].id,
      diaCobro: Math.max(1, Math.min(31, Number(v('clubDia')) || Number(todayStr().slice(8, 10)))),
      alta: v('clubAlta') || todayStr(),
      fundador: todayStr() <= '2027-01-31',
      estado: 'Activo',
      recordado: {}
    };
    save(s); render(); notify('Socio agregado al Club 🩵');
    try { window.open(waLink(s, 0), '_blank', 'noopener'); } catch (_) {}
  }

  function cambiarEstado(id, estado) {
    const s = get(id); if (!s || !ESTADOS.includes(estado)) return;
    s.estado = estado; s.estadoDesde = todayStr();
    save(s); render(); notify(`Socio en estado ${estado}`);
  }

  function eliminar(id) {
    kvR(PRE + id); kvS(IDX, JSON.stringify(ids().filter(x => x !== id)));
    render(); notify('Socio eliminado');
  }

  function render() {
    const box = document.getElementById('clubBox'); if (!box) return;
    const socios = all();
    const activos = socios.filter(s => s.estado === 'Activo');
    const mensual = activos.reduce((t, s) => t + plan(s.plan).precio, 0);
    const ym = todayStr().slice(0, 7);
    const sinCita = activos.filter(s => !citaDelMes(s, ym)).length;
    const rec = porRecordar();
    const opt = PLANES.map(p => `<option value="${p.id}">${h(p.label)} · ${money(p.precio)}</option>`).join('');
    const recHtml = rec.length ? rec.map(({ s, n }) => `<div class="club-row"><span><strong>${h(s.nombre)}</strong> · ${h(plan(s.plan).label)} · ${n === 1 ? 'día de cobro' : 'segundo recordatorio'}</span><span class="ops-actions"><a class="btn btn-wa btn-sm" href="${h(waLink(s, n))}" target="_blank" rel="noopener">WhatsApp</a><button type="button" class="btn btn-ghost btn-sm" onclick="PanelClub.marcarRecordado('${h(s.id)}',${n})">✓ Ya le escribí</button></span></div>`).join('')
      : '<div class="empty-compact">Hoy no hay socios por recordar.</div>';
    const lista = socios.length ? socios.map(s => {
      const c = citaDelMes(s, ym);
      return `<div class="club-row"><span><strong>${h(s.nombre)}</strong>${s.fundador ? ' <span class="club-badge">Fundador</span>' : ''} · ${h(plan(s.plan).label)} · cobro día ${h(s.diaCobro)} · ${c ? '✅ cita ' + h(day(c.fecha).slice(8)) + '/' + h(day(c.fecha).slice(5, 7)) : '⏳ sin cita este mes'}</span><span class="ops-actions"><select class="form-select" style="width:auto;padding:4px 8px" onchange="PanelClub.cambiarEstado('${h(s.id)}',this.value)">${ESTADOS.map(e => `<option${e === s.estado ? ' selected' : ''}>${e}</option>`).join('')}</select><a class="btn btn-ghost btn-sm" href="${h(plan(s.plan).link)}" target="_blank" rel="noopener" title="Link de Mercado Pago">Link</a><button type="button" class="btn btn-ghost btn-sm" onclick="if(confirm('¿Eliminar a ${h(s.nombre).replace(/'/g, '')} del Club?'))PanelClub.eliminar('${h(s.id)}')">🗑</button></span></div>`;
    }).join('') : '<div class="empty-compact">Aún no hay socios. Agrega el primero cuando entre su pago en Mercado Pago.</div>';
    box.innerHTML = `<div class="card club-card">
      <div class="club-head"><h3>🩵 Club Cuidándote</h3><span>${activos.length} socios activos · ${money(mensual)} al mes · ${sinCita} sin cita este mes</span></div>
      <div class="club-sub">Por recordar hoy (${rec.length})</div>${recHtml}
      <details class="club-details"><summary>Socios (${socios.length})</summary>${lista}</details>
      <details class="club-details"><summary>➕ Agregar socio</summary>
        <div class="club-form">
          <input class="form-input" id="clubNombre" placeholder="Nombre completo">
          <input class="form-input" id="clubTelefono" placeholder="Celular" inputmode="tel">
          <select class="form-select" id="clubPlan">${opt}</select>
          <input class="form-input" id="clubDia" type="number" min="1" max="31" placeholder="Día de cobro (${h(Number(todayStr().slice(8, 10)))})">
          <input class="form-input" id="clubAlta" type="date" value="${h(todayStr())}" title="Fecha de inscripción">
          <button type="button" class="btn btn-teal" onclick="PanelClub.agregar()">Guardar y enviar bienvenida</button>
        </div></details></div>`;
  }

  function schedule() {
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (citas().length && typeof kvGet === 'function') { clearInterval(t); render(); }
      else if (tries > 60) clearInterval(t);
    }, 2000);
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', schedule); else schedule(); }

  global.PanelClub = Object.freeze({ PLANES, all, porRecordar, render, agregar, marcarRecordado, cambiarEstado, eliminar });
})(typeof window !== 'undefined' ? window : globalThis);
