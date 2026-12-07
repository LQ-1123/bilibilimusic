import re, base64, io, sys
from pathlib import Path
from PIL import Image
import numpy as np

ROOT = Path(__file__).parent.parent.parent
for name in ['浅色', '深色']:
    t = (ROOT / (name + '.svg')).read_text(encoding='utf-8')
    m = re.search(r'data:image/(?:jpeg|png);base64,([A-Za-z0-9+/=\s]+)', t)
    raw = m.group(1).replace('\n', '').replace(' ', '')
    img = Image.open(io.BytesIO(base64.b64decode(raw)))
    print(name, img.format, img.size, img.mode)
    out = ROOT / 'scripts' / 'icon_work' / (name + '_inner.png')
    img.convert('RGB').save(str(out))
    a = np.array(img.convert('RGB'), dtype=float)
    h, w = a.shape[:2]
    print('  TL TR BL BR:', [a[y, x].tolist() for y, x in [(5,5),(5,w-6),(h-6,5),(h-6,w-6)]])
    print('  top band mean:', a[:15].mean(axis=(0,1)).round(1))
    tm = re.search(r'translate\(([-.0-9]+)\s+([-.0-9]+)\)\s+scale\(([.0-9]+)\)', t)
    print('  transform:', tm.groups() if tm else None)
    rx = re.search(r'rx="([0-9]+)"', t)
    print('  rx:', rx.group(1) if rx else None)
    # Crop as svg_to_icons.py does
    if tm:
        tx = float(tm.group(1)); ty = float(tm.group(2)); sc = float(tm.group(3))
        iw, ih = img.size
        cx0 = max(0, round(-tx/sc)); cy0 = max(0, round(-ty/sc))
        cx1 = min(iw, round((1.0-tx)/sc)); cy1 = min(ih, round((1.0-ty)/sc))
        print('  crop px:', (cx0, cy0, cx1, cy1), '→', (cx1-cx0, cy1-cy0))
        cropped = img.convert('RGB').crop((cx0, cy0, cx1, cy1))
        ac = np.array(cropped, dtype=float)
        print('  cropped TL TR BL BR:', [ac[y,x].tolist() for y,x in [(2,2),(2,-3),(-3,2),(-3,-3)]])
        print('  cropped edge mean (top 5px):', ac[:5].mean(axis=(0,1)).round(1))
