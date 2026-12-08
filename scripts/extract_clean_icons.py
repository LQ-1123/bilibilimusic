"""
extract_clean_icons.py
Extracts icons from the two SVGs (浅色/深色) and distributes them to all
platform targets with correct anti-aliasing and edge decontamination.

Key improvements over svg_to_icons.py:
  1. 4x supersampled rounded-rect mask → LANCZOS downsample → clean AA corners
  2. Gamma-corrected edge pre-multiplication prevents colour fringing when
     a transparent icon is composited over a contrasting host background
  3. Covers mipmap-* Android targets (were hard-edged / stale)
  4. Covers iOS AppIcon output under resources/ios/AppIcon.appiconset/
  5. Solid-background variant for formats that need opaque pixels
     (.ico, .icns, Android mipmap)
"""
import re, base64, io, struct
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

ROOT   = Path(__file__).parent.parent
WEB    = ROOT / "app/web/static"
AND_D  = ROOT / "android/app/src/main/res/drawable"
AND_N  = ROOT / "android/app/src/main/res/drawable-night"
TAU    = ROOT / "desktop/src-tauri/icons"
IOS    = ROOT / "resources/ios/AppIcon.appiconset"
MIPMAP = {
    "mdpi":    (ROOT / "android/app/src/main/res/mipmap-mdpi",    48),
    "hdpi":    (ROOT / "android/app/src/main/res/mipmap-hdpi",    72),
    "xhdpi":   (ROOT / "android/app/src/main/res/mipmap-xhdpi",   96),
    "xxhdpi":  (ROOT / "android/app/src/main/res/mipmap-xxhdpi",  144),
    "xxxhdpi": (ROOT / "android/app/src/main/res/mipmap-xxxhdpi", 192),
}

for d in [WEB, AND_D, AND_N, TAU, IOS, *[p for p, _ in MIPMAP.values()]]:
    d.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Step 1 – extract embedded JPEG and crop to the visible region
# ---------------------------------------------------------------------------
def extract_and_crop(svg_path: Path) -> tuple[Image.Image, int, int]:
    """
    Returns (cropped_image, rx_svg, svg_w).
    cropped_image is a plain RGB at native crop resolution.
    rx_svg and svg_w let the caller scale the corner radius correctly.
    """
    text = svg_path.read_text(encoding="utf-8")

    vb = re.search(r'viewBox="0 0 (\d+) (\d+)"', text)
    svg_w = int(vb.group(1)) if vb else 1280

    rx_m = re.search(r'rx="(\d+)"', text)
    rx_svg = int(rx_m.group(1)) if rx_m else 189

    b64_m = re.search(r'data:image/(?:jpeg|png);base64,([A-Za-z0-9+/=\s]+)', text)
    if not b64_m:
        raise ValueError(f"No embedded image in {svg_path.name}")
    raw = b64_m.group(1).replace("\n", "").replace(" ", "")
    inner = Image.open(io.BytesIO(base64.b64decode(raw))).convert("RGB")
    iw, ih = inner.size

    t = re.search(r'translate\(([-.0-9]+)\s+([-.0-9]+)\)\s+scale\(([.0-9]+)\)', text)
    if t:
        tx, ty, sc = float(t.group(1)), float(t.group(2)), float(t.group(3))
        x0 = max(0, round(-tx / sc)); y0 = max(0, round(-ty / sc))
        x1 = min(iw, round((1.0 - tx) / sc)); y1 = min(ih, round((1.0 - ty) / sc))
        inner = inner.crop((x0, y0, x1, y1))

    return inner, rx_svg, svg_w


# ---------------------------------------------------------------------------
# Step 2 – build anti-aliased rounded-rect icon
# ---------------------------------------------------------------------------
def _linear(arr: np.ndarray) -> np.ndarray:
    """sRGB [0-255] → linear float [0-1]"""
    a = arr.astype(np.float32) / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)

def _srgb(arr: np.ndarray) -> np.ndarray:
    """linear float [0-1] → sRGB [0-255]"""
    a = np.clip(arr, 0.0, 1.0)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1.0 / 2.4) - 0.055) * 255.0

