import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { VERSION_TXT, NATIVO, initNativo, guardarArchivo, permisoNativo, pedirPermisosNativos, notificar } from './native.js';
import { createRoot } from 'react-dom/client';
import { Logo, Icon, Button, Field, TextInput, Segmented, Select, ToastProvider, useToast, fmtNum, useEnterToSave, fmtDay, isoDay } from './ui.jsx';
import { detectMode, createStore, resolvePhoto, gpsDiag } from './store.js';
import { fmtFecha, parseFecha, readMapFile, defaultCorners } from './maplayers.js';
import { Clima } from './clima.jsx';
import { buildGeo, locateLot, controlPoints, metersBetween, pointInPoly, snapToBorder, isSiloLot, normalizeState, siloLot, lotName } from './geo.js';
import { exportKml, estancias, estanciaFilter } from './kml.js';
import { reiniciarGps, GpsCapture } from './capture.jsx';
import { UpdateButton } from './update.jsx';
import { cloneGeom, moveVertex, insertVertex, removeVertex, restoreLot, buildShapeChange, isLocked } from './shapes.js';
import SatMap from './SatMap.jsx';
import { SiloModal, LotModal, EditMapModal, SiloCard, DespachoModal, prioLabel, splitName, ESTADOS, estadoOf, marcadoDe } from './modals.jsx';
import { meters, bearing, dirName, nearestSilos, nearestOnSeg, siloLL, fmtDist, trailLength, greeting } from './nav.js';
import { redCaminos, rutas } from './caminos.js';
import { StatsScreen } from './stats.jsx';
import { PrintScreen } from './print.jsx';
import { Kpis, LotPanel, RecentPanel, SilosScreen, LotsScreen, SettingsScreen, MapsScreen, ProfileScreen, UsersScreen } from './screens.jsx';

const pref = {
  get(k, d) { try { return localStorage.getItem('semia.' + k) || d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('semia.' + k, v); } catch { /* */ } },
};

/* ---------- Rutas: /login y /dashboard/<menú> (en file:// no hay rutas) ---------- */
const ROUTED = location.protocol !== 'file:';
const TAB_PATH = { mapa: 'inicio', silos: 'silos', imprimir: 'imprimir', estadisticas: 'estadisticas', lotes: 'lotes', mapas: 'mapas', usuarios: 'usuarios', ajustes: 'ajustes', perfil: 'perfil' };
const PATH_TAB = Object.fromEntries(Object.entries(TAB_PATH).map(([k, v]) => [v, k]));
const tabFromPath = () => { const m = location.pathname.match(/^\/dashboard\/([a-z]+)/); return (m && PATH_TAB[m[1]]) || 'mapa'; };
function go(path, replace = false) {
  if (!ROUTED || location.pathname === path) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
}

/* ---------- GPS en tiempo real ---------- */
function useGps(enabled) {
  const [fix, setFix] = useState(null), [err, setErr] = useState(null), [, tick] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    if (!('geolocation' in navigator)) { setErr('Este dispositivo no tiene GPS disponible'); gpsDiag('nogps'); return undefined; }
    // En Android (navegador y app instalada) el seguimiento del GPS a veces se corta: al volver de segundo plano,
    // tras un error o cuando el teléfono suspende el GPS. Por eso se vuelve a pedir solo cuando deja de llegar señal,
    // y si la señal precisa no aparece se acepta también la ubicación aproximada (red/Wi-Fi) mientras tanto.
    let id = null, last = Date.now(), fallos = 0, alta = true, dead = false, mostrado = null;
    const ok = p => {
      const f = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: Date.now(), heading: Number.isFinite(p.coords.heading) ? p.coords.heading : null, speed: Number.isFinite(p.coords.speed) ? p.coords.speed : null };
      last = f.ts; fallos = 0;
      if (!alta && f.acc <= 30) { alta = true; arrancar(); } // volvió la señal precisa
      lastLiveFix = f; gpsDiag('ok', f.acc);
      // menos trabajo para equipos lentos: la pantalla se actualiza si te moviste ≥ 1 m, cambió la precisión o pasaron 3 s
      const pv = mostrado;
      if (!pv || Date.now() - pv.ts > 3000 || Math.abs(pv.acc - f.acc) >= 2 || Math.abs(pv.lat - f.lat) > 0.00001 || Math.abs(pv.lng - f.lng) > 0.00001) { mostrado = f; setFix(f); }
      setErr(null);
    };
    const mal = e => {
      if (e.code === 1) { setErr('Permiso de ubicación denegado'); gpsDiag('denegado'); return; }
      fallos++;
      setErr(e.code === 2 ? 'Ubicación del teléfono apagada' : 'Sin señal GPS'); gpsDiag(e.code === 2 ? 'apagado' : 'sinseñal');
      if (fallos >= 2 && alta) { alta = false; arrancar(); } // probar con la ubicación aproximada
    };
    function arrancar() {
      if (dead) return;
      if (id != null) navigator.geolocation.clearWatch(id);
      id = navigator.geolocation.watchPosition(ok, mal, { enableHighAccuracy: alta, maximumAge: alta ? 3000 : 15000, timeout: alta ? 20000 : 30000 });
    }
    arrancar();
    // vigía: si pasan 15 s sin lecturas, se reinicia el seguimiento
    const vigia = setInterval(() => { if (!document.hidden && Date.now() - last > 15000) { last = Date.now(); arrancar(); } tick(n => n + 1); }, 5000);
    const vis = () => { if (!document.hidden) { last = Date.now(); alta = true; arrancar(); } };
    // botón «reiniciar GPS»: descarta la lectura actual y pide una ubicación nueva de cero
    const reiniciar = () => { mostrado = null; lastLiveFix = null; setFix(null); setErr('Buscando señal GPS…'); last = Date.now(); fallos = 0; alta = true; arrancar(); };
    document.addEventListener('visibilitychange', vis); window.addEventListener('focus', vis); window.addEventListener('acopia:gps-reiniciar', reiniciar);
    return () => { dead = true; clearInterval(vigia); document.removeEventListener('visibilitychange', vis); window.removeEventListener('focus', vis); window.removeEventListener('acopia:gps-reiniciar', reiniciar); if (id != null) navigator.geolocation.clearWatch(id); };
  }, [enabled]);
  // una lectura de hace más de 30 s ya no se muestra como posición actual
  const vigente = fix && Date.now() - fix.ts < 30000 ? fix : null;
  return { fix: vigente, err: !vigente && !err && fix ? 'Buscando señal GPS…' : err };
}
// Toma un punto: mejor precisión durante unos segundos (usa también la última lectura en vivo si es reciente)
let lastLiveFix = null;
function captureFix(ms = 7000) {
  return new Promise((res, rej) => {
    if (!('geolocation' in navigator)) return rej(new Error('GPS no disponible en este dispositivo'));
    let best = lastLiveFix && Date.now() - lastLiveFix.ts < 15000 ? { ...lastLiveFix } : null, over = false;
    const take = p => {
      const f = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
      if (!best || f.acc < best.acc) best = f;
      if (f.acc <= 3) done();
    };
    const fail = e => { if (e.code === 1) { finish(); rej(new Error('Permiso de ubicación denegado')); } };
    const opts = { enableHighAccuracy: true, maximumAge: 0, timeout: ms };
    const id = navigator.geolocation.watchPosition(take, fail, opts);
    navigator.geolocation.getCurrentPosition(take, fail, opts);
    const tm = setTimeout(() => done(), ms);
    function finish() { if (over) return false; over = true; navigator.geolocation.clearWatch(id); clearTimeout(tm); return true; }
    function done() { if (!finish()) return; best ? res(best) : rej(new Error('No se obtuvo señal GPS. Reintentá al aire libre.')); }
  });
}

