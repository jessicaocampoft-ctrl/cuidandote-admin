/* Cuidándote Fisioterapia — a qué cita o paquete corresponde cada pago recibido.
 *
 * Solo calcula propuestas: no guarda ni cambia nada. Compara tres cosas: el valor
 * contra lo que falta por pagar, la hora del pago contra la hora en que termina la sesión
 * (inicio + lo que dura el servicio; se admite pagar algo antes o después) y el nombre
 * de quien pagó contra el del paciente. Si dos propuestas se parecen, no elige.
 * La hora sola nunca basta: sin nombre y valor iguales, siempre decide Jessica.
 * Nunca es clara si el valor no es exacto, ni si junta pacientes distintos (salvo que
 * Jessica ya haya confirmado que esa persona paga por todos ellos).
 */
(function (global) {
  'use strict';

  const BEFORE = 45, AFTER = 30;   // días de cita antes / después del pago que se miran
  const CLOSE = 15;                // puntos: por debajo de esta diferencia, dos opciones se parecen
  const NEAR = 0.12;               // diferencia pequeña: redondeo o descuento
  const SKIP = new Set(['de', 'la', 'las', 'los', 'del', 'el', 'y', 'san']);
  const plain = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = v => plain(v).split(/[^a-z]+/).filter(w => w && !SKIP.has(w));
  const key = v => words(v).join(' ');
  const money = v => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO');
  const dayNum = d => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
  const mins = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const same = (a, b) => Math.abs(a - b) < 1;
  const side = (a, b, max = 10) => a.day === b.day && a.ini != null && b.ini != null && Math.abs(a.ini - b.ini) <= max;

  // 'si' = nombre y apellido; 'algo' = comparten una palabra; '' = nada en común.
  // Los bancos cortan los nombres: vale el comienzo de la palabra o una inicial.
  function nameLevel(payer, patient) {
    const a = words(payer), b = words(patient); if (!a.length || !b.length) return '';
    const used = new Set(); let full = 0, initials = 0, first = false;
    a.forEach(w => {
      const i = b.findIndex((x, n) => !used.has(n) && (x === w || (Math.min(x.length, w.length) >= 3 && (x.startsWith(w) || w.startsWith(x)))));
      if (i >= 0) { used.add(i); full++; if (!i) first = true; return; }
      const j = b.findIndex((x, n) => !used.has(n) && Math.min(x.length, w.length) === 1 && x[0] === w[0]);
      if (j >= 0) { used.add(j); initials++; }
    });
    if (first && full + initials >= 2) return 'si';
    return full ? 'algo' : '';
  }

  // Quién ha pagado por quién, según lo que Jessica ya confirmó.
  function memory(relaciones) {
    const m = {};
    (relaciones || []).forEach(r => { const k = key(r.pagador); if (words(r.pagador).length < 2) return; (m[k] = m[k] || new Set()); r.destinos.forEach(d => m[k].add(key(d.paciente))); });
    return m;
  }

  function span(n) { return n < 60 ? `${n} minuto${n === 1 ? '' : 's'}` : (h => `${h} hora${h === 1 ? '' : 's'}`)(Math.round(n / 60)); }
  // La cercanía se mide contra la hora de salida de la sesión (si se sabe cuánto dura).
  // Entre dos citas, la hora nunca suma tanto (menos de CLOSE) como para volver clara una de ellas.
  function timing(p, fecha, hora, dura) {
    const d = dayNum(fecha) - dayNum(p.fecha), abs = Math.abs(d), a = mins(p.hora), b = mins(hora);
    if (!d && a != null && b != null && dura > 0) {
      const x = a - (b + dura), early = b - a, n = Math.abs(x);
      const text = n <= 2 ? 'pagó justo al terminar' : x > 0 ? `pagó ${span(n)} después de terminar` : early > 0 ? `pagó ${span(early)} antes de empezar` : `pagó ${span(n)} antes de terminar`;
      return { d, min: x, salida: early <= 0 && x <= 45, cerca: x >= -20 && x <= 45, pts: x >= -20 && x <= 30 ? 28 : early <= 0 && x <= 60 ? 25 : early <= 60 && x <= 120 ? 22 : 18, near: early <= 60 && x <= 120, text };
    }
    if (!d && a != null && b != null) {
      const x = a - b, n = Math.abs(x);
      return { d, pts: n <= 120 ? 25 : 20, near: n <= 120, text: n <= 2 ? 'pagó a la hora de la cita' : `pagó ${span(n)} ${x > 0 ? 'después' : 'antes'} de la hora de la cita` };
    }
    if (!d) return { d, pts: 18, near: false, text: 'pagó el mismo día de la cita' };
    return { d, pts: abs <= 1 ? 14 : abs <= 3 ? 10 : abs <= 10 ? 5 : 0, near: false, text: `pagó ${abs} día${abs === 1 ? '' : 's'} ${d > 0 ? 'antes' : 'después'} de la cita` };
  }
  const NAME_PTS = { memoria: 42, si: 40, algo: 18, '': 0 };
  const NAME_TEXT = { memoria: 'ya había pagado por este paciente', si: 'coincide el nombre', algo: 'se parece una parte del nombre' };
  const PAID_PTS = { no: 6, revision: 5, auto: 3, si: 0 };

  /* data = { pagos, citas, paquetes, relaciones }
   * cita:    { id, nombre, tel, fecha, hora, dura, servicio, precio, falta, pagada: 'no'|'auto'|'revision'|'si' }
   * paquete: { id, nombre, paciente, tel, total, saldo, cuota, fecha, abonos:[{fecha, valor, ref}] }
   * sesiones: [{ paciente, fecha, hora, dura }] citas que ya van por un plan: solo dan la hora.
   * Devuelve { idPago: { nivel: 'clara'|'dudosa'|'ninguna', opciones: [...] } } */
  function match(data) {
    const linked = {}, done = new Set(), mem = memory(data.relaciones);
    (data.relaciones || []).forEach(r => { done.add(r.pago); r.destinos.forEach(d => { const k = d.tipo + '|' + d.id; linked[k] = (linked[k] || 0) + Number(d.valor || 0); }); });
    // Lo que todavía puede cubrir un pago: lo que falta o, si ya figura pagada, su precio.
    const citas = data.citas.map(c => {
      const free = Math.max(0, c.precio - (linked['cita|' + c.id] || 0));
      return { ...c, day: dayNum(c.fecha), ini: mins(c.hora), target: c.falta > 0 ? Math.min(c.falta, free) : free };
    }).filter(c => c.target > 0 && c.fecha);
    const levels = new Map();   // mismo pagador y paciente: se compara una sola vez
    const pagos = data.pagos.filter(p => !p.propio && !done.has(p.id)), out = {};
    pagos.forEach(p => { out[p.id] = options(p); });
    contested(pagos, out); taken(pagos, out);
    return out;

    function level(p, name) {
      const id = p.nombre + '|' + (p.nombreAviso || '') + '|' + name;
      if (!levels.has(id)) { const m = mem[key(p.nombre)] || mem[key(p.nombreAviso)]; levels.set(id, m && m.has(key(name)) ? 'memoria' : nameLevel(p.nombre, name)); }
      return levels.get(id);
    }
    function opt(destinos, valuePts, valueText, who, t, extra) {
      const text = [valueText, t && t.text, NAME_TEXT[who]].filter(Boolean).join(', ');
      return { destinos, score: valuePts + NAME_PTS[who] + (t ? t.pts : 0) + (extra?.pts || 0), who, exact: valuePts >= 30, dias: t ? Math.abs(t.d) : 99, near: !!t?.near, salida: !!t?.salida, min: t?.min, hora: t?.text || '', mixto: !!extra?.mixto, dif: extra?.dif || 0, motivo: text.charAt(0).toUpperCase() + text.slice(1), avisos: extra?.avisos || [] };
    }
    function options(p) {
      const list = [], noName = !words(p.nombre).length;
      const day = dayNum(p.fecha), window = citas.filter(c => c.day - day >= -BEFORE && c.day - day <= AFTER).map(c => ({ c, t: timing(p, c.fecha, c.hora, c.dura), who: level(p, c.nombre) }));
      window.forEach(({ c, t, who }) => {
        const dest = v => [{ tipo: 'cita', id: c.id, valor: v }], paid = { pts: PAID_PTS[c.pagada] };
        if (same(p.valor, c.target)) { if (who || !t.d) list.push(opt(dest(c.target), 40, 'coincide el valor', who, t, paid)); return; }
        if (!who) return;
        const other = pagos.find(q => q.id !== p.id && same(q.valor + p.valor, c.target) && Math.abs(dayNum(q.fecha) - dayNum(p.fecha)) <= 10 && (key(q.nombre) === key(p.nombre) || level(q, c.nombre)));
        if (other) list.push(opt(dest(p.valor), 28, `junto con otro pago de ${money(other.valor)} completa el valor`, who, t, paid));
        else if (Math.abs(p.valor - c.target) <= c.target * NEAR) list.push(opt(dest(Math.min(p.valor, c.target)), 24, 'el valor es parecido', who, t, { ...paid, dif: p.valor - c.target }));
        else if (same(p.valor * 2, c.target)) list.push(opt(dest(p.valor), 20, 'es la mitad del valor', who, t, { ...paid, dif: p.valor - c.target }));
        else if (p.valor < c.target && who !== 'algo') list.push(opt(dest(p.valor), 6, 'puede ser un abono', who, t, { ...paid, dif: p.valor - c.target }));
        else if (p.valor > c.target && who !== 'algo' && Math.abs(t.d) <= 10) list.push(opt(dest(c.target), 6, 'el valor es mayor: puede ser de dos personas o de un plan', who, t, { ...paid, dif: p.valor - c.target }));
      });
      combos(p, window).forEach(o => list.push(o));
      (data.paquetes || []).forEach(k => {
        const who = level(p, k.paciente), t = sessionEnd(p, k);
        if (who || t) packageOptions(p, k, who, t).filter(o => who || o.exact).forEach(o => list.push(o));
      });
      // Nada del mismo día coincide: al menos decir quién salió a esa hora. Siempre dudosa.
      if (!list.some(o => o.score >= 45 && !o.dias)) {
        window.filter(x => x.who ? x.t.salida : x.t.cerca).sort((a, b) => Math.abs(a.t.min) - Math.abs(b.t.min)).slice(0, 3).forEach(({ c, t, who }) => {
          const more = p.valor > c.target;
          list.push(opt([{ tipo: 'cita', id: c.id, valor: Math.min(p.valor, c.target) }], 20, more ? 'el valor es mayor: puede ser de dos personas o de un plan' : 'el valor no coincide: puede ser un abono', who, { ...t, pts: 30 - Math.min(5, Math.abs(t.min) / 9) }, { dif: p.valor - c.target }));
        });
        (data.paquetes || []).forEach(k => { const t = sessionEnd(p, k); if (t && k.saldo >= p.valor) list.push(opt([{ tipo: 'paquete', id: k.id, valor: p.valor }], 20, 'puede ser un abono a su plan', '', { ...t, pts: 26 }, { dif: p.valor - k.saldo })); });
      }
      list.sort((a, b) => b.score - a.score);
      const best = list[0], second = list[1];
      if (!best || best.score < 45) return { nivel: 'ninguna', opciones: [] };
      const clear = !noName && best.exact && !best.mixto && !best.dif && (best.who === 'si' || best.who === 'memoria') && best.dias <= 10 && (!second || best.score - second.score >= CLOSE);
      return { nivel: clear ? 'clara' : 'dudosa', opciones: clear ? [best] : list.filter(o => o.score >= Math.max(45, best.score - 35)).slice(0, 4) };
    }
    // El paciente del plan salió de una sesión cerca de la hora del pago.
    function sessionEnd(p, k) {
      return (data.sesiones || []).filter(s => s.fecha === p.fecha && key(s.paciente) === key(k.paciente)).map(s => timing(p, s.fecha, s.hora, s.dura)).filter(t => t.salida)[0];
    }
    // Un pago por varias citas: del mismo paciente, del mismo teléfono (citas dobles)
    // o de personas por las que ya ha pagado.
    function combos(p, window) {
      const pool = window.filter(x => x.who && x.c.target < p.valor), found = [];
      const tels = new Set(pool.filter(x => x.who !== 'algo' && x.c.tel).map(x => x.c.tel));
      window.forEach(x => { if (!x.who && x.c.tel && tels.has(x.c.tel) && x.c.target < p.valor) pool.push(x); });
      // Dos personas atendidas a la misma hora (o con pocos minutos de diferencia): una pudo pagar por las dos. Siempre lo decide ella.
      const main = pool.filter(x => x.who === 'si' || x.who === 'memoria'), extra = window.filter(x => !x.who && x.c.hora && (data.conPagadas || x.c.pagada !== 'si') && main.some(m => side(m.c, x.c)) && x.c.target < p.valor && !pool.includes(x));
      extra.forEach(x => { x.junto = true; pool.push(x); });
      const groups = {};
      pool.forEach(x => { const strong = x.junto || x.who !== 'algo' || (x.c.tel && tels.has(x.c.tel)); const k = strong ? '*' : key(x.c.nombre); (groups[k] = groups[k] || []).push(x); });
      Object.values(groups).forEach(g => {
        const near = g.sort((a, b) => Math.abs(a.t.d) - Math.abs(b.t.d) || b.t.pts - a.t.pts).slice(0, 9);
        (function walk(i, set, sum) {
          const oneDay = set.every(x => x.c.fecha === set[0].c.fecha);
          if (set.length > 1 && set.some(x => x.junto) && !together(set)) return;
          if (set.length > 1 && same(sum, p.valor)) { found.push({ set, sum, oneDay }); return; }
          // Diferencia pequeña: solo entre citas de un mismo día, cerca del pago.
          if (set.length > 1 && oneDay && (set.length < 3 || !set.some(x => x.junto)) && Math.abs(set[0].t.d) <= 3 && Math.abs(sum - p.valor) <= sum * NEAR) found.push({ set, sum, oneDay });
          if (set.length === 4 || i >= near.length || sum >= p.valor) return;
          walk(i + 1, [...set, near[i]], sum + near[i].c.target); walk(i + 1, set, sum);
        })(0, [], 0);
      });
      // Los de la misma hora solo valen junto a quien pagó, y a la misma hora.
      function together(set) { const main = set.filter(x => !x.junto); return !main.length || set.every(x => !x.junto || main.some(m => side(m.c, x.c))); }
      // Paga alguien que no aparece: dos personas que salieron juntas, cerca de la hora del pago, y suman justo el valor.
      const known = new Set(found.map(f => f.set.map(x => x.c.id).sort().join())), out = window.filter(x => x.t.salida && (x.who || (x.t.cerca && (data.conPagadas || x.c.pagada !== 'si'))) && x.c.target < p.valor);
      out.forEach((x, i) => out.slice(i + 1).forEach(y => {
        const sum = x.c.target + y.c.target, exact = same(sum, p.valor);
        if (!side(x.c, y.c, 30) || known.has([x.c.id, y.c.id].sort().join()) || !(exact || (((x.who && y.who) || ((x.who || y.who) && side(x.c, y.c))) && Math.abs(sum - p.valor) <= sum * NEAR))) return;
        found.push({ set: [x, y], sum, oneDay: true, salida: true });
      }));
      return found.filter(f => f.salida || (f.set.some(x => !x.junto) && together(f.set))).map(({ set, sum, oneDay, salida }) => {
        const order = { memoria: 3, si: 2, algo: 1, '': 0 }, who = set.reduce((m, x) => order[x.who] > order[m] ? x.who : m, '');
        // Cuenta la cita más lejana: dos del mismo día pesan más que una de hoy y otra de otra semana.
        const pts = Math.min(...set.map(x => x.t.pts)) + (oneDay ? 8 : 0), t = { ...set[0].t, pts, d: Math.max(...set.map(x => Math.abs(x.t.d))) };
        const paid = Math.min(...set.map(x => PAID_PTS[x.c.pagada]));
        const mixto = new Set(set.map(x => key(x.c.nombre))).size > 1 && !set.every(x => x.who === 'memoria') || !!salida, dif = same(sum, p.valor) ? 0 : p.valor - sum;
        let left = p.valor;
        const dest = set.map(x => { const v = Math.min(left, x.c.target); left -= v; return { tipo: 'cita', id: x.c.id, valor: v }; }).filter(d => d.valor > 0);
        return opt(dest, dif ? 24 : 34, `${dif ? 'se parece a la suma' : 'suma el valor'} de ${set.length} citas${oneDay ? ' del mismo día' : ''}${mixto ? ' de pacientes distintos' : ''}${set.some(x => x.junto) ? ' a la misma hora' : ''}`, who, t, { pts: paid, mixto, dif });
      }).sort((a, b) => b.score - a.score).slice(0, 3);
    }
    function packageOptions(p, k, who, fin) {
      const res = [], free = k.total - (linked['paquete|' + k.id] || 0), dest = v => [{ tipo: 'paquete', id: k.id, valor: v }], after = dayNum(p.fecha) - dayNum(k.fecha || p.fecha);
      if (after < -10 || p.valor > free) return res;
      const logged = (k.abonos || []).filter(a => !a.ref && a.fecha && same(a.valor, p.valor)).map(a => dayNum(a.fecha) - dayNum(p.fecha)).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      if (logged != null && Math.abs(logged) <= 15) {
        const n = Math.abs(logged), t = { d: logged, pts: n <= 1 ? 25 : n <= 5 ? 13 : 5, text: n ? `anotado a ${n} día${n === 1 ? '' : 's'} del pago` : 'anotado el mismo día' };
        res.push(opt(dest(p.valor), 40, 'coincide con un abono que ya está en el paquete', who, t, { avisos: ['yaAnotado'] })); return res;
      }
      if (!(k.saldo > 0) || p.valor > k.saldo) return res;
      const t = fin ? { ...fin, pts: 20 } : { d: 0, pts: 13, text: '' };
      if (k.cuota > 0 && same(p.valor, k.cuota)) res.push(opt(dest(p.valor), 40, 'coincide con la cuota que falta del paquete', who, t, { pts: 6 }));
      else if (same(p.valor, k.saldo)) res.push(opt(dest(p.valor), 40, 'coincide con lo que falta del paquete', who, t, { pts: 6 }));
      else if (same(p.valor * 2, k.total)) res.push(opt(dest(p.valor), 32, 'es la mitad del paquete', who, t, { pts: 6 }));
      else if (who !== 'algo') res.push(opt(dest(p.valor), 6, 'puede ser un abono al paquete', who, t, { pts: 6, dif: p.valor - k.saldo }));
      return res;
    }
    // Lo que ya es claro para un pago va de último en los demás, con aviso.
    function taken(list, res) {
      const by = {}; list.forEach(p => { if (res[p.id].nivel === 'clara') res[p.id].opciones[0].destinos.forEach(d => { if (d.tipo === 'cita') by[d.id] = p.id; }); });
      list.forEach(p => { const r = res[p.id]; if (r.nivel !== 'dudosa') return;
        r.opciones.forEach(o => { if (o.destinos.some(d => by[d.id])) o.avisos = [...new Set([...o.avisos, 'disputada'])]; });
        r.opciones.sort((a, b) => a.avisos.includes('disputada') - b.avisos.includes('disputada')); });
    }
    // Dos pagos que apuntan a lo mismo: ninguno se da por claro.
    function contested(list, res) {
      const want = {}, cap = {};
      citas.forEach(c => { cap['cita|' + c.id] = c.target; });
      (data.paquetes || []).forEach(k => { cap['paquete|' + k.id] = k.saldo > 0 ? k.saldo : k.total - (linked['paquete|' + k.id] || 0); });
      list.forEach(p => { const r = res[p.id]; if (r.nivel === 'clara') r.opciones[0].destinos.forEach(d => { const k = d.tipo + '|' + d.id; (want[k] = want[k] || []).push({ p, v: d.valor }); }); });
      Object.entries(want).forEach(([k, l]) => {
        if (l.length < 2 || l.reduce((s, x) => s + x.v, 0) <= cap[k] + 1) return;
        l.forEach(x => { const r = res[x.p.id]; r.nivel = 'dudosa'; r.opciones[0].avisos = [...new Set([...r.opciones[0].avisos, 'disputada'])]; });
      });
    }
  }

  global.PanelPaymentMatch = Object.freeze({ match, nameLevel, words, key });
})(typeof window !== 'undefined' ? window : globalThis);
