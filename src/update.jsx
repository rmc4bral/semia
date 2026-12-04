// acopia · aviso flotante «Nueva versión · Actualizar»
import React, { useEffect, useState } from 'react';
import { Icon } from './ui.jsx';
import { NATIVO, SERVIDOR, abrirAfuera, revisarNativo, aplicarNativo } from './native.js';
import { apiCall } from './store.js';

const current = (() => {
  try { return new URL(document.querySelector('script[src*="script.js"]').src).searchParams.get('v'); } catch { return null; }
})();

let verN = null, remoto = null; // número visible de la versión publicada (v2.01)
async function remoteVersion() {
  // la app nativa compara sus archivos con los publicados en acopia.app
  const r = await fetch(`${NATIVO ? SERVIDOR : ''}version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) return null;
  const j = await r.json(); verN = j.n || null; remoto = j; return j.v || null;
}

export function UpdateButton() {
  const [nueva, setNueva] = useState(null), [busy, setBusy] = useState(false), [nat, setNat] = useState(null);
  useEffect(() => {
    if (!current || location.protocol === 'file:') return;
    let on = true;
    const check = () => remoteVersion().then(async v => {
      if (!on || !v || v === current) return;
      // app nativa: baja la actualización sola y avisa cuando está lista; solo pide APK si cambió la parte nativa
      if (NATIVO) { const r = await revisarNativo(remoto).catch(() => null); if (!on || !r) return; setNat(r); }
      setNueva(v);
    }).catch(() => {});
    check();
    const id = setInterval(check, 3 * 60 * 1000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis); window.addEventListener('online', check);
    return () => { on = false; clearInterval(id); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', check); };
  }, []);
  if (!nueva) return null;
  const nuevaN = verN;
  async function actualizar() {
    if (NATIVO && nat?.tipo === 'lista') { setBusy(true); try { await aplicarNativo(nat.id); } catch { setBusy(false); } return; }
    if (NATIVO) { // cambió la parte nativa: hay que instalar la APK nueva (enlace firmado: solo clientes)
      setBusy(true);
      try { const r = await apiCall('apkLink'); if (r.url) await abrirAfuera(r.url); } catch { /* sin señal */ } finally { setBusy(false); }
      return;
    }
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      reg?.waiting?.postMessage('actualizar');
      await reg?.update();
      if (window.caches) await Promise.all((await caches.keys()).map(k => caches.delete(k)));
    } catch { /* se recarga igual */ }
    location.reload();
  }
  return (
    <div className="upd" role="status" aria-live="polite">
      <span className="upd-dot" /><span className="upd-txt">{nat?.tipo === 'apk' ? `Nueva app v${nat.n}` : `Nueva versión${nuevaN ? ` v${nuevaN}` : ''}${nat?.tipo === 'lista' ? ' lista' : ''}`}</span>
      <button type="button" className="upd-btn" onClick={actualizar} disabled={busy}>
        <Icon name={nat?.tipo === 'apk' ? 'download' : 'rotr'} size={16} />{nat?.tipo === 'apk' ? (busy ? 'Abriendo…' : 'Descargar') : busy ? 'Actualizando…' : 'Actualizar'}
      </button>
      <button type="button" className="upd-x" onClick={() => setNueva(null)} aria-label="Más tarde"><Icon name="close" size={16} /></button>
    </div>
  );
}
