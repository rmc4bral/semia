import { redCaminos, rutas } from './caminos.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { guardarArchivo, NATIVO } from './native.js';
import { createPortal } from 'react-dom';
import { Button, Field, Icon, Logo, Select, Segmented, TextInput, fmtNum, fmtDay, dayOf, isoDay, useToast } from './ui.jsx';
import { loadInformeLib } from './maplayers.js';
import { siloLot, isSiloLot, lotName, estanciaNombre, sortLots, poleLabel, centroid, pointInPoly, snapToBorder } from './geo.js';
import { varColor } from './colors.js';
import { prioLabel, estadoOf, ESTADOS } from './modals.jsx';

/* ---------- Impresión: posición de silobolsas por lote (mapa vectorial + totales + tabla) ---------- */
const T = kg => (+kg || 0) / 1000;
// bolsa cuyo punto cae fuera del polígono de su lote (p. ej. registrada con el GPS desde otro lugar)
export const fueraDeLote = (s, state) => { const l = siloLot(s, state.lots); return !!(l?.poly?.length > 2 && s.map && !pointInPoly(s.map, l.poly)); };
// La hoja es siempre A4 vertical: el mapa va compacto (proporción 1000 × 560, unos 190 × 106 mm) y deja lugar a las tablas.
// Letra de las etiquetas: 16 unidades ≈ 3 mm ≈ 8,5 pt, la misma que las tablas.
const W = 1000, PAD = 26, H = 560;
const fontFor = () => 16;

// encaja coordenadas del mapa en el lienzo, manteniendo proporción
function fitter(points, H) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  points.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
  const k = Math.min((W - PAD * 2) / Math.max(1e-9, x1 - x0), (H - PAD * 2) / Math.max(1e-9, y1 - y0));
  const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
  return { k, f: ([x, y]) => [ox + (x - x0) * k, oy + (y - y0) * k] };
}

// etiquetas sin superponerse: prueba posiciones alrededor de la bolsa y se aleja si hace falta (con línea guía)
function placeLabels(items, blocked, H) {
  const FONT = fontFor(H);
  const boxes = [...blocked], out = [];
  const hit = b => b.x < PAD / 2 || b.y < PAD / 2 || b.x + b.w > W - PAD / 2 || b.y + b.h > H - PAD / 2 || boxes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
  items.forEach(it => {
    // ancho a la medida del texto: ID en monoespaciada negrita y variedad en la letra común
    const w = Math.max(it.l1.length * FONT * .62, it.l2.length * FONT * .95 * .54) + 12, h = FONT * 2 + 9;
    let best = null;
    for (let ring = 0; ring < 7 && !best; ring++) {
      const d = 10 + ring * 16;
      for (const [dx, dy] of [[it.nx, it.ny], [-it.nx, -it.ny], [it.ux, it.uy], [-it.ux, -it.uy], [it.nx + it.ux, it.ny + it.uy], [it.nx - it.ux, it.ny - it.uy], [-it.nx + it.ux, -it.ny + it.uy], [-it.nx - it.ux, -it.ny - it.uy]]) {
        const cx = it.m[0] + dx * (d + h / 2), cy = it.m[1] + dy * (d + h / 2);
        const b = { x: cx - w / 2, y: cy - h / 2, w, h };
        if (!hit(b)) { best = { ...b, lead: ring > 0 }; break; }
      }
    }
    if (!best) { const b = { x: Math.min(W - w - 4, Math.max(4, it.m[0] - w / 2)), y: Math.min(H - h - 4, it.m[1] + 12), w, h }; best = { ...b, lead: true }; }
    boxes.push(best); out.push({ ...it, box: best });
  });
  return out;
}

