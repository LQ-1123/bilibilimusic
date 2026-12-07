"""
SVG（内嵌 base64 JPEG）→ 各平台 PNG 图标。

SVG 使用 patternContentUnits="objectBoundingBox"，
transform="translate(tx ty) scale(sc)" 中 tx/sc 是 OBB 单位。

正确处理流程：
  1. 解 tx/sc 求原图中可见裁剪区域 → crop
  2. 将 crop 缩放到目标尺寸
  3. 用 SVG rect 的 rx 比例施圆角蒙版
"""
import re
import io
import base64
import struct
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).parent.parent
LIGHT_SVG = ROOT / "浅色.svg"
DARK_SVG  = ROOT / "深色.svg"

WEB   = ROOT / "app/web/static"
AND_D = ROOT / "android/app/src/main/res/drawable"
AND_N = ROOT / "android/app/src/main/res/drawable-night"
TAU   = ROOT / "desktop/src-tauri/icons"

for d in (WEB, AND_D, AND_N, TAU):
    d.mkdir(parents=True, exist_ok=True)


def svg_to_pil(svg_path: Path, out_size: int = 1024) -> Image.Image:
    """
    从 SVG 提取圆角图标，返回 RGBA Image（角落透明）。

    SVG pattern 的 patternContentUnits="objectBoundingBox" 意味着
    transform 中 translate/scale 的单位是 0-1 相对坐标。
    可见像素范围：
      x0 = -tx/sc,  x1 = (1-tx)/sc  （原图像素坐标）
    """
    text = svg_path.read_text(encoding="utf-8")

    # SVG canvas size (viewBox)
    vb = re.search(r'viewBox="0 0 (\d+) (\d+)"', text)
    svg_w = int(vb.group(1)) if vb else 1280
    svg_h = int(vb.group(2)) if vb else 1280

    # Corner radius from the background <rect rx="...">
    rx_m = re.search(r'<rect[^>]+rx="(\d+)"', text)
    rx_svg = int(rx_m.group(1)) if rx_m else 189

    # Decode the embedded JPEG/PNG
    b64_m = re.search(r'data:image/(?:jpeg|png);base64,([A-Za-z0-9+/=\s]+)', text)
    if not b64_m:
        raise ValueError(f"No embedded image in {svg_path}")
    raw = b64_m.group(1).replace("\n", "").replace(" ", "")
    inner = Image.open(io.BytesIO(base64.b64decode(raw))).convert("RGB")
    iw, ih = inner.size

    # pattern transform: translate(tx ty) scale(sc) in OBB units
    # Visible region in original image pixels:
    #   pixel_x = (OBB_x - tx) / sc
    #   OBB visible: 0 to 1  →  pixel: -tx/sc  to  (1-tx)/sc
    trans_m = re.search(
        r'translate\(([-.0-9]+)\s+([-.0-9]+)\)\s+scale\(([.0-9]+)\)',
        text
    )
    if trans_m:
        tx = float(trans_m.group(1))
        ty = float(trans_m.group(2))
        sc = float(trans_m.group(3))
        cx0 = max(0, round(-tx / sc))
        cy0 = max(0, round(-ty / sc))
        cx1 = min(iw, round((1.0 - tx) / sc))
        cy1 = min(ih, round((1.0 - ty) / sc))
        inner = inner.crop((cx0, cy0, cx1, cy1))

    # Resize cropped region to output size
    img = inner.resize((out_size, out_size), Image.LANCZOS)

    # Scale rx proportionally to output size (rx is in SVG viewBox coords)
    rx_out = max(1, round(rx_svg * out_size / svg_w))

    # Rounded-square mask
    mask = Image.new("L", (out_size, out_size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([0, 0, out_size - 1, out_size - 1], radius=rx_out, fill=255)

    # Apply mask: corners become transparent
    result = Image.new("RGBA", (out_size, out_size), (0, 0, 0, 0))
    result.paste(img, mask=mask)
    return result


def save_png(img: Image.Image, path: Path, size: int) -> None:
    """保存 RGBA PNG（网页图标保留圆角透明）"""
    img.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
    print(f"  → {path.relative_to(ROOT)}  ({size}×{size})")


def make_ico(img: Image.Image, path: Path) -> None:
    sizes = [16, 24, 32, 48, 64, 256]
    frames = [img.resize((s, s), Image.LANCZOS) for s in sizes]
    frames[0].save(path, format="ICO", sizes=[(s, s) for s in sizes],
                   append_images=frames[1:])
    print(f"  → {path.relative_to(ROOT)}  (ICO)")


def make_icns(img: Image.Image, path: Path) -> None:
    entries = [
        (b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024),
        (b"ic11", 32), (b"ic12", 64), (b"ic13", 512), (b"ic14", 1024),
    ]
    chunks = []
    for ostype, size in entries:
        buf = io.BytesIO()
        img.resize((size, size), Image.LANCZOS).save(buf, "PNG")
        data = buf.getvalue()
        chunks.append(ostype + struct.pack(">I", 8 + len(data)) + data)
    body = b"".join(chunks)
    path.write_bytes(b"icns" + struct.pack(">I", 8 + len(body)) + body)
    print(f"  → {path.relative_to(ROOT)}  (ICNS)")


print("\n[SVG → 图标生成]")
print("处理 浅色.svg ...")
light = svg_to_pil(LIGHT_SVG, 1024)

print("处理 深色.svg ...")
dark  = svg_to_pil(DARK_SVG, 1024)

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
