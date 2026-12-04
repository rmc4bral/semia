// Compila src/ → public_html/script.js y public_html/style.css (node build.mjs)
import { build } from 'esbuild';
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'fs';
import { createHash } from 'crypto';
await build({
  entryPoints: ['src/main.jsx'], bundle: true, minify: true, format: 'iife', target: 'es2020',
  outfile: 'public_html/script.js', jsx: 'automatic', loader: { '.json': 'json' },
  define: { 'process.env.NODE_ENV': '"production"', __ACOPIA_N__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).acopiaVersion || '1.00') }, legalComments: 'none',
});
await build({
  entryPoints: ['src/tiff-entry.js'], bundle: true, minify: true, format: 'iife', target: 'es2020',
  outfile: 'public_html/tiff.js', legalComments: 'none',
});
await build({
  entryPoints: ['src/pdf-entry.js'], bundle: true, minify: true, format: 'iife', target: 'es2020',
  outfile: 'public_html/pdf.js', legalComments: 'none',
});
await build({
  entryPoints: ['src/informe-entry.js'], bundle: true, minify: true, format: 'iife', target: 'es2020',
  outfile: 'public_html/informe.js', legalComments: 'none',
  // jsPDF trae ayudantes opcionales (html2canvas, canvg, dompurify) que el informe no usa
  external: ['html2canvas', 'canvg', 'dompurify'],
});
copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', 'public_html/pdf.worker.js');
const leaflet = readFileSync('node_modules/leaflet/dist/leaflet.css', 'utf8');
writeFileSync('public_html/style.css', `/* Leaflet 1.9 (BSD-2) */\n${leaflet}\n${readFileSync('src/app.css', 'utf8')}`);
// Versión = huella de la app compilada: la app la compara con version.json para ofrecer «Actualizar»
const v = createHash('sha256').update(readFileSync('public_html/script.js')).update(readFileSync('public_html/style.css')).digest('hex').slice(0, 10);
// Número de versión para personas (v2.01): se cambia en package.json → acopiaVersion; lo usan la app, la web y la APK
const n = JSON.parse(readFileSync('package.json', 'utf8')).acopiaVersion || '1.00';
const idx = readFileSync('public_html/app.html', 'utf8')
  .replace(/style\.css(\?v=\w+)?"/, `style.css?v=${v}"`).replace(/script\.js(\?v=\w+)?"/, `script.js?v=${v}"`);
writeFileSync('public_html/app.html', idx);

// Sitio público: landing (/), legales y 404. Páginas estáticas livianas, sin React ni mapa, con el mismo diseño.
{
  const ui = readFileSync('src/ui.jsx', 'utf8');
  const logo = ui.match(/LOGO_PATH = '([^']+)'/)[1];
  const icon = n => { const m = ui.match(new RegExp(`\\n  ${n}: '([^']+)'`)); return m ? m[1] : ''; };
  const svg = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const shield = 'M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Zm-3 9 2 2 4-4';
  // surcos: curvas suaves y paralelas, como un lote arado visto de arriba
  let furrows = '';
  for (let i = 0; i < 26; i++) { const y = -60 + i * 38; furrows += `<path d="M-40 ${y} C 300 ${y - 70}, 760 ${y + 90}, 1240 ${y - 20}"/>`; }
  // secuencia del iPhone: capturas reales (tests/capturas.py en GitHub) con el punto que toca el dedo
  const caps = existsSync('src/capturas.json') ? JSON.parse(readFileSync('src/capturas.json', 'utf8')) : {};
  const TXT = {
    '01-inicio': [1, 'Tocá + para registrar una silobolsa'], '02-lote': [2, 'Elegí el lote: primero los más cercanos'],
    '03-cabecera': [3, 'En la cabecera, marcá el punto A con el GPS'], '04-cola': [4, 'En la cola de la bolsa, marcá el punto B'],
    '05-kilos': [5, 'Kilos con el teclado de Acopia, en toneladas al instante'], '06-ficha': [6, 'Variedad, humedad y prioridad de salida'],
    '07-guardada': [7, 'La bolsa queda sobre el borde del lote'], '08-cercanas': [8, 'Navegá por GPS hasta cualquier silobolsa'],
    '10-llegaste': [8, 'Aviso al llegar a la bolsa'],
  };
  const seq = Object.keys(caps).sort().filter(k => TXT[k] || k.startsWith('09-nav')).map(k => {
    const c = caps[k], nav = k.startsWith('09-nav'), [g, txt] = TXT[k] || [8, 'Rumbo y distancia en vivo'];
    return { s: k, g, c: txt, d: nav ? 650 : 2700, fast: nav || undefined, sb: c.sb, ink: c.ink, t: c.taps[0] };
  });
  const LEGAL_FECHA = '27 de noviembre de 2026';
  const base = readFileSync('src/landing.html', 'utf8')
    .replaceAll('__LOGO__', logo).replace('__FURROWS__', furrows)
    .replace('__IC_LOTS__', svg(icon('lots'))).replace('__IC_GPS__', svg(icon('gps'))).replace('__IC_ID__', svg(icon('silo')))
    .replace('__IC_NAV__', svg(icon('navi'))).replace('__IC_USERS__', svg(icon('users'))).replace('__IC_CHART__', svg(icon('chart'))).replace('__IC_SAFE__', svg(shield))
    .replaceAll('__ID__', 'LA36001').replace('__SEQ__', JSON.stringify(seq))
    .replace(/<style>([\s\S]*?)<\/style>/, (_, css) => `<style>${css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '').replace(/\s*([{}:;,>])\s*/g, '$1').replace(/;}/g, '}')}</style>`);
  const PAGES = [
    { out: 'index.html', path: '/', title: 'Acopia · Control preciso de tu Producción', desc: 'Registrá cada silobolsa en el lote correcto con el GPS del celular: ubicación, variedad, kilos, humedad y prioridad de salida. Probalo 10 días gratis.', preload: '<link rel="preload" href="/img/app/01-inicio.webp" as="image" type="image/webp">' },
    { out: 'privacidad.html', src: 'privacidad', path: '/privacidad', title: 'Política de privacidad · Acopia', desc: 'Qué datos trata Acopia, para qué los usa y cómo ejercer tus derechos según la Ley 25.326.' },
    { out: 'terminos.html', src: 'terminos', path: '/terminos', title: 'Términos y condiciones · Acopia', desc: 'Condiciones de uso del servicio Acopia para el registro y control de silobolsas.' },
    { out: 'cookies.html', src: 'cookies', path: '/cookies', title: 'Política de cookies · Acopia', desc: 'Acopia usa solo las cookies necesarias para iniciar sesión y recordar tus preferencias.' },
    { out: '404.html', src: '404', path: '/404', title: 'Página no encontrada · Acopia', desc: 'La página que buscás no existe.', robots: '<meta name="robots" content="noindex">' },
  ];
  for (const pg of PAGES) {
    let html = base.replace('__TITLE__', pg.title).replaceAll('__TITLE__', pg.title).replaceAll('__DESC__', pg.desc).replaceAll('__PATH__', pg.path)
      .replace('__ROBOTS__', pg.robots || '').replace('__PRELOAD__', pg.preload || '');
    if (pg.src) html = html.replace(/<!--MAIN-->[\s\S]*<!--\/MAIN-->/, readFileSync(`src/paginas/${pg.src}.html`, 'utf8').replaceAll('__FECHA__', LEGAL_FECHA));
    html = html.replace(/<!--\/?MAIN-->\n?/g, '');
    if (/__[A-Z_]+__/.test(html)) throw new Error(`${pg.out}: quedó un marcador sin reemplazar (${html.match(/__[A-Z_]+__/)[0]})`);
    writeFileSync(`public_html/${pg.out}`, html);
  }
}
// Íconos: la dirección lleva la huella del archivo, así el navegador toma el favicon nuevo apenas cambia
// (el servidor los guarda en caché por un año)
{
  const ICONS = ['favicon.svg', 'favicon-32.png', 'favicon-48.png', 'icon-192.png', 'icon-512.png', 'icon.svg'];
  const h = createHash('sha256'); ICONS.forEach(f => h.update(readFileSync(`public_html/${f}`)));
  const iv = h.digest('hex').slice(0, 8);
  const re = /(favicon\.svg|favicon-32\.png|favicon-48\.png|icon-192\.png|icon-512\.png|icon\.svg)(\?v=[0-9a-f]+)?(?=["'])/g;
  for (const f of ['app.html', 'index.html', 'privacidad.html', 'terminos.html', 'cookies.html', '404.html', 'manifest.json']) {
    const p = `public_html/${f}`; const t = readFileSync(p, 'utf8'); const n = t.replace(re, `$1?v=${iv}`);
    if (n !== t) writeFileSync(p, n);
  }
}
// Actualización de la app de Android sin instalar otra APK: los archivos de la app en un .zip que la app baja sola.
// Solo hace falta una APK nueva cuando cambia la parte nativa (permisos, plugins): package.json → acopiaApkMin.
{
  const { zipSync } = await import('fflate');
  const { readdirSync, statSync, rmSync, mkdirSync } = await import('fs');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')), apk = pkg.acopiaApkMin || n;
  const files = {}, T = new Date('2026-01-01T00:00:00Z'); // fecha fija: el mismo código da el mismo .zip
  const add = (rel, src) => { files[rel] = [new Uint8Array(readFileSync(src)), { mtime: T }]; };
  for (const f of ['script.js', 'style.css', 'informe.js', 'pdf.js', 'pdf.worker.js', 'tiff.js', 'favicon.svg', 'favicon-32.png', 'favicon-48.png', 'icon-192.png', 'icon-512.png', 'icon.svg'])
    if (existsSync(`public_html/${f}`)) add(f, `public_html/${f}`);
  const walk = (dir, skip) => readdirSync(dir).sort().forEach(x => { const p = `${dir}/${x}`; if (skip.some(r => p.startsWith(r))) return; statSync(p).isDirectory() ? walk(p, skip) : add(p.replace('public_html/', ''), p); });
  for (const d of ['fonts', 'img']) if (existsSync(`public_html/${d}`)) walk(`public_html/${d}`, ['public_html/img/app']); // las capturas de la landing no van
  files['index.html'] = [new TextEncoder().encode(readFileSync('public_html/app.html', 'utf8').replace(/<link rel="manifest"[^>]*>\s*/, '')), { mtime: T }];
  const zip = zipSync(Object.fromEntries(Object.keys(files).sort().map(k => [k, files[k]])), { level: 9 });
  rmSync('public_html/actualizacion', { recursive: true, force: true }); mkdirSync('public_html/actualizacion');
  const nombre = `actualizacion/app-${v}.zip`; writeFileSync(`public_html/${nombre}`, zip);
  const sum = createHash('sha256').update(zip).digest('hex');
  writeFileSync('public_html/version.json', JSON.stringify({ v, n, apk, zip: nombre, sha256: sum }) + '\n');
}
console.log('build ok · versión', v);
