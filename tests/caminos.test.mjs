// La navegación va por los caminos (espacios entre lotes): ningún tramo del recorrido cruza un lote por adentro
import { redCaminos, rutas } from '../src/caminos.js';
import { pointInPoly } from '../src/geo.js';
let ok = 0, fail = 0; const check = (c, m) => { if (c) ok++; else { fail++; console.log('FALLA:', m); } };
// 5 × 4 lotes de 1000 × 800 m con caminos de 30 m; algunos lotes irregulares (vértices de más, esquinas corridas)
const lots = []; let n = 1;
for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
  const x = c * 1030, y = r * 830, j = (r * 5 + c) % 3 === 0 ? 40 : 0;
  lots.push({ num: n++, poly: [[x, y], [x + 500, y + 3], [x + 1000, y], [x + 1000 - j, y + 800], [x + 400, y + 802], [x, y + 800]] });
}
const red = redCaminos(lots, 1);
const adentro = q => lots.some(l => { const p = l.poly, cx = p.reduce((s, v) => s + v[0], 0) / p.length, cy = p.reduce((s, v) => s + v[1], 0) / p.length;
  // 6 m hacia el centro: si eso queda dentro del lote, el punto no está sobre el alambrado sino adentro
  const dx = cx - q[0], dy = cy - q[1], L = Math.hypot(dx, dy) || 1; return pointInPoly(q, p) && pointInPoly([q[0] + dx / L * 6, q[1] + dy / L * 6], p) && minBorde(q, p) > 3; });
function minBorde(q, p) { let m = Infinity; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy))); m = Math.min(m, Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t)); } return m; }
const cruza = path => { for (let i = 0; i < path.length - 1; i++) for (let k = 1; k < 40; k++) { const q = [path[i][0] + (path[i + 1][0] - path[i][0]) * k / 40, path[i][1] + (path[i + 1][1] - path[i][1]) * k / 40]; if (adentro(q)) return q; } return null; };
const casos = [
  [[1015, 400], [4120, 2490 + 830 * 0 + 820 * 0 + 0], 'camino vertical → otra punta de la sección'],
  [[2060, 815], [500, 3290], 'cruce de caminos → borde de un lote lejano'],
  [[-15, 1200], [4120, 1200], 'camino perimetral oeste → este'],
  [[2500, 1200], [2575, 2490], 'dentro de un lote → silo en otro lote'],
];
for (const [p, t, m] of casos) {
  const [r] = rutas(red, p, [t]);
  check(r && r.path.length > 2, `${m}: hay recorrido`);
  if (!r) continue;
  const c = cruza(r.path.slice(p === casos[3][0] ? 1 : 0)); // el que arranca dentro de un lote sale primero al alambrado
  check(!c, `${m}: no cruza lotes ${c ? JSON.stringify(c.map(Math.round)) : ''}`);
  const recta = Math.hypot(t[0] - p[0], t[1] - p[1]);
  check(r.m >= recta - 1 && r.m < recta * 2.2, `${m}: largo coherente (${Math.round(r.m)} m vs ${Math.round(recta)} m en línea recta)`);
}
console.log(`caminos: ${ok} OK, ${fail} fallas`); if (fail) process.exit(1);
