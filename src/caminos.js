// Caminos de la sección para la navegación: el recorrido va por los caminos (los espacios entre lotes, a lo largo de los
// alambrados), nunca cruzando un lote por adentro. La red se arma con los contornos de los lotes y los cruces de cada camino.
import { pointInPoly } from './geo.js';

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function proj(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  const q = [a[0] + dx * t, a[1] + dy * t];
  return { q, t, d: d2(p, q) };
}
// simplifica el contorno (los KML traen cientos de vértices) sin moverlo más de tol
function rdp(pts, tol) {
  if (pts.length < 3) return pts;
  let idx = -1, max = 0; const a = pts[0], b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) { const d = proj(pts[i], a, b).d; if (d > max) { max = d; idx = i; } }
  if (max <= tol) return [a, b];
  return [...rdp(pts.slice(0, idx + 1), tol).slice(0, -1), ...rdp(pts.slice(idx), tol)];
}
function simplificar(poly, tol) {
  if (poly.length <= 4) return poly;
  // se corta el anillo en el vértice más lejano al primero para no perder esquinas
  let far = 0; poly.forEach((p, i) => { if (d2(p, poly[0]) > d2(poly[far], poly[0])) far = i; });
  const s = [...rdp(poly.slice(0, far + 1), tol).slice(0, -1), ...rdp([...poly.slice(far), poly[0]], tol).slice(0, -1)];
  return s.length >= 3 ? s : poly;
}

// grilla para buscar rápido segmentos cercanos
function grilla(cell) {
  const m = new Map(), k = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  return {
    add(item, a, b) {
      const x0 = Math.floor(Math.min(a[0], b[0]) / cell), x1 = Math.floor(Math.max(a[0], b[0]) / cell);
      const y0 = Math.floor(Math.min(a[1], b[1]) / cell), y1 = Math.floor(Math.max(a[1], b[1]) / cell);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const key = `${x},${y}`; (m.get(key) || m.set(key, []).get(key)).push(item); }
    },
    near(p, r = 1) {
      const out = new Set(), cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
      for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) (m.get(`${x},${y}`) || []).forEach(i => out.add(i));
      return out;
    },
    key: k,
  };
}

// red de caminos en coordenadas del plano (lots[].poly)
export function redCaminos(lots, mpu = 1) {
  const R = 75 / mpu, junta = 2.5 / mpu, tol = 3 / mpu; // ancho máximo de un camino, tolerancia de vértices compartidos
  const nodes = [], lotsDe = [], gN = grilla(junta * 4);
  const nodo = (p, li) => {
    for (const i of gN.near(p)) if (d2(nodes[i], p) <= junta) { lotsDe[i].add(li); return i; }
    const i = nodes.length; nodes.push(p); lotsDe.push(new Set([li])); gN.add(i, p, p); return i;
  };
  const polys = lots.filter(l => Array.isArray(l.poly) && l.poly.length >= 3).map(l => simplificar(l.poly, tol));
  const segs = [];
  polys.forEach((poly, li) => poly.forEach((p, i) => {
    const a = nodo(p, li), b = nodo(poly[(i + 1) % poly.length], li);
    if (a !== b) segs.push({ a, b, li, extra: [] });
  }));
  const gS = grilla(R);
  segs.forEach((s, i) => gS.add(i, nodes[s.a], nodes[s.b]));
  // el camino se puede cruzar en cualquier punto: puntos cada 80 m a lo largo de cada alambrado
  const paso = 80 / mpu;
  for (const sg of segs) {
    const A = nodes[sg.a], B = nodes[sg.b], L = d2(A, B), k = Math.floor(L / paso);
    for (let j = 1; j < k; j++) {
      const t = j / k, id = nodes.length;
      nodes.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); lotsDe.push(new Set([sg.li])); sg.extra.push([t, id]);
    }
  }
  // cruces del camino: de cada punto al alambrado de enfrente (el lote vecino más cercano de cada lado)
  const puentes = [];
  const n0 = nodes.length;
  for (let v = 0; v < n0; v++) {
    const p = nodes[v], mejor = new Map();
    for (const si of gS.near(p)) {
      const s = segs[si]; if (lotsDe[v].has(s.li)) continue;
      const r = proj(p, nodes[s.a], nodes[s.b]);
      if (r.d > R || r.d <= junta) continue;
      const m = mejor.get(s.li); if (!m || r.d < m.r.d) mejor.set(s.li, { si, r });
    }
    for (const { si, r } of mejor.values()) {
      const s = segs[si];
      if (r.t <= 0.001) puentes.push([v, s.a, r.d]);
      else if (r.t >= 0.999) puentes.push([v, s.b, r.d]);
      else { const id = nodes.length; nodes.push(r.q); lotsDe.push(new Set([s.li])); s.extra.push([r.t, id]); puentes.push([v, id, r.d]); }
    }
  }
  const adj = nodes.map(() => []), sub = [];
  const unir = (a, b, w) => { adj[a].push([b, w]); adj[b].push([a, w]); };
  for (const s of segs) {
    const cad = [s.a, ...s.extra.sort((x, y) => x[0] - y[0]).map(x => x[1]), s.b];
    for (let i = 0; i < cad.length - 1; i++) { const w = d2(nodes[cad[i]], nodes[cad[i + 1]]); unir(cad[i], cad[i + 1], w); sub.push([cad[i], cad[i + 1]]); }
  }
  puentes.forEach(([a, b, w]) => unir(a, b, w));
  const gSub = grilla(R);
  sub.forEach((e, i) => gSub.add(i, nodes[e[0]], nodes[e[1]]));
  return { nodes, adj, sub, gSub, polys, R };
}

