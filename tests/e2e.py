"""Prueba de punta a punta sin capturas: python3 tests/e2e.py <url_servidor> <carpeta_servidor>"""
import json, time, sys, shutil, pathlib, numpy as np
from playwright.sync_api import sync_playwright

URL = sys.argv[1]; SRV = pathlib.Path(sys.argv[2]); ROOT = pathlib.Path(__file__).resolve().parents[1]
shutil.copy(ROOT / 'public_html/data.seed.json', SRV / 'data.json')
for f in (SRV / 'uploads').glob('*.jpg'): f.unlink()
data = json.loads((ROOT / 'public_html/data.seed.json').read_text())
CORN = {'NO': (-35.9, -60.42), 'NE': (-35.9025, -60.33), 'SE': (-35.995, -60.333), 'SO': (-35.992, -60.425)}
CK = ['NO', 'NE', 'SE', 'SO']
src = [p['map'] for p in data['georef']['points']]; dst = [(CORN[k][1], CORN[k][0]) for k in CK]
A = []; b = []
for (x, y), (u, v) in zip(src, dst):
    A += [[x, y, 1, 0, 0, 0, -u*x, -u*y], [0, 0, 0, x, y, 1, -v*x, -v*y]]; b += [u, v]
h = np.linalg.solve(np.array(A), np.array(b)); H = np.append(h, 1).reshape(3, 3)
def dborde(p, poly):
    """distancia de un punto al contorno de un polígono (unidades del plano)"""
    best = 1e18
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        dx, dy = b[0] - a[0], b[1] - a[1]; L2 = dx * dx + dy * dy or 1
        k = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
        best = min(best, ((p[0] - a[0] - dx * k) ** 2 + (p[1] - a[1] - dy * k) ** 2) ** .5)
    return best

def latlng(p):
    w = H[2] @ [p[0], p[1], 1]; return ((H[1] @ [p[0], p[1], 1]) / w, (H[0] @ [p[0], p[1], 1]) / w)
lot16 = next(l for l in data['lots'] if l['num'] == 16)

# GeoTIFF de prueba en UTM 21S (EPSG:32721) que cubre el campo, y una imagen común
import pyproj, tifffile
TMP = pathlib.Path(SRV).parent
to_utm = pyproj.Transformer.from_crs(4326, 32721, always_xy=True); to_ll = pyproj.Transformer.from_crs(32721, 4326, always_xy=True)
X0, Y0 = to_utm.transform(-60.43, -35.89); PX = 5.0; TW, TH = 2400, 2200
arr = np.zeros((TH, TW, 4), np.uint8); yy, xx = np.mgrid[0:TH, 0:TW]
arr[..., 0] = (xx * 255 // TW); arr[..., 1] = 140; arr[..., 2] = (yy * 255 // TH); arr[..., 3] = 255; arr[:20, :, 3] = 0
gk = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32721]
TIF = TMP / 'vuelo_utm21s.tif'
tifffile.imwrite(TIF, arr, photometric='rgb', extrasamples=['unassalpha'], tile=(256, 256), compression='zlib',
  extratags=[(33550, 'd', 3, (PX, PX, 0.0), False), (33922, 'd', 6, (0, 0, 0, X0, Y0, 0), False), (34735, 'H', len(gk), gk, False)], datetime='2026:10:20 11:30:00')
EXP = [to_ll.transform(X0 + i * PX, Y0 - j * PX)[::-1] for i, j in [(0, 0), (TW, 0), (TW, TH), (0, TH)]]
from PIL import Image as _I
PNG = TMP / 'croquis.png'; _I.new('RGB', (600, 400), (120, 160, 90)).save(PNG)
PDF = TMP / 'plano.pdf'; _I.new('RGB', (900, 600), (200, 190, 150)).save(PDF, 'PDF', resolution=100)
def mdist(a, b): return np.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * np.cos(np.radians(a[0])))

ok = 0; errs = []
def check(c, m):
    global ok
    if c:
        ok += 1
        if __import__('os').environ.get('E2E_V'): print('ok:', m)
    else: errs.append(m); print('FALLA:', m)

IGNORE = ('arcgisonline', 'fonts.g', 'ERR_INTERNET_DISCONNECTED', 'ERR_NAME_NOT_RESOLVED', 'Failed to load resource', 'ERR_TUNNEL', 'ERR_CONNECTION')
def watch(page, bucket):
    page.on('console', lambda m: m.type == 'error' and not any(s in m.text for s in IGNORE) and bucket.append(m.text))
    page.on('pageerror', lambda e: bucket.append(str(e)))


def set_kg(page, kg, tag=''):
    # celular: teclado numérico propio; computadora: se escribe en el campo
    inp = page.locator('.modal .num-input').first
    if inp.get_attribute('readonly') is not None:
        inp.click(); page.wait_for_selector('.kb-num')
        for k in [c for c in kg if c.isdigit()]: page.click(f'.kb-num .kb-key[data-k="{k}"]')
        conv = page.inner_text('.kb-conv')
        check(conv.startswith('= ') and conv.endswith(' t'), f'{tag} teclado numérico: conversión a toneladas en vivo ({conv})')
        page.click('.kb-done'); page.wait_for_selector('.kb-num', state='detached')
    else:
        inp.fill(kg)

def set_text(page, sel, text):
    ta = page.locator(sel).first
    if ta.get_attribute('readonly') is not None:
        ta.click(); page.wait_for_selector('.kb-text')
        for ch in text:
            if ch == ' ': page.click('.kb-text .kb-key[data-k="space"]')
            elif ch.isdigit():
                page.click('.kb-text .kb-key[data-k="num"]'); page.click(f'.kb-text .kb-key[data-k="{ch}"]'); page.click('.kb-text .kb-key[data-k="abc"]')
            else: page.click(f'.kb-text .kb-key[data-k="{ch.lower()}"]')
        page.click('.kb-bar-btn.is-done'); page.wait_for_selector('.kb-text', state='detached')
    else:
        ta.fill(text)

def layout_checks(page, tag):
    r = page.evaluate("""() => { const q=s=>document.querySelector(s)?.getBoundingClientRect();
      return {sw: document.documentElement.scrollWidth, iw: innerWidth, ih: innerHeight, card: q('.map-card'), nav: q('.nav'), main: q('.main'), dash: q('.dash'),
        selects: document.querySelectorAll('select, input[type=date], input[type=number]').length,
        loose: [...document.querySelectorAll('.input')].filter(e=>!e.closest('.field')).length }; }""")
    check(r['sw'] <= r['iw'], f'{tag}: sin desborde horizontal')
    check(r['selects'] == 0, f'{tag}: sin controles nativos')
    check(r['loose'] == 0, f'{tag}: todo campo con etiqueta')
    if r['card']:
        check(r['card']['bottom'] <= r['main']['bottom'] + 0.5, f'{tag}: el mapa no pisa la barra')
        check(r['main']['bottom'] - r['card']['bottom'] < 20, f'{tag}: el mapa ocupa todo el alto ({r["main"]["bottom"] - r["card"]["bottom"]:.0f}px libres)')

def mapas(pg):
    """Mapas del administrador: pestaña en escritorio; en el celular se entra desde Perfil."""
    nb = pg.locator('.nav button:has-text("Mapas")')
    if nb.count() and nb.first.is_visible(): nb.first.click()
    else:
        pg.click('.avatar-btn'); pg.wait_for_selector('.set-link'); pg.click('.set-link:has-text("Mapas")')
    pg.wait_for_timeout(300)

def ajustes(pg):
    """Ajustes del administrador: pestaña en escritorio; en el celular se entra desde Perfil."""
    nb = pg.locator('.nav button:has-text("Ajustes")')
    if nb.count() and nb.first.is_visible(): nb.first.click()
    else:
        pg.click('.avatar-btn'); pg.wait_for_selector('.set-link'); pg.click('.set-link:has-text("Ajustes")')
    pg.wait_for_selector('#sg-empresa')

