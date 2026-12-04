// Silobolsas de prueba: simula una campaña sobre los lotes reales para ver el mapa, el panel y las estadísticas con datos.
// Las variedades van por franjas (grupos de 3 a 6 lotes vecinos con la misma variedad) y cada lote tiene una sola variedad.
// Las bolsas quedan sobre el contorno del lote (como en el campo) y marcadas como prueba: se quitan todas con un botón.
import { centroid, perimeter, pointAt, isSiloLot, normalizeState, lotIdOf } from './geo.js';

// generador con semilla: la misma sección da siempre la misma simulación
function rng(seed) {
  let a = 0; for (const c of String(seed)) a = (a * 31 + c.charCodeAt(0)) | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const entre = (r, a, b) => a + (b - a) * r();

// humedad típica de cosecha y época de embolsado (mes 1 a 12) por variedad
const PERFIL = {
  Soja: { hum: [11, 14.5], meses: [4, 5] }, 'Maíz': { hum: [13, 17.5], meses: [4, 7] }, Trigo: { hum: [11, 13.5], meses: [12, 1] },
  Girasol: { hum: [7, 10.5], meses: [2, 3] }, Sorgo: { hum: [12, 15.5], meses: [5, 6] }, Cebada: { hum: [11, 13], meses: [12, 1] },
};
// orden de las franjas: soja y maíz dominan, como en una campaña real; nunca dos franjas seguidas iguales
const ROTACION = ['Soja', 'Maíz', 'Soja', 'Trigo', 'Maíz', 'Girasol', 'Soja', 'Sorgo', 'Maíz', 'Cebada'];

function fecha(r, meses, hoy) {
  const [m1, m2] = meses, span = ((m2 - m1 + 12) % 12) + 1, m = ((m1 - 1 + Math.floor(r() * span)) % 12) + 1;
  let y = hoy.getFullYear(); const d = new Date(Date.UTC(y, m - 1, 1 + Math.floor(r() * 27), 15, 10));
  while (d > hoy) d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d;
}
const iso = d => d.toISOString().slice(0, 10);

// lotes con silobolsas de una sección, ordenados en franjas a lo largo de su eje más largo
function enFranjas(lots) {
  const c = lots.map(l => ({ l, p: centroid(l.poly) }));
  const xs = c.map(x => x.p[0]), ys = c.map(x => x.p[1]);
  const anchoX = Math.max(...xs) - Math.min(...xs), anchoY = Math.max(...ys) - Math.min(...ys);
  // franjas a lo largo del lado más largo de la sección (filas este–oeste si es más ancha que alta); se recorren en serpentina
  const [a, b] = anchoX >= anchoY ? [1, 0] : [0, 1];
  // alto de la franja = tamaño típico de un lote en ese sentido (mediana)
  const ext = lots.map(l => { const v = l.poly.map(p => p[a]); return Math.max(...v) - Math.min(...v); }).sort((p, q) => p - q);
  const paso = ext[Math.floor(ext.length / 2)] || 1, min = Math.min(...c.map(q => q.p[a]));
  const banda = x => Math.floor((x.p[a] - min) / paso + 0.5);
  return c.sort((p, q) => banda(p) - banda(q) || (banda(p) % 2 ? q.p[b] - p.p[b] : p.p[b] - q.p[b])).map(x => x.l);
}

// lado del lote donde van las bolsas: uno de los más largos (el del camino) que no comparta alambrado con bolsas
// del lote vecino, así cada lote muestra sus bolsas de un solo color
function ladoLargo(poly, usados, cerca) {
  const cum = perimeter(poly), lados = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    lados.push({ t0: cum[i], largo: cum[i + 1] - cum[i], mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
  }
  lados.sort((p, q) => q.largo - p.largo);
  const libre = lados.filter(x => x.largo >= lados[0].largo * 0.6).find(x => !usados.some(u => Math.hypot(u[0] - x.mid[0], u[1] - x.mid[1]) < cerca)) || lados[0];
  usados.push(libre.mid);
  return libre;
}

export function simularSilos(state0, geo, { seccion = 'all', variedades } = {}) {
  const state = normalizeState(state0), hoy = new Date();
  const mpu = geo?.metersPerUnit || 1;
  const lista = (variedades && variedades.length ? variedades : Object.keys(PERFIL));
  const rot = ROTACION.filter(v => lista.includes(v)); const orden = rot.length ? rot : lista;
  const kmls = (state.georef?.kmls || []).filter(k => seccion === 'all' || k.id === seccion);
  const grupos = kmls.length ? kmls.map(k => ({ id: k.id, lots: state.lots.filter(l => l.kml === k.id) })) : [{ id: 'unica', lots: state.lots }];
  const silos = []; let lotes = 0;
  grupos.forEach((g, gi) => {
    const lots = g.lots.filter(l => isSiloLot(l) && Array.isArray(l.poly) && l.poly.length >= 3);
    if (!lots.length) return;
    const r = rng(`acopia-${g.id}`);
    const fr = enFranjas(lots), usados = [];
    let i = 0, k = gi * 3;
    while (i < fr.length) {
      // franjas de 3 lotes como mínimo; después van variando (3 a 6)
      const n = Math.min(fr.length - i, 3 + Math.floor(r() * 4));
      const grano = orden[k++ % orden.length], perfil = PERFIL[grano] || { hum: [11, 15], meses: [3, 6] };
      for (const l of fr.slice(i, i + n)) {
        if (r() < 0.12) continue; // algunos lotes todavía sin embolsar
        lotes++;
        const ha = l.ha || 100, cant = Math.max(3, Math.min(10, Math.round(ha / 22 + entre(r, -1, 2))));
        // repartidas a lo largo de todo el lado (bien separadas para que se lean en el mapa), a 60 m de las esquinas
        const { t0, largo } = ladoLargo(l.poly, usados, 150 / mpu), margen = Math.min(60 / mpu, largo / 4);
        const sep = Math.max(35 / mpu, (largo - 2 * margen) / Math.max(1, cant - 1));
        const hueco = Math.max(0, largo - 2 * margen - (cant - 1) * sep);
        const emb = fecha(r, perfil.meses, hoy);
        for (let j = 0; j < cant; j++) {
          const t = t0 + margen + hueco * 0.5 + j * sep;
          const pt = pointAt(l.poly, t), map = pt.point.map(v => Math.round(v * 100) / 100);
          const dia = new Date(emb.getTime() + j * 86400000 * Math.floor(entre(r, 0, 3)));
          const s = {
            lot: lotIdOf(l), lote: l.num, grano, map, t: Math.round((t % perimeter(l.poly)[l.poly.length]) * 100) / 100, ang: Math.round(pt.angle * 1e4) / 1e4,
            latlng: geo ? geo.toLatLng(map).map(v => +v.toFixed(7)) : null,
            kg: Math.round(entre(r, 165000, 238000) / 100) * 100, hum: Math.round(entre(r, ...perfil.hum) * 10) / 10,
            prio: r() < 0.25 ? 'alta' : r() < 0.6 ? 'media' : 'baja', creadoEn: (dia > hoy ? hoy : dia).toISOString(),
          };
          // parte de la temporada ya despachada (sale del mapa y del stock, suma a los despachos por mes)
          if (r() < 0.14) {
            const ini = new Date(Math.min(hoy.getTime() - 86400000 * 3, new Date(s.creadoEn).getTime() + 86400000 * entre(r, 40, 160)));
            if (ini > new Date(s.creadoEn)) { s.inicio = iso(ini); s.fin = iso(new Date(Math.min(hoy.getTime(), ini.getTime() + 86400000 * Math.floor(entre(r, 1, 4))))); }
          }
          silos.push(s);
        }
      }
      i += n;
    }
  });
  return { silos, lotes };
}
