/* Cuidándote Fisioterapia — "Notas para Claude", pestaña de Gestión financiera.
 *
 * Jessica escribe aquí lo de finanzas que Claude debe saber (efectivo, planes, abonos,
 * deudas). El servidor la guarda y la manda solo al correo de Jessica, donde Claude la lee.
 * No cambia ingresos, planes ni citas. No usa el almacenamiento compartido del panel,
 * porque ese lo recibe también la auxiliar.
 */
(function (global) {
  'use strict';

  const MAX = 4000;
  const $ = id => document.getElementById(id);
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const token = () => { try { return TOKEN || ''; } catch (_) { return ''; } };
  function isAssistant() { try { return String(currentAdminUser?.rol || '').toLowerCase().includes('aux'); } catch (_) { return false; } }
  const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12).padEnd(10, '0');

  let S = fresh();
  function fresh() { return { tok: token(), notas: null, busy: '', error: '', info: '', draft: '', id: newId() }; }

  async function call(url, opts) {
    const d = await global.PanelApi.fetchJsonWithTimeout(url, opts || {}, 60000);
    if (!d || !d.ok) throw new Error(d?.error || 'No se pudo completar. Intenta de nuevo.');
    return d;
  }
  async function load() {
    const s = S; s.busy = 'Cargando…'; s.error = ''; render();
    try {
      const d = await call(global.PanelConfig.APPS_SCRIPT_URL + '?' + new URLSearchParams({ action: 'notasClaude', token: token() }));
      s.notas = d.notas || [];
    } catch (e) { s.error = e.message; }
    s.busy = ''; if (s === S) render();
  }
  async function send(id, texto, isNew) {
    if (S.busy) return;
    const s = S; s.busy = 'Guardando…'; s.error = ''; s.info = ''; render();
    try {
      const d = await call(global.PanelConfig.APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action: 'notaClaudeGuardar', token: token(), data: { id, texto } }) });
      s.notas = [d.nota, ...(s.notas || []).filter(n => n.id !== id)].sort((a, b) => b.fecha.localeCompare(a.fecha));
      if (isNew) { s.draft = ''; s.id = newId(); }
      if (d.nota.enviada) s.info = 'Nota guardada. Claude la leerá cuando le escribas.';
      else s.error = 'La nota quedó guardada, pero no salió al correo. Toca "Enviar de nuevo".';
    } catch (e) { s.error = e.message; }
    s.busy = ''; if (s === S) render();
  }

  function render() {
    const box = $('claudeNotesPanel'); if (!box) return;
    if (isAssistant()) { box.innerHTML = '<p class="cn-hint">Esta sección es solo para Jessica.</p>'; return; }
    const off = S.busy ? 'disabled' : '';
    const list = (S.notas || []).map(n => `<li><small>${h(n.fecha)}${n.enviada ? '' : ' · <b class="cn-err">sin enviar</b>'}</small><p>${h(n.texto)}</p>${n.enviada ? '' : `<button type="button" class="btn btn-ghost" data-cn-again="${h(n.id)}" ${off}>Enviar de nuevo</button>`}</li>`).join('');
    box.innerHTML = `<div class="cn"><h3>Notas para Claude</h3>
      <p class="cn-hint">Escribe lo que Claude debe saber de las finanzas: efectivo, planes, abonos, deudas. Solo tú las ves. No cambian los ingresos ni los planes del panel.</p>
      <label for="claudeNoteText">Nota nueva</label>
      <textarea id="claudeNoteText" rows="5" maxlength="${MAX}" placeholder="Ejemplo: hoy recibí $50.000 en efectivo de un abono" ${off}>${h(S.draft)}</textarea>
      <button type="button" class="btn btn-teal" data-cn-save ${off}>Guardar nota</button>
      <p role="status" class="${S.error ? 'cn-err' : 'cn-hint'}">${h(S.busy || S.error || S.info)}</p>
      <h4>Notas anteriores</h4>
      ${list ? `<ul>${list}</ul>` : S.notas ? '<p class="cn-hint">Todavía no hay notas.</p>' : S.busy ? '' : '<button type="button" class="btn btn-ghost" data-cn-load>Volver a cargar</button>'}</div>`;
  }
  function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    if ('cnLoad' in b.dataset) return void load();
    if (b.dataset.cnAgain) return void send(b.dataset.cnAgain, '', false);
    if ('cnSave' in b.dataset) {
      if (!S.draft.trim()) { S.error = 'Escribe la nota primero.'; render(); $('claudeNoteText')?.focus(); return; }
      send(S.id, S.draft.trim(), true);
    }
  }
  function open() {
    if (S.tok !== token()) S = fresh(); // otra persona entró en este mismo navegador
    document.querySelectorAll('[data-finance-hub-tab]').forEach(b => {
      const on = b.dataset.financeHubTab === 'notas';
      b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('[data-finance-hub-panel]').forEach(p => {
      const on = p.dataset.financeHubPanel === 'notas';
      p.classList.toggle('active', on); p.hidden = !on;
    });
    if (!isAssistant() && !S.notas && !S.busy) load(); else render();
  }
  function styles() {
    if ($('claudeNotesStyles')) return;
    const st = document.createElement('style'); st.id = 'claudeNotesStyles';
    st.textContent = `.cn{max-width:680px;padding:22px;border:1px solid var(--border);border-radius:16px;background:var(--s1)}
      .cn h3{font-family:var(--font-h);font-size:1.35rem;margin:0 0 8px}.cn h4{font-family:var(--font-h);font-size:1.1rem;margin:18px 0 6px}
      .cn label{display:block;font-weight:600;font-size:.86rem;margin:14px 0 6px}
      .cn textarea{width:100%;box-sizing:border-box;padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--s1);color:var(--text);font:400 1rem/1.5 var(--font-b);resize:vertical;margin-bottom:10px}
      .cn-hint{color:var(--muted);font-size:.88rem;line-height:1.5;margin:6px 0}.cn-err{color:#b91c1c;font-size:.88rem}
      .cn ul{list-style:none;margin:0;padding:0}.cn li{border-top:1px solid var(--border);padding:12px 0}.cn li small{color:var(--muted)}
      .cn li p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}`;
    document.head.appendChild(st);
  }
  function attach() {
    const tabs = document.querySelector('#vFinanzas .finance-hub-tabs');
    if (!tabs) return false;
    if (tabs.querySelector('[data-finance-hub-tab="notas"]')) return true;
    styles();
    const tab = document.createElement('button');
    tab.type = 'button'; tab.className = 'finance-hub-tab'; tab.dataset.financeHubTab = 'notas';
    tab.setAttribute('role', 'tab'); tab.tabIndex = -1; tab.textContent = 'Notas para Claude';
    tab.addEventListener('click', open);
    tabs.appendChild(tab);
    const panel = document.createElement('div');
    panel.className = 'finance-hub-panel'; panel.id = 'claudeNotesPanel'; panel.dataset.financeHubPanel = 'notas';
    panel.setAttribute('role', 'tabpanel'); panel.hidden = true;
    panel.addEventListener('click', onClick);
    panel.addEventListener('input', e => { if (e.target.id === 'claudeNoteText') S.draft = e.target.value; });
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

  global.PanelClaudeNotes = Object.freeze({ open });
})(window);
