/* Cuidándote Fisioterapia — recibos para pacientes (Jessica, 22 dic 2026).
 *
 * Desde Pacientes o el Historial se eligen las sesiones atendidas y se genera
 * un recibo en PDF. El valor y lo pagado salen de lo registrado en el panel:
 * el recibo nunca da por pagada una sesión sin pago aprobado.
 * Solo lee datos; lo único que guarda es el NIT o cédula de quien emite.
 */
(function (global) {
  'use strict';

  const ISSUER_KEY = 'recibo_emisor_doc_v1';
  const ROWS_PER_PAGE = 13;
  const W = 1240, H = 1605; // carta a 150 ppp
  const ISSUER = {
    nombre: 'Jessica Andrea Ocampo Barbosa', rol: 'Fisioterapeuta',
    direccion: 'Cra. 19A, Av. Sta. Mónica #17-24, Dosquebradas, Risaralda', telefono: '313 646 7945'
  };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  let state = null; // { nombre, telefono, rows }

  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const num = v => Number(typeof parsePrecio === 'function' ? parsePrecio(v || 0) : String(v || 0).replace(/[^0-9]/g, '')) || 0;
  const day = v => (typeof normDate === 'function' ? normDate(v) : String(v || '').slice(0, 10));
  const todayStr = () => (typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10));
  const notify = (m, t) => { if (typeof toast === 'function') toast(m, t); };
  const longDate = iso => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };
  const shortDate = iso => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} ${MESES[m - 1].slice(0, 3)} ${y}`; };
  const nowTime = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

  // Atendida = ya pasó y no se canceló, reprogramó, venció ni faltó el paciente.
  function wasAttended(c) {
    const f = day(c && c.fecha);
    if (!f || c._esEvento || plain(c.estado) === 'registro') return false;
    const st = plain(c.estado) + ' ' + plain(c.estadoCita);
    if (/cancel|no.?asist|reprogram|vencid/.test(st)) return false;
    if (/atendid|cerrad/.test(st)) return f <= todayStr();
    return f < todayStr() || (f === todayStr() && String(c.hora || '').padStart(5, '0') <= nowTime());
  }

  // Valor y pagado de una cita según lo registrado en el panel.
  function amounts(c) {
    const price = num(c.precio);
    const approved = c.estadoPago === 'PAGO_APROBADO' || plain(c.estado) === 'pago verificado';
    const review = c.estadoPago === 'COMPROBANTE_RECIBIDO' || /por verificar|comprobante/.test(plain(c.estado));
    // El estado de la cita y el texto de "pago" no prueban un pago: se quitan antes de consultar.
    const s = global.PanelPackages?.getAppointmentFinancialSummary?.({ ...c, estadoCita: '', estado: '', pago: '' }) || {};
    if (s.giftVoucher) return { valor: 0, pagado: 0, label: 'Bono regalo' };
    const pk = s.packageRecord;
    if (pk && pk.modalidadPago !== 'PAGO_POR_SESION') {
      const total = Number(pk.valorTotal ?? num(pk.precio)) || 0, n = Number(pk.sesiones) || 0;
      if (total > 0 && n > 0) {
        const same = x => String(x.id) === String(c.id);
        const used = (pk.consumoCitas || []).find(same) || (pk.reservasCitas || []).find(same);
        const session = Number(used?.sesion) || Math.min(n, (Number(pk.consumidas) || 0) + 1);
        const unit = Math.round(total / n);
        return finish(unit, Math.min(unit, Math.max(0, (Number(pk.abonado) || 0) - unit * (session - 1))), review, 'Paquete');
      }
    }
    if (c.estadoPago === 'NO_REQUIERE_PAGO') return { valor: 0, pagado: 0, label: 'Cortesía' };
    const valor = pk && Number(s.price) > 0 ? Number(s.price) : price;
    const isPaid = approved || s.kind === 'package-session-paid' || (!pk && s.kind === 'paid');
    return finish(valor, isPaid ? valor : Math.min(valor, Number(s.paidAmount) || 0), review);
  }
  function finish(valor, pagado, review, note) {
    const label = !valor ? 'Sin valor registrado'
      : pagado >= valor ? 'Pagada'
      : pagado > 0 ? 'Abonó ' + money(pagado)
      : review ? 'Pago en revisión' : 'Pendiente';
    return { valor, pagado, label, note: note || '' };
  }

  function buildRows(citas) {
    const rows = [];
    citas.filter(wasAttended)
      .sort((a, b) => (day(a.fecha) + (a.hora || '')).localeCompare(day(b.fecha) + (b.hora || '')))
      .forEach(c => {
        const a = amounts(c), quien = String(c.nombre || '').trim();
        rows.push({ quien, fecha: day(c.fecha), servicio: String(c.servicio || 'Sesión de fisioterapia') + (a.note ? ` (${a.note.toLowerCase()})` : ''), valor: a.valor, pagado: a.pagado, label: a.label, on: true });
        // El panel no guarda si un adicional se pagó aparte: se propone igual que su cita y se puede cambiar.
        (global.PanelAdditionalServices?.list?.(c.id) || []).forEach(x => {
          const v = Number(x.valor) || 0, paid = a.valor > 0 && a.pagado >= a.valor;
          rows.push({ quien, fecha: day(c.fecha), servicio: 'Adicional: ' + x.nombre, valor: v, pagado: paid ? v : 0, label: paid ? 'Pagada' : 'Pendiente', extra: true, on: true });
        });
      });
    return rows;
  }

  function totals(rows) {
    const valor = rows.reduce((s, r) => s + r.valor, 0), pagado = rows.reduce((s, r) => s + r.pagado, 0);
    return { valor, pagado, saldo: valor - pagado };
  }

  // Misma información → misma referencia. No es numeración de facturación.
  function reference(data) {
    const text = data.nombre + '|' + data.rows.map(r => [r.fecha, r.servicio, r.valor, r.pagado].join(',')).join(';');
    let x = 2166136261;
    for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), 16777619) >>> 0;
    return 'R-' + data.emitido.replace(/-/g, '') + '-' + x.toString(16).toUpperCase().padStart(8, '0').slice(0, 4);
  }

  // ---------- documento ----------
  function loadLogo() {
    return new Promise(resolve => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = 'LogoCuidandote/logo-horizontal.png'; });
  }
  function fit(ctx, text, max) {
    let t = String(text || '');
    if (ctx.measureText(t).width <= max) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
    return t.trimEnd() + '…';
  }

  async function renderPages(data) {
    const B = "'DM Sans', Arial, sans-serif", T = "'Cormorant Garamond', Georgia, serif";
    try { await Promise.all([`400 24px ${B}`, `700 24px ${B}`, `600 60px ${T}`].map(f => document.fonts.load(f))); } catch (_) {}
    const logo = await loadLogo();
    const chunks = [];
    for (let i = 0; i < data.rows.length; i += ROWS_PER_PAGE) chunks.push(data.rows.slice(i, i + ROWS_PER_PAGE));
    const t = totals(data.rows), L = 90, R = W - 90, ref = reference(data);

    return chunks.map((rows, page) => {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const c = cv.getContext('2d');
      const put = (text, x, y, font, color, align) => { c.font = font; c.fillStyle = color || '#1A1A2E'; c.textAlign = align || 'left'; c.fillText(text, x, y); };
      const line = (y, color) => { c.strokeStyle = color || '#E3E8EB'; c.lineWidth = 2; c.beginPath(); c.moveTo(L, y); c.lineTo(R, y); c.stroke(); };
      c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
      c.fillStyle = '#1BBFB0'; c.fillRect(0, 0, W, 14);

      // El archivo del logo trae mucho margen: se recorta a la parte dibujada.
      if (logo) { const k = logo.width / 2167; c.drawImage(logo, 120 * k, 230 * k, 1920 * k, 620 * k, L, 62, 400, 129); }
      else put('Cuidándote Fisioterapia', L, 130, `600 44px ${T}`);
      put(t.saldo > 0 ? 'Recibo de servicios' : 'Recibo de pago', R, 112, `600 56px ${T}`, '#1A1A2E', 'right');
      put(ref, R, 150, `400 23px ${B}`, '#6B7280', 'right');
      put(longDate(data.emitido), R, 184, `400 23px ${B}`, '#6B7280', 'right');
      line(232);

      put('PACIENTE', L, 280, `700 19px ${B}`, '#128A7F');
      c.font = `700 30px ${B}`; put(fit(c, data.nombre, 520), L, 320, `700 30px ${B}`);
      if (data.docPaciente) put('Documento: ' + data.docPaciente, L, 356, `400 23px ${B}`, '#4B5563');
      put('EMITE', 660, 280, `700 19px ${B}`, '#128A7F');
      put(ISSUER.nombre, 660, 320, `700 26px ${B}`);
      put([ISSUER.rol, data.docEmisor ? 'NIT/C.C. ' + data.docEmisor : ''].filter(Boolean).join(' · '), 660, 354, `400 22px ${B}`, '#4B5563');
      put('Tel. ' + ISSUER.telefono, 660, 386, `400 22px ${B}`, '#4B5563');

      let y = 440;
      c.fillStyle = '#EAF8F6'; c.fillRect(L, y, R - L, 52);
      const head = `700 21px ${B}`;
      put('Fecha', L + 18, y + 34, head, '#0F766E'); put('Servicio', L + 200, y + 34, head, '#0F766E');
      put('Estado', 790, y + 34, head, '#0F766E'); put('Valor', R - 18, y + 34, head, '#0F766E', 'right');
      y += 52;
      rows.forEach(r => {
        put(shortDate(r.fecha), L + 18, y + 37, `400 23px ${B}`, '#374151');
        c.font = `400 23px ${B}`; put(fit(c, r.servicio, 480), L + 200, y + 37, `400 23px ${B}`);
        put(r.label, 790, y + 37, `400 22px ${B}`, r.valor > r.pagado ? '#B45309' : '#15803D');
        put(money(r.valor), R - 18, y + 37, `400 23px ${B}`, '#1A1A2E', 'right');
        y += 56; line(y);
      });

      if (page === chunks.length - 1) {
        y += 56;
        const row = (label, value, font, color) => { put(label, 700, y, font, color); put(value, R - 18, y, font, color, 'right'); y += 46; };
        row(`Total (${data.rows.length} ${data.rows.length === 1 ? 'servicio' : 'servicios'})`, money(t.valor), `400 26px ${B}`, '#374151');
        row('Pagado', money(t.pagado), `700 32px ${B}`, '#15803D');
        if (t.saldo > 0) row('Saldo pendiente', money(t.saldo), `700 26px ${B}`, '#B45309');
      }
      line(H - 120);
      put(ISSUER.direccion, L, H - 82, `400 20px ${B}`, '#6B7280');
      put('Este recibo no reemplaza una factura electrónica.', L, H - 52, `400 20px ${B}`, '#6B7280');
      if (chunks.length > 1) put(`Página ${page + 1} de ${chunks.length}`, R, H - 52, `400 20px ${B}`, '#6B7280', 'right');
      return cv;
    });
  }

  // PDF mínimo: una imagen JPEG por página, tamaño carta.
  function pagesToPdf(pages) {
    const enc = s => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const parts = [], offsets = []; let size = 0;
    const add = v => { const a = typeof v === 'string' ? enc(v) : v; parts.push(a); size += a.length; };
    const obj = (n, body) => { offsets[n] = size; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
    add('%PDF-1.4\n');
    obj(1, () => add('<</Type/Catalog/Pages 2 0 R>>'));
    obj(2, () => add(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`));
    pages.forEach((cv, i) => {
      const n = 3 + i * 3, jpg = enc(atob(cv.toDataURL('image/jpeg', 0.93).split(',')[1]));
      const draw = 'q 612 0 0 792 0 0 cm /I Do Q';
      obj(n, () => add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`));
      obj(n + 1, () => { add(`<</Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`); add(jpg); add('\nendstream'); });
      obj(n + 2, () => add(`<</Length ${draw.length}>>\nstream\n${draw}\nendstream`));
    });
    const xref = size, count = 3 + pages.length * 3;
    add(`xref\n0 ${count}\n0000000000 65535 f \n` + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${count}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  // ---------- ventana ----------
  const FS = 'background:var(--s2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-b);font-size:.86rem;padding:8px 10px;width:100%;box-sizing:border-box';
  function ensureModal() {
    let m = $('modalRecibo');
    if (m) return m;
    m = document.createElement('div'); m.className = 'modal-bg'; m.id = 'modalRecibo';
    m.innerHTML = `<div class="modal"><div class="modal-title" id="reciboTitle"></div><div id="reciboBody"></div>
      <div class="modal-actions" style="flex-wrap:wrap">
        <button type="button" class="btn btn-ghost" onclick="closeModal('modalRecibo')">Cerrar</button>
        <button type="button" class="btn btn-ghost" data-recibo-go onclick="PanelReceipts.download()">Descargar PDF</button>
        <button type="button" class="btn btn-teal" data-recibo-go onclick="PanelReceipts.share()">Enviar por WhatsApp</button>
      </div></div>`;
    document.body.appendChild(m);
    return m;
  }

  async function open(nombre, citas) {
    ensureModal();
    $('reciboTitle').textContent = 'Recibo: ' + nombre;
    $('reciboBody').innerHTML = '<p style="color:var(--muted);font-size:.86rem">Revisando los pagos…</p>';
    document.querySelectorAll('[data-recibo-go]').forEach(b => { b.disabled = true; });
    state = null;
    if (typeof openModal === 'function') openModal('modalRecibo');
    const mine = state = { nombre, telefono: (citas.find(c => c.telefono) || {}).telefono || '', rows: [] };
    try { await global.PanelPayments?.loadOperationsData?.(); } catch (_) {}
    if (state !== mine) return; // se abrió otro recibo mientras cargaba
    mine.rows = buildRows(citas);
    if (!mine.rows.length) { $('reciboBody').innerHTML = '<p style="color:var(--muted);font-size:.86rem">Este paciente todavía no tiene sesiones atendidas.</p>'; return; }
    const month = todayStr().slice(0, 7) + '-01';
    const from = mine.rows.some(r => r.fecha >= month) ? month : mine.rows[0].fecha;
    let doc = ''; try { doc = (typeof kvGet === 'function' && kvGet(ISSUER_KEY)) || ''; } catch (_) {}
    const L = (t, inner) => `<label style="font-size:.76rem;color:var(--muted);display:grid;gap:4px;flex:1;min-width:140px">${t}${inner}</label>`;
    // Pacientes agrupa por teléfono: un acompañante o familiar puede venir con otro nombre.
    const people = [...new Map(mine.rows.map(r => [plain(r.quien).trim(), r.quien])).values()];
    const main = people.find(n => plain(n).trim() === plain(nombre).trim()) || people[0];
    $('reciboBody').innerHTML = `
      ${people.length > 1 ? `<div style="display:flex;margin-bottom:10px">${L('¿Para quién es? Este teléfono tiene varios nombres', `<select id="reciboQuien" onchange="PanelReceipts.range()" style="${FS}">${people.map(n => `<option value="${h(n)}"${n === main ? ' selected' : ''}>${h(n)}</option>`).join('')}</select>`)}</div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        ${L('Desde', `<input type="date" id="reciboDesde" value="${h(from)}" max="${h(todayStr())}" onchange="PanelReceipts.range()" style="${FS}">`)}
        ${L('Hasta', `<input type="date" id="reciboHasta" value="${h(todayStr())}" max="${h(todayStr())}" onchange="PanelReceipts.range()" style="${FS}">`)}
      </div>
      <div id="reciboRows"></div><div id="reciboTotal" style="margin:12px 0"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        ${L('Documento del paciente (opcional)', `<input id="reciboDocPaciente" maxlength="30" autocomplete="off" style="${FS}">`)}
        ${L('Tu NIT o cédula (opcional)', `<input id="reciboDocEmisor" maxlength="30" autocomplete="off" value="${h(doc)}" style="${FS}">`)}
      </div>`;
    range();
  }

  function range() {
    if (!state) return;
    const a = $('reciboDesde').value || '0000', b = $('reciboHasta').value || '9999';
    const who = $('reciboQuien')?.value;
    if (who) { state.nombre = who; $('reciboTitle').textContent = 'Recibo: ' + who; }
    state.rows.forEach(r => { r.shown = r.on = r.fecha >= a && r.fecha <= b && (!who || plain(r.quien).trim() === plain(who).trim()); });
    paint();
  }
  function toggle(i) { state.rows[i].on = !state.rows[i].on; paint(); }
  function togglePaid(i) {
    const r = state.rows[i]; if (!r.extra) return;
    r.pagado = r.pagado ? 0 : r.valor; r.label = r.pagado ? 'Pagada' : 'Pendiente'; paint();
  }
  function selected() { return state ? state.rows.filter(r => r.on) : []; }

  function paint() {
    $('reciboRows').innerHTML = state.rows.map((r, i) => !r.shown ? '' : `
      <div style="display:flex;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);font-size:.86rem">
        <input type="checkbox" id="reciboR${i}" ${r.on ? 'checked' : ''} onchange="PanelReceipts.toggle(${i})">
        <label for="reciboR${i}" style="flex:1;cursor:pointer">${h(shortDate(r.fecha))} · ${h(r.servicio)}<br>
          <span style="font-size:.78rem;font-weight:600;color:${r.valor > r.pagado ? 'var(--warn)' : 'var(--ok)'}">${h(r.label)}</span></label>
        ${r.extra ? `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelReceipts.togglePaid(${i})">${r.pagado ? 'No pagó' : 'Ya pagó'}</button>` : ''}
        <strong>${money(r.valor)}</strong>
      </div>`).join('') || '<p style="color:var(--muted);font-size:.86rem">No hay sesiones atendidas en esas fechas.</p>';
    const rows = selected(), t = totals(rows);
    $('reciboTotal').innerHTML = !rows.length ? '' : `<div style="font-size:.9rem;line-height:1.7">Total: <strong>${money(t.valor)}</strong> · Pagado: <strong style="color:var(--ok)">${money(t.pagado)}</strong>${t.saldo > 0 ? ` · Pendiente: <strong style="color:var(--warn)">${money(t.saldo)}</strong>` : ''}</div>
      ${t.saldo > 0 ? '<div style="font-size:.78rem;color:var(--muted)">Lo pendiente sale así en el recibo. Si ya pagó, registra primero el pago en Pagos o desmarca la sesión.</div>' : ''}`;
    document.querySelectorAll('[data-recibo-go]').forEach(b => { b.disabled = !rows.length; });
  }

  async function makeFile() {
    const rows = selected();
    if (!rows.length) { notify('Marca al menos una sesión', 'err'); return null; }
    const docEmisor = $('reciboDocEmisor').value.trim();
    try { if (typeof kvSet === 'function' && docEmisor !== ((typeof kvGet === 'function' && kvGet(ISSUER_KEY)) || '')) kvSet(ISSUER_KEY, docEmisor); } catch (_) {}
    const data = { nombre: state.nombre, rows, emitido: todayStr(), docPaciente: $('reciboDocPaciente').value.trim(), docEmisor };
    const blob = pagesToPdf(await renderPages(data));
    return new File([blob], `Recibo_${plain(state.nombre).replace(/[^a-z0-9]+/g, '_')}_${data.emitido}.pdf`, { type: 'application/pdf' });
  }
  function save(file) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function download() {
    try { const f = await makeFile(); if (f) { save(f); notify('Recibo descargado', 'ok'); } }
    catch (e) { console.error(e); notify('No se pudo crear el recibo', 'err'); }
  }
  // En el celular se comparte el PDF directo. En el computador se descarga y se abre el chat para adjuntarlo.
  async function share() {
    const phone = String(state?.telefono || '').replace(/\D/g, ''), name = String(state?.nombre || '').split(' ')[0];
    const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
    const win = !mobile && phone.length >= 7 ? window.open('', '_blank') : null;
    try {
      const f = await makeFile();
      if (!f) { win?.close(); return; }
      if (mobile && navigator.canShare?.({ files: [f] })) {
        try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      save(f);
      if (win) {
        win.location.href = `https://wa.me/${phone.length <= 10 ? '57' + phone : phone}?text=${encodeURIComponent(`Hola ${name}, te comparto el recibo de tus sesiones en Cuidándote Fisioterapia.`)}`;
        notify('Recibo descargado. Adjúntalo en el chat que se abrió', 'ok');
      } else notify(phone ? 'Recibo descargado' : 'Recibo descargado. Este paciente no tiene teléfono registrado', 'ok');
    } catch (e) { win?.close(); console.error(e); notify('No se pudo crear el recibo', 'err'); }
  }

  function openFor(encodedNames) {
    let names = []; try { names = JSON.parse(decodeURIComponent(encodedNames)); } catch (_) {}
    let all = []; try { all = allData.citas || []; } catch (_) {}
    return open(names[0] || '', all.filter(c => names.includes(c.nombre)));
  }
  function button(names, label) {
    const arg = encodeURIComponent(JSON.stringify(names)).replace(/'/g, '%27');
    return `<button type="button" class="btn btn-ghost btn-sm" onclick="PanelReceipts.openFor('${arg}')">🧾 ${label || 'Recibo'}</button>`;
  }

  global.PanelReceipts = Object.freeze({ open, openFor, button, range, toggle, togglePaid, download, share, _test: { amounts, wasAttended, buildRows, totals, renderPages, pagesToPdf } });
})(window);