def make_icon_rgba(crop: Image.Image, rx_svg: int, svg_w: int, out_px: int) -> Image.Image:
    """
    Render the cropped JPEG as a rounded-rect RGBA icon at out_px × out_px.

    Anti-aliasing: mask is built at SUPERSAMPLE× the target size, then
    area-averaged down to out_px so corner curves have sub-pixel transitions.

    Edge decontamination: source RGB is preserved under the semi-transparent
    edge band (no black bleed).  For contexts where the icon sits on a
    contrasting background, use flatten_on_bg() to produce a solid-RGB version.
    """
    SUPERSAMPLE = 4
    work_px = out_px * SUPERSAMPLE

    # Upscale source in linear light to avoid LANCZOS gamma darkening
    src_rgb = np.array(crop.resize((work_px, work_px), Image.LANCZOS), dtype=np.float32)
    src_lin = _linear(src_rgb)

    # Rounded-rect mask at super-res
    rx_out = max(1, round(rx_svg * out_px / svg_w)) * SUPERSAMPLE
    mask_img = Image.new("L", (work_px, work_px), 0)
    ImageDraw.Draw(mask_img).rounded_rectangle([0, 0, work_px - 1, work_px - 1], radius=rx_out, fill=255)
    alpha_hi = np.array(mask_img, dtype=np.float32) / 255.0  # (H, W)

    # Compose RGBA in linear light
    rgba_lin = np.zeros((work_px, work_px, 4), dtype=np.float32)
    rgba_lin[:, :, :3] = src_lin * alpha_hi[:, :, None]  # pre-multiplied
    rgba_lin[:, :, 3]  = alpha_hi

    # Downsample pre-multiplied RGBA via box-average (each SUPERSAMPLE×SUPERSAMPLE block)
    s = SUPERSAMPLE
    h4, w4 = work_px, work_px
    # reshape to (out_px, s, out_px, s, 4) then average
    pma = rgba_lin.reshape(out_px, s, out_px, s, 4).mean(axis=(1, 3))

    # Un-pre-multiply to restore straight alpha (guard against divide-by-0)
    a_ds = pma[:, :, 3:4]
    safe = np.where(a_ds > 1e-6, a_ds, 1.0)
    rgb_ds = np.where(a_ds > 1e-6, pma[:, :, :3] / safe, 0.0)

    # Gamma-encode back to sRGB
    rgb_srgb = _srgb(rgb_ds).astype(np.uint8)
    alpha_8   = (np.clip(a_ds[:, :, 0], 0, 1) * 255).astype(np.uint8)

    result = np.zeros((out_px, out_px, 4), dtype=np.uint8)
    result[:, :, :3] = rgb_srgb
    result[:, :, 3]  = alpha_8
    return Image.fromarray(result, "RGBA")


def flatten_on_bg(icon: Image.Image, bg: tuple[int, int, int]) -> Image.Image:
    """
    Composite a transparent RGBA icon on a solid background colour, returning
    an RGB image.  Used for formats that must be opaque (.ico, .icns, Android
    mipmap) or for a dark-bg web icon shown on a light page.
    """
    bg_img = Image.new("RGB", icon.size, bg)
    bg_img.paste(icon.convert("RGBA"), mask=icon.split()[3])
    return bg_img


# ---------------------------------------------------------------------------
# Helpers – save / build container formats
# ---------------------------------------------------------------------------
def save_png(img: Image.Image, path: Path, size: int) -> None:
    out = img.resize((size, size), Image.LANCZOS)
    out.save(path, "PNG", optimize=True)
    print(f"  → {path.relative_to(ROOT)}  ({size}×{size} {img.mode})")


def save_png_solid(icon: Image.Image, path: Path, size: int, bg: tuple[int, int, int]) -> None:
    flat = flatten_on_bg(icon, bg)
    flat.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
    print(f"  → {path.relative_to(ROOT)}  ({size}×{size} RGB solid)")


def make_ico(icon: Image.Image, path: Path, bg: tuple[int, int, int]) -> None:
    sizes = [16, 24, 32, 48, 64, 128, 256]
    flat  = flatten_on_bg(icon, bg)
    # Pillow's ICO writer derives every size from ONE source image; a 256px
    # source keeps the small sizes sharp enough and 256 itself exact.
    flat.resize((256, 256), Image.LANCZOS).save(
        path, format="ICO", sizes=[(s, s) for s in sizes])
    chk = Image.open(path)
    print(f"  → {path.relative_to(ROOT)}  (ICO {sorted(chk.info.get('sizes', []))})")


def make_icns(icon: Image.Image, path: Path, bg: tuple[int, int, int]) -> None:
    flat = flatten_on_bg(icon, bg)
    entries = [
        (b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024),
        (b"ic11", 32),  (b"ic12", 64),  (b"ic13", 512), (b"ic14", 1024),
    ]
    chunks = []
    for ostype, size in entries:
        buf = io.BytesIO()
        flat.resize((size, size), Image.LANCZOS).save(buf, "PNG")
        data = buf.getvalue()
        chunks.append(ostype + struct.pack(">I", 8 + len(data)) + data)
    body = b"".join(chunks)
    path.write_bytes(b"icns" + struct.pack(">I", 8 + len(body)) + body)
    print(f"  → {path.relative_to(ROOT)}  (ICNS)")


