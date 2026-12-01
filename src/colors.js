// Colores por variedad (paleta limpia y actual, sin naranjas ni marrones): el verde de la marca queda para Soja y cada
// grano conocido tiene su tono fijo; las variedades propias de la empresa siguen la rueda.
// Tonos medios: se leen igual sobre el tema claro, el oscuro y el satélite.
const FIJOS = { soja: '#7DC242', 'maíz': '#FACC15', maiz: '#FACC15', trigo: '#38BDF8', girasol: '#A78BFA', sorgo: '#F472B6', cebada: '#2DD4BF' };
const RUEDA = ['#818CF8', '#34D399', '#60A5FA', '#E879F9', '#22D3EE', '#A3E635', '#94A3B8'];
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
