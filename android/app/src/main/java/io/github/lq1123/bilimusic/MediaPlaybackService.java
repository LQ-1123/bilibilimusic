package io.github.lq1123.bilimusic;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.IBinder;
import android.os.SystemClock;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.core.app.NotificationCompat;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Owns the Android foreground media notification while WebView audio is playing (#3 第一段). */
public final class MediaPlaybackService extends Service {
    static final String CHANNEL = "playback";
    static final int NOTIFICATION_ID = 7101;
    static final String ACTION_TOGGLE = "io.github.lq1123.bilimusic.TOGGLE";
    static final String ACTION_PREV = "io.github.lq1123.bilimusic.PREV";
    static final String ACTION_NEXT = "io.github.lq1123.bilimusic.NEXT";
    static final String ACTION_SEEK = "io.github.lq1123.bilimusic.SEEK";
    static final String ACTION_SYNC = "io.github.lq1123.bilimusic.SYNC";

    private static volatile MediaPlaybackService activeInstance;
    private static volatile String lastTitle = "BiliMusic";
    private static volatile String lastArtist = "";
    private static volatile String lastCoverUrl = "";
    private static volatile Bitmap lastCover;
    private static volatile long lastPosition = 0;
    private static volatile long lastDuration = 0;
    private static volatile long lastUpdateElapsedMs = 0;
    private static volatile boolean paused = true;
    private static volatile long trackTransitionUntilMs = 0;
    private static volatile long playStartedElapsedMs = 0;
    private static volatile boolean serviceStarting = false;
    private static volatile boolean running = false;

    public static boolean isPlayingNow() {
        return running && (!paused || SystemClock.elapsedRealtime() < trackTransitionUntilMs);
    }

    public static void startOrUpdate(Context ctx, String title, String artist, String coverUrl, boolean isPaused) {
        long now = SystemClock.elapsedRealtime();
        if (title != null) lastTitle = title;
        if (artist != null) lastArtist = artist;
        String safeCover = coverUrl == null ? "" : coverUrl;
        paused = isPaused;
        if (!isPaused) {
            trackTransitionUntilMs = now + 4000L;
            playStartedElapsedMs = now;
        }
        lastUpdateElapsedMs = now;

        MediaPlaybackService svc = activeInstance;
        if (svc != null && running) {
            boolean coverChanged = !safeCover.equals(lastCoverUrl) || (!safeCover.isEmpty() && lastCover == null);
            if (coverChanged) {
                lastCoverUrl = safeCover;
                lastCover = null;
            }
            final String fetchCover = coverChanged ? safeCover : null;
            svc.mainHandler.post(() -> {
                if (activeInstance != svc || !running) return;
                if (fetchCover != null && !fetchCover.isEmpty()) svc.loadCover(fetchCover);
                svc.applyPlayStateChange();
                svc.updateSessionState();
                svc.ensureSessionActive();
                svc.refreshNotification();
                LockScreenActivity.notifyStateChanged();
            });
            return;
        }
        if (!safeCover.equals(lastCoverUrl)) {
            lastCoverUrl = safeCover;
            lastCover = null;
        }
        synchronized (MediaPlaybackService.class) {
            if (serviceStarting) return;
            serviceStarting = true;
        }
        Intent intent = new Intent(ctx, MediaPlaybackService.class)
            .putExtra("fromStatic", true)
            .putExtra("title", lastTitle).putExtra("artist", lastArtist)
            .putExtra("cover", safeCover).putExtra("paused", isPaused);
        try {
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(intent);
            else ctx.startService(intent);
        } catch (Exception e) {
            serviceStarting = false;
            android.util.Log.w("BiliMusic", "startOrUpdate service failed", e);
        }
    }

    public static void updateProgress(long positionSec, long durationSec) {
        lastPosition = Math.max(0L, positionSec);
        lastDuration = Math.max(0L, durationSec);
        lastUpdateElapsedMs = SystemClock.elapsedRealtime();
        MediaPlaybackService svc = activeInstance;
        if (svc != null && running) {
            svc.mainHandler.post(() -> {
                if (activeInstance != svc || !running) return;
                svc.updateSessionState();
                svc.refreshNotification();
            });
        }
    }

    public static void updatePaused(Context ctx, boolean isPaused) {
        long now = SystemClock.elapsedRealtime();
        paused = isPaused;
        trackTransitionUntilMs = now + 4000L;
        if (!isPaused) playStartedElapsedMs = now;
        lastUpdateElapsedMs = now;
        MediaPlaybackService svc = activeInstance;
        if (svc != null && running) {
            svc.mainHandler.post(() -> {
                if (activeInstance != svc || !running) return;
                svc.applyPlayStateChange();
                svc.updateSessionState();
                svc.refreshNotification();
                LockScreenActivity.notifyStateChanged();
            });
            return;
        }
        if (!isPaused) {
            startOrUpdate(ctx, lastTitle, lastArtist, lastCoverUrl, false);
        }
    }

    public static void stopPlayback(Context ctx) {
        paused = true;
        trackTransitionUntilMs = 0L;
        try {
            ctx.stopService(new Intent(ctx, MediaPlaybackService.class));
        } catch (Exception ignored) {}
    }

    public static final class PlaybackSnapshot {
        public final String title;
        public final String artist;
        public final String coverUrl;
        public final Bitmap cover;
        public final long positionSec;
        public final long durationSec;
        public final boolean paused;
        public final long updatedElapsedMs;

        PlaybackSnapshot(String title, String artist, String coverUrl, Bitmap cover,
                         long positionSec, long durationSec, boolean paused, long updatedElapsedMs) {
            this.title = title;
            this.artist = artist;
            this.coverUrl = coverUrl;
            this.cover = cover;
            this.positionSec = positionSec;
            this.durationSec = durationSec;
            this.paused = paused;
            this.updatedElapsedMs = updatedElapsedMs;
        }

        public long livePositionSec() {
            long base = Math.max(0L, positionSec);
            if (paused || updatedElapsedMs <= 0L) return durationSec > 0 ? Math.min(durationSec, base) : base;
            long deltaSec = Math.max(0L, (SystemClock.elapsedRealtime() - updatedElapsedMs) / 1000L);
            long live = base + deltaSec;
            return durationSec > 0 ? Math.min(durationSec, live) : live;
        }
    }

    public static PlaybackSnapshot getSnapshot() {
        return new PlaybackSnapshot(
            lastTitle, lastArtist, lastCoverUrl, lastCover,
            lastPosition, lastDuration, paused, lastUpdateElapsedMs
        );
    }

    public static void dispatchToggle(android.content.Context ctx) {
        MainActivity.evalInPage("BiliPlayer.toggle()");
    }

    public static void dispatchPrev(android.content.Context ctx) {
        MainActivity.evalInPage("BiliPlayer.skip(-1)");
    }

    public static void dispatchNext(android.content.Context ctx) {
        MainActivity.evalInPage("BiliPlayer.skip(1)");
    }

    public static void dispatchSeek(android.content.Context ctx, long posMs) {
        long clampedMs = Math.max(0L, posMs);
        lastPosition = clampedMs / 1000L;
        lastUpdateElapsedMs = SystemClock.elapsedRealtime();
        MainActivity.evalInPage("window.BiliPlayer&&BiliPlayer.seekTo&&BiliPlayer.seekTo(" + (clampedMs / 1000.0) + ")");
        LockScreenActivity.notifyStateChanged();
    }

    private MediaSessionCompat session;
    /** #45：播放期间持有的 CPU / Wi-Fi 锁（息屏与切后台时系统会把两者降频，流式音频随即断供）。 */
    private android.os.PowerManager.WakeLock wakeLock;
    private android.net.wifi.WifiManager.WifiLock wifiLock;
    private final Runnable delayedReleaseLocks = () -> {
        if (paused) releaseLocks();
    };

    @Override public void onCreate() {
        super.onCreate();
        activeInstance = this;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "播放", NotificationManager.IMPORTANCE_LOW));
        }
        // 媒体会话：锁屏/蓝牙/耳机线控按钮统一回控 WebView 播放器
        session = new MediaSessionCompat(this, "BiliMusic");
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() {
                MainActivity.evalInPage("window.BiliPlayer&&(BiliPlayer.play?BiliPlayer.play():BiliPlayer.toggle())");
            }
            @Override public void onPause() {
                long sinceStart = SystemClock.elapsedRealtime() - playStartedElapsedMs;
                if (!paused && sinceStart >= 0L && sinceStart < 1200L) {
                    android.util.Log.i("BiliMusic", "Ignore spurious MediaSession onPause (" + sinceStart + "ms after play)");
                    updateSessionState();
                    return;
                }
                android.util.Log.i("BiliMusic", "MediaSession onPause -> pause page");
                MainActivity.evalInPage("window.BiliPlayer&&(BiliPlayer.pause?BiliPlayer.pause('media_session'):BiliPlayer.toggle())");
            }
            @Override public void onSkipToNext() { MainActivity.evalInPage("BiliPlayer.skip(1)"); }
            @Override public void onSkipToPrevious() { MainActivity.evalInPage("BiliPlayer.skip(-1)"); }
            @Override public void onSeekTo(long pos) { dispatchSeek(MediaPlaybackService.this, pos); }
        });
        // 媒体按钮/传输控件要显式打开，否则媒体卡上的按钮与点按无响应（#29）
        session.setFlags(MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
            | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);
        // 点通知栏/锁屏媒体卡回到 App（此前点不动）
        Intent activityIntent = new Intent(this, MainActivity.class);
        activityIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        session.setSessionActivity(PendingIntent.getActivity(this, 0, activityIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        running = true;
        serviceStarting = false;
        activeInstance = this;
        String action = intent == null ? ACTION_SYNC : intent.getAction();
        if (ACTION_TOGGLE.equals(action)) { MainActivity.evalInPage("BiliPlayer.toggle()"); return START_STICKY; }
        if (ACTION_PREV.equals(action)) { MainActivity.evalInPage("BiliPlayer.skip(-1)"); return START_STICKY; }
        if (ACTION_NEXT.equals(action)) { MainActivity.evalInPage("BiliPlayer.skip(1)"); return START_STICKY; }
        if (ACTION_SEEK.equals(action) && intent != null) {
            dispatchSeek(this, intent.getLongExtra("positionMs", 0L));
            return START_STICKY;
        }
        if (intent != null && !intent.getBooleanExtra("fromStatic", false)) {
            String title = intent.getStringExtra("title");
            String artist = intent.getStringExtra("artist");
            String cover = intent.getStringExtra("cover");
            if (title != null) lastTitle = title;
            if (artist != null) lastArtist = artist;
            if (cover != null && !cover.equals(lastCoverUrl)) {
                lastCoverUrl = cover;
                lastCover = null;
            }
            lastPosition = intent.getLongExtra("position", lastPosition);
            lastDuration = intent.getLongExtra("duration", lastDuration);
            paused = intent.getBooleanExtra("paused", paused);
            lastUpdateElapsedMs = SystemClock.elapsedRealtime();
        }
        if (!lastCoverUrl.isEmpty() && lastCover == null) {
            loadCover(lastCoverUrl);
        }
        registerNoisyReceiver();
        registerScreenReceiver();
        applyPlayStateChange();
        updateSessionState();
        ensureSessionActive();
        LockScreenActivity.notifyStateChanged();
        Notification notification = buildNotification();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            android.util.Log.w("BiliMusic", "startForeground failed", e);
        }
        return START_STICKY;
    }

    private void ensureSessionActive() {
        if (session != null && !session.isActive()) {
            session.setActive(true);
        }
    }

    private void applyPlayStateChange() {
        mainHandler.removeCallbacks(delayedReleaseLocks);
        if (paused) {
            mainHandler.postDelayed(delayedReleaseLocks, 4000L);
        } else {
            acquireLocks();
        }
    }

    private void refreshNotification() {
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification());
        } catch (Exception ignored) {}
    }

    // 耳机拔出（#4）：AUDIO_BECOMING_NOISY 时暂停页面播放（Chromium 不处理此广播）
    private android.content.BroadcastReceiver noisyReceiver;
    private android.content.BroadcastReceiver screenReceiver;

    private void registerScreenReceiver() {
        if (screenReceiver != null) return;
        screenReceiver = new android.content.BroadcastReceiver() {
            @Override public void onReceive(android.content.Context context, android.content.Intent intent) {
                if (intent == null) return;
                String act = intent.getAction();
                if (Intent.ACTION_SCREEN_OFF.equals(act)) {
                    boolean enabled = getSharedPreferences("bm", MODE_PRIVATE).getBoolean("lockScreenCover", false);
                    if (running && !paused && enabled) {
                        try {
                            Intent lockIntent = new Intent(MediaPlaybackService.this, LockScreenActivity.class);
                            lockIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                                | Intent.FLAG_ACTIVITY_NO_ANIMATION
                                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                                | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
                            startActivity(lockIntent);
                        } catch (Exception ignored) {}
                    }
                } else if (Intent.ACTION_USER_PRESENT.equals(act)) {
                    LockScreenActivity.closeIfOpen();
                }
            }
        };
        android.content.IntentFilter filter = new android.content.IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(screenReceiver, filter);
        }
    }

    private void unregisterScreenReceiver() {
        if (screenReceiver != null) {
            try { unregisterReceiver(screenReceiver); } catch (Exception ignored) {}
            screenReceiver = null;
        }
    }

    private void registerNoisyReceiver() {
        if (noisyReceiver != null) return;
        noisyReceiver = new android.content.BroadcastReceiver() {
            @Override public void onReceive(android.content.Context context, android.content.Intent intent) {
                android.util.Log.i("BiliMusic", "BECOMING_NOISY received -> pause page");
                // 直接暂停媒体元素（pause 事件会同步 UI 与壳层通知图标；toggle 在暂停态会误恢复）
                MainActivity.evalInPage("window.BiliPlayer&&BiliPlayer.pause?BiliPlayer.pause('noisy'):document.getElementById('audio').pause()");
                paused = true;
                lastUpdateElapsedMs = SystemClock.elapsedRealtime();
                refreshNotification();
                updateSessionState();
                LockScreenActivity.notifyStateChanged();
            }
        };
        android.content.IntentFilter noisyFilter = new android.content.IntentFilter(android.media.AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(noisyReceiver, noisyFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(noisyReceiver, noisyFilter);
        }
    }

    private void unregisterNoisyReceiver() {
        if (noisyReceiver != null) {
            try { unregisterReceiver(noisyReceiver); } catch (Exception ignored) {}
            noisyReceiver = null;
        }
    }

    private void updateSessionState() {
        session.setMetadata(new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, lastTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, lastArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, "BiliMusic")
            // ART 是系统媒体卡/锁屏最常读的封面键；ALBUM_ART 保留兼容（#29）
            .putBitmap(MediaMetadataCompat.METADATA_KEY_ART, lastCover)
            .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, lastCover)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, lastDuration * 1000L)
            .build());
        long positionMs = lastPosition * 1000L;
        float speed = paused ? 0f : 1f;
        session.setPlaybackState(new PlaybackStateCompat.Builder()
            .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE
                | PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS | PlaybackStateCompat.ACTION_SEEK_TO)
            .setState(paused ? PlaybackStateCompat.STATE_PAUSED : PlaybackStateCompat.STATE_PLAYING,
                positionMs, speed)
            .build());
    }

    private Notification buildNotification() {
        NotificationCompat.Style style = new androidx.media.app.NotificationCompat.MediaStyle()
            .setMediaSession(session.getSessionToken())
            .setShowActionsInCompactView(0, 1, 2);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.icon).setContentTitle(lastTitle).setContentText(lastArtist)
            .setOngoing(true).setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(new NotificationCompat.Action(android.R.drawable.ic_media_previous, "上一首", servicePendingIntent(ACTION_PREV)))
            .addAction(new NotificationCompat.Action(paused ? android.R.drawable.ic_media_play : android.R.drawable.ic_media_pause,
                "播放/暂停", servicePendingIntent(ACTION_TOGGLE)))
            .addAction(new NotificationCompat.Action(android.R.drawable.ic_media_next, "下一首", servicePendingIntent(ACTION_NEXT)))
            .setStyle(style);
        if (lastCover != null) builder.setLargeIcon(lastCover);
        if (lastDuration > 0) builder.setProgress((int) lastDuration, (int) lastPosition, false);
        return builder.build();
    }

    private void loadCover(String url) {
        new Thread(() -> {
            try {
                // 裸 URL.getContent() 无 UA/Referer，B 站图床可能 403 —— 显式补头（#29）
                HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13)");
                conn.setRequestProperty("Referer", "https://www.bilibili.com/");
                InputStream in = conn.getInputStream();
                Bitmap bitmap = BitmapFactory.decodeStream(in);
                try { in.close(); } catch (Exception closeErr) {}
                conn.disconnect();
                // 竞态保护：解码期间可能已切歌，url 不再是当前封面就丢弃
                if (bitmap != null && url.equals(lastCoverUrl)) {
                    lastCover = bitmap;
                    mainHandler.post(() -> {
                        if (running) {
                            updateSessionState();
                            LockScreenActivity.notifyStateChanged();
                            refreshNotification();
                        }
                    });
                }
            } catch (Exception ignored) {
            }
        }, "cover-loader").start();
    }

    private final android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());

    private PendingIntent servicePendingIntent(String action) {
        return PendingIntent.getService(this, action.hashCode(),
            new Intent(this, MediaPlaybackService.class).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 拿住 CPU 与 Wi-Fi：不被息屏/切前台带来的省电策略掐断流。 */
    private void acquireLocks() {
        try {
            if (wakeLock == null) {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
                wakeLock = pm.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "BiliMusic:playback");
                wakeLock.setReferenceCounted(false);
            }
            if (!wakeLock.isHeld()) wakeLock.acquire();
        } catch (Exception ignored) {}
        try {
            if (wifiLock == null) {
                android.net.wifi.WifiManager wm =
                    (android.net.wifi.WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                wifiLock = wm.createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "BiliMusic:playback");
                wifiLock.setReferenceCounted(false);
            }
            if (!wifiLock.isHeld()) wifiLock.acquire();
        } catch (Exception ignored) {}
    }

    private void releaseLocks() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
    }

    @Override public void onDestroy() {
        running = false;
        serviceStarting = false;
        if (activeInstance == this) activeInstance = null;
        mainHandler.removeCallbacksAndMessages(null);
        unregisterNoisyReceiver();
        unregisterScreenReceiver();
        LockScreenActivity.closeIfOpen();
        releaseLocks();   // #45
        if (session != null) { session.release(); session = null; }
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
