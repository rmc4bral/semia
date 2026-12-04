import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { fmtKg } from './ui.jsx';
import { WarpLayer } from './maplayers.js';
import { varColor, varIcon, varInicial } from './colors.js';

// Recorta la capa a color con la forma de los lotes (coordenadas de capa: no cambian al desplazar el mapa)
// Equipos con poca memoria (4 GB o menos, o 2 núcleos): el satélite se dibuja una sola vez, sin filtros ni recortes.
// Fuera de los lotes no se ve en gris, pero el mapa se mueve fluido y gasta mucho menos memoria.
export const LIVIANO = (() => { try { return (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) || localStorage.getItem('acopia.liviano') === '1'; } catch { return false; } })();
function updClip(m, pane, polys) {
  if (!m || !pane || LIVIANO) return;
  m.getContainer().classList.toggle('has-lots', polys.length > 0);
  if (!polys.length) { pane.style.clipPath = pane.style.webkitClipPath = ''; pane.style.display = 'none'; return; }
  let d = '';
  for (const ll of polys) d += ll.map((q, i) => { const p = m.latLngToLayerPoint(q); return `${i ? 'L' : 'M'}${Math.round(p.x)} ${Math.round(p.y)}`; }).join('') + 'Z';
  const cp = `path("${d}")`;
  pane.style.display = ''; pane.style.clipPath = cp; pane.style.webkitClipPath = cp;
}

