"""Crea le icone dell'app per la schermata Home (180/192/512 px) dal logo FedeHub.ico."""
from pathlib import Path
from PIL import Image

MOBILE = Path(__file__).resolve().parents[1]
ico = Image.open(MOBILE.parent / 'sorgente' / 'assets' / 'FedeHub.ico')
ico.size = (256, 256)
logo = ico.convert('RGBA')
out = MOBILE / 'app-icons'
out.mkdir(exist_ok=True)


def tile(size, pad):
    bg = Image.new('RGBA', (size, size))
    top, bottom = (16, 26, 58), (8, 14, 36)
    for y in range(size):
        t = y / (size - 1)
        c = tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)) + (255,)
        bg.paste(c, (0, y, size, y + 1))
    inner = round(size * (1 - 2 * pad))
    l = logo.resize((inner, inner), Image.LANCZOS)
    bg.alpha_composite(l, ((size - inner) // 2, (size - inner) // 2))
    return bg


tile(180, 0.0).convert('RGB').save(out / 'apple-touch-icon.png')
tile(192, 0.0).save(out / 'icon-192.png')
tile(512, 0.0).save(out / 'icon-512.png')
tile(512, 0.1).save(out / 'icon-512-maskable.png')
print('ok')

