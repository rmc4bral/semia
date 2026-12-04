// acopia · app nativa de Android (Capacitor): la app corre desde archivos propios dentro del teléfono
// y usa las funciones del equipo (GPS nativo, cámara, notificaciones, vibración, botón «atrás», datos del modelo).
// En el navegador nada de esto se activa.
import { Capacitor } from '@capacitor/core';

export const NATIVO = Capacitor.isNativePlatform();
// en la app nativa los datos se piden al servidor de acopia.app (los archivos de la app ya están en el teléfono)
export const SERVIDOR = 'https://acopia.app/';
export const API_BASE = NATIVO ? SERVIDOR : '';
// número de versión visible (package.json → acopiaVersion), igual en la web y en la APK
export const VERSION = typeof __ACOPIA_N__ !== 'undefined' ? __ACOPIA_N__ : '1.00'; // eslint-disable-line no-undef
export const VERSION_TXT = `v${VERSION}`;

let haptics = null;
// vibración corta al tocar una tecla o confirmar una acción
export function vibrar(fuerte = false) {
  if (!NATIVO) return;
  (haptics ||= import('@capacitor/haptics')).then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: fuerte ? ImpactStyle.Medium : ImpactStyle.Light })).catch(() => {});
}

// Errores del GPS nativo con los mismos códigos que el navegador (1 permiso, 2 ubicación apagada, 3 sin señal)
function errGps(e) {
  const m = String(e?.message || e || '').toLowerCase();
  const code = /denied|permission|permiso/.test(m) ? 1 : /disabled|unavailable|services|apagad/.test(m) ? 2 : 3;
  return { code, message: e?.message || 'GPS' };
}
const posicion = p => ({ coords: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude ?? null, altitudeAccuracy: p.coords.altitudeAccuracy ?? null, heading: p.coords.heading ?? null, speed: p.coords.speed ?? null }, timestamp: p.timestamp || Date.now() });

// El GPS del navegador se reemplaza por el del sistema (Android, proveedor de ubicación fusionada): más preciso,
// arranca más rápido y no se corta al pasar a segundo plano. El resto de la app no cambia.
async function gpsNativo() {
  const { Geolocation } = await import('@capacitor/geolocation');
  const watches = new Map(); let n = 1;
  const geo = navigator.geolocation || {};
  const def = (k, fn) => { try { Object.defineProperty(geo, k, { value: fn, configurable: true, writable: true }); } catch { geo[k] = fn; } };
  def('watchPosition', (ok, err, opt = {}) => {
    const id = n++; const w = { cb: null, off: false };
    watches.set(id, w);
    Geolocation.watchPosition({ enableHighAccuracy: opt.enableHighAccuracy !== false, timeout: opt.timeout || 20000, maximumAge: opt.maximumAge ?? 0 }, (p, e) => {
      if (w.off) return;
      if (e) err?.(errGps(e)); else if (p) ok(posicion(p));
    }).then(cb => { w.cb = cb; if (w.off) Geolocation.clearWatch({ id: cb }).catch(() => {}); }).catch(e => err?.(errGps(e)));
    return id;
  });
  def('clearWatch', id => { const w = watches.get(id); if (!w) return; w.off = true; watches.delete(id); if (w.cb) Geolocation.clearWatch({ id: w.cb }).catch(() => {}); });
  def('getCurrentPosition', (ok, err, opt = {}) => {
    Geolocation.getCurrentPosition({ enableHighAccuracy: opt.enableHighAccuracy !== false, timeout: opt.timeout || 20000, maximumAge: opt.maximumAge ?? 0 })
      .then(p => ok(posicion(p))).catch(e => err?.(errGps(e)));
  });
  if (!navigator.geolocation) try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }); } catch { /* */ }
}

// Permisos del equipo (ubicación, cámara y notificaciones): estado y pedido con los cuadros del sistema
export async function permisoNativo(nombre) {
  try {
    if (nombre === 'geolocation') { const { Geolocation } = await import('@capacitor/geolocation'); const p = await Geolocation.checkPermissions(); return p.location === 'granted' ? 'ok' : p.location === 'denied' ? 'no' : 'pend'; }
    if (nombre === 'camera') { const { Camera } = await import('@capacitor/camera'); const p = await Camera.checkPermissions(); return p.camera === 'granted' ? 'ok' : p.camera === 'denied' ? 'no' : 'pend'; }
    if (nombre === 'notifications') { const { LocalNotifications } = await import('@capacitor/local-notifications'); const p = await LocalNotifications.checkPermissions(); return p.display === 'granted' ? 'ok' : p.display === 'denied' ? 'no' : 'pend'; }
  } catch { /* */ }
  return 'pend';
}
export async function pedirPermisosNativos() {
  const r = {};
  try { const { Geolocation } = await import('@capacitor/geolocation'); r.geo = (await Geolocation.requestPermissions({ permissions: ['location'] })).location; } catch { r.geo = 'denied'; }
  try { const { LocalNotifications } = await import('@capacitor/local-notifications'); await LocalNotifications.requestPermissions(); } catch { /* */ }
  try { const { Camera } = await import('@capacitor/camera'); await Camera.requestPermissions({ permissions: ['camera'] }); } catch { /* */ }
  return r.geo === 'granted' ? 'ok' : 'no';
}

