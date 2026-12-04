// acopia · capa de datos: servidor (api.php) o modo local (localStorage + IndexedDB)
import { API_BASE, NATIVO } from './native.js';
const CRED = NATIVO ? 'include' : 'same-origin';
import seed from './seed.json';
import { lotIdOf } from './geo.js';
import { sha256 } from './sha256.js';

const LS_KEY = 'semia.data.v1';
const LS_SESSION = 'semia.session.v1';
const clone = o => JSON.parse(JSON.stringify(o));
const safeLS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};

/* ---------- IndexedDB para fotos en modo local ---------- */
function idb() {
  return new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('Sin IndexedDB'));
    const r = indexedDB.open('semia-fotos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('fotos');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbPut(key, val) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('fotos', 'readwrite'); tx.objectStore('fotos').put(val, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function idbGet(key) { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction('fotos').objectStore('fotos').get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbDel(key) { const db = await idb(); return new Promise(res => { const tx = db.transaction('fotos', 'readwrite'); tx.objectStore('fotos').delete(key); tx.oncomplete = res; tx.onerror = res; }); }

export async function resolvePhoto(ref) {
  if (!ref) return null;
  if (ref.startsWith('idb:')) { try { return (await idbGet(ref.slice(4))) || null; } catch { return null; } }
  // fotos y mapas del servidor: viven fuera de la web y se piden a la API (con sesión)
  if (ref.startsWith('uploads/')) {
    const url = `${API_BASE}api.php?action=file&p=${encodeURIComponent(ref.slice(8))}`;
    if (!NATIVO) return url;
    // en la app nativa la foto se baja con la sesión y se muestra desde la memoria del teléfono
    try { const r = await fetch(url, { credentials: 'include', headers: devHeaders() }); if (!r.ok) return null; return URL.createObjectURL(await r.blob()); } catch { return null; }
  }
  return ref;
}

/* ---------- Dispositivo ---------- */
// Identificador propio de esta instalación (app Android, app instalada o navegador): el administrador ve
// en Usuarios dónde se usa Acopia y puede deshabilitar un dispositivo.
const LS_DEV = 'acopia.dispositivo', LS_APK = 'acopia.apk', LS_MODEL = 'acopia.modelo';
function deviceInfo() {
  let id = safeLS.get(LS_DEV);
  if (!id || !/^[a-f0-9]{16,40}$/.test(id)) {
    const b = new Uint8Array(12); (window.crypto || {}).getRandomValues?.(b);
    id = [...b].map(x => x.toString(16).padStart(2, '0')).join('') || Date.now().toString(16).padEnd(16, '0');
    safeLS.set(LS_DEV, id);
  }
  // la app Android (Trusted Web Activity) abre la web con este referente la primera vez
  if (typeof document !== 'undefined' && /^android-app:\/\/app\.acopia/.test(document.referrer || '')) safeLS.set(LS_APK, '1');
  const standalone = typeof matchMedia !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches);
  const kind = NATIVO || safeLS.get(LS_APK) === '1' ? 'apk' : standalone ? 'pwa' : 'web';
  return { id, kind, model: safeLS.get(LS_MODEL) || '' };
}
// modelo del teléfono (Chrome lo informa aparte; el texto del navegador ya no lo trae)
try {
  navigator.userAgentData?.getHighEntropyValues?.(['model', 'platformVersion']).then(v => {
    const m = [v.model, v.platform && v.platformVersion ? `${v.platform} ${v.platformVersion.split('.')[0]}` : ''].filter(Boolean).join(' - ');
    if (m) safeLS.set(LS_MODEL, m.replace(/[^\x20-\x7E]/g, '').slice(0, 60));
  }).catch(() => {});
} catch { /* */ }
export const DEVICE = deviceInfo();
// estado del GPS de este dispositivo (lo ve el administrador en Usuarios → Dispositivos para diagnosticar)
let gpsEstado = '';
export function gpsDiag(st, acc) { gpsEstado = st === 'ok' ? `ok ${Math.round(acc)}` : st; }
function devHeaders() { const d = deviceInfo(); return { 'X-Acopia-Device': d.id, 'X-Acopia-Kind': d.kind, ...(d.model ? { 'X-Acopia-Model': d.model.replace(/[^\x20-\x7E]/g, '') } : {}), ...(gpsEstado ? { 'X-Acopia-Gps': gpsEstado.replace(/ñ/g, 'n') } : {}) }; }
// el servidor responde 423 si el administrador deshabilitó este dispositivo
function blocked(j) { try { window.dispatchEvent(new CustomEvent('acopia:bloqueado', { detail: j })); } catch { /* */ } }