/* ---------- Primer paso: permisos de la app (ubicación, notificaciones y cámara) ---------- */
// estado de cada permiso: 'ok' · 'pend' · 'no' · 'na' (el dispositivo no lo tiene)
async function permisoDe(name) {
  if (NATIVO) return permisoNativo(name);
  if (name === 'notifications') { if (!('Notification' in window)) return 'na'; return Notification.permission === 'granted' ? 'ok' : Notification.permission === 'denied' ? 'no' : 'pend'; }
  if (name === 'camera' && !navigator.mediaDevices?.getUserMedia) return 'na';
  if (name === 'geolocation' && !('geolocation' in navigator)) return 'na';
  try { const p = await navigator.permissions?.query({ name }); if (p) return p.state === 'granted' ? 'ok' : p.state === 'denied' ? 'no' : 'pend'; } catch { /* */ }
  return 'pend';
}
export async function permisosPendientes() {
  const r = await Promise.all(['geolocation', 'notifications', 'camera'].map(permisoDe));
  return r.some(x => x === 'pend');
}
function GeoGate({ onDone, required, onBack, est }) {
  const [st, setSt] = useState('ask'), [busy, setBusy] = useState(false);
  const [perm, setPerm] = useState({ geolocation: 'pend', notifications: 'pend', camera: 'pend' });
  const leer = async () => setPerm({ geolocation: await permisoDe('geolocation'), notifications: await permisoDe('notifications'), camera: await permisoDe('camera') });
  useEffect(() => { leer(); }, []); // eslint-disable-line
  function pedir() {
    if (NATIVO) { // app nativa: cuadros de permiso del sistema (ubicación, notificaciones y cámara)
      setBusy(true);
      pedirPermisosNativos().then(async g => { pref.set('perms', 'hecho'); await leer(); setBusy(false); if (g === 'no') { setSt('denied'); return; } pref.set('geo', 'ok'); onDone(true); });
      return;
    }
    if (!('geolocation' in navigator)) { setSt('nogps'); return; }
    setBusy(true);
    // los tres pedidos salen juntos con el mismo toque (el sistema los muestra uno tras otro)
    const geoP = new Promise(res => navigator.geolocation.getCurrentPosition(() => res('ok'), e => res(e.code === 1 ? 'no' : 'ok'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }));
    const notP = 'Notification' in window && Notification.permission === 'default' ? Notification.requestPermission().catch(() => 'default') : Promise.resolve();
    const camP = navigator.mediaDevices?.getUserMedia ? navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(s => s.getTracks().forEach(t => t.stop())).catch(() => null) : Promise.resolve();
    Promise.all([geoP, notP, camP]).then(async ([g]) => {
      pref.set('perms', 'hecho'); await leer(); setBusy(false);
      if (g === 'no') { setSt('denied'); return; }
      pref.set('geo', 'ok'); onDone(true);
    });
  }
  const P = [['geolocation', 'gps', 'Ubicación', 'Te ubica sobre los lotes y marca cada silobolsa'], ['notifications', 'bell', 'Notificaciones', 'Avisos de nuevas versiones y novedades'], ['camera', 'camera', 'Cámara', 'Fotos de las silobolsas desde la ficha']];
  const ESTADO = { ok: 'Permitido', no: 'Bloqueado', pend: 'Pendiente', na: 'No disponible' };
  return (
    <div className="geo-gate">
      <div className="geo-gate-art" aria-hidden="true"><span className="geo-gate-ring" /><span className="geo-gate-ring r2" /><span className="geo-gate-dot"><Icon name="gps" size={30} /></span></div>
      <div className="geo-gate-txt">
        <span className="geo-gate-step">{est ? `${est} · ` : ''}{required ? 'Paso 2 de 2' : 'Antes de empezar'}</span>
        <h1>{st === 'denied' ? 'La ubicación está bloqueada' : st === 'nogps' ? 'Este dispositivo no tiene GPS' : 'Permisos de la app'}</h1>
        <p className="muted">{st === 'denied'
          ? 'Habilitala en el navegador: tocá el candado junto a la dirección → Permisos → Ubicación → Permitir. Después volvé a intentar.'
          : st === 'nogps' ? 'Podés usar la app marcando las silobolsas tocando el mapa.'
          : required ? 'Para registrar silobolsas hacen falta el GPS, la cámara para las fotos y los avisos de la app.'
          : 'Acopia necesita estos permisos para trabajar en el campo. Tocá «Permitir todo» y aceptá cada aviso del teléfono.'}</p>
      </div>
      {st !== 'nogps' && <ul className="perm-list" aria-label="Permisos de la app">
        {P.map(([k, ic, t, d]) => <li key={k} className={`perm is-${perm[k]}`}><Icon name={ic} size={19} /><span><b>{t}</b><small className="muted">{d}</small></span><em>{ESTADO[perm[k]]}</em></li>)}
      </ul>}
      <div className="geo-gate-act">
        {st !== 'nogps' && <Button variant="primary" className="block" icon="gps" onClick={pedir} disabled={busy}>{busy ? 'Pidiendo permisos…' : st === 'denied' ? 'Volver a intentar' : 'Permitir todo'}</Button>}
        {required && st !== 'nogps' ? onBack && <Button variant="ghost" className="block" onClick={onBack}>Cambiar sección</Button>
          : <Button variant="ghost" className="block" onClick={() => { if (!required) { try { sessionStorage.setItem('semia.geoLater', '1'); } catch { /* */ } } onDone(false); }}>{st === 'nogps' ? 'Continuar' : 'Ahora no'}</Button>}
      </div>
    </div>
  );
}

/* ---------- Dispositivo deshabilitado por el administrador: se muestra como «App en mantenimiento» ---------- */
// Engranajes en 2D de un solo color (usan el color del texto: sirven en tema claro y oscuro)
const GEAR = (r, n) => { // contorno de engranaje con n dientes
  const p = [];
  for (let i = 0; i < n * 2; i++) { const a0 = (i / (n * 2)) * Math.PI * 2, R = i % 2 ? r * .8 : r, w = Math.PI / (n * 2) * .62;
    p.push([R * Math.cos(a0 - w), R * Math.sin(a0 - w)], [R * Math.cos(a0 + w), R * Math.sin(a0 + w)]); }
  return 'M' + p.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L') + 'Z';
};
function Mantenimiento() {
  return (
    <svg className="mant-art" viewBox="0 0 200 150" aria-hidden="true">
      <g transform="translate(78 78)"><g className="mant-g1"><path d={GEAR(40, 10)} /><circle r="15" className="mant-hole" /></g></g>
      <g transform="translate(138 48)"><g className="mant-g2"><path d={GEAR(26, 8)} /><circle r="9" className="mant-hole" /></g></g>
      <g transform="translate(140 108)"><g className="mant-w"><path d="M-6 -30a12 12 0 1 0 12 0v8l-6 4-6-4Z M-3.5 -10h7v40a3.5 3.5 0 0 1-7 0Z" /></g></g>
      <path className="mant-floor" d="M18 140h164" />
    </svg>
  );
}
function Bloqueado({ info, store, onOk }) { // eslint-disable-line no-unused-vars
  const [listo, setListo] = useState(false), [busy, setBusy] = useState(false);
  // comprueba solo cada 15 s (y al volver a la app): cuando el administrador la habilita, avisa como una versión nueva
  useEffect(() => {
    let on = true;
    const check = async () => { try { if (store && store.mode !== 'local') await store.rev(); if (on) setListo(true); } catch (e) { if (on && e.status === 401) setListo(true); } };
    const id = setInterval(check, 15000);
    const wake = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
    return () => { on = false; clearInterval(id); document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); };
  }, [store]);
  // app nativa: aviso del sistema cuando vuelve a estar habilitada (aunque esté en segundo plano)
  useEffect(() => { if (listo) notificar('Acopia ya está disponible', 'El administrador volvió a habilitar la app en este teléfono.'); }, [listo]);
  async function ahora() { setBusy(true); try { if (store && store.mode !== 'local') await store.rev(); setListo(true); } catch (e) { if (e.status === 401) setListo(true); } setBusy(false); }
  async function abrir() {
    try { if (window.caches) await Promise.all((await caches.keys()).map(k => caches.delete(k))); } catch { /* */ }
    onOk();
  }
  return (
    <div className="geo-gate dev-block" role="status" aria-live="polite">
      <Mantenimiento />
      <div className="geo-gate-txt">
        <h1>App en mantenimiento</h1>
        <p className="muted">Estamos haciendo unos ajustes para que todo funcione mejor. Tus datos están a salvo.</p>
        <p className="muted">La app vuelve sola apenas esté lista: no hace falta que cierres ni reinstales nada.</p>
      </div>
      {!listo && <div className="geo-gate-act"><Button variant="ghost" className="block" icon="rotr" onClick={ahora} disabled={busy}>{busy ? 'Comprobando…' : 'Comprobar ahora'}</Button></div>}
      {listo && (
        <div className="upd mant-upd" role="alert">
          <span className="upd-dot" /><span className="upd-txt">¡Listo! La app ya está disponible</span>
          <button type="button" className="upd-btn" onClick={abrir}><Icon name="check" size={16} />Abrir</button>
        </div>
      )}
    </div>
  );
}

/* ---------- Navegación GPS (estilo Google Maps), en vehículo o a pie ---------- */
function NavHud({ d, onEnd, onCenter, onDest, onCard }) {
  const dest = d.dest, arrived = dest && dest.d < 12;
  const rel = dest ? (d.heading != null ? dest.b - d.heading : dest.b) : 0; // con rumbo: relativa a hacia dónde avanzás
  const walked = trailLength(d.trail || []);
  return (
    <>
      <div className={`nav-top ${arrived ? 'is-arrived' : ''}`} role="status" aria-live="polite">
        {dest ? (arrived ? <>
          <span className="nav-arrow is-ok"><Icon name="check" size={26} /></span>
          <div className="nav-top-txt"><b>Llegaste a {dest.id}</b><span>{dest.s.grano || 'Silobolsa'} · lote {dest.s.lote}</span></div>
          <button type="button" className="nav-top-btn" onClick={() => onCard(dest.id)}>Ficha</button>
        </> : <>
          <span className="nav-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" style={{ transform: `rotate(${Math.round(rel)}deg)` }}><path d="M12 3 19 20 12 16 5 20Z" fill="currentColor" /></svg></span>
          <div className="nav-top-txt"><b>{fmtDist(dest.d)}</b><span>hasta <b className="mono">{dest.id}</b> · {dirName(dest.b)}</span></div>
        </>) : (
          <div className="nav-top-txt"><b>Navegación</b><span>{d.near.length ? 'Elegí a qué silobolsa ir' : 'No hay silobolsas cargadas cerca'}</span></div>
        )}
      </div>
      <div className="nav-panel">
        {d.near.length > 0 && <>
          <span className="nav-sec">Silobolsas cercanas</span>
          <div className="nav-near">
            {d.near.map(n => (
              <button type="button" key={n.id} className={`nav-near-row ${dest?.id === n.id ? 'is-dest' : ''}`} onClick={() => onDest(n.id)}>
                <b className="mono">{n.id}</b><span>{n.s.grano || '—'} · lote {n.s.lote}</span><em>{fmtDist(n.d)}</em>
              </button>
            ))}
          </div>
        </>}
        <div className="navi-foot">
          <span className="nav-walk"><Icon name="navi" size={14} />Recorrido {fmtDist(walked)}</span>
          {!d.follow && <Button size="sm" icon="gps" onClick={onCenter}>Centrar</Button>}
          <Button size="sm" variant="primary" onClick={onEnd}>Terminar</Button>
        </div>
      </div>
    </>
  );
}

