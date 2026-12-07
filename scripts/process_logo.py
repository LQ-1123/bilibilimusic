"""
로고 배경 제거 + 아이콘 생성.

浅色.jpg: 흰 배경 → 배경 투명화 (rounded square mask)
深色.jpg: 어두운 배경 → 배경 투명화 (rounded square mask)

두 이미지 모두 로고/텍스트 영역을 보존하고 배경만 제거.
아이콘용 PNG는 원본 배경색을 넣어서 뚜렷하게.
"""
import numpy as np
from PIL import Image
from pathlib import Path

ROOT = Path(__file__).parent.parent
LIGHT_SRC = ROOT / "浅色.jpg"
DARK_SRC  = ROOT / "深色.jpg"

WEB   = ROOT / "app/web/static"
AND_D = ROOT / "android/app/src/main/res/drawable"
AND_N = ROOT / "android/app/src/main/res/drawable-night"
TAU   = ROOT / "desktop/src-tauri/icons"

for d in (WEB, AND_D, AND_N, TAU):
    d.mkdir(parents=True, exist_ok=True)


def remove_bg_flood(img: Image.Image, corner_sample_r: int = 30) -> Image.Image:
    """
    모서리 평균 색을 배경색으로 간주하고 flood-fill 방식으로 배경 제거.
    rounded square 형태로 배경을 alpha=0으로 처리.
    """
    rgba = img.convert("RGBA")
    data = np.array(rgba, dtype=np.float32)
    H, W = data.shape[:2]

    # 네 모서리에서 배경색 샘플링
    corners = []
    r = corner_sample_r
    for cy, cx in [(r, r), (r, W-r), (H-r, r), (H-r, W-r)]:
        patch = data[max(0,cy-r//2):cy+r//2, max(0,cx-r//2):cx+r//2, :3]
        if patch.size > 0:
            corners.append(patch.reshape(-1, 3).mean(axis=0))
    bg_color = np.mean(corners, axis=0)  # [R, G, B]

    # 배경과의 색 거리
    diff = np.sqrt(((data[:, :, :3] - bg_color) ** 2).sum(axis=2))

    # 임계값: 배경에서 멀수록 보존
    # 浅色: 흰 배경(~245), 텍스트/그래픽은 채도 높음
    # 深色: 어두운 배경(~30), 텍스트/그래픽은 더 밝음
    is_dark_bg = bg_color.mean() < 128
    threshold = 35 if is_dark_bg else 30

    # alpha mask: diff < threshold → 배경(투명), diff >= threshold → 보존
    alpha = np.where(diff < threshold, 0.0, 255.0)

    # 경계를 부드럽게 (안티앨리어싱)
    edge_low = threshold * 0.7
    edge_high = threshold * 1.4
    edge_mask = (diff >= edge_low) & (diff < edge_high)
    alpha[edge_mask] = ((diff[edge_mask] - edge_low) / (edge_high - edge_low) * 255.0)

    result = data.copy()
    result[:, :, 3] = np.clip(alpha, 0, 255)
    return Image.fromarray(result.astype(np.uint8), "RGBA")


def make_icon(src_path: Path, bg_rgb: tuple, is_dark: bool) -> Image.Image:
    """
    배경 제거된 로고를 아이콘용 배경 위에 합성.
    bg_rgb: 아이콘 배경색
    rounded square mask 적용.
    """
    orig = Image.open(src_path).convert("RGBA")
    # 1024x1024으로 작업
    size = 1024
    orig = orig.resize((size, size), Image.LANCZOS)

    # 배경 제거
    logo_no_bg = remove_bg_flood(orig)

    # 아이콘 배경
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    bg_layer = Image.new("RGBA", (size, size), bg_rgb + (255,))

    # rounded square mask (반지름 = size * 0.22 ≈ iOS 아이콘)
    radius = int(size * 0.22)
    mask = Image.new("L", (size, size), 0)
    from PIL import ImageDraw
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([0, 0, size-1, size-1], radius=radius, fill=255)

    # 합성: 배경 → 로고
    icon.paste(bg_layer, mask=mask)
    icon.paste(logo_no_bg, mask=logo_no_bg.split()[3])

    # rounded square mask 최종 적용 (로고도 같이 잘라줌)
    final = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    final.paste(icon, mask=mask)
    return final


def save_png(img: Image.Image, path: Path, size: int) -> None:
    out = img.resize((size, size), Image.LANCZOS).convert("RGB")
    out.save(path, "PNG", optimize=True)
    print(f"  → {path.relative_to(ROOT)}  ({size}x{size})")


def make_ico(img: Image.Image, path: Path) -> None:
    sizes = [16, 24, 32, 48, 64, 256]
    frames = [img.convert("RGB").resize((s, s), Image.LANCZOS) for s in sizes]
    frames[0].save(path, format="ICO", sizes=[(s, s) for s in sizes],
                   append_images=frames[1:])
    print(f"  → {path.relative_to(ROOT)}  (ICO)")


def make_icns(img: Image.Image, path: Path) -> None:
    import struct, io
    entries = [
        (b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024),
        (b"ic11", 32), (b"ic12", 64), (b"ic13", 512), (b"ic14", 1024),
    ]
    chunks = []
    for ostype, size in entries:
        buf = io.BytesIO()
        img.resize((size, size), Image.LANCZOS).convert("RGB").save(buf, "PNG")
        data = buf.getvalue()
        length = 8 + len(data)
        chunks.append(ostype + struct.pack(">I", length) + data)
    body = b"".join(chunks)
    header = b"icns" + struct.pack(">I", 8 + len(body))
    path.write_bytes(header + body)
    print(f"  → {path.relative_to(ROOT)}  (ICNS)")


# 浅色: 흰/밝은 배경 → 아이콘도 흰 배경
# 深色: 어두운 배경 → 아이콘도 다크 배경 (#1a1c20)
LIGHT_BG = (248, 248, 250)
DARK_BG  = (26, 28, 32)

print("\n[처리 중: 浅色 로고]")
light_icon = make_icon(LIGHT_SRC, LIGHT_BG, is_dark=False)

print("[처리 중: 深色 로고]")
dark_icon  = make_icon(DARK_SRC, DARK_BG, is_dark=True)

print("\n[Web]")
save_png(light_icon, WEB / "icon-192.png",      192)
save_png(light_icon, WEB / "icon-512.png",      512)
save_png(dark_icon,  WEB / "icon-192-dark.png", 192)
save_png(dark_icon,  WEB / "icon-512-dark.png", 512)

print("\n[Android]")
save_png(light_icon, AND_D / "icon.png", 512)
save_png(dark_icon,  AND_N / "icon.png", 512)

print("\n[Tauri]")
save_png(light_icon, TAU / "icon.png",      512)
save_png(dark_icon,  TAU / "icon-dark.png", 512)
make_ico(light_icon, TAU / "icon.ico")
make_icns(light_icon, TAU / "icon.icns")

print("\nDone.")
