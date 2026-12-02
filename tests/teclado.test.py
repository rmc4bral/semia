# Campos numéricos: teclado físico de la PC (incluido el numérico) y teclado propio táctil con toques rápidos.
# Uso: python3 tests/teclado.test.py URL   (necesita al menos una silobolsa cargada)
import sys
from playwright.sync_api import sync_playwright
U = sys.argv[1]; ok = fail = 0
def check(c, msg):
    global ok, fail
    if c: ok += 1; print('OK', msg)
    else: fail += 1; print('FALLA:', msg)
def abrir(pg):
    pg.goto(U + '/login'); pg.fill('input[autocomplete=username]', 'rodma'); pg.fill('input[type=password]', 'rmaldonado'); pg.click('button[type=submit]'); pg.wait_for_timeout(2500)
    pg.locator('.nav button:has-text("Silos")').first.click(); pg.wait_for_timeout(800)
    pg.locator('.list-card .silo-line, .list-card .silo-row').first.click(); pg.wait_for_selector('.modal')
    pg.locator('.modal button:has-text("Editar")').first.click(); pg.wait_for_selector('.num-input')
    return pg.locator('.num-input[aria-label="Kilos"]'), pg.locator('.num-input[aria-label="Humedad"]')
with sync_playwright() as p:
    br = p.chromium.launch()
    geo = dict(permissions=['geolocation', 'notifications', 'camera'], geolocation={'latitude': -35.9445, 'longitude': -60.395, 'accuracy': 3})
    ctx = br.new_context(viewport={'width': 1366, 'height': 860}, **geo); pg = ctx.new_page(); kg, hum = abrir(pg)
    kg.click(); kg.press('Control+a'); kg.press('Backspace'); kg.type('185000')
    check(kg.input_value() == '185.000', f'PC: kilos con puntos de miles automáticos ({kg.input_value()})')
    kg.press('Home'); kg.press('ArrowRight'); kg.type('2')
    check(kg.input_value() == '1.285.000', f'PC: escribir en el medio no salta el cursor ({kg.input_value()})')
    kg.type('7')
    check(kg.input_value() == '1.285.000', f'PC: pasado el máximo, la tecla no se toma ni corta otro dígito ({kg.input_value()})')
    hum.click(); hum.press('Control+a'); hum.press('Backspace'); hum.type('13'); hum.press('NumpadDecimal'); hum.type('5')
    check(hum.input_value() == '13,5', f'PC: el punto del teclado numérico es la coma decimal ({hum.input_value()})')
    hum.press('Control+a'); hum.press('Backspace'); hum.type('14.25')
    check(hum.input_value() == '14,2', f'PC: humedad con un decimal ({hum.input_value()})')
    ctx.close()
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, **geo); pg = ctx.new_page(); kg, hum = abrir(pg)
    kg.tap(); pg.wait_for_selector('.kb-num')
    pg.wait_for_timeout(350)
    hit = pg.evaluate("() => [...document.querySelectorAll('.kb-num [data-k]')].every(k => { const r = k.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e && e.closest('[data-k]') === k; })")
    kb = pg.evaluate("() => { const r = document.querySelector('.kb-num').getBoundingClientRect(); return [Math.round(r.bottom), Math.round((visualViewport || window).height), scrollY]; }")
    check(hit and abs(kb[0] - kb[1]) <= 1 and kb[2] == 0, f'táctil: cada tecla recibe el toque donde se dibuja; teclado pegado al borde visible y página quieta {kb}')
    tap = "keys => { const k = d => document.querySelector(`.kb-num [data-k=\"${d}\"]`).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); keys.forEach(k); }"
    pg.evaluate(tap, ['del'] * 10); pg.dispatch_event('.kb-num [data-k="del"]', 'pointerup')
    pg.evaluate(tap, ['2', '1', '5', '3', '0', '0']); pg.wait_for_timeout(150)
    check(kg.input_value() == '215.300', f'táctil: seis toques seguidos sin perder dígitos ({kg.input_value()})')
    # teclado de texto propio (observaciones): letras rápidas, mayúscula inicial y tilde
    ta = pg.locator('.kb-text-field textarea').first
    pg.dispatch_event('.modal-head', 'pointerdown'); pg.wait_for_timeout(150); ta.evaluate('e => e.scrollIntoView()'); ta.dispatch_event('click'); pg.wait_for_selector('.kb-text')
    pg.evaluate(tap.replace('.kb-num', '.kb-text'), ['del'] * 40); pg.dispatch_event('.kb-text [data-k="del"]', 'pointerup')
    pg.evaluate(tap.replace('.kb-num', '.kb-text'), ['l', 'o', 't', 'e', 'space', 'h', 'u', 'm', '´', 'e', 'd', 'o'])
    pg.wait_for_timeout(150)
    check(ta.input_value() == 'Lote humédo', f'táctil: texto rápido sin perder letras, con mayúscula y tilde ({ta.input_value()!r})')
    ctx.close(); br.close()
print(f'teclado: {ok} OK, {fail} fallas'); sys.exit(1 if fail else 0)
