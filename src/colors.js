// Colores por variedad: el verde de la marca queda para Soja (el grano principal) y cada
// grano conocido tiene su tono fijo; las variedades propias de la empresa siguen la rueda.
// Tonos medios: se leen igual sobre el tema claro, el oscuro y el satélite.
const FIJOS = { soja: '#7DC242', 'maíz': '#F2B33B', maiz: '#F2B33B', trigo: '#E8743B', girasol: '#A578F2', sorgo: '#E8679B', cebada: '#2BB5A3' };
const RUEDA = ['#4C8DF6', '#2BB5A3', '#A578F2', '#E8679B', '#F2B33B', '#E8743B', '#8FA3B0'];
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