/* ---------- Supervisor: elegir la sección de trabajo ---------- */
function EstanciaGate({ state, me, onPick, onLogout }) {
  const list = estancias(state);
  const nBy = {}; state.silos.forEach(s => { const l = siloLot(s, state.lots); if (l?.kml) nBy[l.kml] = (nBy[l.kml] || 0) + 1; });
  return (
    <div className="geo-gate est-gate">
      <div className="est-gate-head"><Logo size={40} /><span className="geo-gate-step">Hola, {me.nombre || me.user} · Paso 1 de 2</span><h1>¿En qué sección trabajás hoy?</h1><p className="muted">Vas a ver y registrar solo los lotes de la sección elegida. Podés cambiarla desde Perfil.</p></div>
      <div className="est-gate-list" role="list">
        {list.map(e => (
          <button type="button" role="listitem" key={e.id} className="est-opt" onClick={() => onPick(e.id)}>
            <span className="est-opt-sig mono">{e.sigla}</span>
            <span className="est-opt-txt"><b>{e.nombre}</b><span className="muted small">{e.n} lotes · {nBy[e.id] || 0} silobolsas</span></span>
            <Icon name="chev" size={18} className="est-opt-go" />
          </button>
        ))}
      </div>
      <div className="geo-gate-act"><Button variant="ghost" className="block" icon="logout" onClick={onLogout}>Salir</Button></div>
    </div>
  );
}