with sync_playwright() as p:
    br = p.chromium.launch()
    for vp, tag in [((390, 844), 'móvil'), ((1440, 900), 'escritorio')]:
        shutil.copy(ROOT / 'public_html/data.seed.json', SRV / 'data.json')
        bucket = []
        ctx = br.new_context(viewport={'width': vp[0], 'height': vp[1]}, permissions=['geolocation', 'notifications', 'camera'], geolocation={'latitude': -35.95, 'longitude': -60.38}, has_touch=vp[0] < 500)
        page = ctx.new_page(); watch(page, bucket)
        # landing pública en «/», con el lema y acceso a /login
        page.goto(URL + '/'); page.wait_for_selector('.hero h1')
        check('Control preciso de tu Producción' in page.inner_text('.hero h1') and page.locator('a[href="/login"]').count() >= 2, f'{tag}: landing con lema e «Ingresar»')
        check(page.evaluate("getComputedStyle(document.querySelector('.bg')).position") == 'fixed', f'{tag}: landing con fondo fijo')
        check(page.locator('.top .btn-demo').is_visible() and page.locator('.top .login-link').is_visible() and page.locator('#plataforma .feat article').count() == 6 and page.locator('.bridge h2').count() == 3, f'{tag}: barra con Ingresar y Solicitar demo; Plataforma con 6 pilares; 3 frases de conexión')
        check(page.evaluate("getComputedStyle(document.querySelector('.top .btn-demo')).animationName") == 'orbit', f'{tag}: Solicitar demo con borde dinámico')
        page.evaluate("scrollTo(0, document.body.scrollHeight)"); page.wait_for_timeout(900)
        check(page.locator('.rv:not(.in)').count() == 0, f'{tag}: landing revela todas las secciones al desplazarse')
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f'{tag}: landing sin desborde horizontal')
        check(page.locator('.cookies.show').count() == 1, f'{tag}: aviso de cookies'); page.click('.cookies button'); page.wait_for_timeout(800)
        check(page.locator('.cookies').is_hidden(), f'{tag}: aviso de cookies se cierra')
        check(page.locator('.stage .iphone').count() == 1 and page.locator('.frames img').first.get_attribute('src').endswith('01-inicio.webp'), f'{tag}: iPhone con captura real')
        if tag == 'escritorio':
            page.evaluate("document.querySelector('#demo').scrollIntoView({block:'center'})"); page.wait_for_timeout(5200)
            check(page.locator('.touch.show, .touch.press').count() + int(page.inner_text('.cap .n')) > 1, f'{tag}: la demostración avanza y el dedo toca')
            page.goto(URL + '/#solicitar-demo'); page.wait_for_selector('#form')
            check(page.get_attribute('.seg button[data-m="demo"]', 'aria-checked') == 'true' and 'Solicitar Demo' in page.inner_text('#form button[type=submit]'), f'{tag}: formulario arranca en demo de 10 días')
            page.click('#form button[type=submit]'); page.wait_for_timeout(200)
            check(page.locator('#form .f.bad').count() == 5, f'{tag}: contacto valida los 5 obligatorios ({page.locator("#form .f.bad").count()})')
            for n, v in [('nombre', 'Ana'), ('apellido', 'Gómez'), ('email', 'ana@agro.com'), ('tel', '2346 555000'), ('empresa', 'Agro Gómez')]: page.fill(f'#form [name={n}]', v)
            page.click('.dd-btn'); page.wait_for_timeout(250); check(page.locator('.dd li').count() == 8, f'{tag}: ¿Cómo nos conociste? con 8 opciones')
            page.click('.dd li:has-text("LinkedIn")'); check(page.inner_text('.dd-btn') == 'LinkedIn', f'{tag}: lista desplegable propia')
            page.click('#form button[type=submit]'); page.wait_for_selector('.sent')
            check('demo de 10 días' in page.inner_text('.sent'), f'{tag}: solicitud de demo enviada')
            for path, h in [('/privacidad', 'Política de privacidad'), ('/terminos', 'Términos y condiciones'), ('/cookies', 'Política de cookies')]:
                r = page.goto(URL + path); check(r.status == 200 and h in page.inner_text('h1') and 'R. Maldonado' in page.inner_text('.doc') and 'Rodrigo' not in page.inner_text('body') and 'Copyright © ' in page.inner_text('footer'), f'{tag}: {path} con titular')
            page.goto(URL + '/privacidad'); check('25.326' in page.inner_text('.note') and 'AGENCIA DE ACCESO' in page.inner_text('.note'), f'{tag}: privacidad con leyenda de la AAIP')
            r = page.goto(URL + '/no-existe'); check(r.status == 404 and page.locator('.nf .code').count() == 1, f'{tag}: página 404')
        # sin sesión, el panel lleva al login
        page.goto(URL + '/dashboard/silos'); page.wait_for_selector('.login-card'); page.wait_for_timeout(200)
        check(page.url.endswith('/login'), f'{tag}: /dashboard sin sesión redirige a /login ({page.url})')
        check(page.get_attribute('.login-card button.check', 'aria-checked') == 'true' and 'Mantener sesión iniciada' in page.inner_text('.login-card'), f'{tag}: «Mantener sesión iniciada» marcado por defecto')
        page.fill('input[autocomplete=username]', 'rodma'); page.fill('input[type=password]', 'mal')
        page.click('button[type=submit]'); page.wait_for_selector('.form-err')
        check('incorrectos' in page.inner_text('.form-err'), f'{tag}: login rechaza clave errónea')
        page.fill('input[type=password]', 'rmaldonado'); page.click('button[type=submit]')
        page.wait_for_selector('.satmap'); page.wait_for_timeout(400)
        check(page.url.endswith('/dashboard/inicio') and page.get_attribute('html', 'data-theme') == 'light', f'{tag}: entra a /dashboard/inicio en tema claro ({page.url})')
        check(page.locator('.seg button:has-text("Plano 3D")').count() == 0, f'{tag}: sin opción de plano 3D')
        check('KML' in page.inner_text('.sat-note'), f'{tag}: sin coordenadas pide cargar el KML')
        layout_checks(page, tag)
        # georreferenciar vía API (plano con puntos de control) y ubicar GPS dentro del lote 16
        r = page.request.post(URL + '/api.php?action=saveGeoref', data=json.dumps({'georef': {'points': [{'lote': p['lote'], 'vi': p['vi'], 'label': p['label'], 'lat': CORN[k][0], 'lng': CORN[k][1]} for p, k in zip(data['georef']['points'], CK)]}}), headers={'Content-Type': 'application/json'})
        check(r.ok, f'{tag}: georreferencia guardada')
        la, lo = latlng(lot16['label']); ctx.set_geolocation({'latitude': la, 'longitude': lo})
        page.reload(); page.wait_for_selector('path.sat-lot'); page.wait_for_timeout(1200)
        check(page.locator('path.sat-lot').count() == 25, f'{tag}: 25 lotes sobre el satélite')
        labels = page.locator('.sat-label').all_inner_texts()
        check(len(labels) == 25 and all(t.strip().isdigit() for t in labels), f'{tag}: etiquetas solo con el número de lote')
        check(page.locator('path.sat-gps').count() == 1, f'{tag}: posición en vivo sobre el satélite')
        page.click('button.gps-chip'); page.wait_for_timeout(2500)
        check(page.locator('path.sat-gps').count() == 1 and '±' in (page.get_attribute('button.gps-chip', 'title') or ''), f'{tag}: tocar el GPS lo reinicia y vuelve a ubicarte')
        page.locator('.sat-label:has(b:text-is("16"))').click(force=True); page.wait_for_timeout(300)
        check('ha' in page.inner_text('.sat-label.is-sel'), f'{tag}: al tocar el lote muestra sus hectáreas')
        bar = '.side-panel' if vp[0] > 500 else '.lot-bar'
        check('Lote 16' in page.inner_text(bar), f'{tag}: panel del lote seleccionado')
        mb = page.locator('.satmap-el').bounding_box(); page.mouse.click(mb['x'] + mb['width'] / 2, mb['y'] + 30); page.wait_for_timeout(200)
        # alta por GPS: silo 1 con cabecera y cola (A-B), silo 2 con un solo punto
        for i, kg in enumerate(['180000', '150.000']):
            ctx.set_geolocation({'latitude': la + 0.001, 'longitude': lo + 0.002 * i, 'accuracy': 4}); page.wait_for_timeout(700)
            page.click('.nav-add'); page.wait_for_selector('.cap-btn')
            check(page.get_attribute('.cap-lot-chip', 'aria-label').startswith('Lote 16'), f'{tag}: detecta solo el lote donde está el GPS')
            page.click('.cap-lot-chip'); page.wait_for_selector('.cap-lots')
            check('lote' in page.inner_text('.cap-title') and page.locator('.cap-btn').count() == 0 and page.inner_text('.cap-lot.is-sug b') == '16', f'{tag}: «cambiar» deja elegir otro lote, con el detectado sugerido')
            check('Lote actual' in page.inner_text('.cap-ring.is-cur') and page.inner_text('.cap-ring.is-cur b') == '16' and page.locator('.cap-ring:not(.is-cur):not(.is-empty)').count() == 2, f'{tag}: el lote donde estás al medio y los dos próximos a los costados')
            check(page.locator('.cap-lot').count() <= 12 and page.locator('.cap-mas').count() == 1, f'{tag}: grilla compacta de la sección con «Ver más»')
            page.click('.cap-mas'); page.wait_for_timeout(200)
            check(page.locator('.cap-lot').count() >= 10, f'{tag}: también se puede elegir cualquier otro lote')
            ov = page.evaluate("() => [...document.querySelectorAll('.kpis, .screen, .dash')].some(e => e.scrollWidth > e.clientWidth + 1)")
            check(not ov, f'{tag}: sin desplazamiento horizontal')
            page.click('.cap-lot:has(b:text-is("16"))'); page.wait_for_selector('.cap-btn')
            check('mitad de la bolsa' in page.inner_text('.cap-title') and 'Rápido' in page.inner_text('.cap-modo .is-on'), f'{tag}: el marcado rápido (un punto a la mitad) es el predeterminado')
            if i == 0: page.click('.cap-modo button:has-text("Preciso")')
            check(('cabecera' in page.inner_text('.cap-title') if i == 0 else True) and page.get_attribute('.cap-lot-chip', 'aria-label').startswith('Lote 16'), f'{tag}: pide pararse en la cabecera del lote elegido')
            check('contorno del lote 16' in page.inner_text('.cap-border') or 'afuera' in page.inner_text('.cap-border'), f'{tag}: distancia al contorno del lote')
            page.click('.cap-btn'); page.wait_for_selector('.cap-dist, .modal', timeout=15000)
            if i == 0:
                ctx.set_geolocation({'latitude': la + 0.001, 'longitude': lo + 0.0007, 'accuracy': 4}); page.wait_for_timeout(1500)
                d = page.inner_text('.cap-dist b')
                check(d.replace('m', '').strip().isdigit() and 55 <= int(d.replace('m', '').strip()) <= 72, f'{tag}: distancia en vivo desde la cabecera ({d})')
                check(page.locator('.cap-pt').count() >= 1 or page.locator('.sat-cap-pt').count() >= 1, f'{tag}: punto A en el mapa')
                page.click('.cap-btn')
            page.wait_for_function("() => (document.querySelector('.modal .silo-id-num')?.textContent || '').length > 3", timeout=15000)
            sid = page.inner_text('.modal .silo-id-num')
            check(sid == f'RB16{i+1:03d}', f'{tag}: ID automático {sid}')
            if i == 0: check('m de largo' in page.inner_text('.modal .loc-gps'), f'{tag}: ficha con largo de la bolsa')
            set_kg(page, kg, tag)
            check(page.locator('.silo-id-num').inner_text() == sid and 'Lote' in page.inner_text('.silo-id-parts'), f'{tag}: número de silobolsa detallado')
            page.click('.modal-foot .btn-primary'); page.wait_for_timeout(300)
            check(page.locator('.modal').count() == 1, f'{tag}: sin grano no deja guardar')
            page.click('.modal .pick:has-text("Soja")')
            set_text(page, '.modal textarea', 'Bolsa de prueba')
            page.set_input_files('.modal input[type=file]:not([capture])', files=[{'name': 'f.png', 'mimeType': 'image/png', 'buffer': bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5fa5ec50000000049454e44ae426082')}])
            page.wait_for_selector('.photo-prev img')
            page.click('.modal-foot .btn-primary'); page.wait_for_selector('.modal', state='detached')
            page.wait_for_timeout(400)
        st = page.request.get(URL + '/api.php?action=state').json()['state']
        check(len(st['silos']) == 2 and all(s['lote'] == 16 and s['foto'] for s in st['silos']), f'{tag}: 2 silos con foto en lote 16')
        check(st['silos'][1]['kg'] == 150000, f'{tag}: kg con separador de miles')
        s1 = st['silos'][0]
        check(s1.get('map2') and 55 <= (s1.get('largo') or 0) <= 72 and s1['gps2']['acc'] == 4, f'{tag}: bolsa A-B guardada ({s1.get("largo")} m)')
        L16 = next(l for l in st['lots'] if l['num'] == 16)['poly']
        check(abs(s1['gps']['lat'] - (la + 0.001)) < 1e-6 and abs(s1['gps']['lng'] - lo) < 1e-6 and dborde(s1['map'], L16) < 0.05 and dborde(s1['map2'], L16) < 0.05, f'{tag}: cabecera y cola sobre el contorno del lote (GPS medido guardado aparte)')
        check(st['silos'][1].get('map2') is None and st['silos'][1]['t'] is not None and dborde(st['silos'][1]['map'], L16) < 0.05, f'{tag}: punto único sobre la línea del contorno ({dborde(st["silos"][1]["map"], L16):.2f})')
        check(page.locator('.sat-dot').count() == 2 and page.locator('path.sat-bag').count() == 0 and 'background' in (page.locator('.sat-dot span').first.get_attribute('style') or '') and page.locator('.sat-dot span').first.inner_text().strip() in ('S', 'M', 'T', 'G', 'Sr', 'C'), f'{tag}: silos en satélite como puntos del color de su variedad con su inicial')
        check('RB16002' in page.inner_text('.silo-bar') and '150.000' in page.inner_text('.silo-bar'), f'{tag}: la ficha rápida muestra ID y KG')
        # la foto de la ficha va en miniatura y se puede ver completa
        page.click('.silo-bar button:has-text("Ficha")'); page.wait_for_selector('.modal .photo-thumb img')
        page.click('.modal .photo-thumb'); page.wait_for_selector('.photo-full img')
        # con una foto grande y vertical (como la de un celular) tiene que entrar entera en la pantalla
        page.evaluate("() => new Promise(ok => { const c = document.createElement('canvas'); c.width = 1200; c.height = 2600; const x = c.getContext('2d'); x.fillStyle = '#4C8C1E'; x.fillRect(0, 0, 1200, 2600); const i = document.querySelector('.photo-full img'); i.onload = ok; i.src = c.toDataURL('image/jpeg', .6); })")
        fit = page.evaluate("() => { const i = document.querySelector('.photo-full img'), r = i.getBoundingClientRect(); return [getComputedStyle(i).objectFit, i.naturalWidth > 0, r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && Math.abs(r.width / r.height - i.naturalWidth / i.naturalHeight) < 0.02] }")
        page.keyboard.press('Escape'); page.wait_for_timeout(200)
        check(fit == ['contain', True, True] and page.locator('.photo-full').count() == 0 and page.locator('.modal .silo-id').count() == 1, f'{tag}: foto completa sin recortes; Esc la cierra y deja la ficha abierta {fit}')
        page.click('.modal-foot button:has-text("Cerrar")') if page.locator('.modal-foot button:has-text("Cerrar")').count() else page.keyboard.press('Escape')
        page.wait_for_selector('.modal', state='detached')
        # mover silo: se desplaza y vuelve a la línea del contorno
        page.click('.silo-bar button:has-text("Mover")'); page.wait_for_selector('.move-handle')
        before = st['silos'][1]['map']
        hb = page.locator('.move-handle').bounding_box(); cx, cy = hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2
        page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 40, cy + 25, steps=8); page.mouse.up(); page.wait_for_timeout(300)
        page.click('.map-banner .btn-primary'); page.wait_for_timeout(500)
        after = next(s for s in page.request.get(URL + '/api.php?action=state').json()['state']['silos'] if s['id'] == 'RB16002')
        check(np.hypot(after['map'][0] - before[0], after['map'][1] - before[1]) > 1 and dborde(after['map'], L16) < 0.05, f'{tag}: silo movido y otra vez sobre el contorno')
        # ajuste manual de la forma del lote 16 sobre el satélite
        btn = '.side-panel button:has-text("Ajustar forma")' if vp[0] > 500 else '.lot-bar button:has-text("Ajustar")'
        mb = page.locator('.satmap-el').bounding_box(); page.mouse.click(mb['x'] + 12, mb['y'] + mb['height'] - 12); page.wait_for_timeout(300)
        if 'ha' not in (page.locator('.sat-label.is-sel').all_inner_texts() or [''])[0]:
            page.locator('.sat-label:has(b:text-is("16"))').click(force=True); page.wait_for_timeout(300)
        page.click(btn); page.wait_for_selector('.edit-bar'); page.wait_for_timeout(600)
        n0 = len(lot16['poly'])
        check(page.locator('.v-handle').count() == n0 and page.locator('.v-mid').count() == n0, f'{tag}: manijas de vértices y de agregar')
        page.locator('.v-mid').nth(1).click(); page.wait_for_timeout(200)
        check(page.locator('.v-handle').count() == n0 + 1, f'{tag}: agrega vértice')
        page.click('.edit-bar button:has-text("Deshacer")'); page.wait_for_timeout(200)
        check(page.locator('.v-handle').count() == n0, f'{tag}: deshacer')
        hb = page.locator('.v-handle').nth(0).bounding_box(); cx, cy = hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2
        page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 25, cy + 18, steps=10); page.mouse.up(); page.wait_for_timeout(300)
        page.click('.edit-bar button:has-text("Guardar")'); page.wait_for_selector('.edit-bar', state='detached')
        st2 = page.request.get(URL + '/api.php?action=state').json()['state']
        L16 = next(l for l in st2['lots'] if l['num'] == 16)
        moved_from = lot16['poly'][0]; moved_to = L16['poly'][0]
        check(L16.get('poly0') == lot16['poly'] and moved_to != moved_from, f'{tag}: forma ajustada guardada con original de respaldo')
        neigh = [l for l in data['lots'] if l['num'] != 16 and any(abs(q[0]-moved_from[0]) < .6 and abs(q[1]-moved_from[1]) < .6 for q in l['poly'])]
        check(neigh and all(next(x for x in st2['lots'] if x['num'] == n['num'])['poly'] == n['poly'] for n in neigh), f'{tag}: lotes vecinos NO se mueven ({[n["num"] for n in neigh]})')
        check([l['num'] for l in st2['lots'] if l.get('poly0')] == [16], f'{tag}: solo el lote 16 quedó ajustado')
        def onb(q, poly):
            best = 9e9
            for a, c in zip(poly, poly[1:] + poly[:1]):
                d = np.array(c) - a; k = max(0, min(1, np.dot(np.array(q) - a, d) / np.dot(d, d))); best = min(best, np.linalg.norm(np.array(q) - (np.array(a) + d * k)))
            return best
        check([s_['map'] for s_ in st2['silos']] == [s_['map'] for s_ in page.request.get(URL + '/api.php?action=state').json()['state']['silos']] and st2['silos'][0]['map'] == next(x for x in st2['silos'] if x['id'] == 'RB16001')['map'], f'{tag}: silos GPS no se mueven al ajustar la forma')
        # pantallas
        page.click('.nav button:has-text("Silos")'); page.wait_for_selector('.silo-row')
        check(page.locator('.list-card .silo-row').count() == 2, f'{tag}: listado de silos'); layout_checks(page, tag + ' silos')
        with page.expect_download() as dl: page.click('.screen button:has-text("KML")')
        kx = open(dl.value.path(), encoding='utf-8').read()
        check(kx.count('<Placemark>') == 27 and '<LineString>' in kx, f'{tag}: exporta KML con lotes y silobolsas')
        page.click('.nav button:has-text("Lotes")'); check(page.locator('.lot-card').count() == 25, f'{tag}: listado de lotes'); layout_checks(page, tag + ' lotes')
        ajustes(page); check(page.locator('.geo-pt').count() == 4, f'{tag}: 4 puntos de georreferencia')
        check('Activa' in page.inner_text('.badge'), f'{tag}: georreferencia activa'); layout_checks(page, tag + ' ajustes')
        check('Lote 21' in page.locator('.geo-pt').nth(0).inner_text() and 'NO' in page.locator('.geo-pt').nth(0).inner_text(), f'{tag}: punto 1 = lote 21 esquina NO')
        # quinto punto en cualquier lote, por orientación
        page.click('button:has-text("Agregar punto de control")'); check(page.locator('.geo-pt').count() == 5, f'{tag}: agrega quinto punto')
        last = page.locator('.geo-pt').nth(4)
        last.locator('.select').nth(0).click(); page.click('.select-opt:has-text("Lote 16")')
        last.locator('.select').nth(1).click(); opts = page.locator('.select-opt').all_inner_texts()
        check(all(o.split()[0] in ('N','NE','E','SE','S','SO','O','NO') for o in opts), f'{tag}: esquinas por orientación {opts}')
        page.locator('.select-opt').first.click()
        vi = next(c for c in range(len(L16['poly'])) if True)
        ctx.set_geolocation({'latitude': la, 'longitude': lo, 'accuracy': 3})
        last.locator('.geo-act .btn-primary').click(); page.wait_for_function("() => document.querySelectorAll('.geo-pt')[4].querySelector('input').value !== ''", timeout=12000)
        page.click('button:has-text("Guardar georreferencia")'); page.wait_for_timeout(500)
        check('5 puntos' in page.inner_text('.badge'), f'{tag}: ajuste con 5 puntos')
        check(page.locator('.geo-meta:has-text("Desvío")').count() == 5, f'{tag}: desvío informado por punto')
        # temas: mismas superficies de la paleta
        for th in ('dark', 'light'):
            page.evaluate(f"document.documentElement.dataset.theme='{th}'")
            cols = page.evaluate("""() => { const g=s=>getComputedStyle(document.querySelector(s)).backgroundColor, cs=getComputedStyle(document.documentElement), v=n=>cs.getPropertyValue(n).trim();
              const nav=document.querySelector('.nav'), pill=getComputedStyle(nav,'::before');
              const navBg = innerWidth >= 1024 ? g('.nav') : pill.backgroundColor;
              const toRgb = h => { const d=document.createElement('i'); d.style.color=h; document.body.appendChild(d); const c=getComputedStyle(d).color; d.remove(); return c; };
              return [g('body'), g('.topbar'), navBg, toRgb(v('--bg')), toRgb(v('--surface'))]; }""")
            # tema claro en la computadora: menú lateral verde bosque de la paleta (#16301F)
            navOk = cols[2] == 'rgb(22, 48, 31)' if (th == 'light' and vp[0] >= 1024) else cols[2] == cols[4]
            check(cols[1] == 'rgba(0, 0, 0, 0)' and cols[0] == cols[3] and navOk, f'{tag} {th}: fondo, barra y menú con los tonos de la paleta {cols}')
        # mapas propios: GeoTIFF georreferenciado
        mapas(page); page.wait_for_selector('.dropzone')
        page.set_input_files('.maps-screen input[accept*=".tif"]', str(TIF)); page.wait_for_selector('.pbar'); page.wait_for_selector('.map-prev img', timeout=60000)
        check(page.get_attribute('.pbar', 'aria-valuenow') == '100', f'{tag}: barra de proceso completa al convertir')
        check('UTM 21S' in page.inner_text('.maps-screen .loc-box'), f'{tag}: detecta UTM 21S')
        check(page.input_value('.maps-screen input[inputmode=numeric]') == '20/10/2026', f'{tag}: toma la fecha del GeoTIFF')
        page.fill('.maps-screen .field:has-text("Nombre") input', 'Vuelo octubre'); page.click('.maps-screen button:has-text("Subir mapa") >> nth=-1'); page.wait_for_selector('.job', state='detached', timeout=30000)
        st3 = page.request.get(URL + '/api.php?action=state').json()['state']
        err_m = max(mdist(a, b) for a, b in zip(st3['maps'][0]['corners'], EXP))
        check(len(st3['maps']) == 1 and err_m < 1, f'{tag}: esquinas del GeoTIFF exactas (error {err_m:.3f} m)')
        check(page.locator('.maps-item').count() == 1 and 'GeoTIFF UTM 21S' in page.inner_text('.maps-item'), f'{tag}: el mapa figura en «Mapas cargados» con su tipo')
        page.wait_for_timeout(400)
        check(page.locator('path.glob-foot').count() == 1 and page.locator('.glob-map .warp-img').count() == 1, f'{tag}: mapa global con el GeoTIFF')
        page.click('.maps-item-main'); page.wait_for_timeout(300)
        check(page.locator('.maps-item.is-sel').count() == 1 and page.locator('path.glob-foot.is-sel').count() == 1, f'{tag}: seleccionar en la lista resalta en el mapa global')
        page.click('.maps-item button[aria-label^="Ver"]'); page.wait_for_selector('.warp-img', state='attached'); page.wait_for_timeout(500)
        check('matrix3d' in page.get_attribute('.warp-img', 'style'), f'{tag}: mapa proyectado sobre el satélite')
        layout_checks(page, tag + ' satélite con capas')
        def pick(label):
            page.click('.map-filter .select'); page.click(f'.select-opt:has-text("{label}")'); page.wait_for_timeout(300)
        pick('Solo satélite'); check(page.locator('.warp-img').count() == 0, f'{tag}: filtro solo satélite')
        pick('Todos los mapas'); check(page.locator('.warp-img').count() == 1, f'{tag}: filtro todos')
        # imagen común: se ubica arrastrando esquinas
        mapas(page); page.set_input_files('.maps-screen input[accept*=".tif"]', str(PNG)); page.wait_for_selector('.map-prev img')
        check('sin coordenadas' in page.inner_text('.maps-screen .loc-box').lower(), f'{tag}: imagen sin coordenadas')
        page.click('.maps-screen button:has-text("Subir mapa") >> nth=-1'); page.wait_for_selector('.edit-bar'); page.wait_for_timeout(500)
        check(page.locator('.map-corner').count() == 4 and page.locator('.map-center').count() == 1, f'{tag}: manijas de esquinas y centro')
        before_c = next(m for m in page.request.get(URL + '/api.php?action=state').json()['state']['maps'] if m['nombre'] == 'croquis')['corners']
        hb = page.locator('.map-corner').nth(1).bounding_box(); cx, cy = hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2
        page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 30, cy + 20, steps=8); page.mouse.up(); page.wait_for_timeout(200)
        page.click('.edit-bar button:has-text("Guardar")'); page.wait_for_selector('.edit-bar', state='detached')
        after_c = next(m for m in page.request.get(URL + '/api.php?action=state').json()['state']['maps'] if m['nombre'] == 'croquis')['corners']
        check(after_c[1] != before_c[1] and after_c[0] == before_c[0], f'{tag}: esquina NE reubicada a mano')
        # PDF: se convierte a imagen y se sube
        mapas(page); page.set_input_files('.maps-screen input[accept*=".tif"]', str(PDF)); page.wait_for_selector('.map-prev img', timeout=60000)
        check('sin coordenadas' in page.inner_text('.maps-screen .loc-box').lower() and '1 de 1' not in page.inner_text('.maps-screen .loc-box'), f'{tag}: PDF convertido a imagen')
        page.click('.maps-screen button:has-text("Subir mapa") >> nth=-1'); page.wait_for_selector('.edit-bar'); page.wait_for_timeout(400)
        page.click('.edit-bar button:has-text("Guardar")'); page.wait_for_selector('.edit-bar', state='detached')
        check(len(page.request.get(URL + '/api.php?action=state').json()['state']['maps']) == 3, f'{tag}: 3 mapas con el PDF')
        pick('Todos los mapas (3)'); check(page.locator('.warp-img').count() == 3, f'{tag}: todos = 3 mapas')
        pick('Vuelo octubre'); check(page.locator('.warp-img').count() == 1, f'{tag}: un solo mapa')
        mapas(page); page.wait_for_selector('.maps-item'); page.wait_for_timeout(400)
        check(page.locator('.maps-item').count() == 3 and page.locator('path.glob-foot').count() == 3, f'{tag}: listado general y mapa global con 3 mapas')
        check('PDF' in page.inner_text('.maps-list') and 'Imagen' in page.inner_text('.maps-list'), f'{tag}: tipo de cada mapa en el listado')
        page.fill('.maps-filters input', 'plano'); page.wait_for_timeout(150)
        check(page.locator('.maps-item').count() == 1, f'{tag}: buscar en el listado')
        page.fill('.maps-filters input', ''); layout_checks(page, tag + ' mapas')
        page.click('.glob-head button:has-text("Contornos")'); page.wait_for_timeout(200)
        check(page.locator('.glob-map .warp-img').count() == 0, f'{tag}: mapa global solo contornos')
        page.click('.nav button:has-text("Inicio")')
        page.click('.nav button:has-text("Inicio")'); page.wait_for_selector('.satmap'); layout_checks(page, tag + ' mapa final')
        check(not bucket, f'{tag}: sin errores de consola {bucket[:3]}')
        ctx.close()

    # Lotes desde KML (móvil): importar, numerar, reemplazar y cargar una bolsa por GPS
    def rect(la, lo, d=0.01):
        return f"{lo},{la},0 {lo+d},{la},0 {lo+d},{la-d},0 {lo},{la-d},0 {lo},{la},0"
    KML = TMP / 'lotes.kml'
    KML.write_text(f"""<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><name>Rincón</name>
<Placemark><name>Lote 1 - Casco</name><Polygon><outerBoundaryIs><LinearRing><coordinates>{rect(-35.94, -60.40)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Lote 2</name><ExtendedData><Data name="ha"><value>95,5</value></Data></ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>{rect(-35.94, -60.39)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Potrero sin número</name><Polygon><outerBoundaryIs><LinearRing><coordinates>{rect(-35.95, -60.40)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Camino interno</name><LineString><coordinates>-60.40,-35.95 -60.38,-35.95</coordinates></LineString></Placemark>
</Folder></Document></kml>""", encoding='utf-8')
    shutil.copy(ROOT / 'public_html/data.seed.json', SRV / 'data.json')
    bucket = []
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, permissions=['geolocation', 'notifications', 'camera'], geolocation={'latitude': -35.945, 'longitude': -60.385, 'accuracy': 3}, has_touch=True)
    page = ctx.new_page(); watch(page, bucket)
    page.goto(URL + '/login'); page.wait_for_selector('.login-card')
    page.fill('input[autocomplete=username]', 'rodma'); page.fill('input[type=password]', 'rmaldonado'); page.click('button[type=submit]')
    page.wait_for_selector('.satmap')
    mapas(page); page.wait_for_selector('.kml-sec')
    page.set_input_files('.kml-sec input[type=file]', str(KML)); page.wait_for_selector('.kml-row')
    check(page.locator('.kml-row').count() == 3 and page.locator('.kml-prev polygon').count() == 3, 'kml: 3 polígonos con vista previa')
    btn = page.locator('.kml-sec .btn-primary')
    check(page.locator('.kml-row').nth(2).locator('input').input_value() == 'Potrero' and 'Sin silobolsas' in page.locator('.kml-row').nth(2).inner_text(), 'kml: sin número propone el nombre como lote sin silos')
    page.locator('.kml-row').nth(2).locator('input').fill('3'); page.wait_for_timeout(100)
    check(page.input_value('.kml-est input >> nth=0') == 'lotes', 'kml: estancia propuesta desde el archivo')
    page.fill('.kml-est input >> nth=0', 'Rincón de Baguales'); page.wait_for_timeout(100)
    check(page.input_value('.kml-sigla input') == 'RB', 'kml: sigla sugerida RB')
    check('Usar 3 lotes' in btn.inner_text(), 'kml: listo para usar 3 lotes')
    btn.click(); page.wait_for_selector('.kml-confirm'); layout_checks(page, 'kml vista previa')
    btn.click(); page.wait_for_selector('.leaflet-container', timeout=10000); page.wait_for_timeout(600)
    st = page.request.get(URL + '/api.php?action=state').json()['state']
    check(st['georef'].get('mode') == 'kml' and [l['num'] for l in st['lots']] == [1, 2, 3], f"kml: lotes reemplazados {[l['num'] for l in st['lots']]}")
    check(next(l for l in st['lots'] if l['num'] == 2)['ha'] == 95.5 and next(l for l in st['lots'] if l['num'] == 1)['nombre'] == 'Casco', 'kml: hectáreas y nombre del archivo')
    check(st['decor'].get('lines') and len(st['decor']['lines']) == 1, 'kml: camino interno guardado')
    check(page.locator('path.sat-lot').count() == 3, 'kml: lotes sobre el satélite sin puntos de control')
    check([t.strip() for t in page.locator('.sat-label').all_inner_texts()] == ['1', '2', '3'], 'kml: etiquetas 1, 2, 3')
    page.wait_for_timeout(900)
    page.click('.nav-add'); page.wait_for_selector('.cap-btn'); check(page.get_attribute('.cap-lot-chip', 'aria-label').startswith('Lote 2'), 'kml: detecta el lote 2 por coordenadas')
    page.click('.cap-modo button:has-text("Preciso")'); page.click('.cap-btn'); page.wait_for_selector('.cap-dist', timeout=15000)
    ctx.set_geolocation({'latitude': -35.9455, 'longitude': -60.3852, 'accuracy': 3}); page.wait_for_timeout(1200); page.click('.cap-btn')
    page.wait_for_function("() => (document.querySelector('.modal .silo-id-num')?.textContent || '').length > 3", timeout=15000)
    check(page.inner_text('.modal .silo-id-num') == 'RB02001', 'kml: la bolsa cae en el lote 2 por coordenadas')
    set_kg(page, '210000', 'kml'); page.click('.modal .pick:has-text("Maíz")')
    page.locator('.modal .num-input').nth(1).click(); page.wait_for_selector('.kb-num')
    for k in '14,5': page.click(f'.kb-num .kb-key[data-k="{k}"]')
    page.click('.kb-done'); page.wait_for_selector('.kb-num', state='detached'); page.click('.modal .prio-pick .pick.is-media'); page.click('.modal-foot .btn-primary'); page.wait_for_selector('.modal', state='detached')
    s_ = page.request.get(URL + '/api.php?action=state').json()['state']['silos'][0]
    check(s_.get('hum') == 14.5 and s_.get('prio') == 'media', f"silo: humedad al embolsar y prioridad media ({s_.get('hum')}, {s_.get('prio')})")
    check(mdist((s_['gps2']['lat'], s_['gps2']['lng']), (-35.9455, -60.3852)) < 0.5 and 50 < s_['largo'] < 62, f"kml: cola medida y largo exactos ({s_['largo']} m)")
    # saludo según la hora y navegación GPS
    g = page.inner_text('.greet')
    check(any(g.startswith(x) for x in ('Buenos días', 'Buenas tardes', 'Buenas noches')) and ', ' in g, f'inicio: saludo según la hora ({g})')
    ctx.set_geolocation({'latitude': -35.9470, 'longitude': -60.3860, 'accuracy': 4}); page.wait_for_timeout(1200)
    page.click('.nav-start'); page.wait_for_selector('.nav-top')
    check(page.locator('.nav-near-row').count() >= 1 and 'm' in page.inner_text('.nav-near-row em'), f"navegar: silobolsas cercanas con distancia ({page.inner_text('.nav-near-row em')})")
    check(page.locator('path.sat-gap').count() >= 1 and page.locator('.sat-gap-lbl').count() >= 1, 'navegar: líneas con la separación a los silos')
    page.locator('.nav-near-row').first.click(); page.wait_for_timeout(500)
    dpath = page.get_attribute('path.sat-route', 'd') or ''
    check(dpath.count('L') >= 1, f'navegar: ruta dibujada por los caminos {dpath[:40]}')
    tt = page.inner_text('.nav-top')
    check(page.locator('path.sat-route').count() == 1 and ' m' in tt and 'a pie' not in tt and s_['id'] in tt, f'navegar: ruta, distancia y rumbo hasta el silo ({tt[:60]})')
    ctx.set_geolocation({'latitude': -35.9462, 'longitude': -60.3856, 'accuracy': 4}); page.wait_for_timeout(1500)
    check(page.locator('.nav-me svg').count() == 1, 'navegar: flecha con el rumbo al caminar')
    check(page.locator('path.sat-trail').count() == 1, 'navegar: dibuja el recorrido')
    ctx.set_geolocation({'latitude': s_['latlng'][0], 'longitude': s_['latlng'][1], 'accuracy': 4}); page.wait_for_timeout(1500)
    check('Llegaste' in page.inner_text('.nav-top'), 'navegar: aviso de llegada')
    layout_checks(page, 'navegación')
    page.click('.navi-foot button:has-text("Terminar")'); check(page.locator('.nav-top').count() == 0, 'navegar: terminar')
    # Estadísticas: totales, anillos de prioridad, gráficos y período con calendario propio
    page.click('.nav button:has-text("Estadísticas")'); page.wait_for_selector('.st-kpis'); page.wait_for_timeout(1300)
    check(page.url.endswith('/dashboard/estadisticas') and page.title() == 'Acopia · Estadísticas', f'estadísticas: ruta y título ({page.url})')
    st = page.request.get(URL + '/api.php?action=state').json()['state']['silos']
    vivos = [x for x in st if not x.get('fin')]
    k0 = page.locator('.st-kpi b').first.inner_text()
    check(k0 == str(len(vivos)), f'estadísticas: total de silobolsas en stock ({k0} = {len(vivos)})')
    check(page.locator('.st-prio .ring').count() == 3 and page.locator('.st-var .donut').count() == 1 and page.locator('.st-mes .col').count() >= 1, 'estadísticas: anillos de prioridad, variedades y gráfico mensual')
    off = page.evaluate("[...document.querySelectorAll('.st-prio .ring-arc')].map(c => +c.getAttribute('stroke-dashoffset'))")
    check(any(o > 0 for o in off) and page.locator('.st-prio .ring-in b').first.inner_text().endswith('%'), f'estadísticas: anillos con porcentaje ({off})')
    page.click('.stats-filters .date-btn'); page.wait_for_selector('.cal-range')
    check(page.locator('.cal-range .cal-day').count() >= 28 and page.locator('input[type=date]').count() == 0, 'estadísticas: calendario propio (sin control nativo)')
    page.click('.cal-range .cal-day.is-today'); page.click('.cal-range .cal-day.is-today'); page.wait_for_timeout(500)
    hoy = time.strftime('%d/%m/%y')
    btn_t = page.inner_text('.stats-filters .date-btn')
    check((hoy in btn_t or (time.strftime('%d') == '01' and 'Este mes' in btn_t)) and hoy in page.inner_text('.screen-head'), f"estadísticas: filtra por fecha ({page.inner_text('.stats-filters .date-btn')})")
    page.click('.stats-filters .date-btn'); page.click('.cal-presets .select-opt:has-text("Todo el período")'); page.wait_for_timeout(300)
    # planilla Excel: completa y con filtros, con ciclo (campaña) desde el calendario propio
    import openpyxl, io
    page.click('.screen-head button:has-text("Descargar Excel")'); page.wait_for_selector('.modal:has-text("Descargar planilla Excel")')
    with page.expect_download() as dl: page.click('.modal-foot button:has-text("Descargar Excel")')
    d = dl.value; wb = openpyxl.load_workbook(io.BytesIO(open(d.path(), 'rb').read()))
    ws = wb['Silobolsas']; ids = [r[0].value for r in ws.iter_rows(min_row=2) if r[0].value and r[0].value != 'Total']
    check(wb.sheetnames == ['Resumen', 'Silobolsas', 'Por mes'] and d.suggested_filename.startswith('acopia-estadisticas-completa') and len(ids) == len(st), f'excel completo: 3 hojas y {len(ids)} de {len(st)} silobolsas ({d.suggested_filename})')
    hdr = [c.value for c in ws[1]]
    check(hdr[:9] == ['ID', 'Sección', 'Lote', 'Variedad', 'Kg', 'Toneladas', 'Humedad (%)', 'Prioridad de salida', 'Estado'] and ws.auto_filter.ref and ws.freeze_panes == 'A2', f'excel: encabezados, filtro y fila fija {hdr[:5]}')
    fila = next(r for r in ws.iter_rows(min_row=2) if r[0].value == s_['id'])
    check(isinstance(fila[4].value, (int, float)) and fila[9].is_date and fila[6].value == 14.5, f'excel: kg numérico, fecha de embolsado y humedad ({fila[4].value}, {fila[9].value}, {fila[6].value})')
    rs = wb['Resumen']; vals = {r[0].value: r[1].value for r in rs.iter_rows() if r[0].value}
    check(vals.get('Silobolsas en stock') == len(vivos) and 'Planilla completa' in str(vals.get('Contenido')), f"excel: resumen ({vals.get('Silobolsas en stock')})")
    page.locator('.stats-filters .field:has(.field-label:text-is("Variedad")) .select').click(); page.click('.select-opt:has-text("Maíz")'); page.wait_for_timeout(300)
    page.click('.screen-head button:has-text("Descargar Excel")'); page.wait_for_selector('.modal')
    page.click('.modal .pick:has-text("Con los filtros aplicados")')
    check('Maíz' in page.inner_text('.modal'), 'excel: muestra los filtros que se aplican')
    page.click('.modal .date-btn'); page.wait_for_selector('.cal-range')
    camp = page.locator('.cal-presets .select-opt').nth(1).inner_text(); page.locator('.cal-presets .select-opt').nth(1).click()
    with page.expect_download() as dl: page.click('.modal-foot button:has-text("Descargar Excel")')
    d = dl.value; wb2 = openpyxl.load_workbook(io.BytesIO(open(d.path(), 'rb').read())); w2 = wb2['Silobolsas']
    gr = [r[3].value for r in w2.iter_rows(min_row=2) if r[0].value and r[0].value != 'Total']
    c2 = {r[0].value: r[1].value for r in wb2['Resumen'].iter_rows() if r[0].value}
    check('filtrada' in d.suggested_filename and gr and all(g == 'Maíz' for g in gr) and camp.startswith('Campaña') and 'al' in str(c2.get('Ciclo')), f"excel con filtros y ciclo: {len(gr)} de Maíz · {camp} · {c2.get('Ciclo')}")
    page.locator('.stats-filters .field:has(.field-label:text-is("Variedad")) .select').click(); page.click('.select-opt:has-text("Todas")'); page.wait_for_timeout(200)
    layout_checks(page, 'estadísticas')
    # Despacho: inicio de extracción y finalización desde cada línea del listado de silos
    page.click('.nav button:has-text("Silos")'); page.wait_for_selector('.silo-line')
    n0 = page.locator('.list-card .silo-line').count()
    page.locator(f'.silo-line:has-text("{s_["id"]}") .row-act').click(); page.wait_for_selector('.modal:has-text("Despacho de la bolsa")')
    page.locator('.modal .field:has(.field-label:text-is("Inicio de extracción")) .date-btn').click(); page.click('.cal-pop .cal-link:has-text("Hoy")')
    page.click('.modal-foot button:has-text("Guardar inicio")'); page.wait_for_selector('.modal', state='detached'); page.wait_for_timeout(300)
    check(page.locator(f'.list-card .silo-line:has-text("{s_["id"]}")').count() == 0 and page.locator('.list-card .silo-line').count() == n0 - 1, 'despacho: con el despacho marcado sale de las activas (pasa al historial)')
    page.locator('.filters .field:has(.field-label:text-is("Estado")) .select').click(); page.click('.select-opt:has-text("Despachadas")'); page.wait_for_timeout(200)
    check('En extracción' in page.inner_text(f'.silo-line:has-text("{s_["id"]}")'), 'despacho: figura en el historial (Despachadas) como en extracción')
    page.locator(f'.silo-line:has-text("{s_["id"]}") .row-act').click(); page.wait_for_selector('.modal:has-text("Despacho de la bolsa")')
    page.locator('.modal .field:has(.field-label:text-is("Finalización")) .date-btn').click(); page.click('.cal-pop .cal-link:has-text("Hoy")')
    check(page.locator('.modal .field:has(.field-label:text-is("Observaciones del despacho"))').count() == 1, 'despacho: campo de observaciones (destino de la semilla)')
    page.click('.modal-foot button:has-text("Marcar finalizada")'); page.wait_for_selector('.modal', state='detached'); page.wait_for_timeout(400)
    sf = next(x for x in page.request.get(URL + '/api.php?action=state').json()['state']['silos'] if x['id'] == s_['id'])
    check(sf.get('inicio') == time.strftime('%Y-%m-%d') and sf.get('fin') == time.strftime('%Y-%m-%d'), f"despacho: fechas de inicio y finalización ({sf.get('inicio')}, {sf.get('fin')})")
    page.locator('.filters .field:has(.field-label:text-is("Estado")) .select').click(); page.click('.select-opt:has-text("Activas")'); page.wait_for_timeout(200)
    check(page.locator('.list-card .silo-line').count() == n0 - 1, 'despacho: la finalizada sale de las activas')
    page.locator('.filters .field:has(.field-label:text-is("Estado")) .select').click(); page.click('.select-opt:has-text("Finalizadas")'); page.wait_for_timeout(200)
    check(page.locator('.list-card .silo-line').count() == 1 and 'Finalizada' in page.inner_text('.list-card .silo-line'), 'despacho: filtro Estado = Finalizadas')
    page.locator('.filters .field:has(.field-label:text-is("Estado")) .select').click(); page.click('.select-opt:has-text("Activas")')
    page.click('.nav button:has-text("Estadísticas")'); page.wait_for_selector('.st-kpis'); page.wait_for_timeout(1200)
    check(page.locator('.st-kpi b').first.inner_text() == str(len(vivos) - 1) and '1 bolsa' in page.inner_text('.st-kpis'), f"estadísticas: el despacho se refleja ({page.locator('.st-kpi b').first.inner_text()})")
    page.click('.nav button:has-text("Silos")'); page.wait_for_selector('.list-card')
    page.locator('.filters .field:has(.field-label:text-is("Estado")) .select').click(); page.click('.select-opt:has-text("Finalizadas")'); page.wait_for_selector('.silo-line')
    page.locator('.silo-line .row-act').first.click(); page.click('.modal-foot button:has-text("Reabrir bolsa")'); page.wait_for_selector('.modal', state='detached'); page.wait_for_timeout(300)
    sf = next(x for x in page.request.get(URL + '/api.php?action=state').json()['state']['silos'] if x['id'] == s_['id'])
    check(not sf.get('fin') and not sf.get('inicio'), 'despacho: reabrir la bolsa')
    page.locator('.filters .field:has(.field-label:text-is("Estado")) .select').click(); page.click('.select-opt:has-text("Activas")')
    # Forma de marcar: la empresa elige en Ajustes (rápido por defecto) y cada uno puede cambiarla en su Perfil
    page.goto(URL + '/dashboard/ajustes'); page.wait_for_selector('#sg-marcado')
    grp = page.locator('.set-group:has(#sg-marcado)')
    check('Rápido' in grp.locator('.seg .is-on').inner_text(), 'marcado: rápido es el predeterminado de la empresa')
    grp.locator('.seg button:has-text("Preciso")').click(); page.wait_for_timeout(500)
    check(page.request.get(URL + '/api.php?action=state').json()['state'].get('config', {}).get('marcado') == 'preciso', 'marcado: la empresa puede pasar a preciso')
    grp.locator('.seg button:has-text("Rápido")').click(); page.wait_for_timeout(500)
    page.goto(URL + '/dashboard/perfil'); page.wait_for_selector('#sg-marcado-propio')
    check('Empresa (Rápido)' in page.inner_text('.set-group:has(#sg-marcado-propio)'), 'marcado: en Perfil cada uno usa el de la empresa o elige el suyo')
    page.goto(URL + '/dashboard/silos'); page.wait_for_selector('.list-card')
    # Selección de varias silobolsas (celular: botón Seleccionar): modificar en bloque y cancelar un borrado
    page.click('.screen-head button:has-text("Seleccionar")'); page.wait_for_selector('.silo-line .row-sel')
    n_all = page.locator('.list-card .silo-line').count()
    k = min(2, n_all); pl = 'silobolsas' if k > 1 else 'silobolsa'
    for i in range(k): page.locator('.silo-line .row-sel').nth(i).click()
    check(f'{k} seleccionada' in page.inner_text('.bulk-bar'), f"selección: barra con {k} seleccionadas ({page.inner_text('.bulk-bar')[:40]})")
    ids2 = [page.locator('.silo-line').nth(i).locator('.silo-row b.mono').inner_text() for i in range(k)]
    page.click('.bulk-bar button:has-text("Modificar")'); page.wait_for_selector(f'.modal:has-text("Modificar {k} {pl}")')
    page.locator('.modal .field:has(.field-label:text-is("Prioridad de salida")) .select').click(); page.click('.select-opt:has-text("Baja")')
    page.click(f'.modal-foot button:has-text("Aplicar a {k}")'); page.wait_for_selector('.modal', state='detached'); page.wait_for_timeout(300)
    st2 = {x['id']: x for x in page.request.get(URL + '/api.php?action=state').json()['state']['silos']}
    check(all(st2[i].get('prio') == 'baja' for i in ids2) and page.locator('.bulk-bar').count() == 0, f'selección: prioridad Baja aplicada en bloque {ids2}')
    page.click('.screen-head button:has-text("Seleccionar")'); page.locator('.silo-line .row-sel').nth(0).click()
    page.click('.bulk-bar button:has-text("Eliminar")'); page.wait_for_selector('.modal:has-text("Eliminar 1 silobolsa")')
    check('No se puede deshacer' in page.inner_text('.modal'), 'selección: eliminar pide confirmación')
    page.click('.modal-foot button:has-text("Cancelar")'); page.wait_for_selector('.modal', state='detached')
    check(page.locator('.list-card .silo-line').count() == n_all, 'selección: cancelar no borra nada')
    page.click('.screen-head button:has-text("Listo")')
    # Informe: menú propio con dos documentos (informe de existencias y orden de extracción)
    page.click('.nav button:has-text("Silos")'); page.wait_for_selector('.list-card')
    page.click('button:has-text("Informe PDF")'); page.wait_for_selector('.pr-pick')
    check(page.url.endswith('/dashboard/imprimir') and page.title() == 'Acopia · Informe' and page.locator('.nav .nav-item.is-on:has-text("Informe")').count() == 1, f'informe: menú propio, ruta y título ({page.url})')
    meta_t = page.inner_text('.print-screen .pr-meta')
    check('Informe de existencias' in page.inner_text('.print-screen .pr-title') and 'N°' not in meta_t and time.strftime('%d/%m/%y') in meta_t and 'Rodrigo' not in meta_t, f'informe: título y solo la fecha, sin número (sin quién lo generó) ({meta_t!r})')
    check(page.locator('.print-screen .pr-vsep').count() == 1, 'informe: encabezado con separador')
    sts = page.request.get(URL + '/api.php?action=state').json()['state']['silos']
    act = [x for x in sts if not x.get('inicio') and not x.get('fin')]
    filas = page.locator('.print-screen .pr-det tbody tr').count()
    dash = page.text_content('.print-screen .pr-dash') if page.locator('.print-screen .pr-dash').count() else ''
    tot = sum(float(x.get('kg') or 0) for x in act) / 1000
    tot_txt = f'{tot:,.1f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
    check(filas == len(act) and tot_txt in dash and 'Toneladas por variedad' in dash and 'Humedad al embolsar' in dash, f'informe: tablero con totales exactos y gráficos ({filas} de {len(act)}, {tot_txt} t)')
    check(page.locator('.print-screen .pr-resvar tbody tr').count() >= 2, 'informe: resumen por variedad con total')
    vsel = '.pr-pick .field:has(.field-label:text-is("Variedad")) .select'
    page.click(vsel); v1 = page.locator('.select-opt').nth(1).inner_text().strip(); page.locator('.select-opt').nth(1).click(); page.wait_for_timeout(250)
    vs = page.evaluate("() => { const t = document.querySelector('.print-screen .pr-det'); const i = [...t.querySelectorAll('thead th')].findIndex(th => th.textContent === 'Variedad'); return [...t.querySelectorAll('tbody tr')].map(r => r.children[i].textContent); }")
    check(vs and all(x == v1 for x in vs) and len(vs) == len([x for x in act if x.get('grano') == v1]), f'informe: filtro de variedad ({v1}: {len(vs)} bolsas)')
    page.click(vsel); page.click('.select-opt:has-text("Todas")'); page.wait_for_timeout(200)
    page.click('.pr-pick .field:has(.field-label:text-is("Estado")) .select'); page.click('.select-opt:has-text("Todas")'); page.wait_for_timeout(250)
    check(page.locator('.print-screen .pr-det tbody tr').count() == len(sts), f'informe: estado «Todas» incluye las despachadas ({len(sts)})')
    page.click('.pr-pick .field:has(.field-label:text-is("Estado")) .select'); page.click('.select-opt:has-text("Activas")'); page.wait_for_timeout(200)
    # PDF descargable (para compartir por WhatsApp desde el celular)
    with page.expect_download(timeout=30000) as dl:
        page.click('.pr-acts button:has-text("Descargar PDF")')
    pdfb = open(dl.value.path(), 'rb').read()
    check(pdfb[:5] == b'%PDF-' and dl.value.suggested_filename.startswith('Informe de existencias - ') and 'N°' not in dl.value.suggested_filename and dl.value.suggested_filename.endswith('.pdf') and len(pdfb) > 5000 and (b'/MediaBox [0 0 595.' in pdfb or b'/MediaBox [0 0 595' in pdfb), f'informe: PDF A4 descargable ({dl.value.suggested_filename}, {len(pdfb)//1024} KB)')
    # Orden de extracción: sección → buscar y tocar bolsas → secuencia numerada, recorrido en el mapa y casilla «Listo»
    page.click('.pr-pick .seg button:has-text("Orden de extracción")'); page.wait_for_selector('.pr-cands')
    check(page.locator('.print-screen .pr-map').count() == 0 and page.locator('.pr-seq .pr-row').count() == 0, 'orden: arranca sin bolsas elegidas')
    page.fill('.pr-pick input', act[0]['id']); page.wait_for_timeout(200)
    check(page.locator('.pr-cands .pr-item').count() == 1, 'orden: el buscador encuentra la bolsa por ID')
    page.fill('.pr-pick input', ''); page.wait_for_timeout(150)
    page.click('.pr-list-head .cal-link:has-text("Agregar todas")'); page.wait_for_selector('.pr-n-badge')
    nb = page.locator('.pr-seq .pr-row').count()
    ord0 = page.eval_on_selector_all('.print-screen .pr-det tbody tr td:nth-child(2)', 'es => es.map(e => e.textContent)')
    check('N° 01' in page.inner_text('.print-screen .pr-meta'), 'orden: lleva número de documento (el informe no)')
    check('Orden de extracción' in page.inner_text('.print-screen .pr-title') and page.locator('.print-screen .pr-det th:has-text("Orden")').count() == 1 and nb == len(ord0) >= 1
          and page.locator('.print-screen .pr-det th:has-text("Listo")').count() == 1 and page.locator('.print-screen .pr-ord').count() == len(ord0) and page.locator('.print-screen .pr-map .pr-id').count() == nb, f'orden: hoja numerada con mapa ({len(ord0)} bolsas)')
    if len(ord0) > 1:
        last = ord0[-1]
        page.click(f'.pr-mv[aria-label="Primera en salir: {last}"]'); page.wait_for_timeout(200)
        ord1 = page.eval_on_selector_all('.print-screen .pr-det tbody tr td:nth-child(2)', 'es => es.map(e => e.textContent)')
        check(ord1[0] == last and '1º' in page.inner_text('.print-screen .pr-det tbody tr:first-child') and page.locator('.print-screen .pr-route').count() == 1, f'orden de salida: mover al primer lugar ({ord1[:3]})')
        page.click(f'.pr-mv[aria-label="Bajar {last}"]'); page.wait_for_timeout(200)
        ord2 = page.eval_on_selector_all('.print-screen .pr-det tbody tr td:nth-child(2)', 'es => es.map(e => e.textContent)')
        check(ord2[1] == last, f'orden de salida: bajar una posición ({ord2[:3]})')
        lab = page.eval_on_selector_all('.print-screen .pr-map .pr-id', 'es => es.map(e => e.textContent)')
        nums = page.eval_on_selector_all('.print-screen .pr-map .pr-ord text', 'es => es.map(e => e.textContent)')
        off = page.eval_on_selector_all('.print-screen .pr-map .pr-ord', "gs => gs.map(g => { const c = g.querySelector('circle').getBoundingClientRect(), t = g.querySelector('text').getBoundingClientRect(); return Math.abs((c.top + c.height / 2) - (t.top + t.height / 2)) / c.height; })")
        check(off and max(off) < 0.12, f'orden: el número va centrado en su círculo ({[round(x, 2) for x in off[:4]]})')
        check(last in lab and not any('. ' in t for t in lab) and nums[:2] == ['1', '2'], f'orden de salida: el número va solo en el círculo, la tarjeta lleva ID y variedad ({lab[:3]}, {nums[:3]})')
        page.click(f'.pr-mv[aria-label="Quitar {last}"]'); page.wait_for_timeout(200)
        check(page.locator('.print-screen .pr-det tbody tr').count() == len(ord0) - 1, 'orden: quitar una bolsa de la secuencia')
    page.emulate_media(media='print')
    check(page.locator('.print-root .pr-map').is_visible() and not page.locator('.nav').first.is_visible(), 'imprimir: en papel solo sale la hoja (sin menús)')
    dup = page.evaluate("() => { const ids = [...document.querySelectorAll('[id]')].map(e => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); }")
    nl = page.evaluate("() => [...document.querySelectorAll('.print-root .pr-map .pr-lot')].filter(e => { const b = e.getBBox(); return b.width > 5 && b.height > 5 && !e.closest('[clip-path]'); }).length")
    check(not dup and nl >= 1, f'imprimir: el mapa en papel dibuja los lotes sin recortes ni IDs repetidos ({nl} lotes, duplicados {dup[:3]})')
    pdf = page.pdf(prefer_css_page_size=True, print_background=True)
    check((b'/MediaBox [0 0 594.' in pdf or b'/MediaBox [0 0 595' in pdf), 'imprimir: siempre A4 vertical')
    mh = page.evaluate("() => { const r = document.querySelector('.print-root .pr-map').getBoundingClientRect(); return r.height / r.width; }")
    check(mh < 0.6, f'imprimir: mapa compacto ({mh:.2f} del ancho)')
    page.emulate_media(media='screen')
    page.click('.nav button:has-text("Inicio")'); page.wait_for_selector('.satmap'); page.wait_for_timeout(300)
    # agregar un segundo KML sin perder lo cargado
    KML2 = TMP / 'campo2.kml'
    KML2.write_text(f"""<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>Lote 2</name><Polygon><outerBoundaryIs><LinearRing><coordinates>{rect(-35.97, -60.40)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Lote 5</name><Polygon><outerBoundaryIs><LinearRing><coordinates>{rect(-35.97, -60.39)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
<Placemark><name>Casco</name><Polygon><outerBoundaryIs><LinearRing><coordinates>{rect(-35.98, -60.40, 0.004)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>""", encoding='utf-8')
    mapas(page); page.wait_for_selector('.kml-file')
    check(page.locator('.kml-file').count() == 1 and 'Agregar KML' in page.inner_text('.kml-sec .dropzone'), 'kml: listado con 1 KML y botón Agregar')
    page.set_input_files('.kml-sec input[type=file]', str(KML2)); page.wait_for_selector('.kml-row')
    check(page.locator('.kml-sec .seg button.is-on').inner_text() == 'Agregar', 'kml: por defecto agrega')
    page.fill('.kml-est input >> nth=0', 'Los Gatos'); page.wait_for_timeout(100)
    check(page.input_value('.kml-sigla input') == 'LG' and 'LG31001' in page.inner_text('.kml-est'), 'estancia: Los Gatos → sigla LG')
    check('Ya existe' not in page.inner_text('.kml-list'), 'estancia: el lote 2 puede repetirse en otra estancia')
    b2 = page.locator('.kml-sec .btn-primary'); check('Agregar 3 lotes' in b2.inner_text(), 'kml: listo para agregar 3 lotes (uno con nombre)')
    b2.click(); page.wait_for_selector('.kml-confirm'); b2.click(); page.wait_for_selector('.leaflet-container', timeout=10000); page.wait_for_timeout(400)
    st = page.request.get(URL + '/api.php?action=state').json()['state']
    check([l['num'] for l in st['lots']] == [1, 2, 3, 2, 5, 'Casco'] and len(st['georef']['kmls']) == 2, f"kml: agregados ({[l['num'] for l in st['lots']]})")
    check(st['georef']['kmls'][1]['nombre'] == 'Los Gatos' and st['georef']['kmls'][1]['sigla'] == 'LG', 'estancia: Los Gatos registrada con sigla LG')
    # bolsa en el lote 2 de Los Gatos → ID LG02001
    page.click('.nav button:has-text("Inicio")'); page.wait_for_selector('path.sat-lot')
    ctx.set_geolocation({'latitude': -35.975, 'longitude': -60.395, 'accuracy': 3}); page.wait_for_timeout(1200)
    page.click('.nav-add'); page.wait_for_selector('.cap-btn')
    check('Los Gatos' in page.inner_text('.cap-where'), f"estancia: detecta la sección por la ubicación ({page.inner_text('.cap-where')})")
    page.click('.cap-btn')
    page.wait_for_function("() => (document.querySelector('.modal .silo-id-num')?.textContent || '').length > 3", timeout=15000)
    check(page.inner_text('.modal .silo-id-num') == 'LG02001' and 'Los Gatos' in page.inner_text('.modal .silo-id'), f"estancia: ID con la sigla de su estancia ({page.inner_text('.modal .silo-id-num')})")
    page.click('.modal .pick:has-text("Otro")'); page.fill('.modal .field:has-text("¿Qué variedad?") input', 'Colza')
    page.click('.modal-foot .btn-primary'); page.wait_for_selector('.modal', state='detached')
    st = page.request.get(URL + '/api.php?action=state').json()['state']
    lg = next(x for x in st['silos'] if x['id'] == 'LG02001')
    check(lg['kg'] is None and lg['grano'] == 'Colza', f"silo: kg opcional y grano «Otro» escrito ({lg['kg']}, {lg['grano']})")
    check(lg['lot'] == st['georef']['kmls'][1]['id'] + ':2' and next(x for x in st['silos'] if x['id'] == 'RB02001')['lot'].endswith(':2') and next(x for x in st['silos'] if x['id'] == 'RB02001')['lot'] != lg['lot'], 'estancia: cada silo queda en el lote 2 de su estancia')
    page.request.post(URL + '/api.php?action=deleteSilo', data=json.dumps({'id': 'LG02001'}), headers={'Content-Type': 'application/json'})
    page.reload(); page.wait_for_selector('path.sat-lot')
    check('Casco' in [t.strip() for t in page.locator('.sat-label').all_inner_texts()], 'kml: lote «Casco» con nombre en el mapa')
    # filtro Estancia (cada KML)
    est = page.locator('.map-sel.is-sec .select')
    check(est.count() == 1, 'estancia: filtro en el mapa con 2 KML')
    est.click(); page.click('.select-opt:has-text("Los Gatos")'); page.wait_for_timeout(600)
    check(page.locator('path.sat-lot').count() == 3 and 'Casco' in page.inner_text('.leaflet-container'), 'estancia: el mapa muestra solo los lotes de esa estancia')
    check('0' in page.inner_text('.kpi.is-hero') or 't' in page.inner_text('.kpi.is-hero'), 'estancia: indicadores de la estancia')
    dm = page.evaluate("() => { const c = document.querySelector('.leaflet-container'), p = document.querySelector('.leaflet-semiaColor-pane'); return [c.classList.contains('has-lots'), (p.style.clipPath || '').startsWith('path('), getComputedStyle(document.querySelector('.sat-base')).filter] }")
    if page.locator('.leaflet-container.is-liviano').count():  # equipo con poca memoria (como este servidor de pruebas): una sola capa sin filtros
        check(dm[2] == 'none' and page.evaluate("getComputedStyle(document.querySelector('.leaflet-semiaColor-pane')).display") == 'none', f'mapa liviano: satélite en una sola capa, sin filtros ni recortes {dm}')
    else:
        check(dm[0] and dm[1] and 'grayscale' in dm[2], f'mapa: lotes a color y el resto en blanco y negro {dm}')
    page.click('.nav button:has-text("Lotes")'); page.wait_for_selector('.lot-card')
    check(page.locator('.lot-card').count() == 3, 'estancia: la pestaña Lotes respeta el filtro')
    page.fill('.lots-filters input', 'cas'); page.wait_for_timeout(150)
    check(page.locator('.lot-card').count() == 1, 'estancia: buscar lote por nombre')
    page.locator('.lots-filters input').press('Enter'); page.wait_for_timeout(300)
    check(page.locator('.modal').count() == 0, 'enter: en un buscador no dispara nada')
    page.fill('.lots-filters input', '')
    # Enter guarda: hectáreas de un lote
    page.locator('.lot-card').first.locator('button[aria-label^="Configurar"]').click(); page.wait_for_selector('.modal')
    ha = page.locator('.modal .field:has-text("Hectáreas") input').first
    check(',' in ha.input_value() or ha.input_value().isdigit(), f'lote: hectáreas con coma decimal ({ha.input_value()})')
    ha.click(); page.wait_for_selector('.kb-num')
    for _ in range(8): page.click('.kb-num .kb-key[data-k="del"]')
    for k in '123,5': page.click(f'.kb-num .kb-key[data-k="{k}"]')
    check(page.inner_text('.kb-val').startswith('123,5'), f"lote: teclado numérico con decimales ({page.inner_text('.kb-val')})")
    page.click('.kb-done'); page.click('.modal-foot .btn-primary')
    page.wait_for_selector('.modal', state='detached', timeout=5000)
    st2 = page.request.get(URL + '/api.php?action=state').json()['state']
    check(any(abs(float(l.get('ha') or 0) - 123.5) < 0.01 for l in st2['lots']), 'lote: guarda 123,5 ha (no 1235)')
    page.locator('.lots-filters .select').click(); page.click('.select-opt:has-text("Todas las secciones")'); page.wait_for_timeout(200)
    check(page.locator('.lot-card').count() == 6, 'estancia: todas = 6 lotes')
    page.click('.nav button:has-text("Silos")'); page.wait_for_selector('.filters')
    check(page.locator('.filters .field:has-text("Sección")').count() == 1, 'estancia: filtro también en Silos')
    page.click('.nav button:has-text("Inicio")'); page.wait_for_selector('path.sat-lot')
    check(next(x for x in st['silos'] if x['id'] == 'RB02001')['largo'] == s_['largo'], 'kml: la bolsa cargada no cambió')
    # supervisor: login → estancia → ubicación → solo Mapa, Silos, + y Lotes
    # Usuarios: el administrador da de alta al supervisor desde su propio menú
    page.click('.avatar-btn'); page.wait_for_selector('.set-link'); page.click('.set-link:has-text("Usuarios")'); page.wait_for_selector('.user-row')
    check(page.url.endswith('/dashboard/usuarios') and page.title() == 'Acopia · Usuarios', f'usuarios: ruta y título ({page.url})')
    page.click('button:has-text("Nuevo usuario")'); page.wait_for_selector('.user-form')
    fv = lambda lab, v: page.locator(f'.user-form .field:has(.field-label:text-is("{lab}")) input').fill(v)
    fv('Usuario', 'juan'); fv('Nombre', 'Juan'); fv('Apellido', 'Pérez'); fv('Email', 'juan@campo.com'); fv('Celular', '+54 9 2346 555123'); fv('Contraseña', 'juan123')
    layout_checks(page, 'usuarios alta')
    page.click('.user-form button:has-text("Crear usuario")'); page.wait_for_selector('.user-row:has-text("Juan Pérez")')
    jr = page.inner_text('.user-row:has-text("Juan Pérez")')
    check('Supervisor' in jr and 'juan@campo.com' in jr and '555123' in jr, f'usuarios: alta con rol, email y celular ({jr})')
    # Perfil: el administrador completa sus datos
    page.click('.avatar-btn'); page.wait_for_selector('#sg-perfil')
    pf = lambda lab: page.locator(f'#sg-perfil >> xpath=../.. >> .field:has(.field-label:text-is("{lab}")) input')
    check(pf('Nombre').input_value() == 'R.' and pf('Apellido').input_value() == 'Maldonado', f"perfil: nombre y apellido por separado ({pf('Nombre').input_value()} / {pf('Apellido').input_value()})")
    pf('Nombre').fill('Rodrigo')
    page.locator('#sg-perfil >> xpath=../.. >> .field:has(.field-label:text-is("Email")) input').fill('rodma@acopia.app')
    page.locator('#sg-perfil >> xpath=../.. >> .field:has(.field-label:text-is("Celular")) input').fill('2346 400500')
    page.click('.set-page button:has-text("Guardar")'); page.wait_for_timeout(600)
    me_ = next(u for u in page.request.get(URL + '/api.php?action=state').json()['state']['users'] if u['user'] == 'rodma')
    check(me_.get('email') == 'rodma@acopia.app' and '400500' in me_.get('tel', '') and me_.get('nombre') == 'Rodrigo' and me_.get('apellido') == 'Maldonado', f'perfil: guarda nombre, apellido, email y celular {me_}')
    check(', Rodrigo' in page.locator('.greet').inner_text() if page.locator('.greet').count() else True, 'perfil: el saludo usa el nombre')
    sctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, geolocation={'latitude': -35.9455, 'longitude': -60.3852, 'accuracy': 3})
    sp = sctx.new_page(); sbucket = []; watch(sp, sbucket)
    sp.goto(URL + '/login'); sp.wait_for_selector('.login-card')
    sp.fill('input[autocomplete=username]', 'juan'); sp.fill('input[type=password]', 'juan123'); sp.click('button[type=submit]')
    sp.wait_for_selector('.geo-gate')
    check(sp.locator('.est-gate').count() == 0 and sp.locator('.geo-gate button:has-text("Ahora no")').count() == 0, 'supervisor: no elige sección (trabaja con toda la estancia); la ubicación es obligatoria')
    layout_checks(sp, 'supervisor permisos')
    sctx.grant_permissions(['geolocation']); sp.click('.geo-gate button:has-text("Permitir todo")'); sp.wait_for_selector('.satmap'); sp.wait_for_timeout(800)
    navs = [t.strip() for t in sp.locator('.nav .nav-item:visible').all_inner_texts()]
    check(navs == ['Inicio', 'Silos', 'Estadísticas', 'Lotes'] and sp.title() == 'Acopia · Inicio' and sp.locator('.avatar-btn').count() == 1, f'supervisor: menú del celular con Estadísticas y perfil en el avatar {navs}')
    check(sp.locator('.map-sel.is-sec.is-set').count() == 1 and sp.locator('path.sat-lot').count() == 3 and 'Rincón' in sp.inner_text('.map-sel.is-sec'), f"supervisor: abre en la sección donde está (detectada por el GPS), con el filtro para cambiarla ({sp.locator('path.sat-lot').count()} lotes)")
    ab = sp.locator('.nav-add').bounding_box(); nb = sp.locator('.nav').bounding_box()
    check(ab['width'] >= 50 and ab['y'] >= nb['y'] - 8 and ab['y'] + ab['height'] <= nb['y'] + nb['height'], f'supervisor: botón + en la misma línea del menú, sin cortarse ({ab["width"]:.0f}px, {ab["y"] - nb["y"]:.0f}px)')
    sp.click('.nav-add'); sp.wait_for_selector('.cap-btn')
    chip = sp.inner_text('.cap-where')
    check('Rincón de Baguales' in chip and 'detectado' in chip and sp.get_attribute('.cap-lot-chip', 'aria-label').startswith('Lote 2'), f'supervisor: la app detecta sola la sección y el lote por la ubicación ({chip!r})')
    sp.click('.cap-lot-chip'); sp.wait_for_selector('.cap-lots')
    if sp.locator('.cap-mas').count(): sp.click('.cap-mas'); sp.wait_for_timeout(200)
    secs_ = [t.strip() for t in sp.locator('.cap-sec-sub').all_inner_texts()]
    check(len(secs_) == 2 and sp.inner_text('.cap-lot.is-sug b') == '2' and sp.locator('.cap-ring.is-cur').count() == 1, f'supervisor: puede cambiar a cualquier lote de la estancia, agrupados por sección {secs_}')
    sp.click('.cap-lots-sec:has-text("Rincón") .cap-lot:has(b:text-is("3"))'); sp.wait_for_selector('.cap-btn')
    check('afuera del lote 3' in sp.inner_text('.cap-border'), 'supervisor: avisa si está lejos del lote elegido')
    sp.click('.cap-btn')
    sp.wait_for_function("() => (document.querySelector('.modal .silo-id-num')?.textContent || '').length > 3", timeout=15000)
    check(sp.inner_text('.modal .silo-id-num') == 'RB03001', f"supervisor: respeta el lote elegido aunque el GPS caiga en otro ({sp.inner_text('.modal .silo-id-num')})")
    check('afuera del lote 3' in sp.inner_text('.modal'), 'supervisor: la ficha advierte la distancia al lote')
    sp.click('.modal .pick:has-text("Soja")')
    sp.locator('.modal .num-input').first.click(); sp.wait_for_selector('.kb-num')
    for k in '200000': sp.click(f'.kb-num .kb-key[data-k="{k}"]')
    check(sp.inner_text('.kb-val').startswith('200.000') and sp.inner_text('.kb-conv') == '= 200 t', f"supervisor: teclado numérico propio con toneladas ({sp.inner_text('.kb-conv')})")
    layout_checks(sp, 'supervisor teclado numérico')
    sp.click('.kb-done'); check(sp.inner_text('.modal .num-conv') == '= 200 t', 'supervisor: conversión debajo del campo')
    sp.locator('.modal textarea').click(); sp.wait_for_selector('.kb-text')
    for k in ['b', 'o', 'l', 's', 'a', 'space', 'r', 'o', 't', '´', 'a']: sp.click(f'.kb-text .kb-key[data-k="{k}"]')
    check(sp.input_value('.modal textarea') == 'Bolsa rotá', f"supervisor: teclado de texto propio con mayúscula y tilde ({sp.input_value('.modal textarea')})")
    check(sp.locator('.kb-bar-btn:has-text("Sistema")').count() == 1, 'supervisor: opción de volver al teclado del celular (dictado)')
    kb_top = sp.locator('.kb-text').bounding_box()['y']; ta_box = sp.locator('.modal textarea').bounding_box()
    check(ta_box['y'] + ta_box['height'] <= kb_top + 1, 'supervisor: el teclado no tapa el campo')
    sp.click('.kb-bar-btn.is-done')
    sp.click('.modal-foot .btn-primary'); sp.wait_for_selector('.modal', state='detached')
    sp.click('.nav button:has-text("Silos")'); sp.wait_for_selector('.list-card .silo-row')
    check(sp.locator('.list-card .silo-row').count() == 2 and sp.locator('.screen-head button:has-text("CSV")').count() == 0, 'supervisor: ve las cargas activas de su estancia')
    sp.locator('.list-card .silo-row:has-text("RB03001")').click(); sp.wait_for_selector('.card-facts')
    facts = sp.inner_text('.modal')
    check(all(x in facts for x in ['RB03001', 'Rincón de Baguales', 'Lote 3', 'Soja', '200.000 kg', 'Juan Pérez', 'Embolsado', 'Lugar']), 'supervisor: tarjeta con id, estancia, lote, grano, kg, lugar, fecha y usuario')
    layout_checks(sp, 'supervisor ficha')
    # prioridad de salida: el supervisor la marca desde la ficha
    sp.click('.modal .prio-pick .pick.is-alta'); sp.wait_for_timeout(500)
    s3 = next(x for x in sp.request.get(URL + '/api.php?action=state').json()['state']['silos'] if x['id'] == 'RB03001')
    check(s3.get('prio') == 'alta' and s3.get('prioPor') == 'juan', f"prioridad: el supervisor marca Alta ({s3.get('prio')}, {s3.get('prioPor')})")
    sp.click('.modal-head button[aria-label="Cerrar"]'); sp.wait_for_timeout(300)
    check(sp.locator('.list-card .silo-row').first.locator('.prio-tag').inner_text() == 'Alta', 'prioridad: la bolsa Alta encabeza la lista (orden por prioridad)')
    sp.locator('.filters .field:has(.field-label:text-is("Prioridad")) .select').click(); sp.click('.select-opt:has-text("Alta")'); sp.wait_for_timeout(200)
    check(sp.locator('.list-card .silo-row').count() == 1, 'prioridad: filtro Prioridad = Alta')
    sp.locator('.filters .field:has(.field-label:text-is("Prioridad")) .select').click(); sp.click('.select-opt:has-text("Todas")')
    # sincronización automática: el administrador (otra sesión) cambia la prioridad y el celular del supervisor lo ve sin recargar
    r = page.request.post(URL + '/api.php?action=setPrio', data=json.dumps({'id': 'RB03001', 'prio': 'baja'}), headers={'Content-Type': 'application/json'})
    check(r.ok, 'sincronización: cambio hecho desde otra sesión')
    try:
        sp.wait_for_function("() => [...document.querySelectorAll('.list-card .silo-row')].some(r => r.textContent.includes('RB03001') && r.textContent.includes('Baja'))", timeout=16000)
        ok_sync = True
    except Exception: ok_sync = False
    check(ok_sync, 'sincronización: el celular muestra el cambio en menos de 15 s, sin recargar la página')
    rv = sp.request.get(URL + '/api.php?action=rev').json()
    check(rv.get('ok') and len(rv.get('rev', '')) >= 8, f"sincronización: marca de versión liviana ({rv})")
    sp.click('.nav button:has-text("Lotes")'); sp.wait_for_selector('.lot-card')
    check(sp.locator('.lot-card button[aria-label^="Configurar"]').count() == 0, 'supervisor: no configura lotes')
    sp.locator('.lot-card:has(.lot-card-num:text-is("2")) .lot-card-main').first.click(); sp.wait_for_selector('.lot-sum')
    check('Maíz' in sp.inner_text('.grano-break') and '210 t' in sp.inner_text('.lot-sum') and '1' in sp.inner_text('.lot-sum'), f"supervisor: lote con silos, grano y toneladas ({sp.inner_text('.lot-sum')})")
    layout_checks(sp, 'supervisor lote'); sp.click('.modal-head button[aria-label="Cerrar"]')
    # filtro de sección en Lotes (toda la estancia por defecto)
    sec = sp.locator('.lots-filters .field:has(.field-label:text-is("Sección")) .select')
    check(sec.count() == 1, 'supervisor: desplegable de sección en Lotes')
    n_sec = sp.locator('.lot-card').count()
    sec.click(); sp.click('.select-opt:has-text("Los Gatos")'); sp.wait_for_timeout(600)
    check('Sin silobolsas' in sp.inner_text('.lot-grid'), f"supervisor: filtra los lotes de Los Gatos ({sp.locator('.lot-card').count()})")
    sp.locator('.lots-filters .field:has(.field-label:text-is("Sección")) .select').click(); sp.click('.select-opt:has-text("Todas las secciones")'); sp.wait_for_timeout(600)
    check(sp.locator('.lot-card').count() > n_sec, f"supervisor: puede ver toda la estancia ({sp.locator('.lot-card').count()} lotes, su sección {n_sec})")
    # el supervisor también tiene Estadísticas (con cambio de sección) y el informe en PDF
    sp.click('.nav button:has-text("Estadísticas")'); sp.wait_for_selector('.st-kpis')
    check(sp.url.endswith('/dashboard/estadisticas') and sp.locator('.stats-filters .field:has(.field-label:text-is("Sección"))').count() == 1, 'supervisor: Estadísticas disponible con sección')
    sp.click('.nav button:has-text("Silos")'); sp.wait_for_selector('.list-card'); sp.click('button:has-text("Informe PDF")'); sp.wait_for_selector('.pr-pick')
    check(sp.locator('.pr-acts button:has-text("Descargar PDF")').count() == 1 and sp.locator('.pr-pick .field-label:text-is("Secciones")').count() == 1, 'supervisor: genera el informe en PDF desde el celular, con todas las secciones')
    sp.click('.nav button:has-text("Silos")'); sp.wait_for_selector('.list-card')
    sp.click('.avatar-btn'); sp.wait_for_selector('.set-page')
    heads = sp.locator('.set-group-head h3').all_inner_texts()
    check(heads == ['Mis datos', 'Apariencia', 'Registro de silobolsas', 'App para Android'] and sp.url.endswith('/dashboard/perfil'), f'supervisor: perfil sin «Sección de trabajo» (usa toda la estancia) {heads}')
    sp.click('.nav button:has-text("Inicio")'); sp.wait_for_selector('.satmap')
    # Dispositivos: el administrador ve dónde se usa la app y deshabilita / habilita el teléfono del supervisor
    sp.evaluate("() => localStorage.setItem('acopia.apk', '1')"); sp.reload(); sp.wait_for_selector('.satmap'); sp.wait_for_timeout(600)
    page.goto(URL + '/dashboard/usuarios'); page.wait_for_selector('.dev-sec'); page.wait_for_selector('.dev-row', timeout=8000)
    row = page.locator('.dev-row:has-text("App Android")').first
    check(row.count() == 1 and 'Juan' in row.inner_text() and 'Habilitada' in row.inner_text(), f"dispositivos: la app Android del supervisor figura ({page.inner_text('.dev-list')[:80]})")
    row.locator('button:has-text("Deshabilitar")').click(); page.wait_for_selector('.modal:has-text("Deshabilitar dispositivo")')
    page.click('.modal-foot button:has-text("Deshabilitar")'); page.wait_for_selector('.modal', state='detached'); page.wait_for_timeout(300)
    check('Deshabilitada' in page.locator('.dev-row:has-text("App Android")').first.inner_text() and page.locator('.dev-row:has-text("App Android") button:has-text("Habilitar")').count() == 1, 'dispositivos: queda deshabilitada con botón Habilitar')
    sp.reload(); sp.wait_for_selector('.dev-block', timeout=10000)
    check('App en mantenimiento' in sp.inner_text('.dev-block') and sp.locator('.dev-block .mant-art').count() == 1 and sp.locator('.nav').count() == 0, 'dispositivos: el teléfono deshabilitado ve «App en mantenimiento» y no puede usar la app')
    page.locator('.dev-row:has-text("App Android") button:has-text("Habilitar")').click(); page.wait_for_timeout(500)
    check('Habilitada' in page.locator('.dev-row:has-text("App Android")').first.inner_text(), 'dispositivos: volver a habilitar')
    sp.wait_for_selector('.mant-upd:has-text("ya está disponible")', timeout=25000)
    check(True, 'dispositivos: al habilitarlo aparece el aviso «La app ya está disponible» (sin tocar nada)')
    sp.click('.mant-upd button:has-text("Abrir")'); sp.wait_for_selector('.satmap', timeout=15000)
    check(sp.locator('.dev-block').count() == 0, 'dispositivos: el teléfono habilitado vuelve a funcionar')
    own = page.locator('.dev-row:has(.dev-yo) button:has-text("Deshabilitar")')
    check(own.count() == 0 or own.is_disabled(), 'dispositivos: no se puede deshabilitar el propio dispositivo')
    check(not sbucket or all('423' in m for m in sbucket), f'supervisor: sin errores de consola {sbucket[:3]}')
    sctx.close()
    page.request.post(URL + '/api.php?action=deleteSilo', data=json.dumps({'id': 'RB03001'}), headers={'Content-Type': 'application/json'})
    mapas(page); page.wait_for_selector('.kml-file')
    check(page.locator('.kml-file').count() == 2 and 'campo2.kml' in page.inner_text('.kml-files') and 'Los Gatos' in page.inner_text('.kml-files'), 'kml: listado de 2 estancias con su archivo')
    page.locator('.kml-file').nth(1).locator('button[aria-label^="Renombrar"]').click(); page.locator('.kml-file').nth(1).locator('input').nth(0).fill('Campo norte')
    page.locator('.kml-file').nth(1).locator('button:has-text("Guardar")').click(); page.wait_for_timeout(400)
    check('Campo norte' in page.inner_text('.kml-files'), 'kml: renombrar una estancia')
    ajustes(page)
    check('Campo norte' in page.inner_text('#sg-estancia >> xpath=../..') and 'LG' in page.inner_text('.set-page'), 'ajustes: estancias con su sigla')
    page.click('.nav button:has-text("Lotes")'); page.wait_for_selector('.lot-card')
    check('Sin silobolsas' in page.locator('.lot-card.is-casco').inner_text(), 'kml: el Casco figura sin silobolsas')
    mapas(page); page.wait_for_selector('.kml-file')
    page.locator('.kml-file').nth(1).locator('button[aria-label^="Quitar"]').click(); page.locator('.kml-file').nth(1).locator('button:has-text("Quitar")').click(); page.wait_for_timeout(500)
    st = page.request.get(URL + '/api.php?action=state').json()['state']
    check([l['num'] for l in st['lots']] == [1, 2, 3] and page.locator('.kml-file').count() == 1, 'kml: quitar un KML borra solo sus lotes')
    ajustes(page)
    check('KML' in page.inner_text('.set-page') and page.locator('.geo-pt').count() == 0, 'kml: ajustes sin puntos de control')
    # versión nueva publicada: aparece el botón flotante y recarga
    check(page.locator('.upd').count() == 0, 'versión: sin aviso cuando está al día')
    vj = SRV / 'version.json'; orig = vj.read_text()
    vj.write_text('{"v":"zz-nueva"}'); page.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); page.wait_for_selector('.upd', timeout=8000); page.wait_for_timeout(500)
    r_ = page.evaluate("()=>{const a=document.querySelector('.upd').getBoundingClientRect(),n=document.querySelector('.nav').getBoundingClientRect();return [a.bottom,n.top,a.left>=0&&a.right<=innerWidth]}")
    check(r_[0] <= r_[1] and r_[2], f'versión: botón flotante sobre la barra, sin taparla {r_}')
    check('Nueva versión' in page.inner_text('.upd'), 'versión: muestra «Nueva versión»')
    vj.write_text(orig)
    with page.expect_navigation(): page.click('.upd-btn')
    page.wait_for_selector('.app'); page.wait_for_timeout(500)
    check(page.locator('.upd').count() == 0, 'versión: tras actualizar desaparece el aviso')
    check(not bucket, f'kml: sin errores de consola {bucket[:3]}')
    ctx.close()

    # Modo local (file://): sin servidor, colocar silo tocando el mapa
    bucket = []
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
    page = ctx.new_page(); watch(page, bucket)
    page.goto((ROOT / 'public_html/app.html').as_uri()); page.wait_for_selector('.login-card')
    check('Modo local' in page.inner_text('.login-card'), 'local: detecta modo local')
    page.fill('input[autocomplete=username]', 'rodma'); page.fill('input[type=password]', 'rmaldonado'); page.click('button[type=submit]')
    page.wait_for_selector('.geo-gate')
    check('Permisos de la app' in page.inner_text('.geo-gate') and page.locator('.geo-gate button:has-text("Permitir todo")').count() == 1, 'local: primero pide activar la ubicación')
    layout_checks(page, 'local ubicación')
    page.click('.geo-gate button:has-text("Ahora no")')
    page.wait_for_selector('.satmap'); page.wait_for_timeout(300)
    page.click('.nav-add'); page.wait_for_selector('.kml-sec')
    check(page.locator('.kml-sec').count() == 1, 'local: sin lotes con coordenadas, «+» lleva a cargar el KML')
    page.set_input_files('.kml-sec input[type=file]', str(KML)); page.wait_for_selector('.kml-row')
    page.locator('.kml-row').nth(2).locator('input').fill('3'); b3 = page.locator('.kml-sec .btn-primary'); b3.click(); page.wait_for_selector('.kml-confirm'); b3.click(); page.wait_for_selector('path.sat-lot', timeout=10000)
    page.reload(); page.wait_for_selector('path.sat-lot')
    check(page.locator('path.sat-lot').count() == 3, 'local: lotes del KML persisten tras recargar')
    page.click('.avatar-btn'); page.wait_for_selector('.set-page')
    heads = page.locator('.set-group-head h3').all_inner_texts()
    check(heads == ['Mis datos', 'Apariencia', 'Registro de silobolsas'] and page.locator('.set-link').count() == 3, f'local: perfil del administrador {heads}')
    page.click('.set-link:has-text("Ajustes")'); page.wait_for_selector('#sg-empresa')
    heads = page.locator('.set-group-head h3').all_inner_texts()
    check(heads == ['Empresa', 'Variedades', 'Registro de silobolsas', 'Secciones', 'Lotes y ubicación', 'Datos', 'Silobolsas de prueba'], f'local: ajustes ordenados {heads}')
    # variedades propias de la empresa: agregar, renombrar y quitar
    page.locator('.var-add input').fill('Soja DM 46i20'); page.keyboard.press('Enter'); page.wait_for_selector('.var-row:has-text("Soja DM 46i20")')
    check(page.locator('.var-row').count() == 7, f"variedades: agregar ({page.locator('.var-row').count()})")
    page.click('.var-row:has-text("Cebada") button[aria-label="Renombrar Cebada"]'); page.locator('.var-edit input').fill('Cebada cervecera'); page.keyboard.press('Enter')
    page.wait_for_selector('.var-row:has-text("Cebada cervecera")')
    page.click('.var-row:has-text("Sorgo") button[aria-label="Quitar Sorgo"]'); page.click('.var-row button:has-text("Quitar")'); page.wait_for_timeout(300)
    vs = page.locator('.var-name b').all_inner_texts()
    check('Sorgo' not in vs and 'Cebada cervecera' in vs and vs[-1] == 'Soja DM 46i20', f'variedades: renombrar y quitar {vs}')
    d_ = page.evaluate("JSON.parse(localStorage.getItem('semia.data.v1') || 'null')") or {}
    check((d_.get('variedades') or [])[-1:] == ['Soja DM 46i20'], f"variedades: se guardan en el modo local ({(d_.get('variedades') or [])[-2:]})")
    layout_checks(page, 'local ajustes')
    check(not bucket, f'local: sin errores de consola {bucket[:3]}')
    br.close()
print(f'e2e: {ok} OK, {len(errs)} fallas'); sys.exit(1 if errs else 0)