// tramo de la red más cercano a p
function enganche(red, p) {
  let best = null;
  const prueba = cand => { for (const i of cand) { const [a, b] = red.sub[i]; const r = proj(p, red.nodes[a], red.nodes[b]); if (!best || r.d < best.d) best = { ...r, a, b, i }; } };
  prueba(red.gSub.near(p, 1));
  if (!best) prueba(red.sub.keys());
  return best;
}

// Dijkstra desde p hasta cada destino; devuelve [{ path: [[x,y]...], m: largo en unidades }] (null si no hay camino)
export function rutas(red, p, destinos) {
  if (!red || !red.sub.length) return destinos.map(() => null);
  // salidas: desde un camino, el alambrado más cercano; desde adentro de un lote, cualquiera de sus lados (sale por el que más conviene)
  const dentro = red.polys.find(poly => pointInPoly(p, poly)) || null, salidas = [];
  if (dentro) for (let i = 0; i < dentro.length; i++) {
    const m = proj(p, dentro[i], dentro[(i + 1) % dentro.length]), e = enganche(red, m.q);
    if (e) salidas.push({ ...e, salida: m.q, d: m.d + e.d });
  } else { const e = enganche(red, p); if (e) salidas.push(e); }
  if (!salidas.length) return destinos.map(() => null);
  const N = red.nodes.length, dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), from = new Int32Array(N).fill(-1);
  const heap = [];
  const push = (d, v) => { heap.push([d, v]); let i = heap.length - 1; while (i) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
  salidas.forEach((s, k) => [s.a, s.b].forEach(v => { const d = s.d + d2(s.q, red.nodes[v]); if (d < dist[v]) { dist[v] = d; prev[v] = -2; from[v] = k; push(d, v); } }));
  while (heap.length) {
    const [d, v] = pop(); if (d > dist[v]) continue;
    for (const [u, w] of red.adj[v]) if (d + w < dist[u]) { dist[u] = d + w; prev[u] = v; from[u] = from[v]; push(d + w, u); }
  }
  const camino = v => { const out = []; while (v >= 0) { out.push(red.nodes[v]); v = prev[v]; } return out.reverse(); };
  const cabeza = s => [p, ...(s.salida ? [s.salida] : []), s.q];
  return destinos.map(t => {
    const e = enganche(red, t); if (!e) return null;
    let best = null;
    // mismo tramo que una salida: directo por el alambrado
    salidas.forEach(s => { if (e.i === s.i) { const m = s.d + d2(s.q, e.q) + e.d; if (!best || m < best.m) best = { path: [...cabeza(s), e.q, t], m }; } });
    for (const v of [e.a, e.b]) {
      const m = dist[v] + d2(red.nodes[v], e.q) + e.d;
      if (isFinite(m) && (!best || m < best.m)) best = { path: [...cabeza(salidas[from[v]]), ...camino(v), e.q, t], m };
    }
    if (!best) return null;
    best.path = best.path.filter((q, i) => !i || d2(q, best.path[i - 1]) > 1e-6);
    return best;
  });
}
