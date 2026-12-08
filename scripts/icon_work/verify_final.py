"""Final verification: mipmap AA, fringe test on contrasting backgrounds."""
from pathlib import Path
from PIL import Image
import numpy as np

ROOT = Path(__file__).parent.parent.parent

print("=== Mipmap corner AA (solid RGB, rounded corners baked) ===")
for d in ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']:
    p = ROOT / f'android/app/src/main/res/mipmap-{d}/ic_launcher.png'
    img = Image.open(p)
    a = np.array(img.convert('RGB'), dtype=float)
    s = img.size[0]
    # scan diagonal from corner: count distinct colors in the transition
    diag = [a[i, i].tolist() for i in range(min(20, s // 3))]
    # edge smoothness: how many steps between corner bg and icon interior along row s//4
    r = int(s * 0.25)
    row = a[r]
    uniq = len({tuple(px.astype(int)) for px in row})
    print(f'  {d:8s} {s}px  row-unique-colors={uniq}  corner px={a[0,0].astype(int).tolist()}')

print("\n=== Fringe test: composite RGBA icons over hostile backgrounds ===")
for name, path in [('light-192', 'app/web/static/icon-192.png'),
                   ('dark-192',  'app/web/static/icon-192-dark.png')]:
    img = Image.open(ROOT / path).convert('RGBA')
    for bgc, bgn in [((255, 255, 255), 'white'), ((0, 0, 0), 'black'), ((128, 128, 128), 'grey')]:
        bg = Image.new('RGBA', img.size, bgc + (255,))
        comp = Image.alpha_composite(bg, img)
        ca = np.array(comp.convert('RGB'), dtype=float)
        # inspect 3px ring just outside the rounded corner curve (y=10, x range 5..25)
        row = ca[10]
        vals = [int(row[x].mean()) for x in range(4, 26)]
        print(f'  {name} on {bgn:5s}: ring means {vals}')

print("\n=== iOS set ===")
ios = ROOT / 'resources/ios/AppIcon.appiconset'
n = len(list(ios.glob('*.png')))
print(f'  {n} PNGs + Contents.json:', (ios / 'Contents.json').exists())

print("\n=== Tauri ===")
tau = ROOT / 'desktop/src-tauri/icons'
for f in sorted(tau.glob('*')):
    print('  ', f.name, f.stat().st_size, 'bytes')