function PrintMap({ state, geo, lots, silos, ctx, H, zoom, ordered }) {
  const data = useMemo(() => {
    // si alguna bolsa quedó registrada fuera de su lote, acercar mostraría un recorte sin lotes: se encuadran los lotes completos
    const zoomOk = zoom && !silos.some(s => fueraDeLote(s, state)) && lots.some(l => l.poly?.length > 2);
    const anyFuera = silos.some(s => fueraDeLote(s, state));
    const pts = zoomOk ? [] : lots.flatMap(l => l.poly || []);
    // las bolsas fuera de su lote no estiran el encuadre (si están lejos, los lotes quedarían diminutos)
    silos.forEach(s => { if (anyFuera && fueraDeLote(s, state)) return; if (s.map) pts.push(s.map); if (s.map2) pts.push(s.map2); });
    if (!pts.length) return null;
    if (zoomOk) { // acercar a las bolsas, con un margen de ~120 m alrededor
      const m = 120 / (geo?.metersPerUnit || 1); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
      pts.push([x0 - m, y0 - m], [x1 + m, y1 + m]);
    }
    const { k, f } = fitter(pts, H);
    const lotsSvg = lots.filter(l => l.poly?.length).map(l => ({ l, d: l.poly.map((p, i) => `${i ? 'L' : 'M'}${f(p).map(v => v.toFixed(1)).join(' ')}`).join('') + 'Z', c: f(l.poly.length > 2 ? poleLabel(l.poly) : centroid(l.poly)) }));
    // bolsa de un punto (marcado rápido): tramo corto centrado en el punto, paralelo al borde del lote más cercano
    const half = Math.max(7, (25 / (geo?.metersPerUnit || 1)) * k);
    const bag = s => {
      if (s.map2) return { s, a: f(s.map), b: f(s.map2) };
      const c = f(s.map), l = siloLot(s, state.lots);
      if (!l?.poly || l.poly.length < 3) return { s, a: c, b: null };
      const an = snapToBorder(s.map, l.poly).angle, dx = Math.cos(an) * half, dy = Math.sin(an) * half;
      return { s, a: [c[0] - dx, c[1] - dy], b: [c[0] + dx, c[1] + dy], uno: true };
    };
    const sel = silos.map(bag), others = ctx.map(bag);
    // etiqueta de cada bolsa: ID y variedad, hacia afuera del lote cuando se puede
    const items = sel.map((g, i) => {
      const m = g.b ? [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2] : g.a;
      let ux = 1, uy = 0; if (g.b) { const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) || 1; ux = (g.b[0] - g.a[0]) / L; uy = (g.b[1] - g.a[1]) / L; }
      let nx = -uy, ny = ux;
      const lot = lotsSvg.find(x => x.l === siloLot(g.s, state.lots));
      if (lot && (nx * (lot.c[0] - m[0]) + ny * (lot.c[1] - m[1])) > 0) { nx = -nx; ny = -ny; } // hacia el borde, lejos del centro del lote
      return { ...g, i, m, ux, uy, nx, ny, l1: g.s.id, l2: g.s.grano || 'Sin variedad' }; // el número de orden va solo en el círculo de la bolsa
    });
    const blocked = sel.map(g => { const xs = [g.a[0], (g.b || g.a)[0]], ys = [g.a[1], (g.b || g.a)[1]]; return { x: Math.min(...xs) - 3, y: Math.min(...ys) - 3, w: Math.abs(xs[1] - xs[0]) + 6, h: Math.abs(ys[1] - ys[0]) + 6 }; });
    // solo se etiquetan las bolsas que caen dentro del encuadre
    const inView = g => g.m[0] >= 0 && g.m[0] <= W && g.m[1] >= 0 && g.m[1] <= H;
    const labels = placeLabels(items.filter(inView), blocked, H);
    // escala gráfica y norte
    const mpu = geo?.metersPerUnit || null; let scale = null;
    if (mpu) { const mPx = mpu / k; const target = 160 * mPx; const nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(v => v >= target * .6) || 5000; scale = { m: nice, px: nice / mPx }; }
    let north = -90;
    if (geo && lots[0]?.poly?.length) { const c = centroid(lots[0].poly), ll = geo.toLatLng(c), n = geo.toMap(ll[0] + 0.001, ll[1]); north = Math.atan2(n[1] - c[1], n[0] - c[0]) * 180 / Math.PI; }
    // recorrido de salida: une las bolsas en el orden elegido
    // por los caminos (espacios entre lotes), nunca cruzando un lote; si no hay camino, en línea recta
    let route = null;
    if (ordered && items.length > 1) {
      const red = redCaminos(state.lots, geo?.metersPerUnit || 1), cen = x => (x.map2 ? [(x.map[0] + x.map2[0]) / 2, (x.map[1] + x.map2[1]) / 2] : x.map);
      const pts = [items[0].m];
      for (let i = 1; i < items.length; i++) {
        const [r] = rutas(red, cen(items[i - 1].s), [cen(items[i].s)]);
        if (r) r.path.slice(1, -1).forEach(q => pts.push(f(q)));
        pts.push(items[i].m);
      }
      route = pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('');
    }
    return { lotsSvg, others, labels, scale, north, route, items };
  }, [state, geo, lots, silos, ctx, H, zoom, ordered]);
  if (!data) return <div className="pr-empty muted">Los lotes elegidos no tienen forma cargada para dibujar el mapa.</div>;
  const { lotsSvg, others, labels, scale, north, route, items } = data;
  const FONT = fontFor(H);
  const bw = 5.5;
  return (
    <svg className="pr-map" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Mapa con ${labels.length} silobolsas`}>
      <rect x="0" y="0" width={W} height={H} className="pr-bg" />
      <g>
      {lotsSvg.map(x => <path key={x.l.id || x.l.num} d={x.d} className="pr-lot" />)}
      {lotsSvg.map(x => <text key={'t' + (x.l.id || x.l.num)} x={x.c[0]} y={x.c[1]} className="pr-lot-t" textAnchor="middle" dominantBaseline="middle">{isSiloLot(x.l) ? `Lote ${x.l.num}` : x.l.num}{x.l.nombre ? ` · ${x.l.nombre}` : ''}</text>)}
      {route && <path d={route} className="pr-route" />}
      {others.map(g => g.b ? <line key={'o' + g.s.id} x1={g.a[0]} y1={g.a[1]} x2={g.b[0]} y2={g.b[1]} className="pr-bag-o" strokeWidth={bw - 1} /> : <circle key={'o' + g.s.id} cx={g.a[0]} cy={g.a[1]} r={bw / 2} className="pr-bag-o" />)}
      {labels.map(g => (
        <g key={g.s.id}>
          {g.box.lead && <line x1={g.m[0]} y1={g.m[1]} x2={g.box.x + g.box.w / 2} y2={g.box.y + g.box.h / 2} className="pr-lead" />}
          {g.b ? <><line x1={g.a[0]} y1={g.a[1]} x2={g.b[0]} y2={g.b[1]} className="pr-bag-halo" strokeWidth={bw + 2.4} /><line x1={g.a[0]} y1={g.a[1]} x2={g.b[0]} y2={g.b[1]} className="pr-bag" strokeWidth={bw} style={{ stroke: varColor(g.s.grano, state) }} /></> : <circle cx={g.a[0]} cy={g.a[1]} r={bw / 2 + 1} className="pr-bag-dot" style={{ fill: varColor(g.s.grano, state) }} />}
          {g.b && <><circle cx={g.a[0]} cy={g.a[1]} r="2.6" className="pr-a" /><circle cx={g.b[0]} cy={g.b[1]} r="2.6" className="pr-b" /></>}
          <rect x={g.box.x} y={g.box.y} width={g.box.w} height={g.box.h} rx="3" className="pr-lab" />
          <text x={g.box.x + 6} y={g.box.y + FONT + 2.5} textAnchor="start" className="pr-id" fontSize={FONT}>{g.l1}</text>
          <text x={g.box.x + 6} y={g.box.y + FONT * 2 + 5} textAnchor="start" className="pr-var" fontSize={FONT * .95}>{g.l2}</text>
        </g>
      ))}
      {ordered && items.map((g, i) => <g key={'n' + g.s.id} className="pr-ord" transform={`translate(${g.m[0].toFixed(1)} ${g.m[1].toFixed(1)})`}><circle r={FONT * .72} /><text y={(FONT * .82 * .36).toFixed(2)} textAnchor="middle" fontSize={FONT * .82}>{i + 1}</text></g>)}
      </g>
      <g transform={`translate(${W - 40} 40)`} className="pr-north">
        <g transform={`rotate(${north + 90})`}><path d="M0 -16 L6 6 L0 2 L-6 6Z" /></g>
        <text y="26" textAnchor="middle">N</text>
      </g>
      {scale && (
        <g transform={`translate(${PAD} ${H - 18})`} className="pr-scale">
          <rect x="0" y="-5" width={scale.px / 2} height="5" /><rect x={scale.px / 2} y="-5" width={scale.px / 2} height="5" className="pr-scale-w" />
          <text x="0" y="-9">0</text><text x={scale.px} y="-9" textAnchor="middle">{scale.m >= 1000 ? `${scale.m / 1000} km` : `${scale.m} m`}</text>
        </g>
      )}
    </svg>
  );
}

/* ---------- Informe: tablero de existencias en una sola imagen vectorial (indicadores y gráficos) ---------- */
const HUM_R = [['seco', 'Hasta 14 %', h => h != null && h <= 14], ['medio', '14 a 16 %', h => h != null && h > 14 && h <= 16], ['alto', 'Más de 16 %', h => h != null && h > 16], ['sin', 'Sin medir', h => h == null]];
const HUM_OPTS = [{ value: 'all', label: 'Todas' }, ...HUM_R.map(([v, l]) => ({ value: v, label: l }))];
const EST_OPTS = [{ value: 'act', label: 'Activas' }, { value: 'desp', label: 'Despachadas' }, { value: 'all', label: 'Todas' }];
const EST_OK = { act: e => e === 'act', desp: e => e !== 'act', all: () => true };
const INK = '#16301F', MUT = '#5B6B5F', LIN = '#E3E8E1', BAR = '#2F5D3A', BAR_SIN = '#B8C2BA'; // gráficos en un solo tono verde (formal)
// humedad promedio ponderada por kilos (si no hay kilos, promedio simple)
export function humProm(silos) {
  const c = silos.filter(s => s.hum != null && s.hum !== ''); if (!c.length) return null;
  const w = c.reduce((a, s) => a + (+s.kg || 0), 0);
  return w > 0 ? c.reduce((a, s) => a + (+s.hum) * (+s.kg || 0), 0) / w : c.reduce((a, s) => a + (+s.hum), 0) / c.length;
}
const arc = (cx, cy, r, a0, a1) => { const p = a => [cx + r * Math.cos(a), cy + r * Math.sin(a)], [x0, y0] = p(a0), [x1, y1] = p(a1); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };

function InformeDash({ rows, state, porSec, secNombre }) {
  const kg = rows.reduce((a, s) => a + (+s.kg || 0), 0), hp = humProm(rows);
  const vars = Object.entries(rows.reduce((m, s) => { const k = s.grano || 'Sin variedad'; m[k] = (m[k] || 0) + (+s.kg || 0); return m; }, {})).sort((a, b) => b[1] - a[1]);
  const nVar = vars.filter(([v]) => v !== 'Sin variedad').length;
  // barras: por sección si hay varias; si no, los lotes con más toneladas
  const grp = porSec
    ? Object.entries(rows.reduce((m, s) => { const k = secNombre(s); m[k] = (m[k] || 0) + (+s.kg || 0); return m; }, {}))
    : Object.entries(rows.reduce((m, s) => { const k = lotName(s.lote); m[k] = (m[k] || 0) + (+s.kg || 0); return m; }, {}));
  const bars = grp.sort((a, b) => b[1] - a[1]).slice(0, 6), bMax = Math.max(1, ...bars.map(b => b[1]));
  const hum = HUM_R.map(([k, l, f]) => [l, rows.filter(s => f(s.hum)).length]), hMax = Math.max(1, ...hum.map(h => h[1]));
  const KP = [
    ['Toneladas', fmtNum(T(kg), 1), `${fmtNum(kg)} kg`],
    ['Silobolsas', fmtNum(rows.length), rows.length === 1 ? 'bolsa' : 'bolsas'],
    ['Humedad promedio', hp != null ? `${fmtNum(hp, 1)} %` : '—', 'ponderada por kilos'],
    ['Variedades', fmtNum(nVar), vars.slice(0, 2).map(v => v[0]).join(', ') + (vars.length > 2 ? '…' : '')],
  ];
  const Y = 132; // inicio de los gráficos
  let a0 = -Math.PI / 2;
  return (
    <svg className="pr-dash" viewBox="0 0 1000 400" role="img" aria-label="Resumen del informe">
      {KP.map(([l, v, sub], i) => (
        <g key={l} transform={`translate(${i * 250} 0)`}>
          {i > 0 && <line x1="0" y1="8" x2="0" y2="104" stroke={LIN} strokeWidth="1.5" />}
          <text x={i ? 22 : 0} y="26" fontSize="15" fill={MUT}>{l}</text>
          <text x={i ? 22 : 0} y="72" fontSize="40" fontWeight="600" fill={INK}>{v}</text>
          <text x={i ? 22 : 0} y="98" fontSize="13.5" fill={MUT}>{sub}</text>
        </g>
      ))}
      <line x1="0" y1="118" x2="1000" y2="118" stroke={LIN} strokeWidth="1.5" />
      {/* tres columnas iguales (300 de ancho, 50 de separación): título arriba y contenido en la misma franja */}
      {/* torta: toneladas por variedad (anillo fino con los colores de cada variedad) */}
      <g transform={`translate(0 ${Y})`}>
        <text x="0" y="22" fontSize="16" fontWeight="600" fill={INK}>Toneladas por variedad</text>
        <g transform="translate(74 150)">
          <circle r="60" fill="none" stroke={LIN} strokeWidth="12" />
          {kg > 0 && vars.length === 1 && <circle r="60" fill="none" stroke={varColor(vars[0][0], state)} strokeWidth="12" />}
          {kg > 0 && vars.length > 1 && vars.map(([v, k]) => { const d = (k / kg) * Math.PI * 2, gap = 0.035, p = <path key={v} d={arc(0, 0, 60, a0 + gap / 2, a0 + Math.max(d - gap / 2, gap / 2 + 0.0001))} fill="none" stroke={varColor(v, state)} strokeWidth="12" />; a0 += d; return p; })}
          <text y="0" textAnchor="middle" fontSize="20" fontWeight="600" fill={INK}>{fmtNum(T(kg), 1)}</text>
          <text y="19" textAnchor="middle" fontSize="12.5" fill={MUT}>toneladas</text>
        </g>
        {vars.slice(0, 6).map(([v, k], i) => (
          <g key={v} transform={`translate(160 ${155 - ((Math.min(vars.length, 6) - 1) * 27) / 2 + i * 27})`}>
            <circle cx="5" cy="-5" r="5" fill={varColor(v, state)} />
            <text x="17" y="0" fontSize="14" fill={INK}>{v.length > 12 ? v.slice(0, 11) + '…' : v}</text>
            <text x="140" y="0" textAnchor="end" fontSize="14" fontWeight="600" fill={INK}>{kg ? Math.round((k / kg) * 100) : 0} %</text>
          </g>
        ))}
      </g>
      {/* barras: toneladas por sección o por lote */}
      <g transform={`translate(350 ${Y})`}>
        <text x="0" y="22" fontSize="16" fontWeight="600" fill={INK}>{porSec ? 'Toneladas por sección' : 'Lotes con más toneladas'}</text>
        {bars.map(([l, k], i) => (
          <g key={l} transform={`translate(0 ${86 + i * 32})`}>
            <text x="0" y="0" fontSize="14" fill={INK}>{l.length > 14 ? l.slice(0, 13) + '…' : l}</text>
            <rect x="118" y="-11" width="124" height="10" rx="2" fill={LIN} />
            <rect x="118" y="-11" width={Math.max(2, (k / bMax) * 124)} height="10" rx="2" fill={BAR} />
            <text x="300" y="0" textAnchor="end" fontSize="14" fontWeight="600" fill={INK}>{fmtNum(T(k), 0)} t</text>
          </g>
        ))}
      </g>
      {/* columnas: bolsas por rango de humedad */}
      <g transform={`translate(700 ${Y})`}>
        <text x="0" y="22" fontSize="16" fontWeight="600" fill={INK}>Humedad al embolsar</text>
        {hum.map(([l, n], i) => { const h = (n / hMax) * 130, cx = 37 + i * 75; return (
          <g key={l}>
            <rect x={cx - 17} y={222 - h} width="34" height={Math.max(h, 2)} rx="2" fill={i === 3 ? BAR_SIN : BAR} />
            <text x={cx} y={214 - h} textAnchor="middle" fontSize="14" fontWeight="600" fill={INK}>{n}</text>
            <text x={cx} y="244" textAnchor="middle" fontSize="12" fill={MUT}>{['Hasta 14 %', '14 a 16 %', 'Más de 16', 'Sin dato'][i]}</text>
          </g>); })}
        <line x1="0" y1="222" x2="300" y2="222" stroke={LIN} strokeWidth="1.5" />
      </g>
    </svg>
  );
}

export function PrintScreen({ state, me, geo, store, onState, secciones = [], fixedSec = null, onBack }) {
  const toast = useToast();
  const [tipo, setTipo] = useState('informe');
  const ordered = tipo === 'orden';
  // secciones (cada KML es una sección); el supervisor trabaja solo en la suya
  const secId = l => l?.kml || '_';
  const secs = useMemo(() => {
    const list = secciones.map(e => ({ id: e.id, nombre: e.nombre }));
    if (state.lots.some(l => !l.kml && isSiloLot(l))) list.push({ id: '_', nombre: state.estancia?.nombre || 'Sin sección' });
    return fixedSec ? list.filter(x => x.id === fixedSec) : list;
  }, [secciones, state.lots, state.estancia, fixedSec]);
  const secNombreDe = id => secs.find(x => x.id === id)?.nombre || '';
  const lotOf = s => siloLot(s, state.lots);
  const activas = useMemo(() => state.silos.filter(s => estadoOf(s) === 'act'), [state.silos]);

  /* ----- Orden de extracción: sección → lotes → buscar y tocar bolsas → ordenar ----- */
  const [sec, setSec] = useState(() => (secs.find(x => activas.some(s => secId(lotOf(s)) === x.id)) || secs[0] || {}).id);
  const [lotF, setLotF] = useState(() => new Set()), [q, setQ] = useState(''), [seq, setSeq] = useState([]), [criterio, setCriterio] = useState(null), [ctxOn, setCtxOn] = useState(true);
  const lotsSec = useMemo(() => state.lots.filter(l => isSiloLot(l) && secId(l) === sec && activas.some(s => lotOf(s) === l)).sort(sortLots), [state.lots, activas, sec]); // eslint-disable-line
  const enSec = useMemo(() => activas.filter(s => secId(lotOf(s)) === sec).sort((a, b) => String(a.lote).localeCompare(String(b.lote), 'es', { numeric: true }) || a.id.localeCompare(b.id)), [activas, sec]); // eslint-disable-line
  const tq = q.trim().toLowerCase();
  const candidatas = enSec.filter(s => (!lotF.size || lotF.has(lotOf(s)?.id)) && (!tq || `${s.id} ${s.grano || ''} lote ${s.lote}`.toLowerCase().includes(tq)));
  const silosOrd = seq.map(id => enSec.find(s => s.id === id)).filter(Boolean);
  const toggleSel = id => { setCriterio(null); setSeq(v => (v.includes(id) ? v.filter(x => x !== id) : [...v, id])); };
  const mover = (id, d) => { setCriterio(null); const ids = silosOrd.map(x => x.id), i = ids.indexOf(id), j = d === 'first' ? 0 : i + d; if (i < 0 || j < 0 || j >= ids.length || i === j) return; ids.splice(j, 0, ids.splice(i, 1)[0]); setSeq(ids); };
  const PR = { alta: 0, media: 1, baja: 2 };
  const ordenarPor = k => { setCriterio(k); setSeq([...silosOrd].sort(k === 'prio'
    ? (a, b) => (PR[a.prio] ?? 3) - (PR[b.prio] ?? 3) || (a.hum ?? 99) - (b.hum ?? 99) || a.id.localeCompare(b.id)
    : k === 'lote' ? (a, b) => String(a.lote).localeCompare(String(b.lote), 'es', { numeric: true }) || a.id.localeCompare(b.id)
    : k === 'fecha' ? (a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn)) : (a, b) => a.id.localeCompare(b.id)).map(x => x.id)); };
  const cambiarSec = v => { setSec(v); setLotF(new Set()); setQ(''); setSeq([]); setCriterio(null); };
  const lotsMapa = lotsSec.filter(l => lotF.has(l.id) || silosOrd.some(s => lotOf(s) === l));
  const ctx = ctxOn ? enSec.filter(s => lotsMapa.includes(lotOf(s)) && !seq.includes(s.id)) : [];
  
  /* ----- Informe de existencias: secciones (una o varias) y filtros ----- */
  const [secSel, setSecSel] = useState(() => new Set(secs.map(x => x.id)));
  const [varF, setVarF] = useState('all'), [humF, setHumF] = useState('all'), [estF, setEstF] = useState('act');
  const varOpts = useMemo(() => [{ value: 'all', label: 'Todas' }, ...[...new Set(state.silos.map(s => s.grano).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')).map(v => ({ value: v, label: v }))], [state.silos]);
  const humOk = (HUM_R.find(h => h[0] === humF) || [0, 0, () => true])[2];
  const rows = useMemo(() => state.silos.filter(s => secSel.has(secId(lotOf(s))) && EST_OK[estF](estadoOf(s)) && (varF === 'all' || s.grano === varF) && humOk(s.hum))
    .sort((a, b) => secNombreDe(secId(lotOf(a))).localeCompare(secNombreDe(secId(lotOf(b)))) || String(a.lote).localeCompare(String(b.lote), 'es', { numeric: true }) || a.id.localeCompare(b.id)), [state.silos, secSel, estF, varF, humF]); // eslint-disable-line
  const toggleSecSel = id => setSecSel(v => { const n = new Set(v); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const porSec = secSel.size > 1;
  const resumenVar = useMemo(() => Object.entries(rows.reduce((m, s) => { const k = s.grano || 'Sin variedad'; (m[k] = m[k] || []).push(s); return m; }, {}))
    .map(([v, l]) => ({ v, n: l.length, kg: l.reduce((a, s) => a + (+s.kg || 0), 0), hum: humProm(l) })).sort((a, b) => b.kg - a.kg), [rows]);
  const kgTot = rows.reduce((a, s) => a + (+s.kg || 0), 0);

  const listaSec = ordered ? secNombreDe(sec) : (secSel.size === secs.length && secs.length > 1 ? 'Todas las secciones' : secs.filter(x => secSel.has(x.id)).map(x => x.nombre).join(' · '));
  const filtrosTxt = ordered ? '' : [EST_OPTS.find(o => o.value === estF)?.label, varF !== 'all' ? varF : null, humF !== 'all' ? `Hum. ${HUM_OPTS.find(o => o.value === humF)?.label}` : null].filter(Boolean).join(' · ');
  const hay = ordered ? silosOrd.length > 0 : rows.length > 0;

  // nombre del documento y número
  const titulo = ordered ? 'Orden de extracción' : 'Informe de existencias';
  const tipoDoc = ordered ? 'orden' : 'informe';
  const [nro, setNro] = useState(null);
  const firma = ordered ? `orden|${seq.join(',')}` : `informe|${[...secSel].join(',')}|${varF}|${humF}|${estF}`;
  useEffect(() => { setNro(null); }, [firma]);
  const nroVer = nro ?? ((state.docs?.[tipoDoc] || 0) + 1);
  const fmtNro = n => String(n).padStart(2, '0');
  async function reservar() {
    if (!ordered) return null; // el informe de existencias no lleva número; solo la orden de extracción
    if (nro != null || !store) return nro;
    const r = await store.docNum(tipoDoc, me); onState?.(r.state); setNro(r.n);
    await new Promise(ok => requestAnimationFrame(() => setTimeout(ok, 60))); // que la hoja muestre el número antes de exportarla
    return r.n;
  }
  async function imprimir() { try { await reservar(); } catch (e) { return toast(e.message, 'error'); } window.print(); }
  const sheetRef = useRef(null);
  const [pdf, setPdf] = useState(null);
  const puedeCompartir = typeof navigator !== 'undefined' && !!navigator.canShare && (() => { try { return navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; } })();
  async function generar(compartir) {
    setPdf(compartir ? 'share' : 'down');
    try {
      const lib = await loadInformeLib();
      const n = ordered ? (await reservar() ?? nroVer) : null;
      const hoy = isoDay(new Date());
      const sub = [listaSec || state.estancia?.nombre || '', filtrosTxt].filter(Boolean).join(' · ');
      const blob = await lib.crear(sheetRef.current, { titulo, subtitulo: sub, fecha: fmtDay(hoy), nro: ordered ? `N° ${fmtNro(n)}` : '', empresa: state.estancia?.nombre || '' });
      // nombre del archivo: «Orden de Extracción N° 01 - 01-DIC-26.pdf» (las barras no se permiten en nombres de archivo)
      const MES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
      const [yy, mm, dd] = hoy.split('-');
      const nombre = `${ordered ? `Orden de Extracción N° ${fmtNro(n)}` : 'Informe de existencias'} - ${dd}-${MES[+mm - 1]}-${yy.slice(2)}.pdf`;
      const file = new File([blob], nombre, { type: 'application/pdf' });
      if (compartir && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: titulo, text: `${titulo} · ${listaSec}` }); } catch (e) { if (e.name !== 'AbortError') throw e; }
      } else {
        const r = await guardarArchivo(blob, nombre);
        toast(r === 'guardado' ? 'PDF guardado en Documentos/Acopia' : 'PDF descargado', 'ok');
      }
    } catch (e) { toast(e.message || 'No se pudo generar el PDF', 'error'); }
    setPdf(null);
  }

  const det = ordered ? silosOrd : rows;
  const sheet = (
        <article className="print-sheet" aria-label="Vista del informe" ref={sheetRef}>
          <header className="pr-head">
            <div className="pr-brand" aria-label="Acopia"><Logo size={36} /></div>
            <span className="pr-vsep" aria-hidden="true" />
            <div className="pr-title"><h2>{titulo}</h2><p>{listaSec || state.estancia?.nombre}{filtrosTxt ? ` · ${filtrosTxt}` : ''}</p></div>
            <div className="pr-meta">{ordered && <b>N° {fmtNro(nroVer)}</b>}<span>{fmtDay(isoDay(new Date()))}</span></div>
          </header>
          {ordered ? <>
            {silosOrd.length ? <PrintMap state={state} geo={geo} lots={lotsMapa} silos={silosOrd} ctx={ctx} H={H} zoom={false} ordered /> : <div className="pr-empty muted">Elegí las silobolsas a extraer: aparecen en el mapa con su número de salida.</div>}
            <div className="pr-legend"><span><i className="lg-bag" />Silobolsa a extraer</span>{ctxOn && ctx.length > 0 && <span><i className="lg-o" />Otras bolsas del lote</span>}<span><i className="lg-lot" />Límite del lote</span><span><i className="lg-ord">1</i>Orden de salida y recorrido</span></div>
          </> : (rows.length ? <InformeDash rows={rows} state={state} porSec={porSec} secNombre={s => secNombreDe(secId(lotOf(s)))} /> : <div className="pr-empty muted">No hay silobolsas con estos filtros.</div>)}

          {!ordered && rows.length > 0 && <>
            <h3 className="pr-h3">Resumen por variedad</h3>
            <table className="pr-table pr-resvar">
              <thead><tr><th>Variedad</th><th className="num">Bolsas</th><th className="num">Kg</th><th className="num">t</th><th className="num">% del total</th><th className="num">Hum. prom.</th></tr></thead>
              <tbody>
                {resumenVar.map(r => <tr key={r.v}><td>{r.v}</td><td className="num">{r.n}</td><td className="num">{fmtNum(r.kg)}</td><td className="num">{fmtNum(T(r.kg), 1)}</td><td className="num">{kgTot ? fmtNum((r.kg / kgTot) * 100, 1) : '0'} %</td><td className="num">{r.hum != null ? `${fmtNum(r.hum, 1)} %` : '—'}</td></tr>)}
                <tr className="pr-sum"><td><b>Total</b></td><td className="num"><b>{rows.length}</b></td><td className="num"><b>{fmtNum(kgTot)}</b></td><td className="num"><b>{fmtNum(T(kgTot), 1)}</b></td><td className="num"><b>100 %</b></td><td className="num"><b>{humProm(rows) != null ? `${fmtNum(humProm(rows), 1)} %` : '—'}</b></td></tr>
              </tbody>
            </table>
          </>}

          {hay && <>
            <h3 className="pr-h3">{ordered ? 'Secuencia de extracción' : 'Detalle de silobolsas'}</h3>
            <table className={`pr-table pr-det ${ordered ? 'is-ord' : ''}`}>
              <thead><tr>{ordered && <th className="num">Orden</th>}<th>ID</th>{!ordered && porSec && <th>Sección</th>}<th className="num">Lote</th><th>Variedad</th><th className="num">Kg</th><th className="num">t</th><th className="num">Hum.</th><th>Prioridad</th><th>Estado</th><th>Embolsado</th><th className="pr-obs">Observaciones</th>{ordered && <th className="pr-done">Listo</th>}</tr></thead>
              <tbody>
                {det.map((s, i) => (
                  <tr key={s.id}>{ordered && <td className="num pr-n"><b>{i + 1}º</b></td>}<td><b className="mono">{s.id}</b></td>{!ordered && porSec && <td>{secNombreDe(secId(lotOf(s)))}</td>}<td className="num">{s.lote}</td><td>{s.grano || '—'}</td><td className="num">{s.kg ? fmtNum(+s.kg) : '—'}</td><td className="num">{s.kg ? fmtNum(T(s.kg), 1) : '—'}</td>
                    <td className="num">{s.hum != null ? `${fmtNum(s.hum, 1)} %` : '—'}</td><td>{prioLabel(s.prio) || '—'}</td><td>{ESTADOS[estadoOf(s)]}{s.fin ? ` ${fmtDay(s.fin)}` : ''}</td><td>{fmtDay(dayOf(s.creadoEn)) || '—'}</td><td className="pr-obs">{s.obs || ''}</td>{ordered && <td className="pr-done"><i /></td>}</tr>))}
              </tbody>
            </table>
          </>}
        </article>
  );

  const secOpts = secs.map(x => ({ value: x.id, label: x.nombre }));
  return (
    <div className="screen print-screen">
      <div className="screen-head no-print">
        <div><h1>Informe</h1><p className="muted">Elegí el tipo de documento y armalo con los filtros.</p></div>
        <div className="row gap-s pr-acts">{onBack && <Button icon="back" onClick={onBack}>Volver</Button>}{puedeCompartir && <Button icon="upload" disabled={!hay || !!pdf} onClick={() => generar(true)}>{pdf === 'share' ? 'Preparando…' : 'Compartir'}</Button>}<Button variant="primary" icon="download" disabled={!hay || !!pdf} onClick={() => generar(false)}>{pdf === 'down' ? 'Generando PDF…' : 'Descargar PDF'}</Button><Button className="pr-print-btn" icon="printer" disabled={!hay} onClick={imprimir}>Imprimir</Button></div>
      </div>

      <div className="pr-layout">
        <aside className="pr-pick no-print">
          <Field label="Documento">
            <Segmented value={tipo} onChange={setTipo} options={[{ value: 'informe', label: 'Informe de existencias' }, { value: 'orden', label: 'Orden de extracción' }]} />
          </Field>

          {ordered ? <>
            {secs.length > 1 && <Field label="Sección"><Select value={sec} onChange={cambiarSec} options={secOpts} /></Field>}
            {lotsSec.length > 0 && <Field label="Lotes" hint="Opcional: filtra la lista y suma el lote al mapa">
              <div className="chips-pick pr-lots" role="group" aria-label="Lotes">
                {lotsSec.map(l => { const on = lotF.has(l.id); return <button type="button" key={l.id} className={`pick ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => setLotF(v => { const n = new Set(v); n.has(l.id) ? n.delete(l.id) : n.add(l.id); return n; })}>{lotName(l.num)}</button>; })}
              </div>
            </Field>}
            <Field label="Buscar silobolsa"><TextInput value={q} onChange={setQ} placeholder="ID, variedad o lote" /></Field>
            <div className="pr-list-head">
              <span className="field-label">Silobolsas · {candidatas.length}</span>
              <button type="button" className="cal-link" disabled={!candidatas.length} onClick={() => { setCriterio(null); setSeq(v => [...v, ...candidatas.map(s => s.id).filter(id => !v.includes(id))]); }}>Agregar todas</button>
            </div>
            <div className="pr-list pr-cands" role="group" aria-label="Silobolsas de la sección">
              {!candidatas.length && <p className="muted small">{enSec.length ? 'Ninguna bolsa coincide con la búsqueda.' : 'Esta sección no tiene silobolsas activas.'}</p>}
              {candidatas.map(s => { const n = seq.indexOf(s.id), on = n >= 0; return (
                <div className="pr-row" key={s.id}>
                  <button type="button" role="checkbox" aria-checked={on} className={`check pr-item ${on ? 'is-on' : ''}`} onClick={() => toggleSel(s.id)}>
                    <span className="check-box">{on ? <b className="pr-ck-n">{n + 1}</b> : null}</span>
                    <span className="pr-item-t"><b className="mono">{s.id}</b><small className="muted">{lotName(s.lote)} · {s.grano || 'Sin variedad'}{s.kg ? ` · ${fmtNum(T(s.kg), 1)} t` : ''}</small></span>
                  </button>
                </div>); })}
            </div>

            <div className="pr-list-head">
              <span className="field-label">Secuencia de salida · {silosOrd.length}</span>
              {silosOrd.length > 0 && <button type="button" className="cal-link" onClick={() => { setSeq([]); setCriterio(null); }}>Quitar todas</button>}
            </div>
            {silosOrd.length > 1 && <Field label="Ordenar por"><Select value={criterio} onChange={ordenarPor} placeholder="Manual (subir y bajar)"
              options={[{ value: 'prio', label: 'Prioridad' }, { value: 'lote', label: 'Lote' }, { value: 'fecha', label: 'Más antiguas primero' }, { value: 'id', label: 'Número' }]} /></Field>}
            <div className="pr-list pr-seq" role="list" aria-label="Secuencia de salida">
              {!silosOrd.length && <p className="muted small">Tocá las silobolsas de arriba en el orden en que salen; después podés reordenarlas.</p>}
              {silosOrd.map((s, n) => (
                <div className="pr-row is-ord" role="listitem" key={s.id}>
                  <span className="pr-n-badge" aria-hidden="true">{n + 1}</span>
                  <span className="pr-item-t"><b className="mono">{s.id}</b><small className="muted">{lotName(s.lote)} · {s.grano || 'Sin variedad'}</small></span>
                  <span className="pr-move">
                    <button type="button" className="pr-mv" aria-label={`Subir ${s.id}`} title="Subir" disabled={n === 0} onClick={() => mover(s.id, -1)}><Icon name="chev" size={15} /></button>
                    <button type="button" className="pr-mv is-down" aria-label={`Bajar ${s.id}`} title="Bajar" disabled={n === silosOrd.length - 1} onClick={() => mover(s.id, 1)}><Icon name="chev" size={15} /></button>
                    <button type="button" className="pr-mv" aria-label={`Primera en salir: ${s.id}`} title="Primera en salir" disabled={n === 0} onClick={() => mover(s.id, 'first')}><Icon name="flag" size={14} /></button>
                    <button type="button" className="pr-mv" aria-label={`Quitar ${s.id}`} title="Quitar" onClick={() => toggleSel(s.id)}><Icon name="close" size={14} /></button>
                  </span>
                </div>))}
            </div>
            <button type="button" role="checkbox" aria-checked={ctxOn} className={`check ${ctxOn ? 'is-on' : ''}`} onClick={() => setCtxOn(v => !v)}><span className="check-box">{ctxOn && <Icon name="check" size={14} />}</span>Mostrar en gris las demás bolsas del lote</button>
          </> : <>
            {secs.length > 1 && <Field label="Secciones">
              <div className="chips-pick pr-secs" role="group" aria-label="Secciones">
                {secs.map(x => { const on = secSel.has(x.id); return <button type="button" key={x.id} className={`pick ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggleSecSel(x.id)}>{x.nombre}</button>; })}
              </div>
            </Field>}
            {secs.length > 1 && <div className="pr-quick">
              <button type="button" className="cal-link" onClick={() => setSecSel(new Set(secs.map(x => x.id)))}>Todas las secciones</button>
              <button type="button" className="cal-link" onClick={() => setSecSel(new Set())}>Ninguna</button>
            </div>}
            <Field label="Variedad"><Select value={varF} onChange={setVarF} options={varOpts} /></Field>
            <Field label="Humedad"><Select value={humF} onChange={setHumF} options={HUM_OPTS} /></Field>
            <Field label="Estado"><Select value={estF} onChange={setEstF} options={EST_OPTS} /></Field>
            <p className="muted small pr-count">{rows.length} {rows.length === 1 ? 'silobolsa' : 'silobolsas'} · {fmtNum(T(kgTot), 1)} t</p>
          </>}
        </aside>

        {sheet}
      </div>
      {createPortal(
        <div className="print-root is-v">
          {/* margen 0 en la página: el navegador no agrega la dirección web, la fecha ni el número de página */}
          <style>{'@page { size: A4 portrait; margin: 0; }'}</style>
          <table className="pr-page"><thead><tr><td className="pr-gap" /></tr></thead><tfoot><tr><td className="pr-gap" /></tr></tfoot><tbody><tr><td>{sheet}</td></tr></tbody></table>
        </div>, document.body)}
    </div>
  );
}
