# Imagen satelital de la portada: mosaico de teselas Esri World Imagery de un campo de la zona,
# unido y guardado como WebP liviano. Corre en GitHub Actions (acá sí hay internet).
# Uso: python tests/campo.py
import io, math, urllib.request
from pathlib import Path
from PIL import Image, ImageEnhance
ROOT = Path(__file__).resolve().parent.parent
LAT, LNG, Z, COLS, ROWS = -35.9445, -60.3950, 16, 8, 5
def tile(lat, lng, z):
    n = 2 ** z; x = (lng + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return int(x), int(y)
cx, cy = tile(LAT, LNG, Z)
x0, y0 = cx - COLS // 2, cy - ROWS // 2
im = Image.new('RGB', (COLS * 256, ROWS * 256))
for j in range(ROWS):
    for i in range(COLS):
        url = f'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{Z}/{y0 + j}/{x0 + i}'
        req = urllib.request.Request(url, headers={'User-Agent': 'acopia-landing/1.0'})
        im.paste(Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=30).read())).convert('RGB'), (i * 256, j * 256))
im = ImageEnhance.Color(im).enhance(1.08)
im = im.resize((1920, round(im.height * 1920 / im.width)), Image.LANCZOS)
out = ROOT / 'public_html/img/campo.webp'
im.save(out, 'WEBP', quality=70, method=6)
print('campo.webp', im.size, out.stat().st_size // 1024, 'KB')
