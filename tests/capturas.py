# Capturas reales de la app para la landing (se corre en GitHub Actions, que tiene acceso a las imágenes satelitales).
# Uso: python3 tests/capturas.py http://127.0.0.1:PUERTO DIR_DATOS SALIDA
# Arma una sección de ejemplo con 6 lotes, registra silobolsas sobre el borde de los lotes (como en el campo)
# y guarda cada pantalla del recorrido con la posición de los botones que toca el dedo en la animación.
import json, shutil, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

URL, DAT, OUT = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
ROOT = Path(__file__).resolve().parent.parent
OUT.mkdir(parents=True, exist_ok=True)
DAT.mkdir(parents=True, exist_ok=True)
shutil.copy(ROOT / 'public_html/data.seed.json', DAT / 'data.json')

# 6 lotes de ~100 ha (3 × 2) con un camino interno entre las dos filas
LA0, LO0, W, H, GAP = -35.9400, -60.4000, 0.0110, 0.0090, 0.0004
def lot(col, row):
    a = LO0 + col * (W + GAP); top = LA0 - row * (H + GAP)
    return dict(w=a, e=a + W, n=top, s=top - H)
LOTS = {31 + r * 3 + c: lot(c, r) for r in range(2) for c in range(3)}
def ring(b):
    pts = [(b['w'], b['n']), (b['e'], b['n']), (b['e'], b['s']), (b['w'], b['s']), (b['w'], b['n'])]
    return ' '.join(f'{x:.6f},{y:.6f},0' for x, y in pts)
kml = OUT / 'la-aurora.kml'
kml.write_text('<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><name>La Aurora</name>' + ''.join(
    f'<Placemark><name>Lote {n}</name><ExtendedData><Data name="ha"><value>{98 + n % 7}</value></Data></ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>{ring(b)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>'
    for n, b in LOTS.items()) + '</Folder></Document></kml>', encoding='utf-8')

# silobolsas: sobre el borde que da al camino, a ~15 m del alambrado, de 60 m de largo
M_LAT, M_LNG = 1 / 111320, 1 / 90200   # grados por metro a esta latitud
def bolsa(n, desde_m, fila=0):
    b = LOTS[n]; arriba = n <= 33
    la = (b['s'] + (15 + fila * 9) * M_LAT) if arriba else (b['n'] - (15 + fila * 9) * M_LAT)
    lo = b['w'] + desde_m * M_LNG
    return (la, lo), (la, lo + 60 * M_LNG)
SILOS = [  # lote, metros desde la esquina, fila, kg, grano, humedad, prioridad
    (31, 140, 0, '214300', 'Soja', '128', 'alta'), (31, 140, 1, '198700', 'Soja', '139', 'media'),
    (32, 380, 0, '232900', 'Maíz', '152', 'media'), (33, 600, 0, '176400', 'Trigo', '121', 'alta'),
    (34, 220, 0, '205800', 'Maíz', '171', 'baja'), (35, 480, 0, '189200', 'Girasol', '94', 'alta'),
]
ULTIMO = (36, 300, 0, '212300', 'Soja', '132', 'alta')   # la bolsa que se registra en la animación

boxes = {}
def shot(pg, name, *sels):
    pg.wait_for_timeout(350)
    pg.screenshot(path=str(OUT / f'{name}.png'))
    for s in sels:
        bb = pg.locator(s).first.bounding_box()
        boxes.setdefault(name, []).append({'sel': s, 'x': round((bb['x'] + bb['width'] / 2) / 390 * 100, 2), 'y': round((bb['y'] + bb['height'] / 2) / 797 * 100, 2)})

def kg_keys(pg, field_idx, digits, close=True):
    pg.locator('.modal .num-input').nth(field_idx).click(); pg.wait_for_selector('.kb-num')
    for k in digits: pg.click(f'.kb-num .kb-key[data-k="{k}"]')
    if close: pg.click('.kb-done'); pg.wait_for_selector('.kb-num', state='detached')

