import re, base64, io
from pathlib import Path
from PIL import Image
import numpy as np

ROOT = Path(__file__).parent.parent.parent
for name, tx, ty, sc in [('浅色', -0.085, -0.085, 0.000914062), ('深色', -0.075, -0.075, 0.000898438)]:
    t = (ROOT / (name + '.svg')).read_text(encoding='utf-8')
    m = re.search(r'data:image/(?:jpeg|png);base64,([A-Za-z0-9+/=\s]+)', t)
    img = Image.open(io.BytesIO(base64.b64decode(m.group(1).replace('\n','')))).convert('RGB')
    iw, ih = img.size
    crop = img.crop((max(0, round(-tx/sc)), max(0, round(-ty/sc)), min(iw, round((1-tx)/sc)), min(ih, round((1-ty)/sc))))
    a = np.array(crop, dtype=float)
    h, w = a.shape[:2]
    print(name, 'crop', crop.size)
    # grid samples
    for fy in [0.1, 0.3, 0.5, 0.7, 0.9]:
        row = []
        for fx in [0.1, 0.3, 0.5, 0.7, 0.9]:
            row.append(a[int(fy*(h-1)), int(fx*(w-1))].astype(int).tolist())
        print('  ', row)
    # histogram: how many pixels are near-corner-bg color
    # distance from local border estimate
    top = a[:12].mean(axis=(0,1)); bot = a[-12:].mean(axis=(0,1))
    lef = a[:, :12].mean(axis=(0,1)); rig = a[:, -12:].mean(axis=(0,1))
    print('  border means T/B/L/R:', top.round(1), bot.round(1), lef.round(1), rig.round(1))
    # nearest border distance per pixel (cheap gradient map)
    ys = np.linspace(0, 1, h)[:, None]; xs = np.linspace(0, 1, w)[None, :]
    tb = (1-ys)*top[None, None, :] + ys*bot[None, None, :]
    lr = (1-xs[..., None])*lef[None, None, :] + xs[..., None]*rig[None, None, :]
    bgm = (tb + lr) / 2
    d = np.sqrt(((a - bgm) ** 2).sum(axis=2))
    for th in [8, 12, 16, 22, 30, 40]:
        print(f'   pixels with dist>{th}: {(d > th).sum()} ({(d > th).mean()*100:.1f}%)')
    # strongest colors among distant pixels
    sel = a[d > 25]
    if len(sel):
        print('  fg color percentiles:', np.percentile(sel, [5, 50, 95], axis=0).round(0).tolist())
