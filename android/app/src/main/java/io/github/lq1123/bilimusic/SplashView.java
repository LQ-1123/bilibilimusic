package io.github.lq1123.bilimusic;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.View;

/**
 * 60/120fps 原生硬件加速冷启动开屏视图：
 * 围绕真实品牌图标 {@code R.drawable.icon}（浅/深双色自适应）绘制 32-bit 径向呼吸光晕、
 * 同心声波细环、丝滑扫光高光与底部极简 4 柱律动指示器。
 */
public final class SplashView extends View {
    private final boolean dark;
    private final int bgColor;
    private final Drawable iconDrawable;

    private final float iconSizePx;
    private final float iconRadiusPx;
    private final float centerOffsetYPx;
    private final float risePx;
    private final float floatAmpPx;
    private final float auraRadiusPx;
    private final float ringStartPx;
    private final float ringEndPx;
    private final float shadowOffsetYPx;
    private final float pulseYOffsetPx;
    private final float barWidthPx;
    private final float barGapPx;
    private final float barMinHeightPx;
    private final float barMaxHeightPx;

    private final Paint auraPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint shadowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint sheenPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint barPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

    private final RectF iconRect = new RectF();
    private final RectF shadowRect = new RectF();
    private final RectF barRect = new RectF();
    private final Path iconClipPath = new Path();
    private final Matrix shaderMatrix = new Matrix();

    private RadialGradient auraShader;
    private LinearGradient sheenShader;
    private LinearGradient borderShader;

    private long startMs;
    private int bottomInsetPx;
    private volatile boolean running = true;

    public SplashView(Context context, boolean dark) {
        super(context);
        this.dark = dark;
        this.bgColor = dark ? 0xFF111215 : 0xFFFFFFFF;
        this.iconDrawable = getResources().getDrawable(R.drawable.icon, context.getTheme());

        this.iconSizePx = dp(112f);
        this.iconRadiusPx = dp(26f);
        this.centerOffsetYPx = -dp(28f);
        this.risePx = dp(14f);
        this.floatAmpPx = dp(2.5f);
        this.auraRadiusPx = dp(185f);
        this.ringStartPx = dp(56f);
        this.ringEndPx = dp(146f);
        this.shadowOffsetYPx = dp(10f);
        this.pulseYOffsetPx = dp(54f);
        this.barWidthPx = dp(3.2f);
        this.barGapPx = dp(5.5f);
        this.barMinHeightPx = dp(6f);
        this.barMaxHeightPx = dp(18f);

        setClickable(true);
        setFocusable(true);
        setLayerType(LAYER_TYPE_HARDWARE, null);

        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setStrokeWidth(dp(1.15f));
        ringPaint.setColor(dark ? 0xFFFB7299 : 0xFFE85485);

        shadowPaint.setStyle(Paint.Style.FILL);
        shadowPaint.setColor(dark ? 0xFF000000 : 0xFF28121B);

        borderPaint.setStyle(Paint.Style.STROKE);
        borderPaint.setStrokeWidth(dp(0.75f));
        if (!dark) {
            borderPaint.setColor(0x0F000000);
        }

        barPaint.setStyle(Paint.Style.FILL);
        barPaint.setColor(dark ? 0xFFFB7299 : 0xFFE85485);

        float half = iconSizePx * 0.5f;
        iconRect.set(-half, -half, half, half);
        iconClipPath.addRoundRect(iconRect, iconRadiusPx, iconRadiusPx, Path.Direction.CW);
        if (iconDrawable != null) {
            iconDrawable.setBounds(
                Math.round(-half), Math.round(-half),
                Math.round(half), Math.round(half)
            );
        }
    }

    public void setBottomInset(int bottomPx) {
        if (this.bottomInsetPx != bottomPx) {
            this.bottomInsetPx = Math.max(0, bottomPx);
            invalidate();
        }
    }

    public void stop() {
        running = false;
    }

    @Override protected void onDetachedFromWindow() {
        running = false;
        super.onDetachedFromWindow();
    }