/* ---------- Login ---------- */
function Login({ store, onLogged, mode }) {
  const [u, setU] = useState(''), [p, setP] = useState(''), [show, setShow] = useState(false);
  const [err, setErr] = useState(null), [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState(() => pref.get('keep', '1') === '1');
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { pref.set('keep', keep ? '1' : '0'); onLogged(await store.login(u, p, keep)); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <div className="login">
      <div className="login-art" aria-hidden="true"><svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice">
        {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M-20 ${60 + i * 38} Q 200 ${20 + i * 38} 420 ${80 + i * 38}`} />)}
      </svg></div>
      <form className="login-card" onSubmit={submit}>
        <a className="login-brand" href={ROUTED ? '/' : undefined}><Logo size={48} /><div><h1>Acopia</h1><p className="muted">Control preciso de tu Producción</p></div></a>
        <Field label="Usuario"><TextInput value={u} onChange={setU} autoCapitalize="none" autoComplete="username" placeholder="usuario" /></Field>
        <Field label="Contraseña">
          <div className="input-ic right">
            <TextInput type={show ? 'text' : 'password'} value={p} onChange={setP} autoComplete="current-password" placeholder="••••••••" />
            <button type="button" className="input-btn" onClick={() => setShow(s => !s)} aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}><Icon name={show ? 'eyeoff' : 'eye'} size={18} /></button>
          </div>
        </Field>
        <button type="button" role="checkbox" aria-checked={keep} className={`check ${keep ? 'is-on' : ''}`} onClick={() => setKeep(k => !k)}>
          <span className="check-box">{keep && <Icon name="check" size={14} />}</span>Mantener sesión iniciada
        </button>
        {err && <div className="form-err"><Icon name="alert" size={16} />{err}</div>}
        <Button variant="primary" className="block" disabled={busy || !u || !p} onClick={submit} type="submit">{busy ? 'Ingresando…' : 'Ingresar'}</Button>
        <p className="muted small center">{mode === 'local' ? 'Modo local' : 'Conectado al servidor'}</p>
      </form>
    </div>
  );
}

/* ---------- Aplicación ---------- */
function Shell({ store, me, state, setState, onMe, onLogout, theme, setTheme, gpsOn = true, supEst = null, onChangeEst, onSetEst }) {
  const toast = useToast();
  const isAdmin = me.rol === 'admin';
  const [tab, setTabRaw] = useState(() => (ROUTED ? tabFromPath() : 'mapa'));
  // cada menú tiene su dirección: /dashboard/inicio, /dashboard/silos…
  const setTab = useCallback(k => { setTabRaw(k); go(`/dashboard/${TAB_PATH[k] || 'inicio'}`); }, []);
  useEffect(() => { const f = () => setTabRaw(tabFromPath()); window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, []);
  const [selLot, setSelLot] = useState(null), [selSilo, setSelSilo] = useState(null);
  const [pick, setPick] = useState(null), [moving, setMoving] = useState(null);
  const [draft, setDraft] = useState(null), [lotEdit, setLotEdit] = useState(null);
  const [shape, setShape] = useState(null); // { lot, geom, hist, sel, locked }
  const [cap, setCap] = useState(null); // medición GPS en curso { form, a }
  // mapas propios
  const [mapFilter, setMapFilter] = useState('all'); // Inicio abre siempre con el mapa general
  const [mapOpacity, setMapOpacityRaw] = useState(+pref.get('mapOpacity', '1'));
  const setMapOpacity = v => { setMapOpacityRaw(v); pref.set('mapOpacity', String(v)); };
  const [mapUrls, setMapUrls] = useState({});
  // sección (KML) a mostrar, compartida por Mapa, Lotes y Silos
  // Al abrir se muestra la sección donde estás (o la última detectada), no el mapa general: dibuja muchos menos lotes
  const [estId, setEstIdRaw] = useState(() => pref.get('secAuto', '') || 'all');
  const eligioSec = useRef(false);
  const setEstId = v => { eligioSec.current = true; setEstIdRaw(v); setSelLot(null); setSelSilo(null); };
  const [mapJob, setMapJob] = useState(null), [mapEditMeta, setMapEditMeta] = useState(null), [mapEdit, setMapEdit] = useState(null);
  const { fix, err: gpsErr } = useGps(gpsOn);
  // Navegación GPS (estilo Google Maps): destino, recorrido, rumbo y seguimiento de la cámara
  const [nav, setNav] = useState(null); // { dest: id|null, trail: [[lat,lng]], heading, follow, t0 }
  useEffect(() => {
    if (!nav || !fix || fix.acc > 30) return;
    const p = [fix.lat, fix.lng];
    setNav(n => {
      if (!n) return n;
      const last = n.trail[n.trail.length - 1];
      const moved = last ? meters(last, p) : Infinity;
      let heading = n.heading;
      if (fix.heading != null && (fix.speed || 0) > 0.6) heading = fix.heading;
      else if (last && moved >= 3) heading = bearing(last, p);
      return moved >= 3 ? { ...n, heading, trail: [...n.trail, p].slice(-2000) } : heading !== n.heading ? { ...n, heading } : n;
    });
  }, [fix?.ts]); // eslint-disable-line
  const startNav = dest => { setCap(null); setPick(null); setMoving(null); setNav({ dest: dest || null, trail: fix ? [[fix.lat, fix.lng]] : [], heading: null, follow: true, t0: Date.now() }); setSelSilo(null); setTab('mapa'); };
  const geo = useMemo(() => buildGeo(state.georef), [state.georef]);
  const estList = useMemo(() => estancias(state), [state.georef, state.lots]); // eslint-disable-line
  useEffect(() => {
    if (eligioSec.current || !fix || !geo || estList.length < 2) return;
    const p = geo.toMap(fix.lat, fix.lng), mpu = geo.metersPerUnit || 1;
    let best = null;
    for (const l of state.lots) { if (!l.kml || !l.poly?.length) continue; const d = pointInPoly(p, l.poly) ? 0 : snapToBorder(p, l.poly).dist * mpu; if (!best || d < best.d) best = { d, kml: l.kml }; if (d === 0) break; }
    eligioSec.current = true; // se decide una sola vez por apertura
    if (best && best.d < 5000 && best.kml !== estId) { setEstIdRaw(best.kml); pref.set('secAuto', best.kml); }
  }, [!!fix, geo, estList.length]); // eslint-disable-line
  const effEst = supEst && estList.some(e => e.id === supEst) ? supEst : estList.some(e => e.id === estId) ? estId : 'all';
  const estFilterOpts = !supEst && estList.length > 1; // el supervisor trabaja en una sola sección
  const inEst = useMemo(() => estanciaFilter(state, effEst), [state.georef, effEst]); // eslint-disable-line
  const lots = state.lots;
  const shownState = useMemo(() => (effEst === 'all' ? state : { ...state, lots: state.lots.filter(inEst), silos: state.silos.filter(s => inEst(siloLot(s, state.lots))) }), [state, effEst, inEst]);
  // stock activo: una bolsa con despacho marcado (en extracción o finalizada) pasa al historial y sale del mapa y de los totales
  const live = ss => (ss.silos.some(x => x.fin || x.inicio) ? { ...ss, silos: ss.silos.filter(x => !x.fin && !x.inicio) } : ss);
  const liveShown = useMemo(() => live(shownState), [shownState]); // eslint-disable-line
  const liveAll = useMemo(() => live(state), [state]); // eslint-disable-line
  // filtro de variedad del tablero de Inicio (mapa, indicadores y últimos registros)
  const [varSel, setVarSel] = useState('all');
  const varOpts = useMemo(() => {
    const n = {}; liveShown.silos.forEach(x => { if (x.grano) n[x.grano] = (n[x.grano] || 0) + 1; });
    return [{ value: 'all', label: 'Todas las variedades' }, ...Object.keys(n).sort((a, b) => a.localeCompare(b, 'es')).map(v => ({ value: v, label: v, meta: `${n[v]} ${n[v] === 1 ? 'bolsa' : 'bolsas'}` }))];
  }, [liveShown]);
  const effVar = varOpts.some(o => o.value === varSel) ? varSel : 'all';
  const dashState = useMemo(() => (effVar === 'all' ? liveShown : { ...liveShown, silos: liveShown.silos.filter(x => x.grano === effVar) }), [liveShown, effVar]);
  const estOpts = [{ value: 'all', label: 'Todas las secciones' }, ...estList.map(e => ({ value: e.id, label: e.nombre }))];
  const maps = state.maps || [];
  useEffect(() => {
    let on = true;
    Promise.all(maps.map(async m => [m.id, await resolvePhoto(m.src)])).then(r => on && setMapUrls(Object.fromEntries(r)));
    return () => { on = false; };
  }, [maps.map(m => m.id + m.src).join()]); // eslint-disable-line
  const filterOk = mapFilter === 'all' || mapFilter === 'none' || maps.some(m => m.id === mapFilter);
  const effFilter = filterOk ? mapFilter : 'all';
  const overlays = useMemo(() => (effFilter === 'none' ? [] : [...maps]
    .filter(m => effFilter === 'all' || m.id === effFilter)
    .sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || ''))) // el más nuevo arriba
    .map(m => ({ id: m.id, url: mapUrls[m.id], corners: m.corners }))), [maps, effFilter, mapUrls]);
  const defaultCenter = useMemo(() => {
    if (geo) { const ll = state.outline.map(p => geo.toLatLng(p)); return [ll.reduce((a, p) => a + p[0], 0) / ll.length, ll.reduce((a, p) => a + p[1], 0) / ll.length]; }
    return fix ? [fix.lat, fix.lng] : null;
  }, [geo, fix, state.outline]);
  /* ---------- Subida de mapas (continúa aunque cambies de pestaña) ---------- */
  const jobAlive = useRef(0);
  async function startMapJob(file) {
    const jid = ++jobAlive.current;
    const mine = fn => setMapJob(j => (j && j.jid === jid ? fn(j) : j));
    setMapJob({ jid, file, stage: 'convert', pct: 2, step: 'Preparando…', nombre: file.name.replace(/\.[^.]+$/, '').slice(0, 80), fecha: '', res: null });
    try {
      const res = await readMapFile(file, (step, pct) => mine(j => ({ ...j, step, pct })));
      const iso = res.fecha || new Date(file.lastModified || Date.now()).toISOString().slice(0, 10);
      mine(j => ({ ...j, stage: 'ready', pct: 100, res, fecha: j.fecha || fmtFecha(iso) }));
    } catch (e) { mine(j => ({ ...j, stage: 'error', error: e.message || 'No se pudo leer el archivo' })); }
  }
  function cancelMapJob() { jobAlive.current++; setMapJob(null); }
  async function sendMapJob() {
    const j = mapJob; if (!j || j.stage !== 'ready') return;
    const fecha = parseFecha(j.fecha);
    if (!j.nombre.trim()) return toast('Poné un nombre al mapa', 'error');
    if (j.fecha && !fecha) return toast('Fecha inválida (dd/mm/aaaa)', 'error');
    const res = j.res; let corners = res.corners;
    if (!corners) {
      if (!defaultCenter) return toast('Para ubicar una imagen sin coordenadas, cargá los puntos de control o activá el GPS', 'error');
      corners = defaultCorners(defaultCenter, res.w, res.h);
    }
    const jid = j.jid; setMapJob({ ...j, stage: 'upload', pct: 0 });
    try {
      const tipo = /\.pdf$/i.test(j.file.name) ? 'PDF' : /\.tiff?$/i.test(j.file.name) ? 'GeoTIFF' : 'Imagen';
      const out = await store.uploadMap({ nombre: j.nombre.trim(), fecha, corners, w: res.w, h: res.h, crs: res.crs, original: res.original, tipo }, res.dataUrl, me,
        p => setMapJob(x => (x && x.jid === jid ? { ...x, pct: p } : x)));
      if (jobAlive.current !== jid) { setState(out.state); return; }
      setState(out.state); setMapJob(null); setMapFilter('all');
      toast(`Mapa «${j.nombre.trim()}» subido`, 'ok');
      if (!res.corners) { const m = out.state.maps.find(x => x.id === out.id); setTab('mapa'); setMapEdit({ id: out.id, corners: m.corners.map(c => [...c]), orig: m.corners }); }
    } catch (e) { setMapJob(x => (x && x.jid === jid ? { ...x, stage: 'error', error: e.message } : x)); toast(e.message, 'error'); }
  }
  function startMapEdit(id) {
    const m = maps.find(x => x.id === id); if (!m) return;
    setShape(null); setPick(null); setMoving(null); setSelSilo(null);
    setTab('mapa'); setMapEdit({ id, corners: m.corners.map(c => [...c]), orig: m.corners });
  }
  async function saveMapEdit() {
    const m = maps.find(x => x.id === mapEdit.id);
    try { setState(await store.saveMap({ ...m, corners: mapEdit.corners }, me)); toast(`«${m.nombre}» ubicado`, 'ok'); setMapEdit(null); }
    catch (e) { toast(e.message, 'error'); }
  }

  const [card, setCard] = useState(null); // ficha de información de un silo
  const [desp, setDesp] = useState(null); // despacho: inicio de extracción y finalización
  const showCard = useCallback(id => setCard(id), []);
  const openSilo = useCallback(id => {
    const s = state.silos.find(x => x.id === id); if (!s) return;
    setDraft({ ...s, prevId: s.id }); setSelSilo(id);
  }, [state.silos]);

  // Marcado en el mapa: punto libre donde se tocó (el lote es el que lo contiene, o el más cercano)
  // La silobolsa va SIEMPRE sobre el contorno del lote: cualquier punto (clic, GPS o arrastre) se lleva a la línea del borde más cercana
  const r2 = v => Math.round(v * 100) / 100;
  const toBorder = (p, lot) => { const sn = snapToBorder(p, lot.poly); return { map: sn.point.map(r2), t: Math.round(sn.t * 100) / 100, ang: Math.round(sn.angle * 1e4) / 1e4 }; };
  const llOf = p => (geo && p ? geo.toLatLng(p).map(v => +v.toFixed(7)) : null);
  function draftFromPoint(pt, extra) {
    const loc = locateLot(pt, lots.filter(isSiloLot));
    const raw = pt.map(r2), b = toBorder(raw, loc.lot);
    return { ...extra, lote: loc.lot.num, lot: loc.lot.id, rawMap: raw, map: b.map, map2: null, t: b.t, ang: b.ang, latlng: llOf(b.map), latlng2: null, largo: null, gps2: null, fuera: !loc.inside };
  }
  // Lotes donde se pueden registrar silobolsas: toda la estancia (la sección y el lote se detectan por la ubicación)
  const capLots = useMemo(() => lots.filter(isSiloLot), [lots]);
  const secDe = useMemo(() => { const m = Object.fromEntries(estList.map(e => [e.id, e.nombre])); return l => (l?.kml && m[l.kml]) || ''; }, [estList]);
  const gpsOk = geo && 'geolocation' in navigator && gpsErr !== 'Permiso de ubicación denegado' && gpsOn;
  // datos de navegación para el mapa (y separación con las bolsas vecinas al marcar)
  const here = fix ? [fix.lat, fix.lng] : null;
  // red de caminos (espacios entre lotes): se arma una vez por mapa, solo al navegar
  const red = useMemo(() => (nav && geo ? redCaminos(state.lots, geo.metersPerUnit || 1) : null), [!!nav, state.lots, geo]); // eslint-disable-line
  const navData = useMemo(() => {
    if (!here || !geo) return null;
    const silosV = liveShown.silos;
    if (nav) {
      // distancias y recorridos por los caminos, nunca cruzando lotes; sin red, en línea recta
      const mpu = geo.metersPerUnit || 1, P = geo.toMap(here[0], here[1]);
      const porCamino = list => {
        const rs = red ? rutas(red, P, list.map(x => geo.toMap(x.at[0], x.at[1]))) : [];
        // a menos de 30 m ya se ve la bolsa: directo
        return list.map((x, i) => (rs[i] && meters(here, x.at) > 30 ? { ...x, d: rs[i].m * mpu, path: [here, ...rs[i].path.slice(1).map(q => geo.toLatLng(q))] } : x));
      };
      const near = porCamino(nearestSilos(here, silosV, geo, 8)).sort((x, y) => x.d - y.d).slice(0, 3);
      let dest = null;
      const ds = nav.dest && state.silos.find(x => x.id === nav.dest), ll = ds && siloLL(ds, geo);
      if (ll) {
        const at = nearestOnSeg(here, ll.a, ll.b), [r] = porCamino([{ at }]);
        // rumbo: hacia el primer punto del recorrido a más de 15 m (la próxima esquina o cruce)
        const sig = (r.path || [here, at]).find(q => meters(here, q) > 15) || at;
        dest = { id: ds.id, at, d: r.d ?? meters(here, at), b: bearing(here, sig), s: ds, path: r.path || null };
      }
      return { on: true, me: here, heading: nav.heading, trail: nav.trail, follow: nav.follow, near, dest };
    }
    if (cap?.lot) return { on: false, me: here, near: nearestSilos(here, silosV, geo, 2) };
    return null;
  }, [here?.[0], here?.[1], nav, cap?.lot, shownState, geo, red]); // eslint-disable-line

  // «+»: primero se elige el lote (el GPS puede caer entre dos), después se mide la bolsa
  function onAdd(form = null) {
    setSelSilo(null); setDraft(null); setShape(null); setMapEdit(null); setMoving(null); setPick(null); setNav(null);
    setTab('mapa');
    if (!geo) { toast(isAdmin ? 'Primero cargá el KML de los lotes en Mapas' : 'Todavía no hay lotes cargados: avisale al administrador', 'error', 5000); if (isAdmin) setTab('mapas'); return; }
    const keep = form?.lot && capLots.some(l => l.id === form.lot) ? form.lot : null;
    setCap({ form, a: null, lot: keep });
  }
  // distancia (m) de un punto del plano al contorno del lote; dentro = 0
  const offLot = (p, lot) => (pointInPoly(p, lot.poly) ? 0 : snapToBorder(p, lot.poly).dist * (geo?.metersPerUnit || 1));
  // Fin de la medición: A (cabecera) y B (cola, opcional), en el lote que eligió el supervisor
  function finishCap(a, b, lotId) {
    const r = p => p.map(v => Math.round(v * 100) / 100);
    const mA = r(geo.toMap(a.lat, a.lng)), mB = b ? r(geo.toMap(b.lat, b.lng)) : null;
    const mid = mB ? [(mA[0] + mB[0]) / 2, (mA[1] + mB[1]) / 2] : mA;
    const lot = lots.find(l => l.id === lotId);
    if (!lot) { setCap(null); return toast('Elegí el lote de la bolsa', 'error'); }
    const off = offLot(mid, lot);
    const form = cap?.form || {};
    setCap(null);
    // cabecera y cola se llevan al contorno del lote (el GPS crudo queda guardado en gps / gps2)
    const bA = toBorder(mA, lot), bB = mB ? toBorder(mB, lot) : null;
    const pA = bA.map, pB = bB ? bB.map : null;
    setDraft({
      ...form, origen: 'gps', lote: lot.num, lot: lot.id, rawMap: mA, map: pA, map2: pB, t: pB ? null : bA.t, ang: pB ? Math.atan2(pB[1] - pA[1], pB[0] - pA[0]) : bA.ang,
      latlng: llOf(pA), latlng2: pB ? llOf(pB) : null, largo: b ? Math.round(metersBetween([a.lat, a.lng], [b.lat, b.lng]) * 10) / 10 : null,
      gps: a, gps2: b, fuera: off > 40, fueraM: Math.round(off),
    });
  }
  function onPick(pt) {
    const base = pick?.form || {}, lotId = pick?.lot;
    setPick(null);
    const lot = lotId && lots.find(l => l.id === lotId);
    if (lot) {
      const raw = pt.map(r2), off = offLot(raw, lot), bd = toBorder(raw, lot);
      setDraft({ ...base, origen: 'mapa', gps: null, lote: lot.num, lot: lot.id, rawMap: raw, map: bd.map, map2: null, t: bd.t, ang: bd.ang, latlng: llOf(bd.map), latlng2: null, largo: null, gps2: null, fuera: off > 40, fueraM: Math.round(off) });
      return;
    }
    setDraft(draftFromPoint(pt, { ...base, origen: 'mapa', gps: null }));
  }
  const isFree = s => !!s.map2 || !Number.isFinite(s.t);
  function startMove(id) {
    const s = state.silos.find(x => x.id === id); if (!s) return;
    setDraft(null); setCap(null); setTab('mapa'); setSelSilo(id);
    const free = true; // en el satélite la bolsa se traslada completa
    const c0 = s.map2 ? [(s.map[0] + s.map2[0]) / 2, (s.map[1] + s.map2[1]) / 2] : s.map;
    setMoving({ id, lot: siloLot(s, lots)?.id, lote: s.lote, map: s.map, map2: s.map2 || null, t: s.t, ang: s.ang, free, orig: { map: s.map, map2: s.map2 || null, c0 } });
  }
  function onMoveDraft(sn) {
    setMoving(m => {
      if (!m.free) return { ...m, map: sn.point, t: sn.t, ang: sn.angle };
      const d = [sn.point[0] - m.orig.c0[0], sn.point[1] - m.orig.c0[1]], add = p => (p ? [p[0] + d[0], p[1] + d[1]] : null);
      // al soltarla, la bolsa vuelve a la línea del contorno de su lote
      const L0 = lots.find(l => l.id === m.lot);
      if (!L0) return { ...m, map: add(m.orig.map), map2: add(m.orig.map2) };
      const a = toBorder(add(m.orig.map), L0), b = m.orig.map2 ? toBorder(add(m.orig.map2), L0) : null;
      return { ...m, map: a.map, map2: b ? b.map : null, t: a.t, ang: a.ang };
    });
  }
  async function saveMove() {
    const s = state.silos.find(x => x.id === moving.id);
    const r = p => (p ? p.map(v => Math.round(v * 100) / 100) : null);
    const ll = p => (geo && p ? geo.toLatLng(p).map(v => +v.toFixed(7)) : null);
    let upd;
    if (moving.free) {
      const mid = moving.map2 ? [(moving.map[0] + moving.map2[0]) / 2, (moving.map[1] + moving.map2[1]) / 2] : moving.map;
      upd = { ...s, lote: s.lote, map: r(moving.map), map2: r(moving.map2), t: moving.map2 ? null : moving.t, ang: moving.map2 ? s.ang : moving.ang, latlng: ll(moving.map) || s.latlng, latlng2: moving.map2 ? ll(moving.map2) : null };
    } else {
      upd = { ...s, map: r(moving.map), t: Math.round(moving.t * 100) / 100, ang: Math.round(moving.ang * 1e4) / 1e4, latlng: ll(moving.map) || s.latlng };
    }
    try {
      const st = await store.saveSilo(upd, me, s.id);
      setState(st); toast(`Ubicación de ${s.id} corregida`, 'ok'); setMoving(null);
    } catch (e) { toast(e.message, 'error'); }
  }
  /* ---------- Ajuste manual de forma ---------- */
  function startShape(num) {
    if (!geo) { toast('Primero cargá al menos 4 puntos de control en Ajustes', 'error'); setTab('ajustes'); return; }
    setLotEdit(null); setDraft(null); setSelSilo(null); setMoving(null); setPick(null);
    setTab('mapa'); setSelLot(num);
    const L0 = lots.find(l => l.id === num);
    setShape({ lot: num, num: L0?.num, geom: cloneGeom(state), hist: [], sel: null, locked: controlPoints(state.georef).filter(p => p.lote === L0?.num).map(p => p.map) });
  }
  const pushGeom = (g, extra = {}) => setShape(sh => ({ ...sh, geom: g, hist: [...sh.hist.slice(-40), sh.geom], ...extra }));
  function onVertexMove(from, to) {
    if (isLocked(from, shape.locked)) return;
    pushGeom(moveVertex(shape.geom, shape.lot, from, to), { sel: to });
  }
  function onInsertVertex(num, i) { const r = insertVertex(shape.geom, num, i); pushGeom(r.geom, { sel: r.point }); }
  function onRemoveVertex() {
    const r = removeVertex(shape.geom, shape.lot, shape.sel);
    if (r.error) return toast(r.error, 'error');
    pushGeom(r.geom, { sel: null });
  }
  function onRestoreShape() {
    const lot = lots.find(l => l.id === shape.lot);
    if (!lot.poly0) return toast('Este lote conserva su forma original', 'info');
    pushGeom(restoreLot(shape.geom, lot), { sel: null });
  }
  async function saveShape() {
    const change = buildShapeChange(state, shape.geom, geo);
    if (!change.lots.length && !change.outline) { setShape(null); return; }
    try {
      setState(await store.saveShapes(change, me));
      toast(`Forma guardada (${change.lots.length} lote${change.lots.length === 1 ? '' : 's'}${change.silos.length ? `, ${change.silos.length} silos reubicados en el borde` : ''})`, 'ok');
      setShape(null);
    } catch (e) { toast(e.message, 'error'); }
  }

  function download(text, name, type) { guardarArchivo(new Blob([text], { type }), name).catch(e => toast(e.message, 'error')); }
  const today = () => new Date().toISOString().slice(0, 10);
  function exportCsv() {
    const head = ['ID', 'Lote', 'Kg', 'Humedad_%', 'Prioridad_salida', 'Estado', 'Inicio_extraccion', 'Finalizacion', 'Obs_despacho', 'Grano', 'Observacion', 'Latitud', 'Longitud', 'Latitud_fin', 'Longitud_fin', 'Largo_m', 'Precision_m', 'Origen', 'Registrado_por', 'Fecha'];
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = state.silos.map(s => [s.id, s.lote, s.kg, s.hum, prioLabel(s.prio), ESTADOS[estadoOf(s)], s.inicio, s.fin, s.despachoObs || '', s.grano, s.obs, s.latlng?.[0], s.latlng?.[1], s.latlng2?.[0], s.latlng2?.[1], s.largo, s.gps?.acc, s.origen, s.creadoPor, s.creadoEn].map(q).join(';'));
    download('\ufeff' + [head.join(';'), ...rows].join('\n'), `silobolsas-${today()}.csv`, 'text/csv');
  }
  function exportKmlFile() {
    if (!geo && !state.silos.some(s => s.latlng)) return toast('Los lotes no tienen coordenadas: cargá un KML o los puntos de control', 'error');
    download(exportKml(state, geo), `acopia-${today()}.kml`, 'application/vnd.google-earth.kml+xml');
  }

  // El supervisor solo ve Mapa, Silos, + y Lotes (y su cuenta para cambiar de sección o salir)
  // Administrador: Usuarios, Ajustes y Perfil en el menú lateral; en el celular se llega desde el avatar (Perfil)
  // barra inferior del celular: el indicador se desliza hasta la sección activa
  const navRef = useRef(null), [navInd, setNavInd] = useState({ opacity: 0 });
  useLayoutEffect(() => {
    const place = () => {
      const n = navRef.current, b = n && n.querySelector('.nav-item.is-on');
      if (!n || !b || b.offsetParent === null) return setNavInd({ opacity: 0 });
      // celular: rayita que se desliza en horizontal; computadora: fondo que se desliza en vertical hasta la sección activa
      const nr = n.getBoundingClientRect(), br = b.getBoundingClientRect();
      setNavInd({ '--ix': `${br.left - nr.left + br.width / 2}px`, '--iy': `${br.top - nr.top + n.scrollTop}px`, '--ih': `${br.height}px`, opacity: 1 });
    };
    // se vuelve a medir cuando cambia el tamaño del menú o terminan de cargar las letras (si no, el fondo queda corrido)
    place(); window.addEventListener('resize', place);
    const ro = typeof ResizeObserver !== 'undefined' && navRef.current ? new ResizeObserver(place) : null; ro?.observe(navRef.current);
    document.fonts?.ready?.then(place); const t = setTimeout(place, 400);
    // al cambiar entre tema claro y oscuro también se vuelve a ubicar
    const mo = new MutationObserver(() => requestAnimationFrame(place)); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { window.removeEventListener('resize', place); ro?.disconnect(); mo.disconnect(); clearTimeout(t); };
  }, [tab]);
  const tabs = isAdmin ? [
    { k: 'mapa', label: 'Inicio', icon: 'home' }, { k: 'silos', label: 'Silos', icon: 'silo' },
    { k: 'estadisticas', label: 'Estadísticas', icon: 'chart' }, { k: 'imprimir', label: 'Informe', icon: 'printer', desk: true }, { k: 'lotes', label: 'Lotes', icon: 'lots' }, { k: 'mapas', label: 'Mapas', icon: 'map', desk: true },
    { k: 'usuarios', label: 'Usuarios', icon: 'users', desk: true }, { k: 'ajustes', label: 'Ajustes', icon: 'gear', desk: true }, { k: 'perfil', label: 'Perfil', icon: 'user', desk: true },
  ] : [
    { k: 'mapa', label: 'Inicio', icon: 'home' }, { k: 'silos', label: 'Silos', icon: 'silo' },
    { k: 'estadisticas', label: 'Estadísticas', icon: 'chart' }, { k: 'imprimir', label: 'Informe', icon: 'printer', desk: true }, { k: 'lotes', label: 'Lotes', icon: 'lots' }, { k: 'perfil', label: 'Perfil', icon: 'user', desk: true },
  ];
  // menús que el rol no puede ver vuelven a Inicio
  useEffect(() => { if (!isAdmin && ['usuarios', 'ajustes', 'mapas'].includes(tab)) setTab('mapa'); }, [tab, isAdmin]); // eslint-disable-line
  // pestaña del navegador: solo «Acopia · menú activo»
  const tabLabel = tab === 'imprimir' ? 'Informe' : (tabs.find(t => t.k === tab) || {}).label;
  useEffect(() => { document.title = tabLabel ? `Acopia · ${tabLabel}` : 'Acopia'; }, [tabLabel]);
  function goTab(k) { setTab(k); setPick(null); if (k !== 'mapa') { setShape(null); setMapEdit(null); setCap(null); } }
  const lot = lots.find(l => l.id === selLot);
  const gpsLabel = gpsErr ? gpsErr : fix ? `GPS ±${fmtNum(fix.acc)} m` : 'Buscando GPS…';
  // clima: en la posición del GPS o, sin GPS, en el centro del campo
  const campo = useMemo(() => { const l = geo && lots.find(x => x.poly?.length > 2); if (!l) return null; const c = l.poly.reduce((a, p) => [a[0] + p[0] / l.poly.length, a[1] + p[1] / l.poly.length], [0, 0]); return geo.toLatLng(c); }, [geo, lots]);
  const climaAt = fix ? [fix.lat, fix.lng] : campo;
  // en la computadora los controles flotan sobre el título: el título reserva exactamente ese ancho (crece con el clima)
  const topRef = useRef(null);
  useLayoutEffect(() => {
    const el = topRef.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const set = () => { const w = el.querySelector('.top-act')?.getBoundingClientRect().width || 0; if (w) document.documentElement.style.setProperty('--hdr-r', `${Math.ceil(w) + 48}px`); };
    const ro = new ResizeObserver(set); ro.observe(el); const a = el.querySelector('.top-act'); if (a) ro.observe(a); set();
    return () => ro.disconnect();
  }, []);

  return (
    <div className="app">
      <header className="topbar" ref={topRef}>
        <div className="brand"><Logo size={32} /><div className="brand-txt"><b>Acopia</b><span>{effEst !== 'all' ? estList.find(e => e.id === effEst)?.nombre : state.estancia.nombre}</span></div></div>
        <div className="top-act">
          {climaAt && <Clima lat={climaAt[0]} lng={climaAt[1]} />}
          <button type="button" className={`gps-chip ${fix && !gpsErr ? (fix.acc <= 5 ? 'is-good' : fix.acc <= 15 ? 'is-mid' : 'is-bad') : 'is-off'}`} title={`${gpsLabel} · tocá para reiniciar el GPS`} aria-label={`${gpsLabel}. Reiniciar el GPS`} onClick={() => { reiniciarGps(); toast('Reiniciando el GPS: buscando tu ubicación de nuevo…', 'info', 3000); }}><Icon name="gps" size={15} /><span>{gpsLabel}</span><Icon name="rotr" size={13} className="gps-re" /></button>
          <button type="button" className="round-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Cambiar tema"><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} /></button>
          {<button type="button" className={`round-btn avatar-btn ${['perfil', 'usuarios', 'ajustes', 'mapas'].includes(tab) ? 'is-on' : ''}`} onClick={() => goTab('perfil')} aria-label="Perfil" title={`${me.nombre} · Perfil`}>{(me.nombre || me.user).slice(0, 1).toUpperCase()}</button>}
        </div>
      </header>

      <nav className="nav" aria-label="Secciones" ref={navRef}>
        <span className="nav-ind" aria-hidden="true" style={navInd} />
        <div className="nav-brand"><Logo size={30} /><div><b>Acopia</b><span>{effEst !== 'all' ? estList.find(e => e.id === effEst)?.nombre : state.estancia.nombre}</span></div></div>
        {tabs.map((t, i) => (
          <React.Fragment key={t.k}>
            {i === 2 && <button type="button" className="nav-add" onClick={() => onAdd()} aria-label="Nueva silobolsa"><i><Icon name="plus" size={30} strokeWidth="3" /></i><span>Nueva silobolsa</span></button>}
            <button type="button" className={`nav-item ${tab === t.k ? 'is-on' : ''} ${t.desk ? 'nav-desk' : ''}`} onClick={() => goTab(t.k)} aria-current={tab === t.k ? 'page' : undefined}>
              <i className="nav-ic"><Icon name={t.icon} size={20} /></i><span>{t.label}</span>
              {t.k === 'mapas' && mapJob && (mapJob.stage === 'convert' || mapJob.stage === 'upload') && <i className="nav-pct">{Math.round(mapJob.pct)}%</i>}
            </button>
          </React.Fragment>
        ))}
        <div className="nav-foot"><button type="button" className="nav-item" onClick={onLogout}><i className="nav-ic"><Icon name="logout" size={19} /></i><span>Salir</span></button><span className="nav-ver" title="Versión de Acopia">Acopia {VERSION_TXT}</span></div>
      </nav>

      <main className="main">
        {tab === 'mapa' && (
          <div className="dash">
            {(() => { const g = greeting(splitName(me).nombre || me.user); return <p className="greet">{g.g}{g.first ? <>, <b>{g.first}</b></> : ''}</p>; })()}
            <Kpis state={dashState} />
            <div className="dash-body">
              <div className="card map-card">
                {!shape && !mapEdit && !cap && <div className="map-top">
                  <div className="map-filters" role="group" aria-label="Filtros del mapa">
                    {estFilterOpts && <Field label="Sección" className={`map-sel is-sec ${effEst !== 'all' ? 'is-set' : ''}`}><Select value={effEst} onChange={setEstId} options={estOpts} /></Field>}
                    {varOpts.length > 1 && <Field label="Variedad" className={`map-sel is-var ${effVar !== 'all' ? 'is-set' : ''}`}><Select value={effVar} onChange={setVarSel} options={varOpts} /></Field>}
                  </div>
                  {maps.length > 0 && (
                    <div className="map-layers">
                      <Field label="Mapa a mostrar" className="map-filter"><Select value={effFilter} onChange={setMapFilter} options={[
                        { value: 'all', label: `Todos los mapas (${maps.length})` },
                        ...[...maps].sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''))).map(m => ({ value: m.id, label: m.nombre, meta: m.fecha ? fmtFecha(m.fecha) : '' })),
                        { value: 'none', label: 'Solo satélite' },
                      ]} /></Field>
                      {effFilter !== 'none' && <Field label="Opacidad" className="map-op"><Segmented size="sm" value={mapOpacity} onChange={setMapOpacity} options={[{ value: 0.5, label: '50%' }, { value: 0.75, label: '75%' }, { value: 1, label: '100%' }]} /></Field>}
                    </div>
                  )}
                </div>}
                <SatMap nav={navData} onUserPan={() => setNav(n => (n && n.follow ? { ...n, follow: false } : n))} data={dashState} silos={dashState.silos} geo={geo} fitKey={effEst} selectedLot={selLot} onSelectLot={setSelLot} selectedSilo={selSilo}
                  onSelectSilo={id => { setSelSilo(id); }} pickMode={!!pick} onPick={onPick} gps={fix} onNeedGeoref={() => isAdmin && setTab('mapas')}
                  moving={moving} onMoveDraft={onMoveDraft}
                  capture={cap?.a ? { a: [cap.a.lat, cap.a.lng] } : null} editing={shape} overlays={mapEdit ? [{ id: mapEdit.id, url: mapUrls[mapEdit.id], corners: mapEdit.corners }] : overlays} overlayOpacity={mapOpacity} mapEdit={mapEdit} onMapCorners={cs => setMapEdit(me_ => ({ ...me_, corners: cs }))} onVertexMove={onVertexMove} onInsertVertex={onInsertVertex} onSelectVertex={pt => setShape(sh => ({ ...sh, sel: pt }))} />
                {shape && (
                  <div className="map-banner edit-bar">
                    <div className="edit-bar-txt"><Icon name="edit" size={18} /><span><b>Ajustando {lotName(shape.num)}</b> · arrastrá los vértices; <b>+</b> agrega uno. Cada lote se ajusta por separado: los vecinos no se mueven.{shape.locked.length ? ' Los puntos GPS quedan fijos.' : ''}</span></div>
                    <div className="edit-bar-act">
                      <Button size="sm" variant="ghost" icon="rotl" disabled={!shape.hist.length} onClick={() => setShape(sh => ({ ...sh, geom: sh.hist[sh.hist.length - 1], hist: sh.hist.slice(0, -1), sel: null }))}>Deshacer</Button>
                      <Button size="sm" variant="ghost" icon="trash" disabled={!shape.sel} onClick={onRemoveVertex}>Quitar vértice</Button>
                      <Button size="sm" variant="ghost" onClick={onRestoreShape}>Original</Button>
                      <Button size="sm" onClick={() => setShape(null)}>Cancelar</Button>
                      <Button size="sm" variant="primary" icon="check" onClick={saveShape}>Guardar</Button>
                    </div>
                  </div>
                )}
                {mapEdit && (
                  <div className="map-banner edit-bar">
                    <div className="edit-bar-txt"><Icon name="move" size={18} /><span><b>Ubicando «{maps.find(m => m.id === mapEdit.id)?.nombre}»</b> · arrastrá las esquinas NO, NE, SE, SO hasta que coincidan con el satélite, o el centro ✥ para moverlo completo.</span></div>
                    <div className="edit-bar-act">
                      <Button size="sm" variant="ghost" onClick={() => setMapEdit(m => ({ ...m, corners: m.orig.map(c => [...c]) }))}>Deshacer cambios</Button>
                      <Button size="sm" onClick={() => setMapEdit(null)}>Cancelar</Button>
                      <Button size="sm" variant="primary" icon="check" onClick={saveMapEdit}>Guardar</Button>
                    </div>
                  </div>
                )}
                {nav && navData?.on && <NavHud d={navData} onEnd={() => setNav(null)} onCenter={() => setNav(n => ({ ...n, follow: true }))} onDest={id => setNav(n => ({ ...n, dest: id }))} onCard={showCard} />}
                {!nav && !cap && !pick && !moving && !shape && !mapEdit && geo && gpsOk && (
                  <button type="button" className="nav-start" onClick={() => startNav(null)} aria-label="Navegar"><Icon name="navi" size={18} />Navegar</button>
                )}
                {pick && <div className="map-banner"><Icon name="pin" size={18} /><span>{pick.lot ? `Tocá el lugar de la bolsa en el ${lotName(lots.find(l => l.id === pick.lot)?.num)}` : 'Tocá el lugar donde está el silo'}</span><Button size="sm" onClick={() => setPick(null)}>Cancelar</Button></div>}
                {moving && <div className="map-banner"><Icon name="move" size={18} /><span>Arrastrá <b className="mono">{moving.id}</b> desde el punto central</span><Button size="sm" onClick={() => setMoving(null)}>Cancelar</Button><Button size="sm" variant="primary" onClick={saveMove}>Guardar</Button></div>}
                {selSilo && !cap && !moving && !shape && !mapEdit && (() => { const s = state.silos.find(x => x.id === selSilo); return s ? (
                  <div className="lot-bar silo-bar"><div className="lot-bar-main"><b className="mono">{s.id}</b><span className="muted">{s.kg != null && s.kg !== '' ? `${fmtNum(s.kg)} kg` : 'kg sin cargar'}{s.grano ? ` · ${s.grano}` : ''} · lote {s.lote}{s.largo ? ` · ${fmtNum(s.largo)} m` : ''}</span></div>
                    {isAdmin && <Button size="sm" variant="ghost" icon="move" onClick={() => startMove(s.id)}>Mover</Button>}{gpsOk && <Button size="sm" icon="navi" onClick={() => startNav(s.id)}>Ir</Button>}<Button size="sm" variant="primary" onClick={() => showCard(s.id)}>Ficha</Button></div>) : null; })()}
                {lot && !cap && !moving && !pick && !shape && !mapEdit && !selSilo && <div className="only-mobile"><LotPanel lot={lot} state={liveAll} geo={geo} onEdit={isAdmin ? setLotEdit : null} onShape={isAdmin && geo ? startShape : null} compact /></div>}
                {cap && <GpsCapture modo={marcadoDe(state)} near={navData && !navData.on ? navData.near : []} fix={fix} gpsErr={gpsErr} lots={capLots} secDe={secDe} geo={geo} lotId={cap.lot} noGps={!gpsOk}
                  onLot={id => { setCap(c => (c ? { ...c, lot: id, a: null } : c)); setSelLot(id); }}
                  onPickMap={id => { const form = cap.form || {}; setCap(null); setPick({ purpose: 'new', form, lot: id }); }}
                  onCancel={() => setCap(null)} onDone={finishCap} onProgress={p => setCap(c => (c ? { ...c, a: p.a } : c))} />}
              </div>
              <aside className="side-panel">
                {lot ? <LotPanel lot={lot} state={liveAll} geo={geo} onEdit={isAdmin ? setLotEdit : null} onShape={isAdmin ? startShape : null} onSelectSilo={id => setSelSilo(id)} onOpenSilo={showCard} /> : <RecentPanel state={dashState} onSelectSilo={id => { const s = state.silos.find(x => x.id === id); if (s) { setSelLot(s.lot); setSelSilo(id); } }} />}
              </aside>
            </div>
          </div>
        )}
        {tab === 'imprimir' && <PrintScreen state={state} me={me} geo={geo} store={store} onState={setState} secciones={estList} fixedSec={supEst && estList.some(e => e.id === supEst) ? supEst : null} />}
        {tab === 'silos' && <SilosScreen state={state} me={me} store={store} onState={setState} onOpenSilo={showCard} onDespacho={setDesp} onPrint={() => setTab('imprimir')} onExportCsv={isAdmin ? exportCsv : null} onExportKml={isAdmin ? exportKmlFile : null} est={effEst} estOpts={estFilterOpts ? estOpts : null} onEst={setEstId} inEst={inEst} />}
        {tab === 'estadisticas' && <StatsScreen state={state} me={me} est={effEst} estOpts={estFilterOpts ? estOpts : onSetEst ? estOpts.filter(o => o.value !== 'all') : null} onEst={estFilterOpts ? setEstId : onSetEst} inEst={inEst} onOpenSilo={showCard} />}
        {tab === 'lotes' && <LotsScreen state={liveAll} onEditLot={isAdmin ? setLotEdit : null} onShowLot={n => { setSelLot(n); setSelSilo(null); setTab('mapa'); }} onOpenSilo={showCard} est={effEst} estOpts={estFilterOpts ? estOpts : onSetEst ? estOpts.filter(o => o.value !== 'all') : null} onEst={estFilterOpts ? setEstId : onSetEst} inEst={inEst} />}
        {tab === 'mapas' && <MapsScreen state={state} me={me} job={mapJob} onPick={startMapJob} onCancel={cancelMapJob} onSend={sendMapJob}
          onJobChange={patch => setMapJob(j => (j ? { ...j, ...patch } : j))}
          onShowMap={id => { setMapFilter(id); setTab('mapa'); }} onAdjustMap={startMapEdit} onEditMap={setMapEditMeta}
          geo={geo} store={store} onState={setState} onShowLots={() => { setTab('mapa'); }} urls={mapUrls} />}
        {tab === 'perfil' && <ProfileScreen me={me} state={state} store={store} onState={setState} onMe={onMe} theme={theme} setTheme={setTheme} onLogout={onLogout} estActual={effEst !== 'all' ? estList.find(e => e.id === effEst) : null} onChangeEst={onChangeEst} onGo={goTab} />}
        {tab === 'usuarios' && isAdmin && <UsersScreen state={state} me={me} store={store} onState={setState} />}
        {tab === 'ajustes' && isAdmin && <SettingsScreen estActual={effEst !== 'all' ? estList.find(e => e.id === effEst) : null} onChangeEst={onChangeEst} state={state} me={me} store={store} geo={geo} gps={fix} captureFix={captureFix} theme={theme} setTheme={setTheme} onState={setState} onLogout={onLogout} mode={store.mode} onGoMapas={() => setTab('mapas')} />}
      </main>

      {draft && <SiloModal draft={draft} state={state} me={me} geo={geo} store={store} onClose={() => setDraft(null)}
        onSaved={(st, id) => { setState(st); setDraft(null); setSelSilo(id); if (id) { const s = normalizeState(st).silos.find(x => x.id === id); if (s) setSelLot(s.lot); } }}
        onRelocate={form => { setDraft(null); setTab('mapa'); setPick({ purpose: 'relocate', form: { kg: form.kg, hum: form.hum, prio: form.prio, grano: form.grano, obs: form.obs, fotoData: form.fotoData } }); }}
        onRemeasure={form => onAdd({ kg: form.kg, hum: form.hum, prio: form.prio, grano: form.grano, obs: form.obs, fotoData: form.fotoData })}
        onStartMove={startMove} />}
      {desp && state.silos.find(x => x.id === desp) && <DespachoModal silo={state.silos.find(x => x.id === desp)} me={me} store={store} onState={setState} onClose={() => setDesp(null)} />}
      {card && state.silos.find(x => x.id === card) && <SiloCard silo={state.silos.find(x => x.id === card)} state={state} me={me} geo={geo} store={store} onState={setState} onClose={() => setCard(null)} onDespacho={id => { setCard(null); setDesp(id); }}
        onEdit={id => { setCard(null); openSilo(id); }}
        onMap={id => { const s = state.silos.find(x => x.id === id); setCard(null); setTab('mapa'); if (s) { setSelLot(s.lot); setSelSilo(id); } }} />}
      {mapEditMeta && maps.find(m => m.id === mapEditMeta) && <EditMapModal map={maps.find(m => m.id === mapEditMeta)} me={me} store={store} onClose={() => setMapEditMeta(null)} onSaved={st => { setState(st); setMapEditMeta(null); }} />}
      {lotEdit != null && lots.find(l => l.id === lotEdit) && <LotModal lot={lots.find(l => l.id === lotEdit)} state={state} me={me} geo={geo} store={store} onClose={() => setLotEdit(null)} onShape={startShape}
        onSaved={(st, num) => { setState(st); setLotEdit(null); setSelLot(num); }} />}
    </div>
  );
}

function App() {
  useEnterToSave();
  const [boot, setBoot] = useState({ phase: 'loading' });
  const [theme, setThemeRaw] = useState(pref.get('theme', 'light')); // claro por defecto; cada usuario puede elegir oscuro
  const [geoGate, setGeoGate] = useState(null); // null = revisando · 'ask' · 'ok' · 'off' · 'nogps'
  const [supEst, setSupEst] = useState(() => { try { return sessionStorage.getItem('semia.estSup'); } catch { return null; } });
  const [bloqueado, setBloqueado] = useState(null); // el administrador deshabilitó este dispositivo
  useEffect(() => { const f = e => setBloqueado(e.detail || {}); window.addEventListener('acopia:bloqueado', f); return () => window.removeEventListener('acopia:bloqueado', f); }, []);
  useEffect(() => {
    (async () => {
      try {
        if (NATIVO) { if (await permisoNativo('geolocation') === 'ok' && !(pref.get('perms', '') !== 'hecho' && await permisosPendientes())) return setGeoGate('ok'); return setGeoGate('ask'); }
        const p = await navigator.permissions?.query({ name: 'geolocation' });
        // en celulares, tablets y la app instalada: la primera vez se piden juntos ubicación, notificaciones y cámara
        const tactil = matchMedia('(pointer: coarse)').matches;
        if (p?.state === 'granted' && !(tactil && pref.get('perms', '') !== 'hecho' && await permisosPendientes())) return setGeoGate('ok');
      } catch { /* sin API de permisos (iOS): se decide por lo recordado */ }
      let later = false; try { later = sessionStorage.getItem('semia.geoLater') === '1'; } catch { /* */ }
      setGeoGate(pref.get('geo', '') === 'ok' ? 'ok' : later ? 'off' : 'ask');
    })();
  }, []);
  const setTheme = t => {
    setThemeRaw(t); pref.set('theme', t);
    // se guarda en el usuario para verlo igual en todos sus dispositivos
    if (boot.me && boot.me.tema !== t) { boot.store.saveProfile({ user: boot.me.user, nombre: boot.me.nombre, rol: boot.me.rol, tema: t }, boot.me).then(o => setBoot(b => ({ ...b, me: o.me, state: normalizeState(o.state) }))).catch(() => {}); }
  };
  const applyUserTheme = me => { if (me?.tema && me.tema !== theme) { setThemeRaw(me.tema); pref.set('theme', me.tema); } };
  useEffect(() => { document.documentElement.dataset.theme = theme; document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0A0A0A' : '#DCE5D8'); }, [theme]);
  useEffect(() => {
    (async () => {
      const mode = await detectMode(); const store = createStore(mode);
      const s = await store.session();
      if (s?.me?.tema) { setThemeRaw(s.me.tema); pref.set('theme', s.me.tema); }
      // con sesión, /login lleva al panel; sin sesión, /dashboard lleva al ingreso
      if (ROUTED) { if (s?.me && !location.pathname.startsWith('/dashboard')) go('/dashboard/inicio', true); else if (!s?.me && location.pathname !== '/login') go('/login', true); }
      setBoot({ phase: 'ready', store, me: s?.me || null, state: normalizeState(s?.state || null) });
    })();
  }, []);
  // Sincronización automática: cada 10 s (y al volver a la app o recuperar señal) se consulta una marca liviana;
  // si otro celular o el panel cambió algo, se traen los datos nuevos sin recargar la página.
  const syncOn = boot.phase === 'ready' && !!boot.me && boot.store?.mode !== 'local';
  useEffect(() => {
    if (!syncOn) return;
    const st = boot.store; let last = null, busy = false, alive = true;
    const tick = async () => {
      if (busy || document.hidden || navigator.onLine === false) return;
      busy = true;
      try {
        const r = await st.rev();
        if (r && r !== last) {
          const fresh = await st.reload();
          if (alive) setBoot(b => (b.me ? { ...b, state: normalizeState(fresh) } : b));
          last = r;
        }
      } catch { /* sin señal o sesión vencida: se reintenta en el próximo ciclo */ }
      busy = false;
    };
    const id = setInterval(tick, 10000);
    const wake = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', wake); window.addEventListener('focus', wake); window.addEventListener('online', wake);
    tick();
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake); window.removeEventListener('online', wake); };
  }, [syncOn, boot.store]); // eslint-disable-line react-hooks/exhaustive-deps
  if (bloqueado) return <Bloqueado info={bloqueado} store={boot.store} onOk={() => { setBloqueado(null); location.reload(); }} />;
  if (boot.phase === 'loading') return <div className="splash"><Logo size={56} /><span className="muted">Cargando Acopia…</span></div>;
  const { store } = boot;
  if (!boot.me) return <Login store={store} mode={store.mode} onLogged={({ me, state }) => { applyUserTheme(me); go('/dashboard/inicio', true); setBoot(b => ({ ...b, me, state: normalizeState(state) })); }} />;
  const logout = async () => { try { sessionStorage.removeItem('semia.estSup'); } catch { /* */ } setSupEst(null); await store.logout(); go('/login'); setBoot(b => ({ ...b, me: null, state: null })); };
  // Supervisor: login → sección → ubicación (obligatoria) → registro
  const sup = boot.me.rol !== 'admin';
  const ests = estancias(boot.state);
  // todos trabajan con la estancia completa: al registrar, la app detecta por la ubicación la sección y el lote
  const supId = null;
  if (!geoGate) return <div className="splash"><Logo size={56} /></div>;
  const changeEst = ests.length > 1 ? () => { try { sessionStorage.removeItem('semia.estSup'); } catch { /* */ } setSupEst(null); } : null;
  if (geoGate === 'ask' || (sup && geoGate !== 'ok' && geoGate !== 'nogps')) return <GeoGate required={sup} est="" onBack={null} onDone={ok => setGeoGate(ok ? 'ok' : sup ? 'nogps' : 'off')} />;
  return <Shell key={supId || 'admin'} store={store} me={boot.me} state={boot.state} theme={theme} setTheme={setTheme} gpsOn={geoGate === 'ok'}
    supEst={supId} onChangeEst={null} onSetEst={null}
    setState={st => setBoot(b => ({ ...b, state: normalizeState(st) }))}
    onMe={m => setBoot(b => ({ ...b, me: m }))}
    onLogout={logout} />;
}

// en la app nativa primero se conectan el GPS del sistema, el botón «atrás» y los datos del equipo
initNativo().catch(() => {}).finally(() => createRoot(document.getElementById('root')).render(<ToastProvider><App /><UpdateButton /></ToastProvider>));
if (!NATIVO && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
