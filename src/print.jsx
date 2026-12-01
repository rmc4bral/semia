import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Field, Icon, Logo, fmtNum, fmtDay, dayOf, isoDay, useToast } from './ui.jsx';
import { loadInformeLib } from './maplayers.js';
import { siloLot, isSiloLot, lotName, estanciaNombre, sortLots, poleLabel, centroid, pointInPoly, snapToBorder } from './geo.js';
import { varColor } from './colors.js';
import { prioLabel, estadoOf, ESTADOS, userName } from './modals.jsx';

/* ---------- Impresión: posición de silobolsas por lote (mapa vectorial + totales + tabla) ---------- */
const T = kg => (+kg || 0) / 1000;
// bolsa cuyo punto cae fuera del polígono de su lote (p. ej. registrada con el GPS desde otro lugar)
export const fueraDeLote = (s, state) => { const l = siloLot(s, state.lots); return !!(l?.poly?.length > 2 && s.map && !pointInPoly(s.map, l.poly)); };
const shortName = n => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ''; };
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
  const FONT = fontFor(H), CW = FONT * .56;
  const boxes = [...blocked], out = [];
  const hit = b => b.x < PAD / 2 || b.y < PAD / 2 || b.x + b.w > W - PAD / 2 || b.y + b.h > H - PAD / 2 || boxes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
  items.forEach(it => {
    const w = Math.max(it.l1.length, it.l2.length) * CW + 8, h = FONT * 2 + 8;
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
      return { ...g, i, m, ux, uy, nx, ny, l1: ordered ? `${i + 1}. ${g.s.id}` : g.s.id, l2: g.s.grano || 'Sin variedad' };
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
    const route = ordered && items.length > 1 ? items.map((g, i) => `${i ? 'L' : 'M'}${g.m[0].toFixed(1)} ${g.m[1].toFixed(1)}`).join('') : null;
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
          <text x={g.box.x + 4} y={g.box.y + FONT + 2} className="pr-id" fontSize={FONT}>{g.l1}</text>
          <text x={g.box.x + 4} y={g.box.y + FONT * 2 + 4} className="pr-var" fontSize={FONT * .95}>{g.l2}</text>
        </g>
      ))}
      {ordered && items.map((g, i) => <g key={'n' + g.s.id} className="pr-ord" transform={`translate(${g.m[0].toFixed(1)} ${g.m[1].toFixed(1)})`}><circle r={FONT * .72} /><text textAnchor="middle" dominantBaseline="central" fontSize={FONT * .82}>{i + 1}</text></g>)}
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