// Aviso del sistema (aparece aunque la app esté en segundo plano)
export async function notificar(titulo, texto) {
  if (!NATIVO) return false;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.schedule({ notifications: [{ id: Math.floor(Date.now() % 2147483000), title: titulo, body: texto, smallIcon: 'ic_stat_acopia' }] });
    return true;
  } catch { return false; }
}

// Abre un enlace fuera de la app (descarga de una versión nueva, páginas legales)
export async function abrirAfuera(url) {
  if (!NATIVO) { window.open(url, '_blank', 'noopener'); return; }
  try { const { Browser } = await import('@capacitor/browser'); await Browser.open({ url }); } catch { window.open(url, '_system'); }
}

export async function initNativo() {
  if (!NATIVO) return;
  document.documentElement.classList.add('is-nativo');
  try { localStorage.setItem('acopia.apk', '1'); } catch { /* */ }
  await gpsNativo().catch(() => {});
  // actualizaciones sin APK nueva: avisar que esta versión arrancó bien (si no, la app vuelve sola a la anterior)
  import('@capgo/capacitor-updater').then(({ CapacitorUpdater }) => CapacitorUpdater.notifyAppReady()).catch(() => {});
  // modelo del teléfono para Usuarios → Dispositivos
  import('@capacitor/device').then(async ({ Device }) => {
    const i = await Device.getInfo();
    const m = [[i.manufacturer, i.model].filter(Boolean).join(' '), i.osVersion ? `Android ${i.osVersion}` : ''].filter(Boolean).join(' - ');
    if (m) try { localStorage.setItem('acopia.modelo', m.replace(/[^\x20-\x7E]/g, '').slice(0, 60)); } catch { /* */ }
  }).catch(() => {});
  // botón «atrás» de Android: vuelve una pantalla; en el inicio deja la app en segundo plano
  import('@capacitor/app').then(({ App }) => {
    App.addListener('backButton', () => {
      const abierto = document.querySelector('.modal-wrap .modal-head button[aria-label="Cerrar"], .photo-full-x');
      if (abierto) return abierto.click();
      if (/\/dashboard\/(inicio)?$/.test(location.pathname) || location.pathname === '/login') App.minimizeApp(); else history.back();
    });
  }).catch(() => {});
  import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide()).catch(() => {});
}

// Guardar un archivo generado (PDF, CSV, KML…). En el navegador se descarga; en la app nativa se guarda en
// Documentos/Acopia y se abre el menú del sistema para compartirlo (WhatsApp, Drive, correo…).
export async function guardarArchivo(blob, nombre) {
  if (!NATIVO) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    return 'descargado';
  }
  const b64 = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(blob); });
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const limpio = nombre.replace(/[\\/:*?"<>|]/g, '-');
  const w = await Filesystem.writeFile({ path: `Acopia/${limpio}`, data: b64, directory: Directory.Documents, recursive: true });
  try { const { Share } = await import('@capacitor/share'); await Share.share({ title: limpio, files: [w.uri] }); } catch { /* cerró el menú */ }
  return 'guardado';
}

// ---- Actualización de la app nativa ----
// La parte web (pantallas, mapas, navegación) se actualiza sola: baja el .zip publicado y se aplica al reabrir o con «Aplicar».
// Solo cuando cambia la parte nativa (permisos, plugins) hace falta instalar una APK nueva (version.json → apk).
const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
let bajando = null;
export async function revisarNativo(remoto) {
  if (!NATIVO || !remoto?.v) return null;
  const { App } = await import('@capacitor/app'); const nativa = (await App.getInfo()).version;
  if (remoto.apk && cmpVer(remoto.apk, nativa) > 0) return { tipo: 'apk', n: remoto.apk };
  if (!remoto.zip) return null;
  const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
  // ¿ya está bajada?
  const { bundles } = await CapacitorUpdater.list();
  let b = bundles.find(x => x.version === remoto.v && x.status === 'success');
  if (!b) {
    if (!bajando) bajando = CapacitorUpdater.download({ url: `${SERVIDOR}${remoto.zip}`, version: remoto.v, ...(remoto.sha256 ? { checksum: remoto.sha256 } : {}) }).finally(() => { bajando = null; });
    b = await bajando;
  }
  await CapacitorUpdater.next({ id: b.id }); // se aplica sola al volver a abrir la app
  return { tipo: 'lista', n: remoto.n, id: b.id };
}
export async function aplicarNativo(id) {
  const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
  await CapacitorUpdater.set({ id });
}
