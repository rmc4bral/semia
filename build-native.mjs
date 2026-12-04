// acopia · prepara los archivos de la app nativa de Android (Capacitor) en native-www/
// La app corre desde estos archivos (dentro del teléfono) y solo pide los datos a https://acopia.app.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs';
const out = 'native-www';
rmSync(out, { recursive: true, force: true }); mkdirSync(out);
const files = ['script.js', 'style.css', 'informe.js', 'pdf.js', 'pdf.worker.js', 'tiff.js', 'version.json', 'favicon.svg', 'favicon-32.png', 'favicon-48.png', 'icon-192.png', 'icon-512.png', 'icon.svg'];
for (const f of files) if (existsSync(`public_html/${f}`)) cpSync(`public_html/${f}`, `${out}/${f}`);
for (const d of ['fonts', 'img']) if (existsSync(`public_html/${d}`)) cpSync(`public_html/${d}`, `${out}/${d}`, { recursive: true, filter: p => !p.replace(/\\/g, '/').includes('public_html/img/app') }); // las capturas de la landing no van
// la entrada de la app es app.html (index.html del sitio es la página de presentación)
let html = readFileSync('public_html/app.html', 'utf8').replace(/<link rel="manifest"[^>]*>\s*/, '');
writeFileSync(`${out}/index.html`, html);
console.log('native-www listo ·', JSON.parse(readFileSync(`${out}/version.json`, 'utf8')).v);