export function PrintScreen({ state, me, geo, inEst = () => true, onBack }) {
  const toast = useToast();
  const lotsAll = useMemo(() => state.lots.filter(l => isSiloLot(l) && inEst(l) && state.silos.some(s => siloLot(s, state.lots) === l)).sort(sortLots), [state.lots, state.silos, inEst]);
  const [lotSel, setLotSel] = useState(() => new Set(lotsAll.slice(0, 1).map(l => l.id)));
  const [finOk, setFinOk] = useState(false), [ctxOn, setCtxOn] = useState(true), [zoom, setZoom] = useState(true);
  const enLotes = useMemo(() => state.silos.filter(s => lotSel.has(siloLot(s, state.lots)?.id) && (finOk || estadoOf(s) === 'act')).sort((a, b) => a.id.localeCompare(b.id)), [state.silos, state.lots, lotSel, finOk]);
  const [off, setOff] = useState(() => new Set()); // bolsas desmarcadas (por defecto, todas marcadas)
  // orden de salida: secuencia que arma el usuario (cruza lotes) para la extractora
  const [modo, setModo] = useState('num'), [orden, setOrden] = useState([]);
  const ordered = modo === 'salida';
  const marcadas = enLotes.filter(s => !off.has(s.id));
  const pos = id => { const i = orden.indexOf(id); return i < 0 ? 1e9 : i; };
  const silos = ordered ? [...marcadas].sort((a, b) => pos(a.id) - pos(b.id) || a.id.localeCompare(b.id)) : marcadas;
  const lista = ordered ? [...silos, ...enLotes.filter(s => off.has(s.id))] : enLotes;
  const mover = (id, d) => { const ids = silos.map(x => x.id), i = ids.indexOf(id), j = d === 'first' ? 0 : d === 'last' ? ids.length - 1 : i + d; if (i < 0 || j < 0 || j >= ids.length || i === j) return; ids.splice(j, 0, ids.splice(i, 1)[0]); setOrden(ids); };
  const PR = { alta: 0, media: 1, baja: 2 };
  const ordenarPor = k => setOrden([...marcadas].sort(k === 'prio'
    ? (a, b) => (PR[a.prio] ?? 3) - (PR[b.prio] ?? 3) || (a.hum ?? 99) - (b.hum ?? 99) || a.id.localeCompare(b.id)
    : k === 'lote' ? (a, b) => String(a.lote).localeCompare(String(b.lote), 'es', { numeric: true }) || a.id.localeCompare(b.id)
    : k === 'fecha' ? (a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn)) : (a, b) => a.id.localeCompare(b.id)).map(x => x.id));
  const lots = lotsAll.filter(l => lotSel.has(l.id));
  const fuera = silos.filter(x => fueraDeLote(x, state));
  const ctx = ctxOn ? state.silos.filter(s => lotSel.has(siloLot(s, state.lots)?.id) && estadoOf(s) === 'act' && !silos.includes(s)) : [];
  const toggleLot = id => setLotSel(v => { const n = new Set(v); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggle = id => setOff(v => { const n = new Set(v); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = enLotes.length > 0 && enLotes.every(s => !off.has(s.id));
  const porLote = lots.map(l => {
    const ss = silos.filter(s => siloLot(s, state.lots) === l), vars = {};
    ss.forEach(s => { const g = s.grano || 'Sin variedad'; vars[g] = (vars[g] || 0) + T(s.kg); });
    const conH = ss.filter(s => s.hum != null), w = conH.reduce((a, s) => a + (+s.kg || 1), 0);
    return { l, n: ss.length, t: ss.reduce((a, s) => a + T(s.kg), 0), vars, hum: w ? conH.reduce((a, s) => a + s.hum * (+s.kg || 1), 0) / w : null };
  }).filter(x => x.n);
  const totT = porLote.reduce((a, x) => a + x.t, 0);
  const secciones = [...new Set(lots.map(l => estanciaNombre(l, state)).filter(Boolean))].join(' · ');

  // nombre del documento y del archivo
  const titulo = ordered ? 'Orden de despacho de silobolsas' : 'Informe de existencias en silobolsas';
  const sheetRef = useRef(null);
  const [pdf, setPdf] = useState(null);
  const puedeCompartir = typeof navigator !== 'undefined' && !!navigator.canShare && (() => { try { return navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; } })();
  async function generar(compartir) {
    setPdf(compartir ? 'share' : 'down');
    try {
      const lib = await loadInformeLib();
      const hoy = isoDay(new Date());
      const lotesTxt = lots.length <= 3 ? lots.map(l => lotName(l.num)).join(', ') : `${lots.length} lotes`;
      const blob = await lib.crear(sheetRef.current, { titulo, subtitulo: `${lots.map(l => lotName(l.num)).join(', ')}${secciones ? ` · ${secciones}` : ''}`, fecha: fmtDay(hoy), empresa: state.estancia?.nombre || '' });
      const nombre = `${ordered ? 'Orden de despacho' : 'Informe de existencias'} - ${lotesTxt} - ${hoy}.pdf`.replace(/[\\/:*?"<>|]/g, '');
      const file = new File([blob], nombre, { type: 'application/pdf' });
      if (compartir && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: titulo, text: `${titulo} · ${lotesTxt}` }); } catch (e) { if (e.name !== 'AbortError') throw e; }
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        toast('PDF descargado', 'ok');
      }
    } catch (e) { toast(e.message || 'No se pudo generar el PDF', 'error'); }
    setPdf(null);
  }

  const sheet = (
        <article className="print-sheet" aria-label="Vista del informe" ref={sheetRef}>
          <header className="pr-head">
            <div className="pr-brand"><Logo size={26} /><div><b>Acopia</b><span>{state.estancia?.nombre}</span></div></div>
            <div className="pr-title"><h2>{titulo}</h2><p>{lots.map(l => lotName(l.num)).join(', ') || 'Sin lotes'}{secciones ? ` · ${secciones}` : ''}</p></div>
            <div className="pr-meta"><span>{fmtDay(isoDay(new Date()))}</span></div>
          </header>
          {silos.length ? <PrintMap state={state} geo={geo} lots={lots} silos={silos} ctx={ctx} H={H} zoom={zoom} ordered={ordered} /> : <div className="pr-empty muted">Marcá al menos una silobolsa para armar el mapa.</div>}
          <div className="pr-legend"><span><i className="lg-bag" />Silobolsa seleccionada</span>{ctxOn && ctx.length > 0 && <span><i className="lg-o" />Otras bolsas del lote</span>}<span><i className="lg-lot" />Límite del lote</span>{ordered && <span><i className="lg-ord">1</i>Orden de salida y recorrido</span>}</div>

          <h3 className="pr-h3">Totales por lote</h3>
          <table className="pr-table pr-tot">
            <thead><tr><th>Lote</th><th>Sección</th><th className="num">Hectáreas</th><th className="num">Bolsas</th><th className="num">Toneladas</th><th className="num">Humedad prom.</th><th>Por variedad</th></tr></thead>
            <tbody>
              {porLote.map(x => (
                <tr key={x.l.id}><td><b>{lotName(x.l.num)}</b>{x.l.nombre ? ` · ${x.l.nombre}` : ''}</td><td>{estanciaNombre(x.l, state)}</td><td className="num">{x.l.ha ? fmtNum(x.l.ha, 1) : '—'}</td><td className="num">{x.n}</td><td className="num"><b>{fmtNum(x.t, 1)}</b></td><td className="num">{x.hum != null ? `${fmtNum(x.hum, 1)} %` : '—'}</td>
                  <td>{Object.entries(x.vars).sort((a, b) => b[1] - a[1]).map(([g, t]) => `${g} ${fmtNum(t, 1)} t`).join(' · ')}</td></tr>
              ))}
              {porLote.length > 1 && <tr className="pr-sum"><td colSpan={3}><b>Total</b></td><td className="num"><b>{silos.length}</b></td><td className="num"><b>{fmtNum(totT, 1)}</b></td><td colSpan={2} /></tr>}
            </tbody>
          </table>

          <h3 className="pr-h3">{ordered ? 'Orden de despacho' : 'Detalle de silobolsas'}</h3>
          <table className={`pr-table pr-det ${ordered ? 'is-ord' : ''}`}>
            <thead><tr>{ordered && <th className="num">Orden</th>}<th>ID</th><th className="num">Lote</th><th>Variedad</th><th className="num">Kg</th><th className="num">t</th><th className="num">Hum.</th><th>Prioridad</th><th>Estado</th><th>Embolsado</th><th>Registró</th><th>Observaciones</th>{ordered && <th className="pr-done">Listo</th>}</tr></thead>
            <tbody>
              {silos.map((s, i) => (
                <tr key={s.id}>{ordered && <td className="num pr-n"><b>{i + 1}º</b></td>}<td><b className="mono">{s.id}</b></td><td className="num">{s.lote}</td><td>{s.grano || '—'}</td><td className="num">{s.kg ? fmtNum(+s.kg) : '—'}</td><td className="num">{s.kg ? fmtNum(T(s.kg), 1) : '—'}</td>
                  <td className="num">{s.hum != null ? `${fmtNum(s.hum, 1)} %` : '—'}</td><td>{prioLabel(s.prio) || '—'}</td><td>{ESTADOS[estadoOf(s)]}{s.fin ? ` ${fmtDay(s.fin)}` : ''}</td><td>{fmtDay(dayOf(s.creadoEn)) || '—'}</td><td>{s.creadoPor ? shortName(userName(s.creadoPor, state)) : '—'}</td><td>{s.obs || ''}</td>{ordered && <td className="pr-done"><i /></td>}</tr>))}
            </tbody>
          </table>
        </article>
  );

  return (
    <div className="screen print-screen">
      <div className="screen-head no-print">
        <div><h1>Informe de existencias</h1><p className="muted">Elegí los lotes y las bolsas. Descargá el PDF o compartilo por WhatsApp para imprimirlo donde quieras.</p></div>
        <div className="row gap-s pr-acts"><Button icon="back" onClick={onBack}>Volver</Button>{puedeCompartir && <Button icon="upload" disabled={!silos.length || !!pdf} onClick={() => generar(true)}>{pdf === 'share' ? 'Preparando…' : 'Compartir'}</Button>}<Button variant="primary" icon="download" disabled={!silos.length || !!pdf} onClick={() => generar(false)}>{pdf === 'down' ? 'Generando PDF…' : 'Descargar PDF'}</Button><Button className="pr-print-btn" icon="layers" disabled={!silos.length} onClick={() => window.print()}>Imprimir</Button></div>
      </div>

      <div className="pr-layout">
        <aside className="pr-pick no-print">
          <Field label="Lotes">
            <div className="chips-pick pr-lots" role="group" aria-label="Lotes a imprimir">
              {lotsAll.map(l => { const on = lotSel.has(l.id); return <button type="button" key={l.id} className={`pick ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggleLot(l.id)}>{lotName(l.num)}</button>; })}
            </div>
          </Field>
          <div className="pr-quick">
            <button type="button" className="cal-link" onClick={() => setLotSel(new Set(lotsAll.map(l => l.id)))}>Todos los lotes</button>
            <button type="button" className="cal-link" onClick={() => setLotSel(new Set())}>Ninguno</button>
          </div>
          <Field label="Orden de las bolsas" hint={ordered ? 'Subí o bajá cada bolsa: la hoja sale numerada para la extractora' : null}>
            <div className="chips-pick" role="radiogroup" aria-label="Orden de las bolsas">
              <button type="button" role="radio" aria-checked={!ordered} className={`pick ${!ordered ? 'is-on' : ''}`} onClick={() => setModo('num')}>Por número</button>
              <button type="button" role="radio" aria-checked={ordered} className={`pick ${ordered ? 'is-on' : ''}`} onClick={() => { if (!orden.length) ordenarPor('prio'); setModo('salida'); }}>Orden de salida</button>
            </div>
          </Field>
          {ordered && <div className="pr-quick"><span className="muted small">Ordenar por:</span>
            <button type="button" className="cal-link" onClick={() => ordenarPor('prio')}>Prioridad</button>
            <button type="button" className="cal-link" onClick={() => ordenarPor('lote')}>Lote</button>
            <button type="button" className="cal-link" onClick={() => ordenarPor('fecha')}>Más antiguas</button>
            <button type="button" className="cal-link" onClick={() => ordenarPor('id')}>Número</button></div>}
          <div className="pr-list-head">
            <span className="field-label">Silobolsas · {silos.length} de {enLotes.length}</span>
            <button type="button" className="cal-link" disabled={!enLotes.length} onClick={() => setOff(allOn ? new Set(enLotes.map(s => s.id)) : new Set())}>{allOn ? 'Quitar todas' : 'Marcar todas'}</button>
          </div>
          <div className="pr-list" role="group" aria-label="Silobolsas a imprimir">
            {!enLotes.length && <p className="muted small">Elegí al menos un lote con silobolsas.</p>}
            {lista.map(s => { const on = !off.has(s.id), n = on ? silos.indexOf(s) : -1; return (
              <div className={`pr-row ${ordered && on ? 'is-ord' : ''}`} key={s.id}>
                {ordered && on && <span className="pr-n-badge" aria-hidden="true">{n + 1}</span>}
                <button type="button" role="checkbox" aria-checked={on} className={`check pr-item ${on ? 'is-on' : ''}`} onClick={() => toggle(s.id)}>
                  <span className="check-box">{on && <Icon name="check" size={14} />}</span>
                  <span className="pr-item-t"><b className="mono">{s.id}</b><small className="muted">{lotName(s.lote)} · {s.grano || 'Sin variedad'}{s.kg ? ` · ${fmtNum(T(s.kg), 1)} t` : ''}{s.fin ? ' · finalizada' : ''}</small></span>
                </button>
                {ordered && on && <span className="pr-move">
                  <button type="button" className="pr-mv" aria-label={`Subir ${s.id}`} title="Subir" disabled={n === 0} onClick={() => mover(s.id, -1)}><Icon name="chev" size={15} /></button>
                  <button type="button" className="pr-mv is-down" aria-label={`Bajar ${s.id}`} title="Bajar" disabled={n === silos.length - 1} onClick={() => mover(s.id, 1)}><Icon name="chev" size={15} /></button>
                  <button type="button" className="pr-mv" aria-label={`Primera en salir: ${s.id}`} title="Primera en salir" disabled={n === 0} onClick={() => mover(s.id, 'first')}><Icon name="flag" size={14} /></button>
                </span>}
              </div>); })}
          </div>
          <Field label="Encuadre del mapa">
            <div className="chips-pick" role="radiogroup" aria-label="Encuadre del mapa">
              <button type="button" role="radio" aria-checked={!zoom} className={`pick ${!zoom ? 'is-on' : ''}`} onClick={() => setZoom(false)}>Lotes completos</button>
              <button type="button" role="radio" aria-checked={zoom} className={`pick ${zoom ? 'is-on' : ''}`} onClick={() => setZoom(true)}>Acercar a las bolsas</button>
            </div>
          </Field>
          {fuera.length > 0 && <p className="pr-warn" role="status"><Icon name="alert" size={15} /><span>{fuera.length === 1 ? `${fuera[0].id} está ubicada fuera de su lote` : `${fuera.length} bolsas están ubicadas fuera de su lote (${fuera.slice(0, 3).map(x => x.id).join(', ')}${fuera.length > 3 ? '…' : ''})`}. El mapa muestra los lotes completos; corregí la ubicación desde la ficha de la bolsa.</span></p>}
          <button type="button" role="checkbox" aria-checked={ctxOn} className={`check ${ctxOn ? 'is-on' : ''}`} onClick={() => setCtxOn(v => !v)}><span className="check-box">{ctxOn && <Icon name="check" size={14} />}</span>Mostrar en gris las demás bolsas del lote</button>
          <button type="button" role="checkbox" aria-checked={finOk} className={`check ${finOk ? 'is-on' : ''}`} onClick={() => setFinOk(v => !v)}><span className="check-box">{finOk && <Icon name="check" size={14} />}</span>Incluir bolsas despachadas</button>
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