/* ---------- API ---------- */
async function api(action, body) {
  const opt = body === undefined ? { credentials: CRED, headers: devHeaders() } : {
    method: 'POST', credentials: CRED, headers: { 'Content-Type': 'application/json', ...devHeaders() }, body: JSON.stringify(body),
  };
  const r = await fetch(`${API_BASE}api.php?action=${action}`, { cache: 'no-store', ...opt });
  let j; try { j = await r.json(); } catch { throw new Error('Respuesta inválida del servidor'); }
  if (r.status === 423 && j.bloqueado) blocked(j);
  if (!r.ok || j.ok === false) { const e = new Error(j.error || `Error ${r.status}`); e.status = r.status; e.bloqueado = !!j.bloqueado; throw e; }
  return j;
}

// Subida con porcentaje real (XMLHttpRequest)
function apiUpload(action, body, onProgress) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${API_BASE}api.php?action=${action}`); x.withCredentials = true;
    x.setRequestHeader('Content-Type', 'application/json');
    Object.entries(devHeaders()).forEach(([k, v]) => x.setRequestHeader(k, v));
    if (x.upload) x.upload.onprogress = e => { if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100)); };
    x.onerror = () => rej(new Error('Sin conexión con el servidor. Revisá tu internet y reintentá.'));
    x.ontimeout = () => rej(new Error('El servidor tardó demasiado. Reintentá con una imagen más liviana.'));
    x.timeout = 300000;
    x.onload = () => {
      let j; try { j = JSON.parse(x.responseText); } catch {
        return rej(new Error(x.status === 413 || x.status === 200 || x.status === 400
          ? 'El servidor rechazó el archivo por tamaño. En hPanel → Avanzado → Configuración de PHP subí post_max_size y upload_max_filesize a 64M.'
          : `Respuesta inválida del servidor (${x.status})`));
      }
      if (x.status === 423 && j.bloqueado) blocked(j);
      if (x.status >= 400 || j.ok === false) return rej(new Error(j.error || `Error ${x.status}`));
      res(j);
    };
    x.send(JSON.stringify(body));
  });
}

export async function detectMode() {
  if (location.protocol === 'file:') return 'local';
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 3500);
    const r = await fetch(`${API_BASE}api.php?action=ping`, { signal: ctl.signal, credentials: CRED });
    clearTimeout(tm);
    const j = await r.json();
    return j && j.ok && j.app === 'semia' ? 'server' : 'local';
  } catch { return 'local'; }
}

/* ---------- Modo local ---------- */
function localLoad() {
  const raw = safeLS.get(LS_KEY);
  if (raw) { try { return JSON.parse(raw); } catch { /* corrupto: reiniciar */ } }
  const d = clone(seed); safeLS.set(LS_KEY, JSON.stringify(d)); return d;
}
function localSave(d) {
  d.updatedAt = new Date().toISOString();
  if (!safeLS.set(LS_KEY, JSON.stringify(d))) throw new Error('No hay espacio en el almacenamiento local');
}
const publicState = d => { const o = clone(d); o.users = (o.users || []).map(({ sha, hash, ...u }) => u); return o; };
const isAdmin = me => me && me.rol === 'admin';
const sessUser = u => ({ user: u.user, nombre: u.nombre, apellido: u.apellido || '', rol: u.rol, email: u.email || '', tel: u.tel || '', tema: u.tema || 'light' });
// modo local: «mantener sesión» usa localStorage; si no, sessionStorage (se borra al cerrar el navegador)
const sessGet = () => safeLS.get(LS_SESSION) || (() => { try { return sessionStorage.getItem(LS_SESSION); } catch { return null; } })();
const sessSet = (u, keep) => { if (keep) safeLS.set(LS_SESSION, u); else { safeLS.del(LS_SESSION); try { sessionStorage.setItem(LS_SESSION, u); } catch { /* */ } } };
const sessDel = () => { safeLS.del(LS_SESSION); try { sessionStorage.removeItem(LS_SESSION); } catch { /* */ } };

// Misma lógica que api.php → saveShapes (modo local)
function applyShapes(d, change) {
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.6;
  (change.lots || []).forEach(nl => {
    const l = d.lots.find(x => lotIdOf(x) === String(nl.id ?? nl.num)) || d.lots.find(x => x.num === nl.num); if (!l) return;
    if (!l.poly0) l.poly0 = l.poly;
    l.poly = nl.poly; l.label = nl.label;
    (nl.subs || []).forEach(ns => { const s = l.subs.find(x => x.id === ns.id); if (s) { if (!s.poly0) s.poly0 = s.poly; s.poly = ns.poly; s.label = ns.label; } });
  });
  if (change.outline) d.outline = change.outline;
  (change.silos || []).forEach(u => { const s = d.silos.find(x => x.id === u.id); if (s) Object.assign(s, { map: u.map, t: u.t, ang: u.ang, latlng: u.latlng }); });
  (d.georef?.points || []).forEach(p => {
    const l = d.lots.find(x => x.num === p.lote); if (!l || !p.map) return;
    const vi = l.poly.findIndex(q => near(q, p.map)); if (vi >= 0) { p.vi = vi; p.key = `L${p.lote}-${vi}`; }
  });
}

export function createStore(mode) {
  const local = mode === 'local';
  return {
    mode,
    async session() {
      if (local) {
        const u = sessGet(); if (!u) return null;
        const d = localLoad(); const me = d.users.find(x => x.user === u);
        return me ? { me: sessUser(me), state: publicState(d) } : null;
      }
      try { const j = await api('session'); return j.me ? { me: j.me, state: j.state } : null; } catch { return null; }
    },
    async login(user, pass, recordar = false) {
      user = (user || '').trim().toLowerCase();
      if (local) {
        const d = localLoad(); const u = d.users.find(x => x.user === user);
        if (!u || u.sha !== sha256(`semia|${user}|${pass}`)) throw new Error('Usuario o contraseña incorrectos');
        sessSet(user, recordar);
        return { me: sessUser(u), state: publicState(d) };
      }
      const j = await api('login', { user, pass, recordar });
      return { me: j.me, state: j.state };
    },
    async logout() { if (local) sessDel(); else await api('logout', {}).catch(() => {}); },
    async reload() { if (local) return publicState(localLoad()); return (await api('state')).state; },
    async rev() { if (local) return null; return (await api('rev')).rev; },
    async devices() { if (local) return { items: [], este: DEVICE.id }; const j = await api('devices'); return { items: j.items, este: j.este }; },
    async setDevice(id, bloqueado) { const j = await api('setDevice', { id, bloqueado }); return { items: j.items, este: j.este }; },

    async uploadPhoto(siloId, dataUrl) {
      if (!dataUrl) return null;
      if (local) { await idbPut(siloId, dataUrl); return `idb:${siloId}`; }
      return (await api('upload', { id: siloId, data: dataUrl })).path;
    },
    async saveSilo(silo, me, prevId) {
      if (local) {
        const d = localLoad();
        if (prevId && prevId !== silo.id && d.silos.some(s => s.id === silo.id)) throw new Error(`El ID ${silo.id} ya existe`);
        if (!prevId && d.silos.some(s => s.id === silo.id)) throw new Error(`El ID ${silo.id} ya existe`);
        const i = d.silos.findIndex(s => s.id === (prevId || silo.id));
        if (i >= 0) {
          if (!isAdmin(me) && d.silos[i].creadoPor !== me.user) throw new Error('Sin permiso para editar este silo');
          d.silos[i] = { ...d.silos[i], ...silo, editadoPor: me.user, editadoEn: new Date().toISOString() };
        } else d.silos.push({ ...silo, creadoPor: me.user, creadoEn: new Date().toISOString() });
        localSave(d); return publicState(d);
      }
      return (await api('saveSilo', { silo, prevId })).state;
    },
    async setDespacho(id, inicio, fin, me, obs) {
      if (local) {
        const d = localLoad(); const s = d.silos.find(x => x.id === id); if (!s) throw new Error('El silo ya no existe');
        if (fin && !inicio) inicio = fin;
        if (inicio && fin && fin < inicio) throw new Error('La finalización no puede ser anterior al inicio');
        Object.assign(s, { inicio: inicio || null, fin: fin || null, despachoPor: me.user, despachoEn: new Date().toISOString() });
        if (obs !== undefined) s.despachoObs = inicio || fin ? String(obs).trim().slice(0, 1000) : '';
        localSave(d); return publicState(d);
      }
      return (await api('setDespacho', obs === undefined ? { id, inicio, fin } : { id, inicio, fin, obs })).state;
    },
    async saveVariedades(list, renames = []) {
      if (local) {
        const d = localLoad(), seen = new Set();
        const l = list.map(v => String(v).trim().slice(0, 30)).filter(Boolean);
        l.forEach(v => { if (seen.has(v.toLowerCase())) throw new Error(`«${v}» está repetida`); seen.add(v.toLowerCase()); });
        if (!l.length) throw new Error('Dejá al menos una variedad');
        d.variedades = l; const ren = Object.fromEntries(renames.filter(([a, b]) => a && b && a !== b));
        d.silos.forEach(s => { if (ren[s.grano]) s.grano = ren[s.grano]; }); localSave(d); return publicState(d);
      }
      return (await api('saveVariedades', { list, renames })).state;
    },
    async setPrio(id, prio, me) {
      if (local) {
        const d = localLoad(); const s = d.silos.find(x => x.id === id); if (!s) throw new Error('El silo ya no existe');
        Object.assign(s, { prio: prio || null, prioPor: me.user, prioEn: new Date().toISOString() }); localSave(d); return publicState(d);
      }
      return (await api('setPrio', { id, prio })).state;
    },
    // silobolsas de prueba: se agregan marcadas (prueba: true) y se quitan todas juntas
    async pruebaSilos({ silos = [], quitar = false } = {}, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede hacer esto');
        const d = localLoad();
        if (quitar) d.silos = d.silos.filter(s => !s.prueba);
        else {
          const sig = l => ((d.georef?.kmls || []).find(k => k.id === l?.kml)?.sigla) || d.estancia?.sigla || 'RB';
          for (const x of silos) {
            const l = d.lots.find(q => (q.id ?? String(q.num)) === x.lot) || d.lots.find(q => q.num === x.lote); if (!l) continue;
            const pre = sig(l) + String(l.num).padStart(2, '0');
            const max = d.silos.filter(q => q.id.startsWith(pre)).reduce((m, q) => Math.max(m, +q.id.slice(-3) || 0), 0);
            d.silos.push({ ...x, id: pre + String(max + 1).padStart(3, '0'), obs: '', foto: null, map2: null, origen: 'mapa', creadoPor: me.user, prueba: true });
          }
        }
        localSave(d); return publicState(d);
      }
      return (await api('pruebaSilos', quitar ? { quitar: true } : { silos })).state;
    },
    async bulkSilos(ids, { del = false, set = {} } = {}, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede hacer esto');
        const d = localLoad(), want = new Set(ids);
        if (d.silos.filter(s => want.has(s.id)).length !== want.size) throw new Error('Alguna silobolsa ya no existe; actualizá la lista');
        if (del) { d.silos = d.silos.filter(s => !want.has(s.id)); ids.forEach(id => idbDel(id).catch(() => {})); }
        else {
          const now = new Date().toISOString();
          d.silos.forEach(s => { if (!want.has(s.id)) return; Object.assign(s, set, { editadoPor: me.user, editadoEn: now }); if ('prio' in set) Object.assign(s, { prioPor: me.user, prioEn: now }); });
        }
        localSave(d); return publicState(d);
      }
      return (await api('bulkSilos', { ids, del, set })).state;
    },
    async deleteSilo(id, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede eliminar');
        const d = localLoad(); d.silos = d.silos.filter(s => s.id !== id); localSave(d);
        idbDel(id).catch(() => {}); return publicState(d);
      }
      return (await api('deleteSilo', { id })).state;
    },
    async saveLot(lot, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede editar lotes');
        const d = localLoad(); const i = d.lots.findIndex(l => lotIdOf(l) === String(lot._origId ?? lot._origNum));
        if (i < 0) throw new Error('Lote inexistente');
        const old = d.lots[i], kml = old.kml || null;
        if (lot.num !== old.num && d.lots.some((l, j) => j !== i && (l.kml || null) === kml && String(l.num).toLowerCase() === String(lot.num).toLowerCase())) throw new Error(`Ya existe el lote ${lot.num} en esa estancia`);
        const { _origNum, _origId, ...clean } = lot;
        const oldId = lotIdOf(old), nl = { ...old, ...clean, kml }; nl.id = kml ? `${kml}:${nl.num}` : String(nl.num);
        d.lots[i] = nl;
        if (nl.id !== oldId) d.silos.forEach(x => { if (x.lot === oldId) { x.lot = nl.id; x.lote = nl.num; } });
        localSave(d); return publicState(d);
      }
      return (await api('saveLot', { lot })).state;
    },
    async saveGeoref(georef, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede georreferenciar');
        const d = localLoad(); d.georef = georef; localSave(d); return publicState(d);
      }
      return (await api('saveGeoref', { georef })).state;
    },
    /* ---------- Mapas propios (ortomosaicos / imágenes) ---------- */
    async uploadMap(map, dataUrl, me, onProgress) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede subir mapas');
        const id = 'm' + Date.now().toString(36);
        await idbPut('map-' + id, dataUrl); onProgress && onProgress(100);
        const d = localLoad(); d.maps = d.maps || [];
        d.maps.push({ ...map, id, src: `idb:map-${id}`, peso: Math.round(dataUrl.length * 0.75), creadoPor: me.user, creadoEn: new Date().toISOString() });
        localSave(d); return { state: publicState(d), id };
      }
      const j = await apiUpload('uploadMap', { map, data: dataUrl }, onProgress);
      return { state: j.state, id: j.id };
    },
    async saveMap(map, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador');
        const d = localLoad(); const i = (d.maps || []).findIndex(m => m.id === map.id);
        if (i < 0) throw new Error('El mapa ya no existe');
        d.maps[i] = { ...d.maps[i], nombre: map.nombre, fecha: map.fecha, corners: map.corners }; localSave(d); return publicState(d);
      }
      return (await api('saveMap', { map })).state;
    },
    async deleteMap(id, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador');
        const d = localLoad(); d.maps = (d.maps || []).filter(m => m.id !== id); localSave(d);
        idbDel('map-' + id).catch(() => {}); return publicState(d);
      }
      return (await api('deleteMap', { id })).state;
    },
    async saveShapes(change, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede ajustar lotes');
        const d = localLoad();
        applyShapes(d, change);
        localSave(d); return publicState(d);
      }
      return (await api('saveShapes', { change })).state;
    },
    async importKml(change, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador puede reemplazar los lotes');
        const d = localLoad();
        const { kx, ky, ...g } = change.georef;
        if (!change.lots.length) { d.lots = []; d.outline = []; d.decor = {}; d.georef = { points: [] }; localSave(d); return publicState(d); }
        d.lots = change.lots.map(l => ({ ...l, subs: l.subs || [] })); d.outline = change.outline; d.decor = { lines: change.lines || [] };
        d.georef = { ...g, points: [], kml: { ...(g.kml || {}), lotes: change.lots.length }, kmls: g.kmls || [] };
        const nums = d.lots.map(l => l.num).filter(n => typeof n === 'number');
        (change.silos || []).forEach(u => { const x = d.silos.find(s => s.id === u.id); if (x) Object.assign(x, { lote: u.lote, lot: u.lot || x.lot || null, map: u.map, map2: u.map2 || null, t: u.t, ang: u.ang, latlng: u.latlng || x.latlng, latlng2: u.latlng2 || x.latlng2 || null }); });
        const ids = d.lots.filter(l => typeof l.num === 'number').map(l => l.id || lotIdOf(l));
        d.silos.forEach(x => { if (!ids.includes(x.lot)) { const l = d.lots.find(y => y.num === x.lote && typeof y.num === 'number') || d.lots.find(y => typeof y.num === 'number'); if (l) { x.lote = l.num; x.lot = lotIdOf(l); } } });
        localSave(d); return publicState(d);
      }
      return (await api('importKml', { change })).state;
    },
    // enlace para bajar la app de Android (la APK solo se entrega a clientes)
    async apkLink() { if (local) return { url: null }; return api('apkLink'); },
    async docNum(tipo) {
      if (local) { const d = localLoad(); d.docs = d.docs || {}; d.docs[tipo] = (d.docs[tipo] || 0) + 1; localSave(d); return { n: d.docs[tipo], state: publicState(d) }; }
      const j = await api('docNum', { tipo }); return { n: j.n, state: j.state };
    },
    async saveConfig(cfg, me) {
      if (local) { if (!isAdmin(me)) throw new Error('Solo el administrador puede hacer esto'); const d = localLoad(); d.config = { ...(d.config || {}), ...cfg }; localSave(d); return publicState(d); }
      return (await api('saveConfig', cfg)).state;
    },
    async saveEstancia(estancia, me) {
      if (local) {
        if (!isAdmin(me)) throw new Error('Solo el administrador');
        const d = localLoad(); d.estancia = { ...d.estancia, ...estancia }; localSave(d); return publicState(d);
      }
      return (await api('saveEstancia', { estancia })).state;
    },
    async saveUser(u, me) {
      if (local) {
        const d = localLoad(); const i = d.users.findIndex(x => x.user === u.user);
        if (!isAdmin(me) && u.user !== me.user) throw new Error('Sin permiso');
        const rec = { user: u.user, nombre: u.nombre, ...(u.apellido !== undefined ? { apellido: String(u.apellido).trim() } : {}), rol: isAdmin(me) ? u.rol : (d.users[i]?.rol || 'operador') };
        if (u.email !== undefined) { if (u.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email)) throw new Error('El email no es válido'); rec.email = u.email.trim(); }
        if (u.tel !== undefined) rec.tel = String(u.tel).replace(/[^0-9+ ()-]/g, '');
        if (u.tema === 'light' || u.tema === 'dark') rec.tema = u.tema;
        if (u.pass) rec.sha = sha256(`semia|${u.user}|${u.pass}`);
        if (i >= 0) d.users[i] = { ...d.users[i], ...rec };
        else { if (!u.pass) throw new Error('Indicá una contraseña'); d.users.push(rec); }
        if (!d.users.some(x => x.rol === 'admin')) throw new Error('Debe quedar al menos un administrador');
        localSave(d); return publicState(d);
      }
      return (await api('saveUser', { u })).state;
    },
    // perfil propio: devuelve también la sesión actualizada (nombre, email, celular, tema)
    async contacts() { if (local) return []; return (await api('contacts')).items; },
    async contactUpdate(id, ch) { return (await api('contactUpdate', { id, ...ch })).items; },
    async saveProfile(u, me) {
      if (local) { const state = await this.saveUser(u, me); const x = state.users.find(y => y.user === me.user); const d = localLoad(); return { state, me: sessUser(d.users.find(y => y.user === me.user) || x) }; }
      const j = await api('saveUser', { u }); return { state: j.state, me: j.me };
    },
    async deleteUser(user, me) {
      if (local) {
        if (!isAdmin(me) || user === me.user) throw new Error('No se puede eliminar este usuario');
        const d = localLoad(); d.users = d.users.filter(x => x.user !== user); localSave(d); return publicState(d);
      }
      return (await api('deleteUser', { user })).state;
    },
    async importData(data, me) {
      if (!isAdmin(me)) throw new Error('Solo el administrador');
      if (!data || !Array.isArray(data.lots) || !Array.isArray(data.silos)) throw new Error('Archivo no válido');
      if (local) {
        const d = localLoad();
        const n = { ...d, estancia: data.estancia || d.estancia, lots: data.lots, silos: data.silos, georef: data.georef || d.georef };
        localSave(n); return publicState(n);
      }
      return (await api('import', { data })).state;
    },
    resetLocal() { safeLS.del(LS_KEY); },
  };
}
export { api as apiCall }; // la usa el aviso de actualización (enlace de la APK con la sesión y el dispositivo)
