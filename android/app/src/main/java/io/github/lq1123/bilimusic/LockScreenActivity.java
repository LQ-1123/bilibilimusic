package io.github.lq1123.bilimusic;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import java.lang.ref.WeakReference;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 仿 iOS 锁屏全屏专辑封面页：播放期间息屏/锁屏自动挂载，展示沉浸虚化封面背景、
 * 顶部时间日期、中央大图封面、底部磨砂玻璃播控卡及上滑解锁手势。
 */
public final class LockScreenActivity extends Activity {
    private static volatile WeakReference<LockScreenActivity> currentRef = new WeakReference<>(null);

    private final Handler handler = new Handler(Looper.getMainLooper());
    private FrameLayout rootLayout;
    private LinearLayout contentCol;
    private ImageView backdropView;
    private ImageView coverView;
    private FrameLayout coverCard;
    private View coverPlaceholder;
    private TextView dateText;
    private TextView clockText;
    private TextView titleText;
    private TextView artistText;
    private TextView posText;
    private TextView remText;
    private SeekBar seekBar;
    private TransportGlyphView toggleBtn;

    private int insTop;
    private int insBottom;
    private boolean userSeeking;
    private long lastDurationSec;
    private boolean lastPaused = true;
    private boolean hasBoundState = false;
    private Bitmap lastCoverBitmap;
    private String lastCoverUrl = "";

    private final Runnable progressTicker = new Runnable() {
        @Override public void run() {
            syncProgressOnly();
            if (!isFinishing() && !isDestroyed()) {
                handler.postDelayed(this, 1000L);
            }
        }
    };

    private BroadcastReceiver sysReceiver;

    public static void notifyStateChanged() {
        WeakReference<LockScreenActivity> ref = currentRef;
        LockScreenActivity act = ref != null ? ref.get() : null;
        if (act != null && !act.isFinishing() && !act.isDestroyed()) {
            act.runOnUiThread(act::applySnapshot);
        }
    }

    public static void closeIfOpen() {
        WeakReference<LockScreenActivity> ref = currentRef;
        LockScreenActivity act = ref != null ? ref.get() : null;
        if (act != null && !act.isFinishing() && !act.isDestroyed()) {
            act.runOnUiThread(() -> {
                if (!act.isFinishing() && !act.isDestroyed()) {
                    act.finish();
                    act.overridePendingTransition(0, 0);
                }
            });
        }
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentRef = new WeakReference<>(this);

        Window w = getWindow();
        w.setBackgroundDrawable(new ColorDrawable(0xFF0E1015));
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
        } else {
            w.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        setupFullScreen(w);

        buildUi();
        setContentView(rootLayout);
        setupInsets();
        registerSystemBroadcasts();
        applyClock();
        applySnapshot();
    }

    @Override protected void onResume() {
        super.onResume();
        currentRef = new WeakReference<>(this);
        applyClock();
        applySnapshot();
        handler.removeCallbacks(progressTicker);
        handler.postDelayed(progressTicker, 1000L);
    }

    @Override protected void onPause() {
        handler.removeCallbacks(progressTicker);
        super.onPause();
    }

    @Override protected void onDestroy() {
        handler.removeCallbacks(progressTicker);
        if (sysReceiver != null) {
            try { unregisterReceiver(sysReceiver); } catch (Exception ignored) {}
            sysReceiver = null;
        }
        WeakReference<LockScreenActivity> ref = currentRef;
        if (ref != null && ref.get() == this) {
            currentRef = new WeakReference<>(null);
        }
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        attemptUnlock();
    }

