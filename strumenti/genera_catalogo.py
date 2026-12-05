"""Rigenera mobile/js/catalog.js dal catalogo del programma Windows (sorgente/catalog.py)
e dalle icone presenti in mobile/icons. Da lanciare dopo aver aggiunto icone o servizi:

    python mobile/strumenti/genera_catalogo.py
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

MOBILE = Path(__file__).resolve().parents[1]
SORGENTE = MOBILE.parent / 'sorgente'
sys.path.insert(0, str(SORGENTE))
from catalog import CATEGORIES, CATALOG, EXTRA_FIELDS, ICON_DOMAINS, ICON_ALIASES, PROFILE_HINTS  # noqa: E402

icons = MOBILE / 'icons'
aliases_dst = icons / 'aliases'
aliases_dst.mkdir(parents=True, exist_ok=True)
for f in (SORGENTE / 'assets' / 'aliases').glob('*.svg'):
    shutil.copy2(f, aliases_dst / f.name)

names = [n for g in CATALOG.values() for n in g.split('|')]
files = {}
for n in names:
    k = hashlib.sha256(n.encode('utf-8')).hexdigest()[:20]
    if (icons / (k + '.png')).is_file():
        files[n] = k

data = {
    'CATEGORIES': CATEGORIES,
    'CATALOG': CATALOG,
    'EXTRA_FIELDS': EXTRA_FIELDS,
    'ICON_DOMAINS': ICON_DOMAINS,
    'ICON_ALIASES': ICON_ALIASES,
    'PROFILE_HINTS': PROFILE_HINTS,
    'ICON_FILES': files,
}
out = '\'use strict\';\n/* Generato da strumenti/genera_catalogo.py: non modificare a mano. */\nconst HubCatalog = ' + \
      json.dumps(data, ensure_ascii=False, indent=0) + ';\n'
(MOBILE / 'js' / 'catalog.js').write_text(out, encoding='utf-8')
print(f'catalog.js: {len(names)} servizi, {len(files)} icone')