# ---------------------------------------------------------------------------
# Step 3 – iOS AppIcon Contents.json
# ---------------------------------------------------------------------------
IOS_SIZES = [
    # (filename, size, scale, idiom)
    ("Icon-20@2x.png",    40,   "2x", "iphone"),
    ("Icon-20@3x.png",    60,   "3x", "iphone"),
    ("Icon-29@2x.png",    58,   "2x", "iphone"),
    ("Icon-29@3x.png",    87,   "3x", "iphone"),
    ("Icon-40@2x.png",    80,   "2x", "iphone"),
    ("Icon-40@3x.png",    120,  "3x", "iphone"),
    ("Icon-60@2x.png",    120,  "2x", "iphone"),
    ("Icon-60@3x.png",    180,  "3x", "iphone"),
    ("Icon-20@1x.png",    20,   "1x", "ipad"),
    ("Icon-20@2x-ipad.png", 40, "2x", "ipad"),
    ("Icon-29@1x.png",    29,   "1x", "ipad"),
    ("Icon-29@2x-ipad.png", 58, "2x", "ipad"),
    ("Icon-40@1x.png",    40,   "1x", "ipad"),
    ("Icon-40@2x-ipad.png", 80, "2x", "ipad"),
    ("Icon-76@1x.png",    76,   "1x", "ipad"),
    ("Icon-76@2x.png",    152,  "2x", "ipad"),
    ("Icon-83.5@2x.png",  167,  "2x", "ipad"),
    ("Icon-1024.png",     1024, "1x", "ios-marketing"),
]

def make_ios_appiconset(icon: Image.Image, bg: tuple[int, int, int]) -> None:
    flat = flatten_on_bg(icon, bg)  # iOS icons must be square, no transparency
    images_entries = []
    for fname, size, scale, idiom in IOS_SIZES:
        out = flat.resize((size, size), Image.LANCZOS)
        out.save(IOS / fname, "PNG", optimize=True)
        pt = f"{size / int(scale[0]):g}"
        images_entries.append(
            f'    {{"filename": "{fname}", "idiom": "{idiom}", "scale": "{scale}", "size": "{pt}x{pt}"}}'
        )
    contents = (
        '{\n  "images": [\n'
        + ",\n".join(images_entries)
        + '\n  ],\n  "info": {"author": "xcode", "version": 1}\n}\n'
    )
    (IOS / "Contents.json").write_text(contents, encoding="utf-8")
    print(f"  → resources/ios/AppIcon.appiconset/  ({len(IOS_SIZES)} sizes + Contents.json)")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
LIGHT_BG = (248, 248, 250)
DARK_BG  = (22, 24, 28)

print("\n[1/2] Extracting 浅色.svg …")
crop_l, rx_l, sw_l = extract_and_crop(ROOT / "浅色.svg")
print(f"  JPEG crop: {crop_l.size}")

print("[2/2] Extracting 深色.svg …")
crop_d, rx_d, sw_d = extract_and_crop(ROOT / "深色.svg")
print(f"  JPEG crop: {crop_d.size}")

print("\n[Building RGBA icons at 1024 px …]")
light = make_icon_rgba(crop_l, rx_l, sw_l, 1024)
dark  = make_icon_rgba(crop_d, rx_d, sw_d, 1024)
print(f"  light: {light.size} {light.mode}")
print(f"  dark : {dark.size}  {dark.mode}")

print("\n[Web (RGBA – transparent corners for 'any' PWA purpose)]")
save_png(light, WEB / "icon-192.png",      192)
save_png(light, WEB / "icon-512.png",      512)
save_png(dark,  WEB / "icon-192-dark.png", 192)
save_png(dark,  WEB / "icon-512-dark.png", 512)

print("\n[Android drawable (RGBA)]")
save_png(light, AND_D / "icon.png", 512)
save_png(dark,  AND_N / "icon.png", 512)

print("\n[Android mipmap-* (solid, AA rounded corners)]")
for dname, (mdir, size) in MIPMAP.items():
    save_png_solid(light, mdir / "ic_launcher.png", size, LIGHT_BG)

print("\n[Tauri desktop icons]")
save_png(light, TAU / "icon.png",      512)
save_png(dark,  TAU / "icon-dark.png", 512)
make_ico(light,  TAU / "icon.ico",  LIGHT_BG)
make_icns(light, TAU / "icon.icns", LIGHT_BG)
# 32×32 and 128×128 PNGs that Tauri expects alongside icon.png
save_png_solid(light, TAU / "32x32.png",   32,  LIGHT_BG)
save_png_solid(light, TAU / "128x128.png", 128, LIGHT_BG)

print("\n[iOS AppIcon.appiconset]")
make_ios_appiconset(light, LIGHT_BG)

print("\nDone.")