    private void setupFullScreen(Window w) {
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
            WindowInsetsController ctrl = w.getInsetsController();
            if (ctrl != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                ctrl.setSystemBarsAppearance(0, mask);
            }
        } else {
            View dv = w.getDecorView();
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            flags &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            dv.setSystemUiVisibility(flags);
        }
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
    }

    private void setupInsets() {
        rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets s = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                insTop = s.top;
                insBottom = s.bottom;
            } else {
                insTop = insets.getSystemWindowInsetTop();
                insBottom = insets.getSystemWindowInsetBottom();
            }
            contentCol.setPadding(
                dp(20),
                insTop + dp(18),
                dp(20),
                Math.max(insBottom, dp(10)) + dp(10)
            );
            resizeHeroCover();
            return insets;
        });
        rootLayout.requestApplyInsets();
    }

    private void registerSystemBroadcasts() {
        sysReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (intent == null) return;
                String act = intent.getAction();
                if (Intent.ACTION_USER_PRESENT.equals(act)) {
                    finish();
                    overridePendingTransition(0, 0);
                } else {
                    applyClock();
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_TIME_TICK);
        filter.addAction(Intent.ACTION_TIME_CHANGED);
        filter.addAction(Intent.ACTION_TIMEZONE_CHANGED);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(sysReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(sysReceiver, filter);
        }
    }

    private void buildUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(0xFF0E1015);

        // 1. 全屏虚化封面底图 + 深浅平衡蒙版
        backdropView = new ImageView(this);
        backdropView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        if (Build.VERSION.SDK_INT >= 31) {
            backdropView.setRenderEffect(RenderEffect.createBlurEffect(96f, 96f, Shader.TileMode.CLAMP));
        }
        backdropView.setScaleX(1.18f);
        backdropView.setScaleY(1.18f);
        rootLayout.addView(backdropView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        View scrim = new View(this);
        GradientDrawable scrimBg = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{0x72090A0F, 0x42090A0F, 0x7A090A0F}
        );
        scrim.setBackground(scrimBg);
        rootLayout.addView(scrim, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 2. 前景竖向布局（支持整体跟手上滑解锁）
        contentCol = new LinearLayout(this);
        contentCol.setOrientation(LinearLayout.VERTICAL);
        contentCol.setGravity(Gravity.CENTER_HORIZONTAL);
        contentCol.setPadding(dp(20), dp(42), dp(20), dp(22));
        rootLayout.addView(contentCol, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 顶部日期 + 大号时钟
        dateText = new TextView(this);
        dateText.setTextColor(0xE8FFFFFF);
        dateText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f);
        dateText.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        dateText.setShadowLayer(8f, 0f, 2f, 0x44000000);
        dateText.setGravity(Gravity.CENTER);
        contentCol.addView(dateText, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        clockText = new TextView(this);
        clockText.setTextColor(Color.WHITE);
        clockText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 72f);
        clockText.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        clockText.setFontFeatureSettings("tnum");
        clockText.setIncludeFontPadding(false);
        clockText.setLetterSpacing(-0.02f);
        clockText.setShadowLayer(16f, 0f, 4f, 0x4D000000);
        clockText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams clockLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clockLp.topMargin = dp(2);
        contentCol.addView(clockText, clockLp);

        // 中央大封面容器（带顶部与底部弹性留白）
        FrameLayout coverStage = new FrameLayout(this);
        LinearLayout.LayoutParams stageLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        contentCol.addView(coverStage, stageLp);

        coverCard = new FrameLayout(this);
        coverCard.setBackgroundColor(0xFF1E2028);
        coverCard.setElevation(dp(24));
        final float radius = dp(22);
        coverCard.setClipToOutline(true);
        coverCard.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), radius);
            }
        });

        coverView = new ImageView(this);
        coverView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        coverCard.addView(coverView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        coverPlaceholder = new NotePlaceholderView(this);
        coverCard.addView(coverPlaceholder, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(dp(280), dp(280), Gravity.CENTER);
        coverStage.addView(coverCard, cardLp);

        // 底部半透明磨砂播控卡片
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(16), dp(20), dp(14));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0x2EFFFFFF);
        cardBg.setCornerRadius(dp(24));
        cardBg.setStroke(dp(1), 0x38FFFFFF);
        card.setBackground(cardBg);

        LinearLayout.LayoutParams dockCardLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dockCardLp.leftMargin = dp(6);
        dockCardLp.rightMargin = dp(6);
        contentCol.addView(card, dockCardLp);

        titleText = new TextView(this);
        titleText.setTextColor(Color.WHITE);
        titleText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f);
        titleText.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        titleText.setSingleLine(true);
        titleText.setEllipsize(TextUtils.TruncateAt.END);
        card.addView(titleText, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        artistText = new TextView(this);
        artistText.setTextColor(0xCCFFFFFF);
        artistText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        artistText.setSingleLine(true);
        artistText.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams artistLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        artistLp.topMargin = dp(2);
        card.addView(artistText, artistLp);

        // 进度条
        seekBar = new SeekBar(this);
        seekBar.setMax(1000);
        seekBar.setSplitTrack(false);
        styleSeekBar(seekBar);
        LinearLayout.LayoutParams seekLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        seekLp.topMargin = dp(10);
        seekLp.leftMargin = -dp(8);
        seekLp.rightMargin = -dp(8);
        card.addView(seekBar, seekLp);

        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (fromUser && lastDurationSec > 0) {
                    long target = Math.round((progress / 1000.0) * lastDurationSec);
                    posText.setText(fmtTime(target));
                    remText.setText("-" + fmtTime(Math.max(0L, lastDurationSec - target)));
                }
            }
            @Override public void onStartTrackingTouch(SeekBar bar) { userSeeking = true; }
            @Override public void onStopTrackingTouch(SeekBar bar) {
                userSeeking = false;
                if (lastDurationSec > 0) {
                    long targetMs = Math.round((bar.getProgress() / 1000.0) * lastDurationSec * 1000.0);
                    MediaPlaybackService.dispatchSeek(LockScreenActivity.this, targetMs);
                }
            }
        });

        LinearLayout timeRow = new LinearLayout(this);
        timeRow.setOrientation(LinearLayout.HORIZONTAL);
        posText = new TextView(this);
        posText.setTextColor(0xBAFFFFFF);
        posText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        posText.setFontFeatureSettings("tnum");
        posText.setText("0:00");
        remText = new TextView(this);
        remText.setTextColor(0xBAFFFFFF);
        remText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        remText.setFontFeatureSettings("tnum");
        remText.setGravity(Gravity.END);
        remText.setText("-0:00");
        timeRow.addView(posText, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        timeRow.addView(remText, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        card.addView(timeRow, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // 播放控制三键
        LinearLayout ctlRow = new LinearLayout(this);
        ctlRow.setOrientation(LinearLayout.HORIZONTAL);
        ctlRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams ctlLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        ctlLp.topMargin = dp(6);
        card.addView(ctlRow, ctlLp);

        TransportGlyphView prevBtn = new TransportGlyphView(this, TransportGlyphView.KIND_PREV);
        toggleBtn = new TransportGlyphView(this, TransportGlyphView.KIND_PAUSE);
        TransportGlyphView nextBtn = new TransportGlyphView(this, TransportGlyphView.KIND_NEXT);

        prevBtn.setOnClickListener(v -> MediaPlaybackService.dispatchPrev(this));
        toggleBtn.setOnClickListener(v -> MediaPlaybackService.dispatchToggle(this));
        nextBtn.setOnClickListener(v -> MediaPlaybackService.dispatchNext(this));

        LinearLayout.LayoutParams sideBtnLp = new LinearLayout.LayoutParams(dp(56), dp(48));
        LinearLayout.LayoutParams centerBtnLp = new LinearLayout.LayoutParams(dp(68), dp(52));
        centerBtnLp.leftMargin = dp(24);
        centerBtnLp.rightMargin = dp(24);
        ctlRow.addView(prevBtn, sideBtnLp);
        ctlRow.addView(toggleBtn, centerBtnLp);
        ctlRow.addView(nextBtn, sideBtnLp);

        // 底部轻量上滑解锁条
        TextView unlockHint = new TextView(this);
        unlockHint.setText("向上滑动解锁");
        unlockHint.setTextColor(0x99FFFFFF);
        unlockHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        unlockHint.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams hintLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintLp.topMargin = dp(16);
        contentCol.addView(unlockHint, hintLp);

        View homePill = new View(this);
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(0x70FFFFFF);
        pillBg.setCornerRadius(dp(2));
        homePill.setBackground(pillBg);
        LinearLayout.LayoutParams pillLp = new LinearLayout.LayoutParams(dp(44), dp(4));
        pillLp.topMargin = dp(6);
        contentCol.addView(homePill, pillLp);

        resizeHeroCover();
        bindSwipeUnlock();
    }

    private void resizeHeroCover() {
        if (coverCard == null) return;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int maxByW = Math.round(dm.widthPixels * 0.80f);
        int reservedV = insTop + insBottom + dp(350);
        int maxByH = Math.max(dp(150), dm.heightPixels - reservedV);
        int side = Math.max(dp(150), Math.min(maxByW, maxByH));
        ViewGroup.LayoutParams lp = coverCard.getLayoutParams();
        if (lp != null && (lp.width != side || lp.height != side)) {
            lp.width = side;
            lp.height = side;
            coverCard.setLayoutParams(lp);
        }
    }

    private void styleSeekBar(SeekBar sb) {
        GradientDrawable trackBg = new GradientDrawable();
        trackBg.setColor(0x40FFFFFF);
        trackBg.setCornerRadius(dp(2));

        GradientDrawable fillBg = new GradientDrawable();
        fillBg.setColor(Color.WHITE);
        fillBg.setCornerRadius(dp(2));
        ClipDrawable progressClip = new ClipDrawable(fillBg, Gravity.START, ClipDrawable.HORIZONTAL);

        LayerDrawable layers = new LayerDrawable(new Drawable[]{trackBg, progressClip});
        layers.setId(0, android.R.id.background);
        layers.setId(1, android.R.id.progress);
        if (Build.VERSION.SDK_INT >= 23) {
            layers.setLayerHeight(0, dp(3.5f));
            layers.setLayerHeight(1, dp(3.5f));
            layers.setLayerGravity(0, Gravity.CENTER_VERTICAL);
            layers.setLayerGravity(1, Gravity.CENTER_VERTICAL);
        }
        sb.setProgressDrawable(layers);

        GradientDrawable thumb = new GradientDrawable();
        thumb.setShape(GradientDrawable.OVAL);
        thumb.setColor(Color.WHITE);
        thumb.setSize(dp(12), dp(12));
        sb.setThumb(thumb);
    }

    private void bindSwipeUnlock() {
        rootLayout.setOnTouchListener(new View.OnTouchListener() {
            float downY;
            boolean dragging;
            VelocityTracker vt;

            @Override public boolean onTouch(View v, MotionEvent ev) {
                switch (ev.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downY = ev.getRawY();
                        dragging = false;
                        if (vt != null) vt.recycle();
                        vt = VelocityTracker.obtain();
                        vt.addMovement(ev);
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        if (vt != null) vt.addMovement(ev);
                        float dy = ev.getRawY() - downY;
                        if (!dragging && dy < -dp(12)) dragging = true;
                        if (dragging) {
                            float ty = Math.min(0f, dy * 0.85f);
                            contentCol.setTranslationY(ty);
                            float alpha = Math.max(0.28f, 1f + ty / dp(320));
                            contentCol.setAlpha(alpha);
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        float endDy = ev.getRawY() - downY;
                        float vy = 0f;
                        if (vt != null) {
                            vt.computeCurrentVelocity(1000);
                            vy = vt.getYVelocity();
                            vt.recycle();
                            vt = null;
                        }
                        if (dragging && (endDy <= -dp(76) || vy <= -900f)) {
                            attemptUnlock();
                        } else if (dragging) {
                            contentCol.animate()
                                .translationY(0f).alpha(1f)
                                .setDuration(240)
                                .setInterpolator(new OvershootInterpolator(0.8f))
                                .start();
                        }
                        dragging = false;
                        return true;
                }
                return false;
            }
        });
    }

    private void attemptUnlock() {
        KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        if (km != null && km.isKeyguardLocked()) {
            km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() {
                    if (!isFinishing() && !isDestroyed()) {
                        finish();
                        overridePendingTransition(0, 0);
                    }
                }
                @Override public void onDismissCancelled() {
                    contentCol.animate()
                        .translationY(0f).alpha(1f)
                        .setDuration(220)
                        .setInterpolator(new DecelerateInterpolator())
                        .start();
                }
                @Override public void onDismissError() {
                    contentCol.animate().translationY(0f).alpha(1f).setDuration(200).start();
                }
            });
        } else {
            finish();
            overridePendingTransition(0, 0);
        }
    }

    private void applyClock() {
        Date now = new Date();
        SimpleDateFormat dateFmt = new SimpleDateFormat("M月d日 EEEE", Locale.CHINA);
        SimpleDateFormat clockFmt = new SimpleDateFormat("HH:mm", Locale.getDefault());
        dateText.setText(dateFmt.format(now));
        clockText.setText(clockFmt.format(now));
    }

    private void applySnapshot() {
        MediaPlaybackService.PlaybackSnapshot snap = MediaPlaybackService.getSnapshot();
        titleText.setText(TextUtils.isEmpty(snap.title) ? "BiliMusic" : snap.title);
        artistText.setText(snap.artist == null ? "" : snap.artist);
        artistText.setVisibility(TextUtils.isEmpty(snap.artist) ? View.GONE : View.VISIBLE);

        lastDurationSec = snap.durationSec;
        syncProgressOnly();

        if (!hasBoundState) {
            hasBoundState = true;
            lastPaused = snap.paused;
            toggleBtn.setKind(lastPaused ? TransportGlyphView.KIND_PLAY : TransportGlyphView.KIND_PAUSE);
            float initScale = lastPaused ? 0.90f : 1.0f;
            coverCard.setScaleX(initScale);
            coverCard.setScaleY(initScale);
        } else if (snap.paused != lastPaused) {
            lastPaused = snap.paused;
            toggleBtn.setKind(lastPaused ? TransportGlyphView.KIND_PLAY : TransportGlyphView.KIND_PAUSE);
            float targetScale = lastPaused ? 0.90f : 1.0f;
            coverCard.animate()
                .scaleX(targetScale).scaleY(targetScale)
                .setDuration(280)
                .setInterpolator(new OvershootInterpolator(0.9f))
                .start();
        }

        if (snap.cover != null) {
            if (snap.cover != lastCoverBitmap) {
                lastCoverBitmap = snap.cover;
                lastCoverUrl = snap.coverUrl;
                coverView.setImageBitmap(snap.cover);
                coverPlaceholder.setVisibility(View.GONE);
                Bitmap bgBmp = Build.VERSION.SDK_INT >= 31 ? snap.cover : fastBlurFallback(snap.cover);
                backdropView.setAlpha(0f);
                backdropView.setImageBitmap(bgBmp);
                backdropView.animate().alpha(1f).setDuration(260).start();
            }
        } else if (!snap.coverUrl.equals(lastCoverUrl)) {
            lastCoverBitmap = null;
            lastCoverUrl = snap.coverUrl;
            coverView.setImageDrawable(null);
            backdropView.setImageDrawable(null);
            coverPlaceholder.setVisibility(View.VISIBLE);
        }
    }

    private void syncProgressOnly() {
        if (userSeeking) return;
        MediaPlaybackService.PlaybackSnapshot snap = MediaPlaybackService.getSnapshot();
        lastDurationSec = snap.durationSec;
        long pos = snap.livePositionSec();
        long dur = Math.max(0L, snap.durationSec);
        posText.setText(fmtTime(pos));
        remText.setText(dur > 0 ? "-" + fmtTime(Math.max(0L, dur - pos)) : "-0:00");
        seekBar.setEnabled(dur > 0);
        seekBar.setProgress(dur > 0 ? (int) Math.min(1000L, Math.round((pos * 1000.0) / dur)) : 0);
    }

    private static String fmtTime(long sec) {
        long s = Math.max(0L, sec);
        return (s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60);
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    /** API 26-30 无硬件 RenderEffect 时的轻量缩略图模糊兜底。 */
    private static Bitmap fastBlurFallback(Bitmap src) {
        try {
            Bitmap small = Bitmap.createScaledBitmap(src, 36, 36, true);
            int w = small.getWidth(), h = small.getHeight();
            int[] px = new int[w * h];
            int[] tmp = new int[w * h];
            small.getPixels(px, 0, w, 0, 0, w, h);
            for (int pass = 0; pass < 3; pass++) {
                for (int y = 0; y < h; y++) {
                    for (int x = 0; x < w; x++) {
                        int r = 0, g = 0, b = 0, cnt = 0;
                        for (int dx = -2; dx <= 2; dx++) {
                            int nx = Math.max(0, Math.min(w - 1, x + dx));
                            int c = px[y * w + nx];
                            r += (c >> 16) & 0xFF; g += (c >> 8) & 0xFF; b += c & 0xFF; cnt++;
                        }
                        tmp[y * w + x] = 0xFF000000 | ((r / cnt) << 16) | ((g / cnt) << 8) | (b / cnt);
                    }
                }
                for (int y = 0; y < h; y++) {
                    for (int x = 0; x < w; x++) {
                        int r = 0, g = 0, b = 0, cnt = 0;
                        for (int dy = -2; dy <= 2; dy++) {
                            int ny = Math.max(0, Math.min(h - 1, y + dy));
                            int c = tmp[ny * w + x];
                            r += (c >> 16) & 0xFF; g += (c >> 8) & 0xFF; b += c & 0xFF; cnt++;
                        }
                        px[y * w + x] = 0xFF000000 | ((r / cnt) << 16) | ((g / cnt) << 8) | (b / cnt);
                    }
                }
            }
            small.setPixels(px, 0, w, 0, 0, w, h);
            return small;
        } catch (Exception e) {
            return src;
        }
    }

    /** 矢量化播控按键（上/下曲、播放/暂停），带按压缩放反馈。 */
    private static final class TransportGlyphView extends View {
        static final int KIND_PREV = 0;
        static final int KIND_PLAY = 1;
        static final int KIND_PAUSE = 2;
        static final int KIND_NEXT = 3;

        private int kind;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();

        TransportGlyphView(Context ctx, int kind) {
            super(ctx);
            this.kind = kind;
            paint.setColor(Color.WHITE);
            paint.setStyle(Paint.Style.FILL);
            setClickable(true);
        }

        void setKind(int nextKind) {
            if (this.kind != nextKind) {
                this.kind = nextKind;
                invalidate();
            }
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                animate().scaleX(0.86f).scaleY(0.86f).setDuration(90).start();
            } else if (event.getActionMasked() == MotionEvent.ACTION_UP
                || event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                animate().scaleX(1f).scaleY(1f).setDuration(140).start();
            }
            return super.onTouchEvent(event);
        }

        @Override protected void onDraw(Canvas canvas) {
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float u = Math.min(getWidth(), getHeight()) * 0.30f;
            if (kind == KIND_PLAY) {
                path.reset();
                path.moveTo(cx - u * 0.58f, cy - u * 0.92f);
                path.lineTo(cx + u * 0.92f, cy);
                path.lineTo(cx - u * 0.58f, cy + u * 0.92f);
                path.close();
                canvas.drawPath(path, paint);
            } else if (kind == KIND_PAUSE) {
                float bw = u * 0.42f;
                float bh = u * 1.48f;
                float gap = u * 0.34f;
                float r = bw * 0.42f;
                canvas.drawRoundRect(cx - gap / 2f - bw, cy - bh / 2f, cx - gap / 2f, cy + bh / 2f, r, r, paint);
                canvas.drawRoundRect(cx + gap / 2f, cy - bh / 2f, cx + gap / 2f + bw, cy + bh / 2f, r, r, paint);
            } else if (kind == KIND_PREV) {
                drawDoubleTriangle(canvas, cx, cy, u, -1f);
            } else {
                drawDoubleTriangle(canvas, cx, cy, u, 1f);
            }
        }

        private void drawDoubleTriangle(Canvas canvas, float cx, float cy, float u, float dir) {
            float tw = u * 0.72f;
            float th = u * 0.68f;
            for (int i = 0; i < 2; i++) {
                float offset = (i - 0.5f) * tw * 0.92f * dir;
                float tipX = cx + offset + (tw * 0.5f * dir);
                float baseX = cx + offset - (tw * 0.5f * dir);
                path.reset();
                path.moveTo(tipX, cy);
                path.lineTo(baseX, cy - th);
                path.lineTo(baseX, cy + th);
                path.close();
                canvas.drawPath(path, paint);
            }
        }
    }

    /** 无封面时的深色玻璃音符占位图。 */
    private static final class NotePlaceholderView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        NotePlaceholderView(Context ctx) {
            super(ctx);
            paint.setColor(0x48FFFFFF);
        }

        @Override protected void onDraw(Canvas canvas) {
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float s = Math.min(getWidth(), getHeight()) * 0.22f;
            paint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(cx - s * 0.22f, cy + s * 0.48f, s * 0.28f, paint);
            paint.setStrokeWidth(s * 0.16f);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            canvas.drawLine(cx + s * 0.02f, cy + s * 0.45f, cx + s * 0.02f, cy - s * 0.52f, paint);
            canvas.drawLine(cx + s * 0.02f, cy - s * 0.52f, cx + s * 0.52f, cy - s * 0.36f, paint);
        }
    }
}
