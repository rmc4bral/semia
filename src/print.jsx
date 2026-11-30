import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Field, Icon, Logo, fmtNum, fmtDay, dayOf, isoDay } from './ui.jsx';
import { siloLot, isSiloLot, lotName, estanciaNombre, sortLots, poleLabel, centroid } from './geo.js';
import { siloLL, meters } from './nav.js';
import { prioLabel, estadoOf, ESTADOS, userName } from './modals.jsx';

/* ---------- Impresión: posición de silobolsas por lote (mapa vectorial + totales + tabla) ---------- */
const T = kg => (+kg || 0) / 1000;
const W = 1000, PAD = 34; // ancho del lienzo del mapa (unidades del SVG); el alto depende de la orientación de la hoja
// tamaño de etiqueta: en la hoja vertical el mapa se imprime más chico, así que la letra crece
const fontFor = H => (H > 600 ? 15 : 11);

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

function PrintMap({ state, geo, lots, silos, ctx, H, zoom }) {
  const data = useMemo(() => {
    const pts = zoom ? [] : lots.flatMap(l => l.poly || []);
    silos.forEach(s => { if (s.map) pts.push(s.map); if (s.map2) pts.push(s.map2); });
    if (!pts.length) return null;
    if (zoom) { // acercar a las bolsas, con un margen de ~120 m alrededor
      const m = 120 / (geo?.metersPerUnit || 1); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
      pts.push([x0 - m, y0 - m], [x1 + m, y1 + m]);
    }
    const { k, f } = fitter(pts, H);
    const lotsSvg = lots.filter(l => l.poly?.length).map(l => ({ l, d: l.poly.map((p, i) => `${i ? 'L' : 'M'}${f(p).map(v => v.toFixed(1)).join(' ')}`).join('') + 'Z', c: f(l.poly.length > 2 ? poleLabel(l.poly) : centroid(l.poly)) }));
    const bag = s => { const a = f(s.map), b = s.map2 ? f(s.map2) : null; return { s, a, b }; };
    const sel = silos.map(bag), others = ctx.map(bag);
    // etiqueta de cada bolsa: ID y variedad, hacia afuera del lote cuando se puede
    const items = sel.map((g, i) => {
      const m = g.b ? [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2] : g.a;
      let ux = 1, uy = 0; if (g.b) { const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) || 1; ux = (g.b[0] - g.a[0]) / L; uy = (g.b[1] - g.a[1]) / L; }
      let nx = -uy, ny = ux;
      const lot = lotsSvg.find(x => x.l === siloLot(g.s, state.lots));
      if (lot && (nx * (lot.c[0] - m[0]) + ny * (lot.c[1] - m[1])) > 0) { nx = -nx; ny = -ny; } // hacia el borde, lejos del centro del lote
      return { ...g, i, m, ux, uy, nx, ny, l1: g.s.id, l2: g.s.grano || 'Sin variedad' };
    });
    const blocked = sel.map(g => { const xs = [g.a[0], (g.b || g.a)[0]], ys = [g.a[1], (g.b || g.a)[1]]; return { x: Math.min(...xs) - 3, y: Math.min(...ys) - 3, w: Math.abs(xs[1] - xs[0]) + 6, h: Math.abs(ys[1] - ys[0]) + 6 }; });
    const labels = placeLabels(items, blocked, H);
    // escala gráfica y norte
    const mpu = geo?.metersPerUnit || null; let scale = null;
    if (mpu) { const mPx = mpu / k; const target = 160 * mPx; const nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(v => v >= target * .6) || 5000; scale = { m: nice, px: nice / mPx }; }
    let north = -90;
    if (geo && lots[0]?.poly?.length) { const c = centroid(lots[0].poly), ll = geo.toLatLng(c), n = geo.toMap(ll[0] + 0.001, ll[1]); north = Math.atan2(n[1] - c[1], n[0] - c[0]) * 180 / Math.PI; }
    return { lotsSvg, others, labels, scale, north };
  }, [state, geo, lots, silos, ctx, H, zoom]);
  if (!data) return <div className="pr-empty muted">Los lotes elegidos no tienen forma cargada para dibujar el mapa.</div>;
  const { lotsSvg, others, labels, scale, north } = data;
  const FONT = fontFor(H);
  const bw = 5.5;
  return (
    <svg className="pr-map" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Mapa con ${labels.length} silobolsas`}>
      <defs><clipPath id={`prc-${H}`}><rect x="0" y="0" width={W} height={H} /></clipPath></defs>
      <rect x="0" y="0" width={W} height={H} className="pr-bg" />
      <g clipPath={`url(#prc-${H})`}>
      {lotsSvg.map(x => <path key={x.l.id || x.l.num} d={x.d} className="pr-lot" />)}
      {lotsSvg.map(x => <text key={'t' + (x.l.id || x.l.num)} x={x.c[0]} y={x.c[1]} className="pr-lot-t" textAnchor="middle" dominantBaseline="middle">{isSiloLot(x.l) ? `Lote ${x.l.num}` : x.l.num}{x.l.nombre ? ` · ${x.l.nombre}` : ''}</text>)}
      {others.map(g => g.b ? <line key={'o' + g.s.id} x1={g.a[0]} y1={g.a[1]} x2={g.b[0]} y2={g.b[1]} className="pr-bag-o" strokeWidth={bw - 1} /> : <circle key={'o' + g.s.id} cx={g.a[0]} cy={g.a[1]} r={bw / 2} className="pr-bag-o" />)}
      {labels.map(g => (
        <g key={g.s.id}>
          {g.box.lead && <line x1={g.m[0]} y1={g.m[1]} x2={g.box.x + g.box.w / 2} y2={g.box.y + g.box.h / 2} className="pr-lead" />}
          {g.b ? <line x1={g.a[0]} y1={g.a[1]} x2={g.b[0]} y2={g.b[1]} className="pr-bag" strokeWidth={bw} /> : <circle cx={g.a[0]} cy={g.a[1]} r={bw / 2 + 1} className="pr-bag-dot" />}
          {g.b && <><circle cx={g.a[0]} cy={g.a[1]} r="2.6" className="pr-a" /><circle cx={g.b[0]} cy={g.b[1]} r="2.6" className="pr-b" /></>}
          <rect x={g.box.x} y={g.box.y} width={g.box.w} height={g.box.h} rx="3" className="pr-lab" />
          <text x={g.box.x + 4} y={g.box.y + FONT + 2} className="pr-id" fontSize={FONT}>{g.l1}</text>
          <text x={g.box.x + 4} y={g.box.y + FONT * 2 + 4} className="pr-var" fontSize={FONT * .95}>{g.l2}</text>
        </g>
      ))}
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
  const lotsAll = useMemo(() => state.lots.filter(l => isSiloLot(l) && inEst(l) && state.silos.some(s => siloLot(s, state.lots) === l)).sort(sortLots), [state.lots, state.silos, inEst]);
  const [lotSel, setLotSel] = useState(() => new Set(lotsAll.slice(0, 1).map(l => l.id)));
  const [finOk, setFinOk] = useState(false), [ctxOn, setCtxOn] = useState(true), [hoja, setHoja] = useState('h'), [zoom, setZoom] = useState(false);
  const H = hoja === 'h' ? 520 : 800; // A4 horizontal: el mapa ocupa la primera hoja; vertical: deja lugar a los totales
  const enLotes = useMemo(() => state.silos.filter(s => lotSel.has(siloLot(s, state.lots)?.id) && (finOk || !s.fin)).sort((a, b) => a.id.localeCompare(b.id)), [state.silos, state.lots, lotSel, finOk]);
  const [off, setOff] = useState(() => new Set()); // bolsas desmarcadas (por defecto, todas marcadas)
  const silos = enLotes.filter(s => !off.has(s.id));
  const lots = lotsAll.filter(l => lotSel.has(l.id));
  const ctx = ctxOn ? state.silos.filter(s => lotSel.has(siloLot(s, state.lots)?.id) && !s.fin && !silos.includes(s)) : [];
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
  const largo = (s, ll) => (s.largo ? +s.largo : ll?.a && ll?.b ? meters(ll.a, ll.b) : null);
  const fmtLL = v => (Array.isArray(v) ? `${v[0].toFixed(6)}, ${v[1].toFixed(6)}` : '—');

  const sheet = (
        <article className="print-sheet" aria-label="Vista de impresión">
          <header className="pr-head">
            <div className="pr-brand"><Logo size={26} /><div><b>Acopia</b><span>{state.estancia?.nombre}</span></div></div>
            <div className="pr-title"><h2>Posición de silobolsas</h2><p>{lots.map(l => lotName(l.num)).join(', ') || 'Sin lotes'}{secciones ? ` · ${secciones}` : ''}</p></div>
            <div className="pr-meta"><span>{fmtDay(isoDay(new Date()))}</span><span>{userName(me.user, state)}</span></div>
          </header>
          {silos.length ? <PrintMap state={state} geo={geo} lots={lots} silos={silos} ctx={ctx} H={H} zoom={zoom} /> : <div className="pr-empty muted">Marcá al menos una silobolsa para armar el mapa.</div>}
          <div className="pr-legend"><span><i className="lg-bag" />Silobolsa seleccionada (A cabecera · B cola)</span>{ctxOn && ctx.length > 0 && <span><i className="lg-o" />Otras bolsas del lote</span>}<span><i className="lg-lot" />Límite del lote</span></div>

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

          <h3 className="pr-h3">Detalle de silobolsas</h3>
          <table className="pr-table pr-det">
            <thead><tr><th>ID</th><th className="num">Lote</th><th>Variedad</th><th className="num">Kg</th><th className="num">t</th><th className="num">Hum.</th><th>Prioridad</th><th>Estado</th><th>Embolsado</th><th>Cabecera (A)</th><th>Cola (B)</th><th className="num">Largo</th><th>Registró</th><th>Observaciones</th></tr></thead>
            <tbody>
              {silos.map(s => { const ll = siloLL(s, geo); return (
                <tr key={s.id}><td><b className="mono">{s.id}</b></td><td className="num">{s.lote}</td><td>{s.grano || '—'}</td><td className="num">{s.kg ? fmtNum(+s.kg) : '—'}</td><td className="num">{s.kg ? fmtNum(T(s.kg), 1) : '—'}</td>
                  <td className="num">{s.hum != null ? `${fmtNum(s.hum, 1)} %` : '—'}</td><td>{prioLabel(s.prio) || '—'}</td><td>{ESTADOS[estadoOf(s)]}{s.fin ? ` ${fmtDay(s.fin)}` : ''}</td><td>{fmtDay(dayOf(s.creadoEn)) || '—'}</td>
                  <td className="mono coord">{fmtLL(ll?.a)}</td><td className="mono coord">{fmtLL(ll?.b)}</td><td className="num">{largo(s, ll) ? `${fmtNum(largo(s, ll), 0)} m` : '—'}</td><td>{s.creadoPor ? userName(s.creadoPor, state) : '—'}</td><td>{s.obs || ''}</td></tr>); })}
            </tbody>
          </table>
        </article>
  );

  return (
    <div className="screen print-screen">
      <div className="screen-head no-print">
        <div><h1>Imprimir posición de silobolsas</h1><p className="muted">Elegí uno o varios lotes y las bolsas a incluir. El mapa y la tabla se arman al instante.</p></div>
        <div className="row gap-s"><Button icon="back" onClick={onBack}>Volver</Button><Button variant="primary" icon="download" disabled={!silos.length} onClick={() => window.print()}>Imprimir</Button></div>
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
          <div className="pr-list-head">
            <span className="field-label">Silobolsas · {silos.length} de {enLotes.length}</span>
            <button type="button" className="cal-link" disabled={!enLotes.length} onClick={() => setOff(allOn ? new Set(enLotes.map(s => s.id)) : new Set())}>{allOn ? 'Quitar todas' : 'Marcar todas'}</button>
          </div>
          <div className="pr-list" role="group" aria-label="Silobolsas a imprimir">
            {!enLotes.length && <p className="muted small">Elegí al menos un lote con silobolsas.</p>}
            {enLotes.map(s => { const on = !off.has(s.id); return (
              <button type="button" key={s.id} role="checkbox" aria-checked={on} className={`check pr-item ${on ? 'is-on' : ''}`} onClick={() => toggle(s.id)}>
                <span className="check-box">{on && <Icon name="check" size={14} />}</span>
                <span className="pr-item-t"><b className="mono">{s.id}</b><small className="muted">{lotName(s.lote)} · {s.grano || 'Sin variedad'}{s.kg ? ` · ${fmtNum(T(s.kg), 1)} t` : ''}{s.fin ? ' · finalizada' : ''}</small></span>
              </button>); })}
          </div>
          <Field label="Hoja A4">
            <div className="chips-pick" role="radiogroup" aria-label="Orientación de la hoja">
              <button type="button" role="radio" aria-checked={hoja === 'h'} className={`pick ${hoja === 'h' ? 'is-on' : ''}`} onClick={() => setHoja('h')}>Horizontal</button>
              <button type="button" role="radio" aria-checked={hoja === 'v'} className={`pick ${hoja === 'v' ? 'is-on' : ''}`} onClick={() => setHoja('v')}>Vertical</button>
            </div>
          </Field>
          <Field label="Encuadre del mapa">
            <div className="chips-pick" role="radiogroup" aria-label="Encuadre del mapa">
              <button type="button" role="radio" aria-checked={!zoom} className={`pick ${!zoom ? 'is-on' : ''}`} onClick={() => setZoom(false)}>Lotes completos</button>
              <button type="button" role="radio" aria-checked={zoom} className={`pick ${zoom ? 'is-on' : ''}`} onClick={() => setZoom(true)}>Acercar a las bolsas</button>
            </div>
          </Field>
          <button type="button" role="checkbox" aria-checked={ctxOn} className={`check ${ctxOn ? 'is-on' : ''}`} onClick={() => setCtxOn(v => !v)}><span className="check-box">{ctxOn && <Icon name="check" size={14} />}</span>Mostrar en gris las demás bolsas del lote</button>
          <button type="button" role="checkbox" aria-checked={finOk} className={`check ${finOk ? 'is-on' : ''}`} onClick={() => setFinOk(v => !v)}><span className="check-box">{finOk && <Icon name="check" size={14} />}</span>Incluir bolsas finalizadas</button>
        </aside>

        {sheet}
      </div>
      {createPortal(
        <div className={`print-root is-${hoja}`}>
          {/* margen 0 en la página: el navegador no agrega la dirección web, la fecha ni el número de página */}
          <style>{`@page { size: A4 ${hoja === 'h' ? 'landscape' : 'portrait'}; margin: 0; }`}</style>
          <table className="pr-page"><thead><tr><td className="pr-gap" /></tr></thead><tfoot><tr><td className="pr-gap" /></tr></tfoot><tbody><tr><td>{sheet}</td></tr></tbody></table>
        </div>, document.body)}
    </div>
  );
}
