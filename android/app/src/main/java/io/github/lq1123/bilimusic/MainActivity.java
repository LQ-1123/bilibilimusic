package io.github.lq1123.bilimusic;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.CookieManager;
import android.webkit.JsResult;
import android.webkit.JsPromptResult;
import android.webkit.JavascriptInterface;
import android.widget.EditText;
import android.widget.TextView;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import java.io.File;
import java.io.InputStream;
import java.io.FileOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends Activity {
    private WebView web;
    private android.widget.FrameLayout rootView;
    private android.widget.FrameLayout splashView;
    private android.widget.TextView splashBrand;
    private android.graphics.drawable.Drawable splashDrawable;
    private boolean splashDismissed;
    private String origin;
    /** #26 当前页面实际加载的 origin：内嵌后端或局域网发现的电脑后端（导航放行/登录跳转都认它）。 */
    private volatile String pageOrigin;
    private int insTop, insBottom, insLeft, insRight;
    private static WebView activeWeb;
    /** #25 反向分享：系统分享面板送来的文本，等页面就绪后再喂给前端。 */
    private String pendingShare;
    /** #29 跨端串流（仅会话信令走电脑端，WebView 页面与媒体流始终留在手机本机）：默认关闭，拖放到目标设备才开启，下拉回本机即关闭。 */
    private volatile boolean autoScanning;
    private volatile boolean streamingActive;
    private volatile boolean peerDiscoveryActive;
    private volatile String peerUrl;
    private volatile String peerName;
    private android.os.Handler watch;
    private Runnable watchTask;
    private int watchMiss;

    private android.content.SharedPreferences prefs() {
        return getSharedPreferences("bm", MODE_PRIVATE);
    }

    /** 通知按钮回控页面播放器（MediaPlaybackService 调用，主线程执行）。 */
    static void evalInPage(String js) {
        WebView view = activeWeb;
        if (view != null) view.post(() -> view.evaluateJavascript(js, null));
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        pendingShare = shareTextOf(getIntent());  // #25：冷启动就是「分享到 BiliMusic」的情况
        // 原生动画开屏页（跟随深浅主题，避免后端/WebView 冷启动白屏等待）
        initWebView();
        rootView = new android.widget.FrameLayout(this);
        rootView.setBackgroundColor(isSystemDark() ? 0xFF111215 : 0xFFFFFFFF);
        rootView.addView(web, new android.widget.FrameLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT,
            android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        splashView = buildSplashOverlay();
        rootView.addView(splashView, new android.widget.FrameLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT,
            android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(rootView);
        applySystemBarTheme(!isSystemDark());
        activeWeb = web; // 供通知按钮回控页面播放器（#3 第一段）
        setupEdgeToEdge();
        new Thread(() -> {
            try {
                File assets = new File(getFilesDir(), "web");
                copyAssets("static", new File(assets, "static"));
                copyAssets("templates", new File(assets, "templates"));
                if (!Python.isStarted()) Python.start(new AndroidPlatform(this));
                Python py = Python.getInstance();
                py.getModule("os").get("environ").callAttr("__setitem__", "BM_WEB_DIR", assets.getAbsolutePath());
                py.getModule("os").get("environ").callAttr("__setitem__", "BM_LOCAL_PORT", "18123");
                origin = py.getModule("app.embedded").callAttr("start", new File(getFilesDir(), "data").getAbsolutePath()).toString();
                // 页面与音视频流永远只加载手机本机内嵌后端，避免电脑 VPN/网络故障牵连手机本地播放
                pageOrigin = origin;
                boolean ready = false;
                for (int i = 0; i < 120; i++) {
                    HttpURLConnection conn = null;
                    try {
                        conn = (HttpURLConnection) new URL(origin + "/openapi.json").openConnection();
                        conn.setConnectTimeout(1000); conn.setReadTimeout(1000);
                        if (conn.getResponseCode() == 200) { ready = true; break; }
                    } catch (Exception ignored) {} finally { if (conn != null) conn.disconnect(); }
                    Thread.sleep(500);
                }
                if (!ready) throw new Exception("Local backend startup timed out");
                runOnUiThread(() -> {
                    if (!isFinishing() && !isDestroyed()) {
                        enterPlayer();
                        startServerWatch();   // #29：连着电脑端时探活，断了自动回落本机
                    }
                });
            } catch (Exception error) {
                android.util.Log.e("BiliMusic", "Startup failed", error);
                runOnUiThread(() -> {
                    dismissSplash();
                    if (!isFinishing() && !isDestroyed()) {
                        new AlertDialog.Builder(MainActivity.this)
                            .setTitle("启动失败")
                            .setMessage(error.getMessage())
                            .setPositiveButton(android.R.string.ok, null)
                            .show();
                    }
                });
            }
        }, "backend-start").start();
    }

    /** 边到边（#2 方案 B）：内容延伸到透明系统栏下，insets 实时转成页面 CSS 变量。 */
    private void setupEdgeToEdge() {
        android.view.Window decor = getWindow();
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            decor.setDecorFitsSystemWindows(false);
        } else {
            decor.getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        decor.getDecorView().setOnApplyWindowInsetsListener((view, insets) -> {
            int top, bottom, left, right;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                top = s.top; bottom = s.bottom; left = s.left; right = s.right;
            } else {
                top = insets.getSystemWindowInsetTop(); bottom = insets.getSystemWindowInsetBottom();
                left = insets.getSystemWindowInsetLeft(); right = insets.getSystemWindowInsetRight();
            }
            pushInsets(top, bottom, left, right);
            return insets;
        });
    }

    private void pushInsets(int top, int bottom, int left, int right) {
        insTop = top; insBottom = bottom; insLeft = left; insRight = right;
        if (splashBrand != null && !splashDismissed) {
            android.widget.FrameLayout.LayoutParams lp =
                (android.widget.FrameLayout.LayoutParams) splashBrand.getLayoutParams();
            int nextBottom = bottom + dp(46);
            if (lp.bottomMargin != nextBottom) {
                lp.bottomMargin = nextBottom;
                splashBrand.setLayoutParams(lp);
            }
        }
        if (web == null) return;
        // insets 是物理像素；CSS 变量按 WebView 的 CSS px 消费，必须除以 density
        float d = getResources().getDisplayMetrics().density;
        String js = "document.documentElement.style.setProperty('--inset-top','" + (top / d) + "px');"
            + "document.documentElement.style.setProperty('--inset-bottom','" + (bottom / d) + "px');"
            + "document.documentElement.style.setProperty('--inset-left','" + (left / d) + "px');"
            + "document.documentElement.style.setProperty('--inset-right','" + (right / d) + "px');";
        web.evaluateJavascript(js, null);
    }

    /** 系统栏图标明暗随应用主题（桥由 v3.js setTheme 调用）。 */
    private void applySystemBarTheme(boolean light) {
        android.view.Window decor = getWindow();
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController c = decor.getInsetsController();
            if (c != null) {
                int mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light ? mask : 0, mask);
            }
        } else {
            View decorView = decor.getDecorView();
            int flags = decorView.getSystemUiVisibility();
            if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            else flags &= ~(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            decorView.setSystemUiVisibility(flags);
        }
    }

    /** 页面桥：本地可信内容，接口最小（#2 主题跟随 / #18 浏览器登录）。 */
    private Object nativeBridge() {
        return new Object() {
            @JavascriptInterface public void setTheme(String theme) {
                runOnUiThread(() -> applySystemBarTheme("light".equals(theme)));
            }
            @JavascriptInterface public void openExternalLogin() {
                String url = (pageOrigin == null ? "" : pageOrigin) + "/?login=1";
                runOnUiThread(() -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
                });
            }
            /** 跨端串流开关与对端信令地址（默认关闭；长按播放条开启，仅传会话地址，不切换 WebView 页面）。 */
            @JavascriptInterface public boolean lanStreamingEnabled() {
                return streamingActive;
            }
            @JavascriptInterface public String streamPeerUrl() {
                return peerUrl == null ? "" : peerUrl;
            }
            @JavascriptInterface public String streamPeerName() {
                return peerName == null ? "" : peerName;
            }
            @JavascriptInterface public boolean isRemoteBackend() {
                return false;
            }
            @JavascriptInterface public String remoteBackendName() {
                return peerName == null ? "" : peerName;
            }
            @JavascriptInterface public void discoverPeer(String mid) {
                peerDiscoveryActive = true;
                final String currentPeer = peerUrl;
                if (currentPeer != null && !currentPeer.isEmpty()) {
                    new Thread(() -> {
                        if (BackendDiscovery.alive(currentPeer)) {
                            if (peerDiscoveryActive || streamingActive) {
                                pushStreamPeer(currentPeer, peerName);
                            }
                            return;
                        }
                        if (!peerDiscoveryActive && !streamingActive) return;
                        peerUrl = null;
                        peerName = null;
                        pushStreamPeer("", "");
                        scanPeerAsync(mid);
                    }, "peer-check").start();
                    return;
                }
                scanPeerAsync(mid);
            }
            @JavascriptInterface public void stopStreaming() {
                streamingActive = false;
                peerDiscoveryActive = false;
                peerUrl = null;
                peerName = null;
                watchMiss = 0;
                pushStreamPeer("", "");
                pushAutoState(false, false, "", "跨端串流已关闭");
            }
            @JavascriptInterface public void setLanStreamingEnabled(boolean on) {
                if (!on) {
                    stopStreaming();
                } else {
                    streamingActive = true;
                    peerDiscoveryActive = true;
                    pushAutoState(true, peerUrl != null, peerName, "正在查找同一账号的电脑端…");
                }
            }
            /** #29：自动发现同账号电脑端（仅在用户开启串流态时工作，只连接会话而不切换 WebView）。 */
            @JavascriptInterface public void autoConnect(String mid) {
                if (!streamingActive) return;
                discoverPeer(mid);
            }
            @JavascriptInterface public void setAutoConnect(boolean on) {
                setLanStreamingEnabled(on);
            }
            /** 兼容接口：切回本机，仅关闭跨端会话信令。 */
            @JavascriptInterface public void useEmbeddedBackend() {
                stopStreaming();
            }
            @JavascriptInterface public void playbackStarted(String title, String artist, String coverUrl) {
                MediaPlaybackService.startOrUpdate(MainActivity.this, title, artist, coverUrl, false);
            }
            @JavascriptInterface public void playbackProgress(double position, double duration) {
                MediaPlaybackService.updateProgress((long) position, (long) duration);
            }
            @JavascriptInterface public void playbackPaused(boolean value) {
                MediaPlaybackService.updatePaused(MainActivity.this, value);
            }
            @JavascriptInterface public void playbackStopped() {
                MediaPlaybackService.stopPlayback(MainActivity.this);
            }
            /** #45 后续：电池白名单——国产 ROM 后台省电杀得狠，WakeLock 也架不住，白名单是最有效的一道。 */
            @JavascriptInterface public boolean batteryOptimized() {
                return isBatteryOptimized();
            }
            @JavascriptInterface public void requestIgnoreBatteryOptimization() {
                runOnUiThread(() -> promptIgnoreBattery());
            }
            /** 锁屏全屏封面开关（默认关闭：避免另起单实例锁屏页抢占主任务栈导致解锁后退出；需要时可手动开启）。 */
            @JavascriptInterface public boolean lockScreenEnabled() {
                return prefs().getBoolean("lockScreenCover", false);
            }
            @JavascriptInterface public void setLockScreenEnabled(boolean on) {
                prefs().edit().putBoolean("lockScreenCover", on).apply();
            }
            /** v2.2 验收反馈②：真实系统深浅推给页面——部分 ROM/WebView 的 matchMedia 不随系统更新。 */
            @JavascriptInterface public boolean systemDark() {
                return isSystemDark();
            }
            /** #25 正向分享：拉起系统分享面板（微信/QQ/复制…），内容是真 B 站链接。 */
            @JavascriptInterface public void shareText(String title, String text, String url) {
                runOnUiThread(() -> {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("text/plain");
                    if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
                    String body = text == null ? "" : text.trim();
                    if (url != null && !url.isEmpty()) body = body.isEmpty() ? url : body + " " + url;
                    send.putExtra(Intent.EXTRA_TEXT, body);
                    Intent chooser = Intent.createChooser(send, "分享到");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try { startActivity(chooser); } catch (Exception e) { toast("没有可用的分享应用"); }
                });
            }
        };
    }

    private void scanPeerAsync(String mid) {
        if (mid == null || mid.isEmpty() || autoScanning) return;
        autoScanning = true;
        String want = BackendDiscovery.accountHash(mid);
        new Thread(() -> {
            java.util.List<BackendDiscovery.Backend> found = BackendDiscovery.scan(want);
            autoScanning = false;
            if (!peerDiscoveryActive && !streamingActive) return;
            if (found.isEmpty()) {
                pushAutoState(streamingActive, false, "", "没找到同一账号的电脑端");
                return;
            }
            BackendDiscovery.Backend best = found.get(0);
            for (BackendDiscovery.Backend b : found) { if (b.busy) { best = b; break; } }
            peerUrl = best.url;
            peerName = best.name == null ? "" : best.name;
            watchMiss = 0;
            pushStreamPeer(best.url, peerName);
            pushAutoState(streamingActive, true, peerName, "已发现 " + peerName);
        }, "backend-auto").start();
    }

    /** 把局域网会话端地址推给前端（仅连会话信令，不重载 WebView，本地播放零打断）。 */
    private void pushStreamPeer(String url, String name) {
        WebView view = web;
        if (view == null) return;
        String js = "window.__bmStreamPeer&&window.__bmStreamPeer({url:"
            + org.json.JSONObject.quote(url == null ? "" : url)
            + ",name:" + org.json.JSONObject.quote(name == null ? "" : name) + "})";
        view.post(() -> view.evaluateJavascript(js, null));
    }

    /** #29：把自动连接状态推给页面（session-sync.js 的 __bmAutoState 接住并渲染进浮层）。 */
    private void pushAutoState(boolean enabled, boolean connected, String name, String msg) {
        WebView view = web;
        if (view == null) return;
        String js = "window.__bmAutoState&&window.__bmAutoState({enabled:" + enabled +
            ",connected:" + connected + ",name:" + org.json.JSONObject.quote(name == null ? "" : name) +
            ",msg:" + org.json.JSONObject.quote(msg == null ? "" : msg) + "})";
        view.post(() -> view.evaluateJavascript(js, null));
    }

    /** #29：串流态下每 12 秒探活对端，连续 3 次探不到则清除会话信令（本机页面与本地播放不受影响）。 */
    private void startServerWatch() {
        watch = new android.os.Handler(android.os.Looper.getMainLooper());
        watchTask = new Runnable() {
            @Override public void run() {
                final String target = (streamingActive || peerDiscoveryActive) ? peerUrl : null;
                if (target != null && !target.isEmpty()) {
                    new Thread(() -> {
                        boolean ok = BackendDiscovery.alive(target);
                        runOnUiThread(() -> {
                            if (!(streamingActive || peerDiscoveryActive) || !target.equals(peerUrl)) { watchMiss = 0; return; }
                            if (ok) { watchMiss = 0; return; }
                            if (++watchMiss < 3) return;
                            watchMiss = 0;
                            peerUrl = null;
                            peerName = null;
                            pushStreamPeer("", "");
                            pushAutoState(streamingActive, false, "", "电脑端已断开");
                        });
                    }, "server-watch").start();
                }
                if (watch != null) watch.postDelayed(this, 12000);
            }
        };
        watch.postDelayed(watchTask, 12000);
    }

    /** #25 反向分享：取出 ACTION_SEND 的文本（B 站分享文本把链接放在正文里）。 */
    private static String shareTextOf(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null) text = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text == null) return null;
        text = text.trim();
        return text.isEmpty() ? null : text;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String text = shareTextOf(intent);
        if (text == null) return;
        pendingShare = text;  // 已在后台时被分享进来：直接喂给已就绪的页面
        flushShare();
    }

    /** 把待处理的分享文本交给前端（share.js 的 __receiveShare → POST /api/imports/batch）。 */
    private void flushShare() {
        String text = pendingShare;
        if (text == null || web == null) return;
        pendingShare = null;
        web.evaluateJavascript(
            "window.__receiveShare&&window.__receiveShare(" + org.json.JSONObject.quote(text) + ")", null);
    }

    private void toast(String msg) {
        android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_SHORT).show();
    }

    /** 真实系统深浅：WebView 的 matchMedia 在部分 ROM/WebView 版本上不随系统更新，主题跟随以壳层为准。 */
    private boolean isSystemDark() {
        int mask = getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
        return mask == android.content.res.Configuration.UI_MODE_NIGHT_YES;
    }
    private void pushSystemTheme() {
        final WebView view = web;
        if (view == null) return;
        final boolean dark = isSystemDark();
        view.post(() -> view.evaluateJavascript(
            "window.__bmSystemDark&&window.__bmSystemDark(" + dark + ")", null));
    }
    private boolean isBatteryOptimized() {
        if (Build.VERSION.SDK_INT < 23) return false;
        android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
        return !pm.isIgnoringBatteryOptimizations(getPackageName());
    }
    private void promptIgnoreBattery() {
        try {
            startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:" + getPackageName())));
        } catch (Exception e) { toast("系统不支持该设置"); }
    }

    private void copyAssets(String source, File target) throws Exception {
        String[] children = getAssets().list(source);
        if (children != null && children.length > 0) {
            target.mkdirs();
            for (String child : children) copyAssets(source + "/" + child, new File(target, child));
        } else {
            target.getParentFile().mkdirs();
            try (InputStream in = getAssets().open(source); FileOutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[8192]; int n;
                while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            }
        }
    }

    /** 播放期间息屏/切后台时保活 WebView 渲染与音频管线，不随窗口不可见而挂起。 */
    private static final class BackgroundAudioWebView extends WebView {
        BackgroundAudioWebView(android.content.Context ctx) {
            super(ctx);
        }
        @Override protected void onWindowVisibilityChanged(int visibility) {
            if ((visibility == View.GONE || visibility == View.INVISIBLE) && MediaPlaybackService.isPlayingNow()) {
                super.onWindowVisibilityChanged(View.VISIBLE);
                return;
            }
            super.onWindowVisibilityChanged(visibility);
        }
    }

    private void initWebView() {
        web = new BackgroundAudioWebView(this);
        web.setBackgroundColor(isSystemDark() ? 0xFF111215 : 0xFFFFFFFF);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        // 短信登录的极验滑块（static.geetest.com）在 WebView 里不渲染，两个主因：
        //   1) 默认 UA 带 "; wv" 被风控识别为 WebView；
        //   2) 跨站脚本的第三方 Cookie 默认被拦（极验会话拿不到）。
        // 伪装成普通手机 Chrome 并放开第三方 Cookie —— 页面布局走 CSS 视口，不受 UA 影响。
        ws.setUserAgentString(
            "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36");
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript("Boolean(document.getElementById('app'))", value -> {
                    if ("true".equals(value)) {
                        android.util.Log.i("BiliMusic", "BILIMUSIC_WEB_READY");
                        // 页面导航会清掉内联样式：就绪后按当前 insets 重推 CSS 变量
                        pushInsets(insTop, insBottom, insLeft, insRight);
                        flushShare();  // #25：冷启动带进来的分享文本，页面就绪后再交前端
                        // v2.2 验收反馈③：电池白名单首开主动问一次（设置入口仅作被拒后的兜底）
                        if (isBatteryOptimized() && !prefs().getBoolean("batteryAsked", false)) {
                            prefs().edit().putBoolean("batteryAsked", true).apply();
                            runOnUiThread(() -> promptIgnoreBattery());
                        }
                        pushSystemTheme();
                        if (!splashDismissed) web.postDelayed(MainActivity.this::dismissSplash, 120);
                    }
                });
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String current = pageOrigin;
                if (current != null && uri.toString().startsWith(current + "/")) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) {}
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setPositiveButton(android.R.string.ok,
                    (dialog, which) -> result.confirm()).setOnCancelListener(dialog -> result.cancel()).show();
                return true;
            }
            // WebView 默认不实现 prompt/confirm（JS 侧拿到 null/false）：建歌单、改名、删除确认
            // 等页面内弹窗兜底缺失时的最后防线（#7）
            @Override public boolean onJsPrompt(WebView view, String url, String message,
                    String defaultValue, JsPromptResult result) {
                EditText input = new EditText(MainActivity.this);
                input.setText(defaultValue);
                input.setSelection(input.getText().length());
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle(message)
                    .setView(input)
                    .setPositiveButton(android.R.string.ok,
                        (dialog, which) -> result.confirm(input.getText().toString()))
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
                return true;
            }
            @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(android.R.string.ok, (dialog, which) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
                return true;
            }
        });
        web.addJavascriptInterface(nativeBridge(), "BiliMusicNative");
        // #45 后续：锁屏/切后台时 Chromium 会把 renderer 降优先级甚至回收，媒体/网络管道跟着断。
        // 固定 IMPORTANT（同步更新）让 renderer 常驻——后台放歌的应用值得这个内存代价（API 25+）。
        if (Build.VERSION.SDK_INT >= 25) {
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        // debug 构建开放 WebView 远程调试（验收手册的 chrome://inspect 依赖此项）
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
    }

    private void enterPlayer() {
        // Android 13+ 通知需要运行时权限：首次进入请求一次
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7101);
        }
        // #26：上次连过且仍在线的电脑后端直接回连，否则手机内嵌
        web.loadUrl(pageOrigin != null ? pageOrigin : origin);
    }
    @Override public void onBackPressed() {
        // WebView 的 canGoBack()/goBack() 不认 pushState 的同文档历史（skippable entry），
        // 改为问页面是否有浮层开着（back-stack.js 的 __backStackDepth）：>0 走 history.back() 关层
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("(window.__backStackDepth?window.__backStackDepth():0)", value -> {
            if ("0".equals(value)) doDefaultBack();
            else web.evaluateJavascript("history.back()", null);
        });
    }
    private void doDefaultBack() {
        runOnUiThread(() -> {
            if (web != null && web.canGoBack()) web.goBack();
            else if (MediaPlaybackService.isPlayingNow()) moveTaskToBack(true);
            else super.onBackPressed();
        });
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.resumeTimers();
        }
        pushSystemTheme();  // 后台期间错过的系统主题切换在这里补推
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        pushSystemTheme();  // uiMode 已加入 configChanges：系统深浅切换不重建 Activity，原地推给页面
    }
    @Override protected void onDestroy() {
        if (watch != null) {
            watch.removeCallbacksAndMessages(null);
            watch = null;
        }
        watchTask = null;
        stopSplashAnimation();
        splashView = null;
        splashBrand = null;
        if (web != null) web.destroy();
        activeWeb = null;
        super.onDestroy();
    }

    private int dp(float v) {
        return Math.round(android.util.TypedValue.applyDimension(
            android.util.TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private android.widget.FrameLayout buildSplashOverlay() {
        boolean dark = isSystemDark();
        android.widget.FrameLayout overlay = new android.widget.FrameLayout(this);
        overlay.setBackgroundColor(dark ? 0xFF111215 : 0xFFFFFFFF);
        overlay.setClickable(true);
        overlay.setFocusable(true);

        String assetPath = dark ? "static/splash-dark.gif" : "static/splash-light.gif";
        android.widget.FrameLayout.LayoutParams gifLp = new android.widget.FrameLayout.LayoutParams(
            dp(220), dp(220), android.view.Gravity.CENTER);
        gifLp.bottomMargin = dp(48);

        if (Build.VERSION.SDK_INT >= 28) {
            android.widget.ImageView iv = new android.widget.ImageView(this);
            iv.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
            try {
                android.graphics.ImageDecoder.Source src =
                    android.graphics.ImageDecoder.createSource(getAssets(), assetPath);
                android.graphics.drawable.Drawable d = android.graphics.ImageDecoder.decodeDrawable(src);
                iv.setImageDrawable(d);
                splashDrawable = d;
                if (d instanceof android.graphics.drawable.AnimatedImageDrawable) {
                    ((android.graphics.drawable.AnimatedImageDrawable) d).start();
                }
            } catch (Exception ignored) {}
            overlay.addView(iv, gifLp);
        } else {
            GifMovieView mv = new GifMovieView(this, assetPath);
            overlay.addView(mv, gifLp);
        }

        splashBrand = new android.widget.TextView(this);
        splashBrand.setText("BiliMusic");
        splashBrand.setTextColor(dark ? 0xFFFB7299 : 0xFFE84A7F);
        splashBrand.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 21f);
        splashBrand.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.BOLD));
        splashBrand.setLetterSpacing(0.06f);
        android.widget.FrameLayout.LayoutParams brandLp = new android.widget.FrameLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
            android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
            android.view.Gravity.BOTTOM | android.view.Gravity.CENTER_HORIZONTAL);
        brandLp.bottomMargin = dp(52);
        overlay.addView(splashBrand, brandLp);
        return overlay;
    }

    private void stopSplashAnimation() {
        if (Build.VERSION.SDK_INT >= 28 && splashDrawable instanceof android.graphics.drawable.AnimatedImageDrawable) {
            try { ((android.graphics.drawable.AnimatedImageDrawable) splashDrawable).stop(); } catch (Exception ignored) {}
        }
        splashDrawable = null;
    }

    private void dismissSplash() {
        if (splashDismissed || splashView == null) return;
        splashDismissed = true;
        final android.widget.FrameLayout view = splashView;
        view.animate()
            .alpha(0f)
            .scaleX(1.03f)
            .scaleY(1.03f)
            .setDuration(320)
            .setInterpolator(new android.view.animation.AccelerateDecelerateInterpolator())
            .withEndAction(() -> {
                stopSplashAnimation();
                if (rootView != null && view.getParent() == rootView) {
                    rootView.removeView(view);
                }
                if (splashView == view) splashView = null;
                splashBrand = null;
            })
            .start();
    }

    /** API 26-27 兼容 GIF 视图（Movie 解码，硬件层关闭以保帧绘制）。 */
    @SuppressWarnings("deprecation")
    private static final class GifMovieView extends View {
        private android.graphics.Movie movie;
        private long startMs;

        GifMovieView(android.content.Context ctx, String assetPath) {
            super(ctx);
            setLayerType(LAYER_TYPE_SOFTWARE, null);
            try (InputStream in = ctx.getAssets().open(assetPath)) {
                movie = android.graphics.Movie.decodeStream(in);
            } catch (Exception ignored) {}
        }

        @Override protected void onDraw(android.graphics.Canvas canvas) {
            if (movie == null || movie.width() <= 0 || movie.height() <= 0) return;
            long now = android.os.SystemClock.uptimeMillis();
            if (startMs == 0) startMs = now;
            int dur = movie.duration();
            if (dur <= 0) dur = 2000;
            movie.setTime((int) ((now - startMs) % dur));
            float sx = (float) getWidth() / movie.width();
            float sy = (float) getHeight() / movie.height();
            float s = Math.min(sx, sy);
            canvas.save();
            canvas.translate((getWidth() - movie.width() * s) / 2f, (getHeight() - movie.height() * s) / 2f);
            canvas.scale(s, s);
            movie.draw(canvas, 0f, 0f);
            canvas.restore();
            postInvalidateOnAnimation();
        }
    }
}
