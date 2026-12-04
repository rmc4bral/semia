// acopia · ubicación de silobolsa por GPS
// Rápido (predeterminado): un punto a la mitad de la bolsa. Preciso: cabecera (A) y cola (B).
import React, { useEffect, useRef, useState } from 'react';
import { Icon, Button, Segmented, fmtNum } from './ui.jsx';
import { metersBetween, pointInPoly, snapToBorder, locateLot } from './geo.js';

// Promedia lecturas durante unos segundos (descarta las de peor precisión)
export function measurePoint(ms = 5000, onTick = () => {}, fallback = null) {
  return new Promise((res, rej) => {
    if (!('geolocation' in navigator)) return rej(new Error('Este dispositivo no tiene GPS disponible'));
    const reads = [], t0 = Date.now();
    const id = navigator.geolocation.watchPosition(
      p => { reads.push({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy || 99 }); },
      e => { if (e.code === 1) { stop(); rej(new Error('Permiso de ubicación denegado')); } },
      { enableHighAccuracy: true, maximumAge: 0, timeout: ms + 4000 });
    const tick = setInterval(() => onTick({ pct: Math.min(100, ((Date.now() - t0) / ms) * 100), n: reads.length }), 150);
    const tm = setTimeout(finish, ms);
    function stop() { navigator.geolocation.clearWatch(id); clearInterval(tick); clearTimeout(tm); }
    function finish() {
      stop();
      if (!reads.length && fallback && Date.now() - fallback.ts < 10000) reads.push(fallback);
      if (!reads.length) return rej(new Error('No se obtuvo señal GPS. Reintentá al aire libre.'));
      const best = Math.min(...reads.map(r => r.acc));
      const use = reads.filter(r => r.acc <= Math.max(best * 1.5, best + 2));
      let w = 0, la = 0, lo = 0;
      use.forEach(r => { const k = 1 / Math.max(r.acc, 1) ** 2; w += k; la += r.lat * k; lo += r.lng * k; });
      res({ lat: +(la / w).toFixed(7), lng: +(lo / w).toFixed(7), acc: Math.round(best * 10) / 10, n: use.length, at: new Date().toISOString() });
    }
  });
}

const accClass = a => (a == null ? 'is-off' : a <= 5 ? 'is-good' : a <= 15 ? 'is-mid' : 'is-bad');

// Distancia del punto vivo al contorno del lote elegido (las bolsas suelen ir sobre el contorno)
// tocar el indicador del GPS lo reinicia (fuerza una ubicación nueva)
export const reiniciarGps = () => { try { window.dispatchEvent(new Event('acopia:gps-reiniciar')); } catch { /* */ } };

export function borderInfo(ll, lot, geo) {
  if (!ll || !lot || !geo) return null;
  const p = geo.toMap(ll.lat, ll.lng), sn = snapToBorder(p, lot.poly);
  return { m: sn.dist * (geo.metersPerUnit || 1), inside: pointInPoly(p, lot.poly) };
}

