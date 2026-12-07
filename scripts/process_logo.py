"""
로고 배경 제거 + 아이콘 생성.

浅色.jpg / 深色.jpg → 배경 제거 → rounded square 아이콘

배경이 단색이 아닌 그라데이션(어두운 왼쪽 위 ~ 거의 검정 오른쪽 아래)이기 때문에
모서리 보간으로 "예상 배경 맵"을 만들고 픽셀별 차이를 alpha로 사용.
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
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


def estimate_bg_map(data: np.ndarray, margin: int = 60) -> np.ndarray:
    """
    모서리 + 가장자리 샘플로 배경 그라데이션 맵을 bilinear 보간으로 추정.
    data: (H, W, 3) float32
    returns: (H, W, 3) float32 배경 추정치
    """
    H, W = data.shape[:2]

    # 가장자리 띠 평균
    top    = data[:margin, :, :3].mean(axis=0)        # (W, 3)
    bottom = data[-margin:, :, :3].mean(axis=0)       # (W, 3)
    left   = data[:, :margin, :3].mean(axis=1)        # (H, 3)
    right  = data[:, -margin:, :3].mean(axis=1)       # (H, 3)

    # bilinear 보간: 각 픽셀 위치에서 위/아래/왼/오 가장자리 거리 가중 평균
    ys = np.linspace(0, 1, H).reshape(H, 1)   # (H, 1)
    xs = np.linspace(0, 1, W).reshape(1, W)   # (1, W)

    # 위→아래 보간
    tb = (1 - ys) * top[np.newaxis, :, :] + ys * bottom[np.newaxis, :, :]  # (H, W, 3)
    # 왼→오 보간
    lr = (1 - xs[:, :, np.newaxis]) * left[:, np.newaxis, :] + xs[:, :, np.newaxis] * right[:, np.newaxis, :]  # (H, W, 3)

    # 두 방향의 평균으로 2D 그라데이션 맵 추정
    bg_map = (tb + lr) / 2.0
    return bg_map


def remove_bg_gradient(img: Image.Image) -> Image.Image:
    """
    그라데이션 배경을 추정해서 픽셀별 차이로 alpha 마스크 생성.
    """
    rgb = img.convert("RGB")
    data = np.array(rgb, dtype=np.float32)
    H, W = data.shape[:2]

    # 배경 그라데이션 맵 추정
    bg_map = estimate_bg_map(data, margin=max(30, min(H, W) // 20))

    # 픽셀별 배경과의 차이 (유클리드 거리)
    diff = np.sqrt(((data - bg_map) ** 2).sum(axis=2))

    # 임계값 결정: 배경의 변동(표준편차)에 맞게 동적 설정
    is_dark = bg_map.mean() < 128
    base_threshold = 28 if is_dark else 22

    # alpha 계산 (소프트 경계)
    t_low  = base_threshold * 0.6
    t_high = base_threshold * 1.5
    alpha = np.clip((diff - t_low) / (t_high - t_low), 0.0, 1.0) * 255.0

    # 노이즈 억제: 경계 부드럽게 (PIL blur 사용)
    alpha_img = Image.fromarray(alpha.astype(np.uint8), "L")
    alpha_img = alpha_img.filter(ImageFilter.GaussianBlur(radius=1.5))
    alpha = np.array(alpha_img, dtype=np.float32)

    result = np.zeros((H, W, 4), dtype=np.uint8)
    result[:, :, :3] = data.astype(np.uint8)
    result[:, :, 3] = np.clip(alpha, 0, 255).astype(np.uint8)
    return Image.fromarray(result, "RGBA")


def make_rounded_mask(size: int, radius_ratio: float = 0.22) -> Image.Image:
    radius = int(size * radius_ratio)
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([0, 0, size-1, size-1], radius=radius, fill=255)
    return mask


def make_icon(src_path: Path, bg_rgb: tuple) -> Image.Image:
    size = 1024
    orig = Image.open(src_path).convert("RGBA")
    orig = orig.resize((size, size), Image.LANCZOS)

    logo_no_bg = remove_bg_gradient(orig)
    rounded_mask = make_rounded_mask(size)

    # 배경 레이어
    bg_layer = Image.new("RGB", (size, size), bg_rgb)

    # 로고를 배경 위에 합성
    composite = bg_layer.copy().convert("RGBA")
    composite.paste(logo_no_bg, mask=logo_no_bg.split()[3])

    # rounded square 마스크 적용
    final = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    final.paste(composite.convert("RGB"), mask=rounded_mask)
    return final.convert("RGB")


def save_png(img: Image.Image, path: Path, size: int) -> None:
    img.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
    print(f"  → {path.relative_to(ROOT)}  ({size}x{size})")


def make_ico(img: Image.Image, path: Path) -> None:
    sizes = [16, 24, 32, 48, 64, 256]
    frames = [img.resize((s, s), Image.LANCZOS) for s in sizes]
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
        img.resize((size, size), Image.LANCZOS).save(buf, "PNG")
        data = buf.getvalue()
        chunks.append(ostype + struct.pack(">I", 8 + len(data)) + data)
    body = b"".join(chunks)
    path.write_bytes(b"icns" + struct.pack(">I", 8 + len(body)) + body)
    print(f"  → {path.relative_to(ROOT)}  (ICNS)")


LIGHT_BG = (248, 248, 250)
DARK_BG  = (26, 28, 32)

print("\n[浅色 로고 처리]")
light_icon = make_icon(LIGHT_SRC, LIGHT_BG)

print("[深色 로고 처리]")
dark_icon  = make_icon(DARK_SRC, DARK_BG)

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