    @Override protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (w <= 0 || h <= 0) return;

        int auraPeakColor = dark ? 0x29FB7299 : 0x1AFB7299;
        int auraMidColor = dark ? 0x10FB7299 : 0x0AFB7299;
        auraShader = new RadialGradient(
            0f, 0f, auraRadiusPx,
            new int[]{auraPeakColor, auraMidColor, 0x00FB7299},
            new float[]{0f, 0.45f, 1f},
            Shader.TileMode.CLAMP
        );
        auraPaint.setShader(auraShader);

        float bandHalf = iconSizePx * 0.42f;
        int sheenMid = dark ? 0x17FFFFFF : 0x29FFFFFF;
        sheenShader = new LinearGradient(
            -bandHalf, -bandHalf * 0.65f,
            bandHalf, bandHalf * 0.65f,
            new int[]{0x00FFFFFF, sheenMid, 0x00FFFFFF},
            new float[]{0f, 0.5f, 1f},
            Shader.TileMode.CLAMP
        );
        sheenPaint.setShader(sheenShader);

        if (dark) {
            float half = iconSizePx * 0.5f;
            borderShader = new LinearGradient(
                0f, -half, 0f, half,
                0x29FFFFFF, 0x08FFFFFF,
                Shader.TileMode.CLAMP
            );
            borderPaint.setShader(borderShader);
        }
    }

    @Override protected void onDraw(Canvas canvas) {
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;

        long now = SystemClock.uptimeMillis();
        if (startMs == 0L) startMs = now;
        long elapsed = Math.max(0L, now - startMs);

        canvas.drawColor(bgColor);

        float cx = w * 0.5f;
        float cy = h * 0.5f + centerOffsetYPx;

        // 1. 径向呼吸光晕（32-bit 渐变，彻底告别色带）
        float auraIn = smoothstep(160f, 600f, elapsed);
        if (auraShader != null && auraIn > 0.001f) {
            double breathAngle = (elapsed / 3200.0) * (Math.PI * 2.0);
            float auraScale = 1.01f + 0.07f * (float) Math.sin(breathAngle);
            shaderMatrix.setScale(auraScale, auraScale);
            shaderMatrix.postTranslate(cx, cy);
            auraShader.setLocalMatrix(shaderMatrix);
            auraPaint.setAlpha(Math.round(255f * auraIn));
            canvas.drawCircle(cx, cy, auraRadiusPx * auraScale, auraPaint);
        }

        // 2. 双同心声波细环
        float ringsIn = smoothstep(200f, 560f, elapsed);
        if (ringsIn > 0.001f) {
            float maxRingAlpha = dark ? 0.25f : 0.20f;
            for (int i = 0; i < 2; i++) {
                float p = ((elapsed % 2800L) / 2800f + i * 0.5f) % 1f;
                float easeR = 1f - (float) Math.pow(1f - p, 3.0);
                float radius = ringStartPx + (ringEndPx - ringStartPx) * easeR;
                float alpha = (float) Math.pow(Math.sin(Math.PI * p), 1.3) * maxRingAlpha * ringsIn;
                if (alpha > 0.004f) {
                    ringPaint.setAlpha(Math.round(255f * alpha));
                    canvas.drawCircle(cx, cy, radius, ringPaint);
                }
            }
        }

        // 3. 主视觉：真实 bilitune 图标（丝滑进场 + 轻柔浮动呼吸）
        float enterT = Math.min(1f, elapsed / 540f);
        float enterEase = 1f - (float) Math.pow(1f - enterT, 3.0);
        float heroAlpha = Math.min(1f, elapsed / 300f);
        float idleBlend = smoothstep(320f, 800f, elapsed);

        double idleTheta = (elapsed / 3000.0) * (Math.PI * 2.0);
        float floatY = (float) Math.sin(idleTheta) * floatAmpPx * idleBlend;
        float breathScale = 1f + 0.012f * (float) Math.cos(idleTheta) * idleBlend;

        float scale = (0.86f + 0.14f * enterEase) * breathScale;
        float heroY = cy + (1f - enterEase) * risePx + floatY;

        canvas.save();
        canvas.translate(cx, heroY);
        canvas.scale(scale, scale);

        // 5 层硬件兼容柔和圆角投影
        float maxShadowAlpha = dark ? 0.42f : 0.12f;
        float half = iconSizePx * 0.5f;
        for (int s = 0; s < 5; s++) {
            float spread = (s + 1) * dp(2.4f);
            float weight = (5 - s) / 15f;
            int layerAlpha = Math.round(255f * maxShadowAlpha * weight * heroAlpha);
            if (layerAlpha > 0) {
                shadowPaint.setAlpha(layerAlpha);
                shadowRect.set(
                    -half - spread * 0.6f,
                    -half + shadowOffsetYPx - spread * 0.35f,
                    half + spread * 0.6f,
                    half + shadowOffsetYPx + spread * 0.85f
                );
                canvas.drawRoundRect(shadowRect, iconRadiusPx + spread * 0.5f, iconRadiusPx + spread * 0.5f, shadowPaint);
            }
        }

        // 裁切圆角并绘制品牌图标 + 周期斜向丝滑扫光
        canvas.save();
        canvas.clipPath(iconClipPath);
        if (iconDrawable != null) {
            iconDrawable.setAlpha(Math.round(255f * heroAlpha));
            iconDrawable.draw(canvas);
        }
        if (sheenShader != null && elapsed > 450L) {
            float cyclePos = ((elapsed - 450L) % 3200L) / 1100f;
            if (cyclePos <= 1f) {
                float sheenEase = cyclePos * cyclePos * (3f - 2f * cyclePos);
                float travel = (sheenEase * 2f - 1f) * (iconSizePx * 1.15f);
                shaderMatrix.setTranslate(travel, travel * 0.35f);
                sheenShader.setLocalMatrix(shaderMatrix);
                sheenPaint.setAlpha(Math.round(255f * heroAlpha));
                canvas.drawRect(-half, -half, half, half, sheenPaint);
            }
        }
        canvas.restore();

        // 细腻描边（浅色淡灰边框，深色顶部高光边缘）
        borderPaint.setAlpha(dark ? Math.round(255f * heroAlpha) : Math.round(15f * heroAlpha));
        canvas.drawRoundRect(iconRect, iconRadiusPx, iconRadiusPx, borderPaint);
        canvas.restore();

        // 4. 底部极简 4 柱声波律动指示器
        float pulseIn = smoothstep(260f, 640f, elapsed);
        if (pulseIn > 0.001f) {
            float totalW = 4f * barWidthPx + 3f * barGapPx;
            float startX = cx - totalW * 0.5f;
            float barCy = h - bottomInsetPx - pulseYOffsetPx;
            double barPhaseBase = (elapsed / 1400.0) * (Math.PI * 2.0);
            float barRadius = barWidthPx * 0.5f;

            for (int b = 0; b < 4; b++) {
                float outerScale = (b == 0 || b == 3) ? 0.72f : 1f;
                double wave = 0.5 + 0.5 * Math.sin(barPhaseBase - b * 0.92);
                float bh = (barMinHeightPx + (barMaxHeightPx - barMinHeightPx) * (float) wave) * outerScale;
                float bx = startX + b * (barWidthPx + barGapPx);
                float alpha = (0.48f + 0.44f * (float) wave) * pulseIn;
                barPaint.setAlpha(Math.round(255f * alpha));
                barRect.set(bx, barCy - bh * 0.5f, bx + barWidthPx, barCy + bh * 0.5f);
                canvas.drawRoundRect(barRect, barRadius, barRadius, barPaint);
            }
        }

        if (running) {
            postInvalidateOnAnimation();
        }
    }

    private float dp(float v) {
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private static float smoothstep(float edge0, float edge1, float x) {
        float t = Math.max(0f, Math.min(1f, (x - edge0) / (edge1 - edge0)));
        return t * t * (3f - 2f * t);
    }
}