export function GpsCapture({ modo = 'rapido', near: vecinas = [], fix, gpsErr, lots = [], secDe = () => '', geo, lotId, onLot, noGps, onPickMap, onCancel, onDone, onProgress }) {
  const [a, setA] = useState(null), [busy, setBusy] = useState(null), [err, setErr] = useState(null), [forma, setForma] = useState(modo);
  const rapido = forma === 'rapido';
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { onProgress?.({ a, b: null }); }, [a]); // eslint-disable-line
  const live = fix && Date.now() - fix.ts < 20000 ? fix : null;
  const lot = lots.find(l => l.id === lotId) || null;
  const step = !lot ? 0 : a ? 2 : 1;
  const dist = a && live ? metersBetween([a.lat, a.lng], [live.lat, live.lng]) : null;
  // lotes ordenados por distancia al GPS (0 = estás adentro): ayuda, el supervisor siempre confirma
  const mpu = geo?.metersPerUnit || 1;
  const near = live && geo && lots.length ? (() => {
    const p = geo.toMap(live.lat, live.lng);
    return lots.map(l => ({ l, d: pointInPoly(p, l.poly) ? 0 : snapToBorder(p, l.poly).dist * mpu }))
      .sort((x, y) => x.d - y.d).filter(x => x.d < 3000).slice(0, 3);
  })() : [];
  const sug = near[0]?.l.id || null;
  // si estás dentro de un lote (o pegado a su borde) la app lo elige sola; «cambiar» deja elegir a mano
  const [manual, setManual] = useState(false), [todos, setTodos] = useState(false);
  // mientras no empezaste a medir, el lote acompaña tu ubicación (si caminás hacia otro lote, cambia solo)
  useEffect(() => {
    if (manual || a || busy || !near[0]) return;
    const n0 = near[0], tol = Math.max(25, (live?.acc || 0) * 1.5);
    if (n0.d <= tol && n0.l.id !== lotId) onLot(n0.l.id);
  }, [sug, near[0]?.d, manual, a, busy, live?.acc]); // eslint-disable-line
  const nearIds = new Set(near.map(n => n.l.id));
  const bi = step > 0 ? borderInfo(live, lot, geo) : null;
  const fmtD = d => (d === 0 ? 'Estás adentro' : d < 1000 ? `a ${fmtNum(d)} m` : `a ${fmtNum(d / 1000, 1)} km`);

  async function mark() {
    setErr(null); setBusy({ pct: 0, n: 0 });
    try {
      const p = await measurePoint(5000, t => alive.current && setBusy(t), live);
      if (!alive.current) return;
      setBusy(null);
      if (rapido) onDone(p, null, lot.id); else if (!a) setA(p); else onDone(a, p, lot.id);
    } catch (e) { if (alive.current) { setBusy(null); setErr(e.message); } }
  }

  if (step === 0) {
    const all = [...lots].sort((x, y) => (+x.num || 0) - (+y.num || 0));
    return (
      <div className="cap-sheet" role="dialog" aria-label="Elegir lote de la silobolsa">
        <div className="cap-top">
          <span className="cap-step">{noGps || rapido ? 'Paso 1 de 2' : 'Paso 1 de 3'}</span>
          {!noGps && <button type="button" className={`cap-acc ${accClass(live?.acc)}`} onClick={reiniciarGps} title="Reiniciar el GPS" aria-label="Reiniciar el GPS"><Icon name="gps" size={14} />{live ? `±${fmtNum(live.acc)} m` : gpsErr || 'Buscando GPS…'}<Icon name="rotr" size={13} className="cap-acc-re" /></button>}
        </div>
        <h2 className="cap-title">¿En qué lote está la bolsa?</h2>
        {near.length > 0 && (
          // los lotes más cercanos: el tuyo al medio, los próximos a los costados
          <div className="cap-trio">
            {[near[1], near[0], near[2]].map((n, k) => n ? (
              <button type="button" key={n.l.id} className={`cap-ring ${k === 1 ? 'is-cur' : ''}`} onClick={() => onLot(n.l.id)}
                aria-label={`Lote ${n.l.num}${secDe(n.l) ? ` de ${secDe(n.l)}` : ''}, ${fmtD(n.d)}`}>
                <b>{n.l.num}</b><span>{k === 1 ? (n.d === 0 ? 'Lote actual' : 'Más cerca') : 'Próximo'}</span>
              </button>
            ) : <span key={`v${k}`} className="cap-ring is-empty" aria-hidden="true" />)}
          </div>
        )}
        {lots.length ? (() => {
          // la sección donde estás primero; «Ver más» abre el resto de los lotes y secciones
          const secs = [...new Set(all.map(l => secDe(l)))], s0 = near[0] ? secDe(near[0].l) : secs[0];
          const orden = [s0, ...secs.filter(x => x !== s0)], LIM = 12;
          const vis = todos ? orden : [s0];
          // compacta: 2 filas que incluyen el lote sugerido (la fila de arriba y la suya)
          const ventana = list => {
            if (todos || list.length <= LIM) return list;
            const i = Math.max(0, list.findIndex(l => l.id === sug)), ini = Math.max(0, Math.min(list.length - LIM, Math.floor(i / 6) * 6 - 6));
            return list.slice(ini, ini + LIM);
          };
          const hay = todos ? false : all.length > Math.min(LIM, all.filter(l => secDe(l) === s0).length);
          return <>
            {!near.length && <span className="cap-sec">{noGps ? 'Lotes' : 'Lotes · esperando tu ubicación'}</span>}
            <div className={`cap-grid ${todos ? 'is-all' : ''}`}>
              {vis.map(sec => (
                <div key={sec || '_'} className="cap-lots-sec">
                  {sec && <span className="cap-sec-sub">{sec}</span>}
                  <div className="cap-lots" role="radiogroup" aria-label={sec ? `Lotes de ${sec}` : 'Todos los lotes'}>
                    {ventana(all.filter(l => secDe(l) === sec)).map(l => (
                      <button type="button" key={l.id} role="radio" aria-checked="false" className={`cap-lot ${l.id === sug ? 'is-sug' : nearIds.has(l.id) ? 'is-near' : ''}`} onClick={() => onLot(l.id)} aria-label={`Lote ${l.num}${sec ? ` de ${sec}` : ''}`}>
                        <b>{l.num}</b>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {hay && <button type="button" className="cap-mas" onClick={() => setTodos(true)}>Ver más</button>}
          </>;
        })() : <p className="form-err"><Icon name="alert" size={16} />No hay lotes con número cargados.</p>}
        <div className="cap-foot"><Button variant="ghost" onClick={onCancel}>Cancelar</Button></div>
      </div>
    );
  }

  return (
    <div className="cap-sheet" role="dialog" aria-label="Ubicar silobolsa por GPS">
      <div className="cap-top">
        <span className="cap-step">{noGps || rapido ? 'Paso 2 de 2' : `Paso ${step + 1} de 3`}</span>
        <button type="button" className="cap-lot-chip" onClick={() => { setA(null); setManual(true); onLot(null); }} disabled={!!busy} aria-label={`Lote ${lot.num}, cambiar`}>Lote <b>{lot.num}</b><span>cambiar</span></button>
        {!noGps && <button type="button" className={`cap-acc ${accClass(live?.acc)}`} onClick={reiniciarGps} title="Reiniciar el GPS" aria-label="Reiniciar el GPS"><Icon name="gps" size={14} />{live ? `±${fmtNum(live.acc)} m` : gpsErr || 'Buscando GPS…'}<Icon name="rotr" size={13} className="cap-acc-re" /></button>}
      </div>
      <p className="cap-where"><Icon name="pin" size={14} />{secDe(lot) ? <><b>{secDe(lot)}</b> · </> : null}Lote {lot.num}{manual ? '' : ' · detectado por tu ubicación'}</p>
      {noGps ? <>
        <h2 className="cap-title">Tocá en el mapa dónde está la bolsa</h2>
        <p className="cap-sub">Sin GPS: marcá el punto sobre el contorno del lote {lot.num}.</p>
        <button type="button" className="cap-btn" onClick={() => onPickMap(lot.id)}><span className="cap-btn-txt"><Icon name="pin" size={20} />Marcar en el mapa</span></button>
      </> : <>
        {step === 1 && <div className="cap-modo"><Segmented size="sm" value={forma} onChange={setForma} options={[{ value: 'rapido', label: 'Rápido' }, { value: 'preciso', label: 'Preciso' }]} /></div>}
        <h2 className="cap-title">{rapido ? 'Parate a la mitad de la bolsa' : step === 1 ? 'Parate en la cabecera de la bolsa' : 'Andá hasta la cola de la bolsa'}</h2>
        {rapido ? (
          <p className="cap-sub">Un solo punto, idealmente en el centro: en una bolsa de 60 m, a los 30 m de la cabecera. Quedate quieto: se toman lecturas durante 5 segundos.</p>
        ) : step === 1 ? (
          <p className="cap-sub">Quedate quieto junto a un extremo. Se toman lecturas durante 5 segundos y se promedian.</p>
        ) : (
          <div className="cap-dist">
            <b>{dist != null ? fmtNum(dist) : '—'}<small> m</small></b>
            <span>desde la cabecera · A ±{fmtNum(a.acc)} m</span>
          </div>
        )}
        {bi && (() => {
          // con señal débil el punto puede «saltar»: solo se avisa si la distancia supera claramente el margen de error
          const lejos = !bi.inside && bi.m > Math.max(40, (live?.acc || 0) * 2);
          return <p className={`cap-border ${lejos ? 'is-far' : ''}`}><Icon name="lots" size={14} />{lejos ? `Estás a ${fmtNum(bi.m)} m afuera del lote ${lot.num}: revisá el lote elegido` : !bi.inside && bi.m > 40 ? `A unos ${fmtNum(bi.m)} m del lote ${lot.num} (la señal tiene ±${fmtNum(live?.acc || 0)} m)` : `A ${fmtNum(bi.m)} m del contorno del lote ${lot.num}`}</p>;
        })()}
        {vecinas.length > 0 && <p className="cap-border"><Icon name="silo" size={14} />Bolsa vecina: <b className="mono">{vecinas[0].id}</b>&nbsp;a {vecinas[0].d < 1000 ? `${fmtNum(vecinas[0].d)} m` : `${fmtNum(vecinas[0].d / 1000, 1)} km`}{vecinas[1] ? ` · ${vecinas[1].id} a ${fmtNum(vecinas[1].d)} m` : ''}</p>}
        {live && live.acc > 15 && !busy && <p className="cap-warn"><Icon name="alert" size={14} />Señal débil: esperá unos segundos al aire libre para mejorar la precisión.</p>}
        {err && <div className="form-err"><Icon name="alert" size={16} />{err}</div>}
        <button type="button" className="cap-btn" onClick={mark} disabled={!!busy}>
          {busy && <span className="cap-btn-fill" style={{ width: `${busy.pct}%` }} />}
          <span className="cap-btn-txt"><Icon name="pin" size={20} />{busy ? `Midiendo… ${busy.n} lectura${busy.n === 1 ? '' : 's'}` : rapido ? 'Marcar la bolsa' : step === 1 ? 'Marcar cabecera (A)' : 'Marcar cola (B)'}</span>
        </button>
      </>}
      <div className="cap-foot">
        <Button variant="ghost" onClick={onCancel} disabled={!!busy}>Cancelar</Button>
        {step === 2 && <Button variant="ghost" onClick={() => setA(null)} disabled={!!busy}>Rehacer A</Button>}
        {step === 2 && <Button onClick={() => onDone(a, null, lot.id)} disabled={!!busy}>Solo un punto</Button>}
      </div>
    </div>
  );
}
