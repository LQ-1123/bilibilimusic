"""Check generated icon corners/edges for black residue."""
from pathlib import Path
from PIL import Image
import numpy as np

ROOT = Path(__file__).parent.parent.parent
files = [
    ROOT / 'app/web/static/icon-512.png',
    ROOT / 'app/web/static/icon-512-dark.png',
    ROOT / 'desktop/src-tauri/icons/icon.png',
    ROOT / 'desktop/src-tauri/icons/icon-dark.png',
    ROOT / 'android/app/src/main/res/drawable/icon.png',
    ROOT / 'android/app/src/main/res/drawable-night/icon.png',
    ROOT / 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
]
for f in files:
    if not f.exists():
        print('MISSING', f)
        continue
    img = Image.open(f)
    a = np.array(img)
    print(f'\n{f.name}  ({f.parent.parent.name})  {img.size} {img.mode}')
    if img.mode == 'RGBA':
        alpha = a[:, :, 3]
        # where alpha is partial (0<alpha<255) = edge transition band
        band = (alpha > 0) & (alpha < 255)
        n = band.sum()
        print(f'  partial-alpha pixels: {n}')
        if n:
            rgb_band = a[:, :, :3][band]
            print(f'  edge-band RGB mean: {rgb_band.mean(axis=0).round(1)}  min: {rgb_band.min(axis=0)}')
        # dark pixels with high alpha (potential black residue)
        dark = (a[:, :, :3].max(axis=2) < 60) & (alpha > 200)
        print(f'  near-black opaque pixels: {dark.sum()}')
        # corner rows: scan a horizontal line near the top-left corner curve
        r = int(img.size[0] * 0.05)
        row = a[r]
        first_opaque = next((x for x, px in enumerate(row) if px[3] > 128), None)
        print(f'  first opaque x at y={r}: {first_opaque}')
        if first_opaque is not None and first_opaque > 0:
            print(f'  transition pixels at start: {[(int(px[3]), px[:3].tolist()) for px in row[max(0,first_opaque-3):first_opaque+3]]}')
