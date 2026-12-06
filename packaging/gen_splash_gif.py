"""Generate minimal, looping light & dark splash GIFs for BiliMusic Android."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
STATIC_DIR = ROOT / "app" / "web" / "static"

FRAMES = 60
DURATION_MS = 33
SUPER_SIZE = 720
OUT_SIZE = 360


def _smooth_alpha(dist: np.ndarray, feather: float) -> np.ndarray:
    return np.clip(0.5 - dist / feather, 0.0, 1.0)


def _blend(dst: np.ndarray, color: np.ndarray | tuple[float, float, float], alpha: np.ndarray) -> None:
    a = alpha[..., None]
    c = np.asarray(color, dtype=np.float32)
    dst[:] = dst * (1.0 - a) + c * a


def render_frames(dark: bool, xx: np.ndarray, yy: np.ndarray) -> list[Image.Image]:
    bg_rgb = (17.0, 18.0, 21.0) if dark else (255.0, 255.0, 255.0)
    aura_rgb = (251.0, 114.0, 153.0)
    ring_rgb = (251.0, 114.0, 153.0) if dark else (232.0, 74.0, 127.0)
    shadow_rgb = (0.0, 0.0, 0.0) if dark else (188.0, 44.0, 96.0)
    blue_dot = (88.0, 190.0, 255.0)
    pink_dot = (255.0, 142.0, 176.0) if dark else (251.0, 114.0, 153.0)

    # Squircle diagonal silk gradient (static across canvas)
    diag = np.clip((xx + yy + 0.45) / 0.90, 0.0, 1.0)[..., None]
    c_top = np.array([255.0, 148.0, 180.0], dtype=np.float32)
    c_mid = np.array([251.0, 114.0, 153.0], dtype=np.float32)
    c_bot = np.array([220.0, 62.0, 116.0], dtype=np.float32)
    squircle_grad = np.where(
        diag < 0.5,
        c_top * (1.0 - diag * 2.0) + c_mid * (diag * 2.0),
        c_mid * (1.0 - (diag - 0.5) * 2.0) + c_bot * ((diag - 0.5) * 2.0),
    )

    n_exp = 4.2
    s_half = 0.225
    abs_x = np.abs(xx)
    x_pow = np.power(abs_x / s_half, n_exp)

    r_center = np.hypot(xx, yy)
    aura_falloff = np.exp(-(r_center * r_center) / (2.0 * 0.34 * 0.34))

    bar_xs = [-0.102, -0.051, 0.0, 0.051, 0.102]
    bar_base_h = [0.042, 0.068, 0.095, 0.068, 0.042]
    bar_w = 0.0155

    frames: list[Image.Image] = []
    for k in range(FRAMES):
        t = k / FRAMES
        theta = 2.0 * math.pi * t
        dy = -0.013 * math.sin(theta)

        canvas = np.empty((SUPER_SIZE, SUPER_SIZE, 3), dtype=np.float32)
        canvas[:] = bg_rgb

        # 1. Breathing ambient aura
        aura_peak = (0.145 if dark else 0.105) * (0.86 + 0.14 * math.sin(theta))
        aura_alpha = aura_peak * aura_falloff
        aura_alpha[aura_alpha < 0.004] = 0.0
        _blend(canvas, aura_rgb, aura_alpha)

        # 2. Concentric acoustic ripple rings
        for phase_off in (0.0, 0.5):
            p = (t + phase_off) % 1.0
            ease_r = 1.0 - math.pow(1.0 - p, 2.2)
            radius = 0.26 + 0.36 * ease_r
            ring_alpha = (0.34 if dark else 0.26) * math.sin(math.pi * p)
            if ring_alpha > 0.005:
                d_ring = np.abs(r_center - radius)
                ring_cov = np.exp(-(d_ring * d_ring) / (2.0 * 0.0032 * 0.0032)) * ring_alpha
                _blend(canvas, ring_rgb, ring_cov)

        # 3. Minimal floating accent orbs
        dot1_x = 0.32 + 0.03 * math.cos(theta)
        dot1_y = -0.25 + 0.045 * math.sin(theta)
        d_dot1 = np.hypot(xx - dot1_x, yy - dot1_y) - 0.016
        a_dot1 = _smooth_alpha(d_dot1, 0.005) * (0.72 + 0.20 * math.cos(theta))
        _blend(canvas, pink_dot, a_dot1)

        dot2_x = -0.34 + 0.025 * math.sin(theta)
        dot2_y = 0.22 + 0.04 * math.cos(theta)
        d_dot2 = np.hypot(xx - dot2_x, yy - dot2_y) - 0.012
        a_dot2 = _smooth_alpha(d_dot2, 0.005) * (0.58 + 0.22 * math.sin(theta))
        _blend(canvas, blue_dot, a_dot2)

        # 4. Soft drop shadow beneath squircle
        sh_y = np.abs((yy - (dy + 0.036)) / (s_half * 1.06))
        sh_x = np.abs(xx / (s_half * 1.06))
        sh_d = np.power(np.power(sh_x, n_exp) + np.power(sh_y, n_exp), 1.0 / n_exp)
        sh_alpha = np.clip(1.0 - (sh_d - 0.88) / 0.30, 0.0, 1.0)
        sh_alpha = (sh_alpha * sh_alpha) * (0.42 if dark else 0.22)
        _blend(canvas, shadow_rgb, sh_alpha)

        # 5. Centered superellipse squircle + delicate top rim highlight
        y_rel = yy - dy
        sq_d = np.power(x_pow + np.power(np.abs(y_rel) / s_half, n_exp), 1.0 / n_exp)
        sq_cov = _smooth_alpha(sq_d - 1.0, 0.006)
        _blend(canvas, squircle_grad, sq_cov)

        rim_mask = sq_cov * np.clip(1.0 - np.abs(sq_d - 0.96) / 0.04, 0.0, 1.0) * np.clip(-y_rel / s_half + 0.25, 0.0, 1.0)
        _blend(canvas, (255.0, 255.0, 255.0), rim_mask * 0.28)

        # 6. Five pure-white harmonic equalizer capsules inside squircle
        bars_cov = np.zeros_like(xx)
        for idx, (bx, bh) in enumerate(zip(bar_xs, bar_base_h)):
            wave = 0.026 * math.sin(theta - idx * 0.95) + 0.008 * math.sin(2.0 * theta + idx * 1.2)
            half_h = max(bar_w * 1.15, bh + wave)
            seg_y = np.maximum(np.abs(y_rel) - (half_h - bar_w), 0.0)
            cap_dist = np.hypot(xx - bx, seg_y) - bar_w
            bars_cov = np.maximum(bars_cov, _smooth_alpha(cap_dist, 0.005))
        _blend(canvas, (255.0, 255.0, 255.0), bars_cov * sq_cov)

        img = Image.fromarray(np.clip(canvas, 0.0, 255.0).astype(np.uint8), mode="RGB")
        small = img.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)

        # Lock exact border background pixels so GIF transparency/solid edges remain clean
        arr = np.asarray(small, dtype=np.uint8).copy()
        diff = np.abs(arr.astype(np.int16) - np.array(bg_rgb, dtype=np.int16)).max(axis=2)
        arr[diff <= 1] = np.array(bg_rgb, dtype=np.uint8)
        small = Image.fromarray(arr, mode="RGB")

        q = small.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        frames.append(q)
    return frames


def save_gif(frames: list[Image.Image], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(
        path,
        save_all=True,
        append_images=frames[1:],
        duration=DURATION_MS,
        loop=0,
        optimize=True,
        disposal=2,
    )


def build_preview(light_frames: list[Image.Image], dark_frames: list[Image.Image], out_path: Path) -> None:
    indices = [0, 12, 24, 36, 48]
    tile = 220
    strip = Image.new("RGB", (tile * len(indices), tile * 2), (255, 255, 255))
    for i, idx in enumerate(indices):
        strip.paste(light_frames[idx].convert("RGB").resize((tile, tile), Image.Resampling.LANCZOS), (i * tile, 0))
        strip.paste(dark_frames[idx].convert("RGB").resize((tile, tile), Image.Resampling.LANCZOS), (i * tile, tile))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    strip.save(out_path)


def main() -> None:
    coords = np.linspace(-1.0, 1.0, SUPER_SIZE, dtype=np.float32)
    xx, yy = np.meshgrid(coords, coords)
    light_frames = render_frames(False, xx, yy)
    dark_frames = render_frames(True, xx, yy)

    light_path = STATIC_DIR / "splash-light.gif"
    dark_path = STATIC_DIR / "splash-dark.gif"
    save_gif(light_frames, light_path)
    save_gif(dark_frames, dark_path)

    preview_path = ROOT / "android" / "build" / "splash_preview.png"
    build_preview(light_frames, dark_frames, preview_path)
    print(f"light: {light_path.stat().st_size} bytes")
    print(f"dark:  {dark_path.stat().st_size} bytes")
    print(f"preview: {preview_path}")


if __name__ == "__main__":
    main()
