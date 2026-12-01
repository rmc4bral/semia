// Planilla Excel de Estadísticas: resumen, detalle de cada silobolsa y movimiento por mes.
import { makeXlsx, colName } from './xlsx.js';
import { dayOf, fmtDay, isoDay } from './ui.jsx';
import { siloLot, lotName, estanciaNombre } from './geo.js';
import { prioOf, prioLabel, estadoOf, ESTADOS, userName } from './modals.jsx';

const T = kg => (+kg || 0) / 1000;
const r1 = v => Math.round(v * 10) / 10;
const MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const enRango = (iso, r) => { const d = dayOf(iso); return !r || (d && d >= r.desde && d <= (r.hasta || r.desde)); };
const H = v => ({ v, s: 'h' }), B = v => ({ v, s: 'b' }), D1 = v => ({ v: r1(v), s: 'd1' }), I = v => ({ v, s: 'i' });

/**
 * opts.completa: true = todas las bolsas de la empresa; false = con los filtros de la pantalla (sección, variedad y período)
 * opts.ciclo: {desde, hasta} opcional (embolsadas o despachadas dentro del ciclo)
 * opts.finalizadas: incluir las bolsas ya despachadas
 */
export function statsWorkbook(state, { completa, ciclo, finalizadas, filtros, me }) {
  const { inEst, est, estNombre, grano, rango } = filtros || {};
  // qué bolsas entran: alcance (completa o filtros) + ciclo + estado
  const inCiclo = s => !ciclo || enRango(s.creadoEn, ciclo) || ((s.fin || s.inicio) && enRango(s.fin || s.inicio, ciclo));
  const silos = state.silos.filter(s => (completa || ((!inEst || inEst(siloLot(s, state.lots))) && (!grano || grano === 'all' || s.grano === grano) && (!rango || enRango(s.creadoEn, rango) || ((s.fin || s.inicio) && enRango(s.fin || s.inicio, rango)))))
    && inCiclo(s) && (finalizadas || (!s.fin && !s.inicio))).sort((a, b) => a.id.localeCompare(b.id));
  const stock = silos.filter(s => !s.fin && !s.inicio), desp = silos.filter(s => s.fin || s.inicio);
  const stockT = stock.reduce((a, s) => a + T(s.kg), 0), despT = desp.reduce((a, s) => a + T(s.kg), 0);
  const conHum = stock.filter(s => s.hum != null), w = conHum.reduce((a, s) => a + (+s.kg || 1), 0);
  const humAvg = w ? conHum.reduce((a, s) => a + s.hum * (+s.kg || 1), 0) / w : null;
  const per = r => (r ? `${fmtDay(r.desde)} al ${fmtDay(r.hasta || r.desde)}` : 'Todo el período');
  const empresa = state.estancia?.nombre || 'Acopia';
  const ahora = new Date();

  // --- Resumen ---
  const res = [
    [{ v: `Acopia · Estadísticas de ${empresa}`, s: 't' }],
    ['Generada', `${fmtDay(isoDay(ahora))} ${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}${me ? ` · ${userName(me.user, state)}` : ''}`],
    ['Contenido', completa ? 'Planilla completa (todas las secciones, variedades y fechas)' : `Con filtros: ${[est && est !== 'all' ? `sección ${estNombre}` : 'todas las secciones', grano && grano !== 'all' ? `variedad ${grano}` : 'todas las variedades', per(rango).toLowerCase()].join(' · ')}`],
    ['Ciclo', ciclo ? per(ciclo) : 'Sin ciclo (todas las fechas)'],
    ['Bolsas finalizadas', finalizadas ? 'Incluidas' : 'No incluidas'],
    [],
    [H('Indicador'), H('Valor')],
    ['Silobolsas en stock', I(stock.length)],
    ['Stock total (t)', D1(stockT)],
    ['Stock total (kg)', I(Math.round(stockT * 1000))],
    ['Variedades en stock', I(new Set(stock.map(s => s.grano || 'Sin variedad')).size)],
    ['Humedad promedio ponderada por kg (%)', humAvg != null ? D1(humAvg) : 'Sin mediciones'],
    ['Bolsas con humedad medida', `${conHum.length} de ${stock.length}`],
    ...(finalizadas ? [['Silobolsas despachadas', I(desp.length)], ['Despachado (t)', D1(despT)]] : []),
    [],
  ];
  const grupo = (key) => Object.values(stock.reduce((m, s) => { const k = key(s); (m[k] = m[k] || { k, n: 0, t: 0, h: [] }); m[k].n++; m[k].t += T(s.kg); if (s.hum != null) m[k].h.push(s.hum); return m; }, {})).sort((a, b) => b.t - a.t);
  res.push([H('Variedad'), H('Bolsas'), H('Toneladas'), H('% del stock'), H('Humedad prom. (%)')]);
  grupo(s => s.grano || 'Sin variedad').forEach(g => res.push([g.k, I(g.n), D1(g.t), { v: stockT ? g.t / stockT : 0, s: 'pct' }, g.h.length ? D1(g.h.reduce((a, b) => a + b, 0) / g.h.length) : '—']));
  res.push([]);
  res.push([H('Prioridad de salida'), H('Bolsas'), H('Toneladas'), H('% de las bolsas')]);
  ['alta', 'media', 'baja', null].forEach(p => { const ss = stock.filter(s => (prioOf(s.prio) || null) === p); res.push([p ? prioLabel(p) : 'Sin marcar', I(ss.length), D1(ss.reduce((a, s) => a + T(s.kg), 0)), { v: stock.length ? ss.length / stock.length : 0, s: 'pct' }]); });
  res.push([]);
  res.push([H('Lote'), H('Sección'), H('Bolsas'), H('Toneladas')]);
  Object.values(stock.reduce((m, s) => { const l = siloLot(s, state.lots), k = l?.id || s.lot || s.lote; (m[k] = m[k] || { lote: lotName(s.lote), sec: estanciaNombre(l, state) || '', n: 0, t: 0 }); m[k].n++; m[k].t += T(s.kg); return m; }, {}))
    .sort((a, b) => b.t - a.t).forEach(g => res.push([g.lote, g.sec, I(g.n), D1(g.t)]));

  // --- Silobolsas (detalle, con filtro de columnas) ---
  const head = ['ID', 'Sección', 'Lote', 'Variedad', 'Kg', 'Toneladas', 'Humedad (%)', 'Prioridad de salida', 'Estado', 'Embolsado', 'Inicio de extracción', 'Finalización', 'Registró', 'Largo (m)', 'Cabecera lat', 'Cabecera lng', 'Cola lat', 'Cola lng', 'Observaciones', 'Observaciones del despacho'];
  const det = [head.map(H)];
  silos.forEach(s => {
    const l = siloLot(s, state.lots), a = Array.isArray(s.latlng) ? s.latlng : null, b = Array.isArray(s.latlng2) ? s.latlng2 : null;
    det.push([B(s.id), estanciaNombre(l, state) || '', lotName(s.lote), s.grano || '', s.kg != null && s.kg !== '' ? I(+s.kg) : null, s.kg != null && s.kg !== '' ? D1(T(s.kg)) : null,
      s.hum != null ? D1(+s.hum) : null, prioLabel(s.prio) || '', ESTADOS[estadoOf(s)], dayOf(s.creadoEn) ? { v: dayOf(s.creadoEn), s: 'date' } : null,
      s.inicio ? { v: s.inicio, s: 'date' } : null, s.fin ? { v: s.fin, s: 'date' } : null, s.creadoPor ? userName(s.creadoPor, state) : '',
      s.largo != null ? D1(+s.largo) : null, a ? { v: a[0], s: 'd6' } : null, a ? { v: a[1], s: 'd6' } : null, b ? { v: b[0], s: 'd6' } : null, b ? { v: b[1], s: 'd6' } : null, s.obs || '', s.despachoObs || '']);
  });
  det.push([]);
  det.push([B('Total'), '', '', '', I(silos.reduce((a, s) => a + (+s.kg || 0), 0)), D1(silos.reduce((a, s) => a + T(s.kg), 0))]);

  // --- Por mes: embolsado y despachado ---
  const m = {};
  silos.forEach(s => { const k = (dayOf(s.creadoEn) || '').slice(0, 7); if (k) (m[k] = m[k] || { e: 0, en: 0, d: 0, dn: 0 }), m[k].e += T(s.kg), m[k].en++; if (s.fin || s.inicio) { const f = (s.fin || s.inicio).slice(0, 7); (m[f] = m[f] || { e: 0, en: 0, d: 0, dn: 0 }); m[f].d += T(s.kg); m[f].dn++; } });
  const mes = [[H('Mes'), H('Bolsas embolsadas'), H('Embolsado (t)'), H('Bolsas despachadas'), H('Despachado (t)')]];
  Object.keys(m).sort().forEach(k => { const [y, mo] = k.split('-').map(Number); mes.push([`${MES[mo - 1]} ${y}`, I(m[k].en), D1(m[k].e), I(m[k].dn), D1(m[k].d)]); });

  const nRows = det.length - 2;
  const blob = makeXlsx([
    { name: 'Resumen', rows: res, cols: [40, 22, 14, 14, 18] },
    { name: 'Silobolsas', rows: det, cols: [12, 20, 10, 16, 11, 11, 12, 18, 14, 12, 18, 13, 20, 10, 13, 13, 13, 13, 40, 40], freeze: 1, filter: `A1:${colName(head.length - 1)}${Math.max(1, nRows)}` },
    { name: 'Por mes', rows: mes, cols: [18, 18, 15, 20, 16], freeze: 1 },
  ], { title: `Estadísticas · ${empresa}`, author: 'Acopia' });
  const nombre = `acopia-estadisticas-${completa ? 'completa' : 'filtrada'}${ciclo ? `-${ciclo.desde}_${ciclo.hasta || ciclo.desde}` : ''}-${isoDay(ahora)}.xlsx`;
  return { blob, nombre, n: silos.length };
}
