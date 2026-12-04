// acopia · aviso flotante «Nueva versión · Actualizar»
import React, { useEffect, useState } from 'react';
import { Icon } from './ui.jsx';
import { NATIVO, SERVIDOR, abrirAfuera } from './native.js';

const current = (() => {
  try { return new URL(document.querySelector('script[src*="script.js"]').src).searchParams.get('v'); } catch { return null; }
})();

let verN = null; // número visible de la versión publicada (v2.01)
async function remoteVersion() {
  // la app nativa compara sus archivos con los publicados en acopia.app
  const r = await fetch(`${NATIVO ? SERVIDOR : ''}version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) return null;
  const j = await r.json(); verN = j.n || null; return j.v || null;
}

export function UpdateButton() {
  const [nueva, setNueva] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!current || location.protocol === 'file:') return;
    let on = true;
    const check = () => remoteVersion().then(v => { if (on && v && v !== current) setNueva(v); }).catch(() => {});
    check();
    const id = setInterval(check, 3 * 60 * 1000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis); window.addEventListener('online', check);
    return () => { on = false; clearInterval(id); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', check); };
  }, []);
  if (!nueva) return null;
  const nuevaN = verN;
  async function actualizar() {
    if (NATIVO) { // la app nativa se actualiza instalando la APK nueva (enlace firmado: solo clientes)
      try { const r = await fetch(`${SERVIDOR}api.php?action=apkLink`, { credentials: 'include' }).then(x => x.json()); if (r.url) abrirAfuera(r.url); } catch { /* sin señal */ }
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
      <span className="upd-dot" /><span className="upd-txt">{NATIVO ? `Nueva versión de la app${nuevaN ? ` v${nuevaN}` : ''}` : `Nueva versión${nuevaN ? ` v${nuevaN}` : ''}`}</span>
      <button type="button" className="upd-btn" onClick={actualizar} disabled={busy}>
        <Icon name={NATIVO ? 'download' : 'rotr'} size={16} />{NATIVO ? 'Descargar' : busy ? 'Actualizando…' : 'Actualizar'}
      </button>
      <button type="button" className="upd-x" onClick={() => setNueva(null)} aria-label="Más tarde"><Icon name="close" size={16} /></button>
    </div>
  );
}
