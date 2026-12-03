// Colores por variedad · paleta «Alto contraste» (elegida por el usuario): tonos saturados y brillantes, sin pasteles,
// marrones (Maíz naranja y Sorgo rojo, a pedido); resaltan sobre el satélite y el tema oscuro. Cada grano conocido tiene su tono fijo;
// las variedades propias de la empresa siguen la rueda (también saturada). Soja en verde oscuro y Trigo en azul, a pedido.
const FIJOS = { soja: '#2E9E46', 'maíz': '#FF8A00', maiz: '#FF8A00', trigo: '#1F5FE0', girasol: '#B15CFF', sorgo: '#FF2E2E', cebada: '#00E0B8' };
const RUEDA = ['#4D7CFF', '#00D084', '#FF5CDB', '#00D4E8', '#D4F000', '#7C5CFF', '#9AA5B1'];
export const SIN_GRANO = '#8A8A8A';
export function varColor(grano, state) {
  if (!grano || grano === 'Sin grano') return SIN_GRANO;
  const k = String(grano).trim().toLowerCase();
  if (FIJOS[k]) return FIJOS[k];
  const lista = [...(Array.isArray(state?.variedades) ? state.variedades : []), ...((state?.silos || []).map(s => s.grano).filter(Boolean))]
    .map(v => String(v).trim().toLowerCase()).filter((v, i, a) => !FIJOS[v] && a.indexOf(v) === i);
  const i = lista.indexOf(k);
  return RUEDA[(i < 0 ? [...k].reduce((a, c) => a + c.charCodeAt(0), 0) : i) % RUEDA.length];
}

// Ícono de cada grano (trazo de 1,8 sobre una grilla de 24): se dibuja en el color de la variedad
const ICONOS = {
  soja: '<path d="M7 18.5c-2.2-2.2-.6-7 3.2-10.8S19 2.3 20.6 4c1.7 1.7-.4 6.1-4.2 9.9S9.2 20.7 7 18.5Z"/><circle cx="10.2" cy="14.6" r="1.4"/><circle cx="13.5" cy="11.3" r="1.4"/><circle cx="16.7" cy="8" r="1.4"/><path d="M6.6 19 3.5 21"/>',
  maiz: '<path d="M12 3c2.8 0 4.2 3.6 4.2 8.2S14.8 20 12 20s-4.2-4.2-4.2-8.8S9.2 3 12 3Z"/><path d="M9.5 8h5M8.9 11.3h6.2M9.3 14.6h5.4M12 4v15"/><path d="M8 13c-3 .8-4.4 3.5-4 7.5 2.5-.3 5.5-1.5 8-.5M16 13c3 .8 4.4 3.5 4 7.5-2.5-.3-5.5-1.5-8-.5"/>',
  trigo: '<path d="M12 22V8"/><path d="M12 8c0-2.5 1-4 3-5 0 2.5-1 4-3 5Zm0 0c0-2.5-1-4-3-5 0 2.5 1 4 3 5Z"/><path d="M12 13c1.8-.4 3.6-1.8 4-4-1.8.4-3.6 1.8-4 4Zm0 0c-1.8-.4-3.6-1.8-4-4 1.8.4 3.6 1.8 4 4Z"/><path d="M12 18c1.8-.4 3.6-1.8 4-4-1.8.4-3.6 1.8-4 4Zm0 0c-1.8-.4-3.6-1.8-4-4 1.8.4 3.6 1.8 4 4Z"/>',
  girasol: '<circle cx="12" cy="10" r="3"/><path d="M12 3.5v2M12 14.5v2M5.5 10h2M16.5 10h2M7.4 5.4l1.4 1.4M15.2 13.2l1.4 1.4M7.4 14.6l1.4-1.4M15.2 6.8l1.4-1.4"/><path d="M12 16.5V22M12 19.5c-1.5-1.6-3.3-2-5-1.5 1 1.6 2.8 2.2 5 1.5Z"/>',
  sorgo: '<path d="M12 22V12"/><circle cx="12" cy="5" r="1.6"/><circle cx="9.2" cy="7.6" r="1.6"/><circle cx="14.8" cy="7.6" r="1.6"/><circle cx="12" cy="9.8" r="1.6"/><circle cx="9.5" cy="12" r="1.3"/><circle cx="14.5" cy="12" r="1.3"/>',
  cebada: '<path d="M12 22V9"/><path d="M12 9c-1.6-1.2-2-3-1.6-5M12 9c1.6-1.2 2-3 1.6-5M12 13c-1.8-.6-3-2.2-3.2-4.2M12 13c1.8-.6 3-2.2 3.2-4.2M12 17c-1.8-.6-3-2.2-3.2-4.2M12 17c1.8-.6 3-2.2 3.2-4.2"/><path d="M10.4 4 9.5 1.5M13.6 4l.9-2.5"/>',
  semilla: '<path d="M12 3c4 3.5 6 7 6 10a6 6 0 0 1-12 0c0-3 2-6.5 6-10Z"/><path d="M12 9v9"/>',
};
export function varIcon(grano, size = 16) {
  const k = String(grano || '').trim().toLowerCase().replace('í', 'i');
  const d = ICONOS[k] || ICONOS.semilla;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

// Marcadores del mapa · paleta «Monocromo» (F, elegida por el usuario): todas las bolsas son un círculo blanco
// y la variedad se distingue por su inicial. Si dos variedades empiezan igual, la segunda suma una letra (Soja S, Sorgo Sr).
const INICIALES = { soja: 'S', 'maíz': 'M', maiz: 'M', trigo: 'T', girasol: 'G', sorgo: 'Sr', cebada: 'C' };
export function varInicial(grano, state) {
  if (!grano || grano === 'Sin grano') return '·';
  const k = String(grano).trim().toLowerCase();
  if (INICIALES[k]) return INICIALES[k];
  const usadas = new Set(Object.values(INICIALES));
  const lista = [...(Array.isArray(state?.variedades) ? state.variedades : []), ...((state?.silos || []).map(s => s.grano).filter(Boolean))]
    .map(v => String(v).trim()).filter((v, i, a) => !INICIALES[v.toLowerCase()] && a.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
  for (const v of lista) {
    const w = v.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '');
    let ini = (w[0] || '?').toUpperCase();
    for (let j = 1; usadas.has(ini) && j < w.length; j++) ini = w[0].toUpperCase() + w[j].toLowerCase();
    usadas.add(ini);
    if (v.toLowerCase() === k) return ini;
  }
  return (String(grano).trim()[0] || '?').toUpperCase();
}
