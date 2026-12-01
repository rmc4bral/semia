// Clima del campo: ícono + temperatura, como un widget. Datos de Open-Meteo (sin clave), según el GPS o los lotes.
import React, { useEffect, useState } from 'react';

const CLOUD = 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 11.1 3.5 3.5 0 0 0 7 18Z';
const CLOUD_UP = 'M7 15h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 8.1 3.5 3.5 0 0 0 7 15Z';
const ICONOS = {
  sol: <><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>,
  luna: <path d="M19.5 14.6A7.8 7.8 0 0 1 9.4 4.5a7.8 7.8 0 1 0 10.1 10.1Z" />,
  // sol asomando detrás de una nube (como el ejemplo)
  solNube: <><path d="M9.2 3v1.6M3.4 8.8H5M4.9 4.5l1.1 1.1M13.5 4.5l-1.1 1.1" /><path d="M6.4 11.2a3.6 3.6 0 0 1 6.5-3" /><path d="M8 20h9a3.5 3.5 0 0 0 .5-6.96A5.2 5.2 0 0 0 7.6 13.9 3.1 3.1 0 0 0 8 20Z" /></>,
  lunaNube: <><path d="M12.6 6.6A4 4 0 0 1 7.4 11.8a4 4 0 0 0 5.2-5.2Z" /><path d="M8 20h9a3.5 3.5 0 0 0 .5-6.96A5.2 5.2 0 0 0 7.6 13.9 3.1 3.1 0 0 0 8 20Z" /></>,
  nube: <path d={CLOUD} />,
  niebla: <><path d={CLOUD_UP} /><path d="M5 18.5h14M7 21h10" /></>,
  llovizna: <><path d={CLOUD_UP} /><path d="M9 18.2v.6M13 18.2v.6M11 20.6v.6M15 20.6v.6" /></>,
  lluvia: <><path d={CLOUD_UP} /><path d="M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3" /></>,
  nieve: <><path d={CLOUD_UP} /><path d="M8.5 18.6h.01M12 20.4h.01M15.5 18.6h.01M10 21.8h.01M14 21.8h.01" /></>,
  tormenta: <><path d={CLOUD_UP} /><path d="M12.5 15.5 10.2 19h3.4l-2 3.3" /></>,
  viento: <path d="M3 8.5h11a2.5 2.5 0 1 0-2.5-2.5M3 12.5h15a2.5 2.5 0 1 1-2.5 2.5M3 16.5h8" />,
};

// códigos del tiempo (OMM) → ícono y descripción
function estado(code, dia) {
  if (code === 0) return dia ? ['sol', 'Despejado'] : ['luna', 'Despejado'];
  if (code === 1 || code === 2) return dia ? ['solNube', 'Parcialmente nublado'] : ['lunaNube', 'Parcialmente nublado'];
  if (code === 3) return ['nube', 'Nublado'];
  if (code === 45 || code === 48) return ['niebla', 'Niebla'];
  if (code >= 51 && code <= 57) return ['llovizna', 'Llovizna'];
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return ['lluvia', code >= 65 || code === 82 ? 'Lluvia fuerte' : 'Lluvia'];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['nieve', 'Nieve'];
  if (code >= 95) return ['tormenta', 'Tormenta eléctrica'];
  return ['nube', 'Nublado'];
}

const CADA = 20 * 60 * 1000; // se actualiza cada 20 minutos
const LS = 'acopia.clima';

export function Clima({ lat, lng }) {
  const [c, setC] = useState(() => { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch { return null; } });
  const key = lat != null && lng != null ? `${lat.toFixed(2)},${lng.toFixed(2)}` : null;
  useEffect(() => {
    if (!key) return undefined;
    let on = true;
    const cargar = async () => {
      try {
        const prev = JSON.parse(localStorage.getItem(LS) || 'null');
        if (prev && prev.key === key && Date.now() - prev.ts < CADA) { if (on) setC(prev); return; }
        const [la, lo] = key.split(',');
        const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=temperature_2m,weather_code,is_day,wind_speed_10m&wind_speed_unit=kmh&timezone=auto`);
        if (!r.ok) return;
        const cur = (await r.json()).current; if (!cur) return;
        const v = { key, ts: Date.now(), t: Math.round(cur.temperature_2m), code: cur.weather_code, dia: cur.is_day === 1, viento: Math.round(cur.wind_speed_10m) };
        try { localStorage.setItem(LS, JSON.stringify(v)); } catch { /* sin espacio */ }
        if (on) setC(v);
      } catch { /* sin señal: queda el último dato */ }
    };
    cargar();
    const id = setInterval(() => { if (!document.hidden) cargar(); }, CADA);
    return () => { on = false; clearInterval(id); };
  }, [key]);
  if (!c || !Number.isFinite(c.t)) return null;
  const [ic, txt] = estado(c.code, c.dia);
  const ventoso = c.viento >= 30;
  const titulo = `${txt} · ${c.t} °C · viento ${c.viento} km/h`;
  return (
    <span className="clima" title={titulo} aria-label={titulo} role="img">
      <svg className={`clima-ic is-${ic}`} viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONOS[ic]}</svg>
      <b className="clima-t">{c.t}<sup>°C</sup></b>
      {ventoso && <svg className="clima-ic is-viento" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONOS.viento}</svg>}
    </span>
  );
}
