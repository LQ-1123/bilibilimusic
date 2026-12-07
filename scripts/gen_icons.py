"""
生成浅色/深色两套图标并分发到各平台。

输出：
  app/web/static/
    icon-192.png          浅色（浏览器默认 / manifest any）
    icon-512.png          浅色（manifest maskable）
    icon-192-dark.png     深色
    icon-512-dark.png     深色

  android/app/src/main/res/
    drawable/icon.png               浅色 512
    drawable-night/icon.png         深色 512

  desktop/src-tauri/icons/
    icon.png              浅色 512（Tauri 默认）
    icon-dark.png         深色 512（备用；Tauri 不原生支持深浅色图标，保留备用）
    icon.icns             浅色（macOS）
    icon.ico              浅色（Windows；含 16/24/32/48/64/256）
"""

import os
import struct
import io
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).parent.parent
LIGHT_SRC = ROOT / "浅色.jpg"
DARK_SRC  = ROOT / "深色.jpg"

WEB   = ROOT / "app/web/static"
AND_D = ROOT / "android/app/src/main/res/drawable"
AND_N = ROOT / "android/app/src/main/res/drawable-night"
TAU   = ROOT / "desktop/src-tauri/icons"

for d in (WEB, AND_D, AND_N, TAU):
    d.mkdir(parents=True, exist_ok=True)


def load(path: Path) -> Image.Image:
    img = Image.open(path).convert("RGBA")
    # 裁成正方形（居中）
    w, h = img.size
    s = min(w, h)
    img = img.crop(((w - s) // 2, (h - s) // 2, (w + s) // 2, (h + s) // 2))
    return img


def save_png(img: Image.Image, path: Path, size: int) -> None:
    img.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
    print(f"  → {path.relative_to(ROOT)}  ({size}x{size})")


def make_ico(img: Image.Image, path: Path) -> None:
    sizes = [16, 24, 32, 48, 64, 256]
    frames = [img.resize((s, s), Image.LANCZOS) for s in sizes]
    frames[0].save(path, format="ICO", sizes=[(s, s) for s in sizes],
                   append_images=frames[1:])
    print(f"  → {path.relative_to(ROOT)}  (ICO {sizes})")


def make_icns(img: Image.Image, path: Path) -> None:
    """简单 ICNS：只用 PNG 编码的 icns (ic07–ic14 范围)。"""
    # OSType → logical size (px)
    entries = [
        (b"ic07", 128),
        (b"ic08", 256),
        (b"ic09", 512),
        (b"ic10", 1024),
        (b"ic11", 32),    # 16@2x
        (b"ic12", 64),    # 32@2x
        (b"ic13", 512),   # 256@2x  (同 ic09，OSType 不同)
        (b"ic14", 1024),  # 512@2x  (同 ic10)
    ]
    chunks = []
    for ostype, size in entries:
        buf = io.BytesIO()
        img.resize((size, size), Image.LANCZOS).save(buf, "PNG")
        data = buf.getvalue()
        length = 8 + len(data)
        chunks.append(ostype + struct.pack(">I", length) + data)

    body = b"".join(chunks)
    header = b"icns" + struct.pack(">I", 8 + len(body))
    path.write_bytes(header + body)
    print(f"  → {path.relative_to(ROOT)}  (ICNS)")


light = load(LIGHT_SRC)
dark  = load(DARK_SRC)

print("\n[Web]")
save_png(light, WEB / "icon-192.png",      192)
save_png(light, WEB / "icon-512.png",      512)
save_png(dark,  WEB / "icon-192-dark.png", 192)
save_png(dark,  WEB / "icon-512-dark.png", 512)

print("\n[Android]")
save_png(light, AND_D / "icon.png", 512)
save_png(dark,  AND_N / "icon.png", 512)

print("\n[Tauri]")
save_png(light, TAU / "icon.png",      512)
save_png(dark,  TAU / "icon-dark.png", 512)
make_ico(light, TAU / "icon.ico")
make_icns(light, TAU / "icon.icns")

print("\nDone.")