def registrar(pg, ctx, s, frames=False):
    n, m, fila, kg, grano, hum, prio = s
    (a, b) = bolsa(n, m, fila)
    ctx.set_geolocation({'latitude': a[0] - 40 * M_LAT * (1 if n <= 33 else -1), 'longitude': a[1], 'accuracy': 3}); pg.wait_for_timeout(1500)
    if frames: pg.wait_for_timeout(2500); shot(pg, '01-inicio', '.nav-add')
    pg.click('.nav-add'); pg.wait_for_selector('.cap-lots, .cap-btn'); pg.wait_for_timeout(900)
    if pg.locator('.cap-btn').count(): pg.click('.cap-lot-chip'); pg.wait_for_selector('.cap-lots'); pg.wait_for_timeout(400)  # la app ya detectó un lote: se elige a mano
    if frames: shot(pg, '02-lote', f'.cap-lot:has(b:text-is("{n}")) >> nth=0')
    pg.click(f'.cap-lot:has(b:text-is("{n}")) >> nth=0'); pg.wait_for_selector('.cap-btn')
    pg.click('.cap-modo button:has-text("Preciso")')  # la portada muestra cabecera y cola
    ctx.set_geolocation({'latitude': a[0], 'longitude': a[1], 'accuracy': 3}); pg.wait_for_timeout(2200)
    if frames: shot(pg, '03-cabecera', '.cap-btn')
    pg.click('.cap-btn'); pg.wait_for_selector('.cap-dist', timeout=20000)
    ctx.set_geolocation({'latitude': b[0], 'longitude': b[1], 'accuracy': 3}); pg.wait_for_timeout(2200)
    if frames: shot(pg, '04-cola', '.cap-btn')
    pg.click('.cap-btn')
    pg.wait_for_function("() => (document.querySelector('.modal .silo-id-num')?.textContent || '').length > 3", timeout=20000)
    pg.click(f'.modal .pick:has-text("{grano}")')
    kg_keys(pg, 0, kg, close=not frames)
    if frames: shot(pg, '05-kilos', '.kb-done'); pg.click('.kb-done'); pg.wait_for_selector('.kb-num', state='detached')
    kg_keys(pg, 1, hum[:-1] + ',' + hum[-1])
    if prio: pg.click(f'.modal .prio-pick .pick.is-{prio}')
    if frames:
        pg.locator('.modal .prio-pick').scroll_into_view_if_needed(); shot(pg, '06-ficha', '.modal-foot .btn-primary')
    pg.click('.modal-foot .btn-primary'); pg.wait_for_selector('.modal', state='detached'); pg.wait_for_timeout(600)

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={'width': 390, 'height': 797}, device_scale_factor=3, has_touch=True, is_mobile=True,
                         permissions=['geolocation', 'notifications', 'camera'], geolocation={'latitude': -35.9445, 'longitude': -60.3950, 'accuracy': 3},
                         timezone_id='America/Argentina/Buenos_Aires', locale='es-AR')
    pg = ctx.new_page()
    pg.goto(URL + '/login'); pg.wait_for_selector('.login-card')
    pg.fill('input[autocomplete=username]', 'rodma'); pg.fill('input[type=password]', 'rmaldonado'); pg.click('button[type=submit]')
    pg.wait_for_timeout(1200)
    for t in ['Permitir todo', 'Ahora no']:
        if pg.locator(f'button:has-text("{t}")').count(): pg.click(f'button:has-text("{t}")'); break
    pg.wait_for_selector('.satmap')
    pg.request.post(URL + '/api.php?action=saveUser', data=json.dumps({'u': {'user': 'rodma', 'nombre': 'Rodrigo', 'apellido': 'Maldonado', 'rol': 'admin'}}), headers={'Content-Type': 'application/json'})
    pg.request.post(URL + '/api.php?action=saveEstancia', data=json.dumps({'estancia': {'nombre': 'Agropecuaria La Aurora', 'sigla': 'LA'}}), headers={'Content-Type': 'application/json'})
    # lotes desde el KML
    pg.click('.avatar-btn'); pg.wait_for_selector('.set-link')
    pg.goto(URL + '/dashboard/mapas'); pg.wait_for_selector('.kml-sec')
    pg.set_input_files('.kml-sec input[type=file]', str(kml)); pg.wait_for_selector('.kml-row')
    pg.fill('.kml-est input >> nth=0', 'La Aurora'); pg.wait_for_timeout(150)
    btn = pg.locator('.kml-sec .btn-primary'); btn.click(); pg.wait_for_selector('.kml-confirm'); btn.click()
    pg.wait_for_selector('.leaflet-container', timeout=15000)
    pg.goto(URL + '/dashboard/inicio'); pg.wait_for_selector('.satmap'); pg.wait_for_timeout(1500)
    for s in SILOS: registrar(pg, ctx, s)
    pg.reload(); pg.wait_for_selector('.satmap')
    registrar(pg, ctx, ULTIMO, frames=True)
    pg.wait_for_timeout(2500); shot(pg, '07-guardada')
    # navegación GPS hasta la bolsa con prioridad de salida del lote 34
    (dest, _) = bolsa(34, 220, 0)
    start = (dest[0] + 260 * M_LAT, dest[1] + 330 * M_LNG)
    ctx.set_geolocation({'latitude': start[0], 'longitude': start[1], 'accuracy': 4}); pg.wait_for_timeout(2000)
    pg.click('.nav-start'); pg.wait_for_selector('.nav-near-row'); pg.wait_for_timeout(2500)
    row = '.nav-near-row:has-text("LA34001")'
    shot(pg, '08-cercanas', row)
    pg.click(row); pg.wait_for_timeout(2500)
    camino = [(start[0] - 30 * M_LAT, start[1] - 20 * M_LNG)]
    # por el camino interno y después hacia la bolsa
    via = (LOTS[34]['n'] + 20 * M_LAT, start[1] - 60 * M_LNG)
    for k in range(1, 6): camino.append((start[0] + (via[0] - start[0]) * k / 5, start[1] + (via[1] - start[1]) * k / 5))
    for k in range(1, 7): camino.append((via[0] + (dest[0] - via[0]) * k / 6, via[1] + (dest[1] + 30 * M_LNG - via[1]) * k / 6))
    for i, (la, lo) in enumerate(camino):
        ctx.set_geolocation({'latitude': la, 'longitude': lo, 'accuracy': 4}); pg.wait_for_timeout(1300)
        pg.screenshot(path=str(OUT / f'09-nav-{i:02d}.png'))
    ctx.set_geolocation({'latitude': dest[0], 'longitude': dest[1] + 30 * M_LNG, 'accuracy': 3}); pg.wait_for_timeout(2500)
    shot(pg, '10-llegaste')
    pg.click('.navi-foot button:has-text("Terminar")'); pg.wait_for_timeout(600)
    # panel: silobolsas ordenadas por prioridad de salida
    # historia de la temporada: embolsados en distintos meses, bolsas ya despachadas y una en extracción
    d = json.loads((DAT / 'data.json').read_text())
    emb = {'LA31001': '2026-04-16', 'LA31002': '2026-04-22', 'LA32001': '2026-05-08', 'LA33001': '2026-06-12', 'LA34001': '2026-05-27', 'LA35001': '2026-07-03', 'LA36001': '2026-11-27'}
    for x in d['silos']:
        if x['id'] in emb: x['creadoEn'] = emb[x['id']] + 'T15:10:00+00:00'
    byid = {x['id']: x for x in d['silos']}
    byid['LA32001'].update(inicio='2026-11-20')
    hist = [('LA31001', 'LA31003', '2026-03-24', '2026-08-04', '2026-08-06', 196400, 12.4, 'Soja'), ('LA31001', 'LA31004', '2026-03-28', '2026-09-15', '2026-09-17', 203100, 13.1, 'Soja'),
            ('LA33001', 'LA33002', '2026-01-12', '2026-06-20', '2026-06-21', 171800, 12.0, 'Trigo'), ('LA34001', 'LA34002', '2026-04-30', '2026-10-02', '2026-10-05', 221500, 15.8, 'Maíz'),
            ('LA35001', 'LA35002', '2026-02-18', '2026-07-22', '2026-07-23', 158300, 8.9, 'Girasol'), ('LA32001', 'LA32002', '2026-05-02', '2026-11-03', '2026-11-06', 229700, 14.6, 'Maíz')]
    for src, nid, e, ini, fin, kg, hum, gr in hist:
        c = dict(byid[src]); c.update(id=nid, creadoEn=e + 'T15:10:00+00:00', inicio=ini, fin=fin, kg=kg, hum=hum, grano=gr, prio='alta', foto=None, obs='')
        d['silos'].append(c)
    (DAT / 'data.json').write_text(json.dumps(d, ensure_ascii=False))
    pg.goto(URL + '/dashboard/silos'); pg.wait_for_selector('.silo-row'); pg.wait_for_timeout(800); shot(pg, '11-silos')
    pg.goto(URL + '/dashboard/estadisticas'); pg.wait_for_selector('.st-kpis'); pg.wait_for_timeout(1600); shot(pg, '13-estadisticas')
    pg.goto(URL + '/dashboard/lotes'); pg.wait_for_selector('.lot-card'); pg.wait_for_timeout(800); shot(pg, '12-lotes')
    # escritorio: además de La Aurora, una «Sección X» ficticia de 24 lotes con una campaña completa simulada
    # (las silobolsas las genera la misma app con «Silobolsas de prueba»: una variedad por lote, en franjas de lotes vecinos)
    import math, random
    random.seed(7)
    d = json.loads((DAT / 'data.json').read_text()); g = d['georef']
    RT, RAD = 6371008.8, math.pi / 180
    kx, ky = g['s'] * RT * math.cos(g['lat0'] * RAD) * RAD, g['s'] * RT * RAD
    to_map = lambda la, lo: [round(g['ox'] + (lo - g['lng0']) * kx, 2), round(g['oy'] - (la - g['lat0']) * ky, 2)]
    XLA, XLO, COLS, ROWS, LW, LH = -35.9050, -60.2700, 6, 4, 1150, 1000   # 12 km al noreste, lotes de ~115 ha
    grid = [[(XLA - r * LH * M_LAT + random.uniform(-45, 45) * M_LAT, XLO + c * LW * M_LNG + random.uniform(-60, 60) * M_LNG) for c in range(COLS + 1)] for r in range(ROWS + 1)]
    lots_x = []
    for r in range(ROWS):
        for c in range(COLS):
            q = [grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]]
            cla, clo = sum(p[0] for p in q) / 4, sum(p[1] for p in q) / 4
            q = [(cla + (la - cla) * 0.975, clo + (lo - clo) * 0.975) for la, lo in q]   # calle de ~25 m entre lotes
            poly = [to_map(la, lo) for la, lo in q]; n = r * COLS + c + 1
            area = abs(sum(poly[i][0] * poly[(i + 1) % 4][1] - poly[(i + 1) % 4][0] * poly[i][1] for i in range(4))) / 2 / g['s'] ** 2 / 10000
            lots_x.append({'id': f'kx:{n}', 'num': n, 'ha': round(area), 'nombre': '', 'obs': '', 'poly': poly, 'subs': [], 'label': to_map(cla, clo), 'kml': 'kx'})
    d['lots'] += lots_x
    g.setdefault('kmls', []).append({'id': 'kx', 'archivo': 'seccion-x.kml', 'nombre': 'Sección X', 'sigla': 'SX', 'fecha': '2026-11-02T12:00:00+00:00', 'lotes': [l['num'] for l in lots_x]})
    (DAT / 'data.json').write_text(json.dumps(d, ensure_ascii=False))
    XC = {'latitude': XLA - ROWS * LH * M_LAT / 2, 'longitude': XLO + COLS * LW * M_LNG / 2, 'accuracy': 4}
    d = br.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=2, permissions=['geolocation', 'notifications', 'camera'],
                       geolocation=XC, timezone_id='America/Argentina/Buenos_Aires', locale='es-AR')
    dp = d.new_page(); dp.goto(URL + '/login'); dp.wait_for_selector('.login-card')
    dp.fill('input[autocomplete=username]', 'rodma'); dp.fill('input[type=password]', 'rmaldonado'); dp.click('button[type=submit]'); dp.wait_for_timeout(1200)
    for t in ['Permitir todo', 'Ahora no']:
        if dp.locator(f'button:has-text("{t}")').count(): dp.click(f'button:has-text("{t}")'); break
    dp.wait_for_selector('.satmap')
    dp.goto(URL + '/dashboard/ajustes'); dp.wait_for_selector('section:has(#sg-prueba)')
    dp.click('section:has(#sg-prueba) .select'); dp.click('.select-opt:has-text("Sección X")'); dp.wait_for_timeout(300)
    dp.click('section:has(#sg-prueba) button:has-text("Agregar silobolsas de prueba")'); dp.wait_for_selector('.modal')
    dp.click('.modal-foot button:has-text("Agregar")'); dp.wait_for_selector('.modal', state='detached'); dp.wait_for_timeout(800)
    dp.goto(URL + '/dashboard/inicio'); dp.wait_for_selector('.satmap'); dp.wait_for_timeout(5000); dp.screenshot(path=str(OUT / '20-escritorio-inicio.png'))
    dp.goto(URL + '/dashboard/silos'); dp.wait_for_selector('.silo-row'); dp.wait_for_timeout(1200); dp.screenshot(path=str(OUT / '21-escritorio-silos.png'))
    dp.goto(URL + '/dashboard/estadisticas'); dp.wait_for_selector('.st-kpis'); dp.wait_for_timeout(1800); dp.screenshot(path=str(OUT / '22-escritorio-estadisticas.png'))
    br.close()
(OUT / 'boxes.json').write_text(json.dumps(boxes, indent=1))
print('capturas:', sorted(x.name for x in OUT.glob('*.png')))