const fmtD = d => (d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// letra blanca sobre colores oscuros y verde bosque sobre colores claros (siempre legible)
const tinta = hex => { const n = parseInt(String(hex).slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#0F2416' : '#fff'; };

// Encuadre inicial: el grupo de campos más grande (lotes a menos de ~8 km entre sí).
// Los campos que están en otros lugares no achican todo el mapa: se ven eligiendo su sección.
function mainCluster(lotLLs) {
  if (lotLLs.length < 2) return null;
  const c = lotLLs.map(ll => { let la = 0, lo = 0; ll.forEach(p => { la += p[0]; lo += p[1]; }); return [la / ll.length, lo / ll.length]; });
  const km = (a, b) => Math.hypot((a[0] - b[0]) * 111.32, (a[1] - b[1]) * 111.32 * Math.cos(a[0] * Math.PI / 180));
  const grp = c.map((_, i) => i), find = i => (grp[i] === i ? i : (grp[i] = find(grp[i])));
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) if (km(c[i], c[j]) < 8) grp[find(i)] = find(j);
  const n = {}; c.forEach((_, i) => { const r = find(i); n[r] = (n[r] || 0) + 1; });
  const best = +Object.keys(n).sort((a, b) => n[b] - n[a])[0];
  if (n[best] === c.length) return null;
  return lotLLs.filter((_, i) => find(i) === best).flat();
}

export default function SatMap({ nav, onUserPan, data, silos, geo, selectedLot, onSelectLot, selectedSilo, onSelectSilo, pickMode, onPick, gps, onNeedGeoref, editing, onVertexMove, onInsertVertex, onSelectVertex, overlays = [], overlayOpacity = 1, mapEdit, onMapCorners, capture, moving, onMoveDraft, fitKey = '' }) {
  const el = useRef(null), map = useRef(null), layers = useRef({}), fitted = useRef(false), editFit = useRef(null), lastFit = useRef(null), home = useRef(null);
  const cb = useRef({}); cb.current = { onUserPan, onSelectLot, onSelectSilo, onPick, pickMode, geo, selectedLot, editing, onVertexMove, onInsertVertex, onSelectVertex, onMapCorners, mapEdit, onMoveDraft };
  const warp = useRef({});
  const colorEl = useRef(null), lotLL = useRef([]);

  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, attributionControl: true, center: [-36.5, -60.5], zoom: 6, zoomSnap: LIVIANO ? 0.5 : 0.25, zoomDelta: 0.5, fadeAnimation: !LIVIANO, markerZoomAnimation: !LIVIANO });
    const SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
    const TOPC = LIVIANO ? { updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 1 } : {};
    if (LIVIANO) el.current.classList.add('is-liviano');
    L.tileLayer(SAT, { maxZoom: 19, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics', className: 'sat-base', ...TOPC }).addTo(m);
    // Los lotes van a color: la misma imagen (ya en caché del navegador) recortada con la forma de los lotes;
    // el fondo queda en blanco y negro, oscuro y desenfocado (ver .has-lots .sat-base)
    const colorPane = m.createPane('semiaColor'); colorPane.style.zIndex = 250; colorPane.style.pointerEvents = 'none';
    if (LIVIANO) colorPane.style.display = 'none'; else L.tileLayer(SAT, { maxZoom: 19, pane: 'semiaColor' }).addTo(m);
    colorEl.current = colorPane;
    const zc = L.control.zoom({ position: 'topright' }).addTo(m);
    // tercer botón: centrar (vuelve al encuadre original de la sección)
    const fit = L.DomUtil.create('a', 'leaflet-control-fit', zc.getContainer());
    fit.href = '#'; fit.title = 'Centrar mapa'; fit.setAttribute('role', 'button'); fit.setAttribute('aria-label', 'Centrar mapa');
    fit.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/><circle cx="12" cy="12" r="2.2"/></svg>';
    L.DomEvent.disableClickPropagation(fit);
    L.DomEvent.on(fit, 'click', e => { L.DomEvent.preventDefault(e); if (home.current) m.flyToBounds(home.current, { padding: [14, 14], duration: 0.6 }); });
    const pane = m.createPane('semiaMaps'); pane.style.zIndex = 350; pane.style.pointerEvents = 'none';
    const upd = () => updClip(m, colorPane, lotLL.current);
    m.on('zoomend viewreset', upd);
    m.on('zoomstart', () => { colorPane.style.opacity = '0'; });
    m.on('zoomend', () => { colorPane.style.opacity = ''; });
    // tamaño de los círculos de las bolsas según el zoom: chicos en la vista general, siempre visibles al acercar
    const dots = () => { const z = m.getZoom(), d = Math.max(10, Math.min(20, Math.round(11 + (z - 12) * 2))); m.getContainer().style.setProperty('--dot', `${d}px`); };
    m.on('zoomend', dots); dots();
    layers.current = { cap: L.layerGroup().addTo(m), lots: L.layerGroup().addTo(m), silos: L.layerGroup().addTo(m), gps: L.layerGroup().addTo(m), nav: L.layerGroup().addTo(m), edit: L.layerGroup().addTo(m), maps: L.layerGroup().addTo(m), mapEdit: L.layerGroup().addTo(m) };
    // si el usuario mueve el mapa a mano, la navegación deja de seguirlo (hasta tocar «Centrar»)
    m.on('dragstart', () => cb.current.onUserPan?.());
    m.on('click', e => {
      const c = cb.current;
      if (c.editing || c.mapEdit) return;
      if (c.pickMode && c.geo) c.onPick(c.geo.toMap(e.latlng.lat, e.latlng.lng));
      else { c.onSelectSilo(null); }
    });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); };
  }, []);

  // Lotes (en edición se dibuja la geometría de trabajo)
  useEffect(() => {
    const g = layers.current.lots; g.clearLayers();
    if (!geo) { lotLL.current = []; updClip(map.current, colorEl.current, []); return; }
    const all = [];
    const src = editing ? editing.geom.lots.filter(gl => data.lots.some(l => l.id === gl.id)).map(gl => { const o = data.lots.find(l => l.id === gl.id); return { ...o, poly: gl.poly, subs: gl.subs.map(s => ({ ...(o.subs || []).find(x => x.id === s.id), poly: s.poly })) }; }) : data.lots;
    const lotLLs = [];
    src.forEach(l => {
      const ll = l.poly.map(p => geo.toLatLng(p)); all.push(...ll); lotLLs.push(ll);
      const sel = editing ? l.id === editing.lot : l.id === selectedLot;
      const pg = L.polygon(ll, { className: `sat-lot ${sel ? 'is-sel' : ''} ${editing && !sel ? 'is-dim' : ''} ${typeof l.num === 'string' ? 'is-casco' : ''}`, weight: sel ? 2.5 : 1.2, lineJoin: 'round', smoothFactor: editing ? 1 : 1.6, fillOpacity: sel ? (editing ? 0.1 : 0.16) : 0, interactive: !editing });
      if (!editing) {
        pg.on('click', e => { L.DomEvent.stopPropagation(e); const c = cb.current; if (c.pickMode) c.onPick(c.geo.toMap(e.latlng.lat, e.latlng.lng)); else c.onSelectLot(c.selectedLot === l.id ? null : l.id); });
        pg.bindTooltip(sel ? `<b>${esc(l.num)}</b><span> · ${esc(l.ha)} ha</span>` : `<b>${esc(l.num)}</b>`, { permanent: true, direction: 'center', className: `sat-label ${sel ? 'is-sel' : ''}` });
      }
      g.addLayer(pg);
      if (sel && editing) layers.current.editPoly = pg;
      l.subs?.forEach(s => g.addLayer(L.polygon(s.poly.map(p => geo.toLatLng(p)), { className: 'sat-sub', weight: 1, fill: false, interactive: false, dashArray: '4 4', smoothFactor: 1.6 })));
    });
    lotLL.current = src.map(l => l.poly.map(p => geo.toLatLng(p)));
    if (all.length && !editing) home.current = L.latLngBounds(mainCluster(lotLLs) || all);
    if ((!fitted.current || lastFit.current !== fitKey) && all.length && !editing) { map.current.fitBounds(home.current, { padding: [14, 14] }); fitted.current = true; lastFit.current = fitKey; }
    updClip(map.current, colorEl.current, lotLL.current);
  }, [geo, data.lots, selectedLot, editing, fitKey]);

  // Manijas de edición: vértices (arrastrables) y puntos medios (agregar vértice)
  useEffect(() => {
    const g = layers.current.edit; g.clearLayers();
    if (!editing) editFit.current = null;
    if (!geo || !editing) return;
    const lot = editing.geom.lots.find(l => l.id === editing.lot); if (!lot) return;
    if (editFit.current !== editing.lot) { map.current.fitBounds(L.latLngBounds(lot.poly.map(p => geo.toLatLng(p))), { padding: [40, 40], maxZoom: 17 }); editFit.current = editing.lot; }
    lot.poly.forEach((p, i) => {
      const q = lot.poly[(i + 1) % lot.poly.length], mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const mk = L.marker(geo.toLatLng(mid), { icon: L.divIcon({ className: 'v-mid', iconSize: [22, 22], html: '<span>+</span>' }), title: 'Agregar vértice' });
      mk.on('click', e => { L.DomEvent.stopPropagation(e); cb.current.onInsertVertex(editing.lot, i); });
      g.addLayer(mk);
    });
    lot.poly.forEach((p, i) => {
      const locked = editing.locked.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.6);
      const sel = editing.sel && Math.hypot(editing.sel[0] - p[0], editing.sel[1] - p[1]) < 0.6;
      const mk = L.marker(geo.toLatLng(p), {
        draggable: !locked, autoPan: true,
        icon: L.divIcon({ className: `v-handle ${locked ? 'is-lock' : ''} ${sel ? 'is-sel' : ''}`, iconSize: [26, 26], html: '<span></span>' }),
        title: locked ? 'Punto de control GPS (fijo)' : 'Arrastrar vértice',
      });
      mk.on('click', e => { L.DomEvent.stopPropagation(e); cb.current.onSelectVertex(locked ? null : p); });
      mk.on('drag', e => {
        const pg = layers.current.editPoly; if (!pg) return;
        const ll = pg.getLatLngs()[0].slice(); ll[i] = e.target.getLatLng(); pg.setLatLngs(ll);
      });
      mk.on('dragend', e => { const ll = e.target.getLatLng(); cb.current.onVertexMove(p, cb.current.geo.toMap(ll.lat, ll.lng)); });
      g.addLayer(mk);
    });
  }, [geo, editing]);

  // Silos: línea inicio → fin (GPS) o marcador
  useEffect(() => {
    const g = layers.current.silos; g.clearLayers();
    if (!geo) return;
    silos.forEach(s0 => {
      const s = moving && moving.id === s0.id ? { ...s0, map: moving.map, map2: moving.map2, latlng: null, latlng2: null } : s0;
      if (!s.map) return;
      const sel = s.id === selectedSilo;
      const a = s.latlng2 && s.latlng ? s.latlng : geo.toLatLng(s.map);
      const b = s.map2 ? (s.latlng2 || geo.toLatLng(s.map2)) : null;
      const pick = e => { L.DomEvent.stopPropagation(e); cb.current.onSelectSilo(s.id); };
      // tarjeta rápida: ID, ícono del grano en su color y kilos
      const vc = varColor(s.grano, data);
      const tip = `<span class="tip-h"><b>${esc(s.id)}</b><i class="tip-var" style="color:${vc}" title="${esc(s.grano || 'Sin variedad')}">${varIcon(s.grano, 15)}</i></span><span class="tip-kg">${fmtKg(s.kg)} kg${s.largo ? ` · ${Math.round(s.largo)} m` : ''}</span>`;
      // cada silobolsa es un punto blanco (en un lote hay 10 a 15: las líneas se solapaban)
      const at = b ? L.latLng((L.latLng(a).lat + L.latLng(b).lat) / 2, (L.latLng(a).lng + L.latLng(b).lng) / 2) : a;
      // punto con el color de la variedad y su inicial, sin borde;
      const ini = varInicial(s.grano, data);
      // el tamaño acompaña el zoom (la seleccionada se agranda y lleva un aro blanco)
      const mk = L.marker(at, { riseOnHover: true, zIndexOffset: sel ? 1000 : 0, keyboard: false, title: s.grano || 'Sin variedad',
        icon: L.divIcon({ className: `sat-dot ${sel ? 'is-sel' : ''} ${ini.length > 1 ? 'is-2' : ''}`, iconSize: [22, 22], iconAnchor: [11, 11], html: `<span style="background:${vc};color:${tinta(vc)}">${esc(ini)}</span>` }) });
      mk.on('click', pick);
      mk.bindTooltip(tip, { direction: 'top', offset: [0, -10], className: 'sat-tip', permanent: sel });
      g.addLayer(mk);
    });
    // bolsa en movimiento: manija central arrastrable (traslada la bolsa completa)
    if (moving) {
      const a = moving.map, b = moving.map2, c = b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a;
      const h = L.marker(geo.toLatLng(c), { draggable: true, autoPan: true, zIndexOffset: 2000, icon: L.divIcon({ className: 'v-handle map-center move-handle', iconSize: [40, 40], html: '<span>✥</span>' }), title: 'Arrastrar la silobolsa' });
      h.on('dragend', e => { const p = e.target.getLatLng(); cb.current.onMoveDraft({ point: cb.current.geo.toMap(p.lat, p.lng), free: true }); });
      g.addLayer(h);
    }
  }, [geo, silos, selectedSilo, moving]);

  // Medición GPS en curso: A, B y línea hasta la posición actual
  useEffect(() => {
    const g = layers.current.cap; g.clearLayers();
    if (!capture?.a) return;
    const b = capture.b || (gps ? [gps.lat, gps.lng] : null);
    if (b) g.addLayer(L.polyline([capture.a, b], { className: `sat-cap ${capture.b ? 'is-done' : ''}`, weight: 4, dashArray: capture.b ? null : '6 6', interactive: false }));
    [['A', capture.a], ['B', capture.b]].forEach(([t, p]) => p && g.addLayer(L.marker(p, { interactive: false, icon: L.divIcon({ className: 'sat-cap-pt', iconSize: [26, 26], html: `<span>${t}</span>` }) })));
  }, [capture?.a?.join(), capture?.b?.join(), gps?.lat, gps?.lng]); // eslint-disable-line

  // Mapas propios (ortomosaicos): debajo de los lotes, encima del satélite
  useEffect(() => {
    const g = layers.current.maps; g.clearLayers(); warp.current = {};
    const list = mapEdit ? overlays.filter(o => o.id === mapEdit.id).map(o => ({ ...o, corners: mapEdit.corners })) : overlays;
    list.forEach(o => {
      if (!o.url) return;
      const ly = new WarpLayer(o.url, o.corners, { opacity: mapEdit ? Math.min(overlayOpacity, 0.8) : overlayOpacity });
      warp.current[o.id] = ly; g.addLayer(ly);
    });
    if (!mapEdit && String(editFit.current).startsWith('map:')) editFit.current = null;
    if (!geo && !fitted.current && list.length) { map.current.fitBounds(L.latLngBounds(list.flatMap(o => o.corners)), { padding: [20, 20] }); fitted.current = true; }
    if (mapEdit && list[0] && editFit.current !== 'map:' + mapEdit.id) { map.current.fitBounds(L.latLngBounds(list[0].corners), { padding: [30, 30] }); editFit.current = 'map:' + mapEdit.id; }
  }, [overlays, overlayOpacity, mapEdit?.id, mapEdit && JSON.stringify(mapEdit.corners)]); // eslint-disable-line

  // Manijas para ubicar un mapa: 4 esquinas y centro
  useEffect(() => {
    const g = layers.current.mapEdit; g.clearLayers();
    if (!mapEdit) return;
    const ly = () => warp.current[mapEdit.id];
    let cur = mapEdit.corners.map(c => [...c]);
    const names = ['NO', 'NE', 'SE', 'SO'];
    const handles = cur.map((c, i) => {
      const mk = L.marker(c, { draggable: true, autoPan: true, icon: L.divIcon({ className: 'v-handle map-corner', iconSize: [28, 28], html: `<span>${names[i]}</span>` }), title: `Esquina ${names[i]}` });
      mk.on('drag', e => { const p = e.target.getLatLng(); cur[i] = [p.lat, p.lng]; ly()?.setCorners(cur); center.setLatLng(mid(cur)); });
      mk.on('dragend', () => cb.current.onMapCorners(cur.map(c => [...c])));
      g.addLayer(mk); return mk;
    });
    const mid = cs => [cs.reduce((a, c) => a + c[0], 0) / 4, cs.reduce((a, c) => a + c[1], 0) / 4];
    let start = null;
    const center = L.marker(mid(cur), { draggable: true, icon: L.divIcon({ className: 'v-handle map-center', iconSize: [34, 34], html: '<span>✥</span>' }), title: 'Mover el mapa completo' });
    center.on('dragstart', e => { start = { p: e.target.getLatLng(), cs: cur.map(c => [...c]) }; });
    center.on('drag', e => {
      const p = e.target.getLatLng(), dLat = p.lat - start.p.lat, dLng = p.lng - start.p.lng;
      cur = start.cs.map(c => [c[0] + dLat, c[1] + dLng]); ly()?.setCorners(cur); handles.forEach((h, i) => h.setLatLng(cur[i]));
    });
    center.on('dragend', () => cb.current.onMapCorners(cur.map(c => [...c])));
    g.addLayer(center);
  }, [mapEdit?.id, mapEdit && JSON.stringify(mapEdit.corners)]); // eslint-disable-line

  // Ubicación en vivo
  useEffect(() => {
    const g = layers.current.gps; g.clearLayers();
    if (!gps) return;
    // no interactivos: el lote donde estás parado se sigue pudiendo tocar
    g.addLayer(L.circle([gps.lat, gps.lng], { radius: gps.acc || 10, className: 'sat-acc', weight: 1, interactive: false }));
    g.addLayer(L.circleMarker([gps.lat, gps.lng], { radius: 6, className: 'sat-gps', weight: 2, fillOpacity: 1, interactive: false }));
    if (!geo && !fitted.current) { map.current.setView([gps.lat, gps.lng], 15); fitted.current = true; }
  }, [gps, geo]);

  // Navegación: recorrido, flecha de rumbo, ruta al destino y distancias a los silos cercanos
  useEffect(() => {
    const g = layers.current.nav; if (!g) return;
    g.clearLayers();
    if (!nav?.me) return;
    const me = nav.me;
    if (nav.trail?.length > 1) g.addLayer(L.polyline(nav.trail, { className: 'sat-trail', weight: 4, interactive: false }));
    for (const n of nav.near || []) {
      if (nav.dest && n.id === nav.dest.id) continue;
      const ln = L.polyline(n.path || [me, n.at], { className: 'sat-gap', weight: 1.5, dashArray: '4 5', interactive: false });
      ln.bindTooltip(fmtD(n.d), { permanent: true, direction: 'center', className: 'sat-gap-lbl', interactive: false });
      g.addLayer(ln);
    }
    if (nav.dest) {
      g.addLayer(L.polyline(nav.dest.path || [me, nav.dest.at], { className: 'sat-route', weight: 5, lineJoin: 'round', interactive: false }));
      g.addLayer(L.circleMarker(nav.dest.at, { radius: 9, className: 'sat-dest', weight: 3, interactive: false }));
    }
    if (nav.on) {
      const h = nav.heading;
      const html = h == null ? '<span class="nav-me-dot"></span>'
        : `<svg viewBox="0 0 40 40" width="40" height="40" style="transform:rotate(${Math.round(h)}deg)"><path d="M20 4 33 34 20 27 7 34Z"/></svg>`;
      g.addLayer(L.marker(me, { icon: L.divIcon({ className: 'nav-me', html, iconSize: [40, 40], iconAnchor: [20, 20] }), interactive: false, keyboard: false, zIndexOffset: 1000 }));
      if (nav.follow) { const m = map.current; m.setView(me, Math.max(m.getZoom(), 17), { animate: true }); }
    }
  }, [nav]); // eslint-disable-line

  return (
    <div className={`satmap ${pickMode ? 'is-picking' : ''} ${nav?.on ? 'is-nav' : ''}`}>
      <div ref={el} className="satmap-el" />
      {!geo && !editing && !mapEdit && !overlays.length && (
        <div className="sat-note">
          <b>Todavía no hay lotes con coordenadas</b>
          <span>Cargá el KML (o KMZ) de los lotes en la pestaña Mapas para verlos sobre la imagen satelital y ubicar silobolsas con el GPS.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={onNeedGeoref}>Cargar KML</button>
        </div>
      )}
    </div>
  );
}
