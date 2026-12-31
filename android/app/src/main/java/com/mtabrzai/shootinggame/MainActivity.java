package com.mtabrzai.shootinggame;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * One activity for both apps:
 *  - TV: runs the game server in this process, shows the game page, feeds it the TV remote's keys.
 *  - phone: finds the TV, shows the controller page, feeds it the phone's tilt.
 */
public class MainActivity extends Activity implements SensorEventListener {
    private static final int NIGHT = 0xFF0B0620;
    private static final int ANSWER_TIMEOUT_MS = 5000;
    private static final long KEEP_ROOM_MS = 30 * 60 * 1000; // reopened within this time: same room code

    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean isTv;
    private SharedPreferences prefs;
    private FrameLayout root;
    private WebView web;
    private ConnectOverlay overlay;

    private String url;             // page we want to show
    private boolean pageReady;      // it is loaded and usable
    private boolean pageFailed;
    private int attempts;
    private int pageCrashes;
    private long firstCrashAt;
    private boolean inFront;

    private MiniServer server;                    // TV
    private WifiManager.MulticastLock multicast;  // TV: hear discovery probes
    private WifiManager.WifiLock wifiLock;        // no Wi-Fi naps while playing: they add 100 ms and more

    private Discovery discovery;                  // phone
    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback wifiWatch;
    private SensorManager sensors;
    private Sensor tilt;
    private float[] gravity;                      // smoothed, when only a raw accelerometer exists
    private int rotation;
    private long rotationCheckedAt, tiltSentAt;

    // ================================================================ life cycle

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        isTv = "tv".equals(BuildConfig.FLAVOR);
        prefs = getSharedPreferences("balloonblitz", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        root = new FrameLayout(this);
        root.setBackgroundColor(NIGHT);
        setContentView(root);
        createWebView();
        overlay = new ConnectOverlay(this, isTv, new ConnectOverlay.Actions() {
            @Override public void onConnect(String address) { connectTo(address); }
            @Override public void onPick(Discovery.Tv tv) { openTv(tv.host, tv.port); }
            @Override public void onClose() { closeOverlay(); }
        });
        root.addView(overlay, match());

        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifi != null) {
            wifiLock = wifi.createWifiLock(Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF, "balloonblitz");
            wifiLock.setReferenceCounted(false);
            if (isTv) {
                multicast = wifi.createMulticastLock("balloonblitz-tv");
                multicast.setReferenceCounted(false);
            }
        }
        if (isTv) startTv(); else startRemote();
    }

    @Override
    protected void onResume() {
        super.onResume();
        inFront = true;
        web.onResume();
        if (wifiLock != null) wifiLock.acquire();
        if (multicast != null) multicast.acquire();
        if (tilt != null) sensors.registerListener(this, tilt, SensorManager.SENSOR_DELAY_GAME);
        if (discovery != null && overlay.isOpen()) discovery.start();
    }

    @Override
    protected void onPause() {
        inFront = false;
        pauseGame();
        if (server != null) rememberRoom();
        if (sensors != null) sensors.unregisterListener(this);
        if (discovery != null) discovery.stop();
        if (multicast != null) multicast.release();
        if (wifiLock != null) wifiLock.release();
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        if (wifiWatch != null) { connectivity.unregisterNetworkCallback(wifiWatch); connectivity.bindProcessToNetwork(null); }
        if (discovery != null) discovery.stop();
        if (server != null) server.stop();
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    private static FrameLayout.LayoutParams match() {
        return new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
    }

    // ================================================================ web page

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void createWebView() {
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true); // chrome://inspect, debug builds only
        web = new WebView(this);
        web.setBackgroundColor(NIGHT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setOnLongClickListener(v -> true); // holding SHOOT is not a long press on some text
        web.setHapticFeedbackEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // the TV has no touch screen to unlock the sound with
        s.setTextZoom(100);                           // the system font size must not break the layout
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebViewClient(new Page());
        web.addJavascriptInterface(new Bridge(), "Android");
        root.addView(web, 0, match());
    }

    private void load(String target) {
        url = target;
        pageReady = false;
        pageFailed = false;
        overlay.busy(isTv ? "Starting the game\u2026" : "Connecting\u2026");
        web.loadUrl(target);
        // No timeout here: the other side is known to be there, and the very first start of the
        // system's web view can take many seconds on a small TV stick.
        ui.removeCallbacks(slowStart);
        ui.postDelayed(slowStart, 7000);
    }
    private final Runnable slowStart = () -> {
        if (!pageReady && !pageFailed) overlay.busy("Almost there\u2026 the first start takes a little longer.");
    };

    /** Phone: asks an address whether a game answers there, and only then opens the page. */
    private void tryAddress(String hostPort) {
        final int attempt = ++attempts;
        overlay.busy("Connecting\u2026");
        new Thread(() -> {
            String problem = null;
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL("http://" + hostPort + "/healthz").openConnection();
                c.setConnectTimeout(ANSWER_TIMEOUT_MS);
                c.setReadTimeout(ANSWER_TIMEOUT_MS);
                if (c.getResponseCode() != 200) problem = hostPort + " is not a Balloon Blitz TV.";
            } catch (IOException | RuntimeException e) {
                problem = "No answer from " + hostPort + ". Is the TV app open, and on the same Wi-Fi?";
            } finally { if (c != null) c.disconnect(); }
            final String result = problem;
            ui.post(() -> {
                if (attempt != attempts || isDestroyed()) return; // another TV was picked in the meantime
                if (result == null) load("http://" + hostPort + "/remote");
                else fail(result);
            });
        }, "connect").start();
    }

    private void fail(String message) {
        pageFailed = true;
        pageReady = false;
        openOverlay();
        overlay.error(message);
    }

    private final class Page extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) { return false; }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) fail(isTv ? "The game did not open. Press CONNECT to try again."
                    : "Can't reach " + req.getUrl().getAuthority() + ". Check that the TV app is open.");
        }
        @Override
        public void onReceivedHttpError(WebView v, WebResourceRequest req, WebResourceResponse res) {
            if (req.isForMainFrame()) fail(isTv ? "The game did not open. Press CONNECT to try again." : "That address is not a Balloon Blitz TV.");
        }
        @Override
        public void onPageFinished(WebView v, String finished) {
            // also called after an error, so the error screen must stay up in that case
            if (pageFailed || url == null || !finished.startsWith("http")) return;
            pageReady = true;
            closeOverlay();
            web.requestFocus();
            if (isTv) injectGear();
        }
        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            // Sticks with little memory may kill the page; the game itself lives in our server, so just reopen it.
            pauseGame();
            root.removeView(web);
            web.destroy();
            createWebView();
            long now = System.currentTimeMillis();
            if (now - firstCrashAt > 60000) { firstCrashAt = now; pageCrashes = 0; }
            if (++pageCrashes > 3) fail("The page keeps closing. Restart the device, then press CONNECT.");
            else if (url != null) load(url);
            return true;
        }
    }

    /** F15: a gear on the page that opens the connect screen (the phone page has its own settings). */
    private void injectGear() {
        web.evaluateJavascript("(function(){if(document.getElementById('bb-gear'))return;var b=document.createElement('div');b.id='bb-gear';"
                + "b.textContent='\\u2699';b.setAttribute('style','position:fixed;left:1%;bottom:1%;width:3%;text-align:center;font-size:18px;opacity:0.35;z-index:99');"
                + "b.onclick=function(){Android.menu()};document.body.appendChild(b)})()", null);
    }

    // ================================================================ connect screen

    private void openOverlay() {
        pauseGame();
        if (server != null) showJoinInfo();
        overlay.open(pageReady);
        if (pageReady) overlay.idle(isTv ? "The game is running." : "");
        if (discovery != null) { overlay.showTvs(java.util.Collections.emptyList()); if (inFront) discovery.start(); }
    }
    private void showJoinInfo() {
        overlay.setInfo("Phones join at " + server.getAddress() + "   \u00b7   Room code " + server.getRoom());
        overlay.setAddress(server.getAddress());
    }
    private void closeOverlay() {
        if (!pageReady) return; // nothing underneath to show yet (never a blank screen)
        overlay.close();
        if (discovery != null) discovery.stop();
        web.requestFocus();
    }

    private void connectTo(String typed) {
        if (isTv) { if (server == null) startTv(); else load(localUrl()); return; } // the TV always plays its own game
        String a = typed.trim().toLowerCase(Locale.ROOT).replaceFirst("^https?://", "").replaceFirst("/.*$", "");
        if (!a.matches("[a-z0-9.-]+(:\\d{1,5})?")) { overlay.error("Type an address like 192.168.1.50:" + MiniServer.PORT); return; }
        if (!a.contains(":")) a += ":" + MiniServer.PORT;
        tryAddress(a);
    }

    // ================================================================ TV

    private void startTv() {
        overlay.open(false);
        overlay.busy("Starting the game\u2026");
        try {
            server = MiniServer.open(path -> {
                try { return getAssets().open("web" + path); } catch (FileNotFoundException e) { return null; }
            }, tvName(), recentRoom(), prefs.getInt("best", 0), best -> prefs.edit().putInt("best", best).apply());
            rememberRoom();
            showJoinInfo(); // already true while the page is still loading
            load(localUrl());
        } catch (IOException e) {
            overlay.error("Could not start the game: " + e.getMessage());
        }
    }
    /** Nobody should lose lives while the TV shows something else than the game. */
    private void pauseGame() { if (server != null) server.pauseGame("away"); }

    /** The last room code if it is recent: phones then come back by themselves when the app was closed by accident. */
    private String recentRoom() {
        long age = System.currentTimeMillis() - prefs.getLong("roomAt", 0);
        return age >= 0 && age < KEEP_ROOM_MS ? prefs.getString("room", null) : null;
    }
    private void rememberRoom() {
        prefs.edit().putString("room", server.getRoom()).putLong("roomAt", System.currentTimeMillis()).apply();
    }
    private String localUrl() { return "http://127.0.0.1:" + server.getPort() + "/?room=" + server.getRoom(); }

    /** The name the owner gave the TV ("Living Room"), else the model. */
    private String tvName() {
        String name = Settings.Global.getString(getContentResolver(), "device_name");
        if (name == null || name.trim().isEmpty()) name = Build.MODEL;
        return name.trim().isEmpty() ? "TV" : name.trim();
    }

    private static String keyName(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_LEFT:  return "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
            case KeyEvent.KEYCODE_DPAD_UP:    return "mute";
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
            case KeyEvent.KEYCODE_SPACE:
            case KeyEvent.KEYCODE_BUTTON_A:   return "fire";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_BUTTON_START: return "pause";
            case KeyEvent.KEYCODE_BACK:
            case KeyEvent.KEYCODE_BUTTON_B:   return "back";
            default: return null;
        }
    }

    /** Keys are taken before the WebView sees them, so every press arrives exactly once, with its release (F16). */
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int code = e.getKeyCode();
        boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
        if (code == KeyEvent.KEYCODE_MENU) {
            if (!down) { if (overlay.isOpen()) closeOverlay(); else openOverlay(); }
            return true;
        }
        String key = isTv && !overlay.isOpen() ? keyName(code) : null;
        if (key == null) return super.dispatchKeyEvent(e);
        if (e.getRepeatCount() == 0) js("window.__bbKey&&__bbKey('" + key + "'," + down + ")");
        return true;
    }

    /** BACK on the connect screen, and everywhere on the phone. */
    @Override
    public void onBackPressed() {
        if (overlay.isOpen()) {
            if (pageReady) closeOverlay();
            else if (!isTv) finish();
            return;
        }
        // an open settings panel or a running game deals with BACK itself
        web.evaluateJavascript("String(!!(window.__bbBack&&__bbBack()))", handled -> { if (!"\"true\"".equals(handled)) openOverlay(); });
    }

    // ================================================================ phone

    private void startRemote() {
        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (sensors != null) {
            tilt = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY); // hand shake already filtered out
            if (tilt == null) tilt = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        }
        discovery = new Discovery(this, tvs -> { if (overlay.isOpen()) overlay.showTvs(tvs); });
        discovery.setLastHost(prefs.getString("lastHost", null));
        watchWifi();
        openOverlay();
    }

    /**
     * A TV network without internet is fine for this game, but Android would then send our traffic
     * over mobile data. Tie the app to Wi-Fi for as long as there is one.
     */
    private void watchWifi() {
        connectivity = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (connectivity == null) return;
        wifiWatch = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { connectivity.bindProcessToNetwork(n); discovery.setNetwork(n); }
            @Override public void onLost(Network n) { connectivity.bindProcessToNetwork(null); discovery.setNetwork(null); }
        };
        connectivity.registerNetworkCallback(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), wifiWatch);
    }

    private void openTv(String host, int port) {
        prefs.edit().putString("lastHost", host).apply();
        discovery.setLastHost(host);
        tryAddress(host + ":" + port);
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        float x = e.values[0], y = e.values[1], z = e.values[2];
        if (e.sensor.getType() == Sensor.TYPE_ACCELEROMETER) { // take the shake out ourselves
            if (gravity == null) gravity = new float[]{x, y, z};
            gravity[0] += (x - gravity[0]) * 0.25f;
            gravity[1] += (y - gravity[1]) * 0.25f;
            gravity[2] += (z - gravity[2]) * 0.25f;
            x = gravity[0]; y = gravity[1]; z = gravity[2];
        }
        long now = System.currentTimeMillis();
        if (!pageReady || overlay.isOpen() || now - tiltSentAt < 15) return;
        if (now - rotationCheckedAt > 200) { rotationCheckedAt = now; rotation = getWindowManager().getDefaultDisplay().getRotation(); }
        double lean = TiltMath.lean(rotation, x, y, z);
        if (Double.isNaN(lean)) return;
        tiltSentAt = now;
        js("window.__bbTilt&&__bbTilt(" + Math.round(lean * 10) / 10.0 + ")");
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    // ================================================================ page <-> app

    private void js(String code) { web.evaluateJavascript(code, null); }

    /** What the pages can ask the app to do. Nothing here reveals anything about the device. */
    private final class Bridge {
        @JavascriptInterface
        public void haptic(String kind) {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            long ms = "bad".equals(kind) ? 130 : "gold".equals(kind) ? 55 : "pop".equals(kind) ? 30 : 14;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(ms);
        }
        @JavascriptInterface
        public boolean tiltSupported() { return tilt != null; }
        /** Opens the connect screen. */
        @JavascriptInterface
        public void menu() { ui.post(MainActivity.this::openOverlay); }
        @JavascriptInterface
        public void quit() { ui.post(MainActivity.this::finish); }
        /** Stops the screen from turning over while the phone is being tilted. */
        @JavascriptInterface
        public void controller(boolean on) {
            if (isTv) return;
            ui.post(() -> setRequestedOrientation(!on ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    : "up".equals(prefs.getString("page.hold", "side")) ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                    : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE));
        }
        /** The page's own settings (name, sensitivity...), kept here because the TV's address can change. */
        @JavascriptInterface
        public String load(String key) { return prefs.getString("page." + key, null); }
        @JavascriptInterface
        public void save(String key, String value) {
            if (key != null && value != null && key.length() < 20 && value.length() < 200) prefs.edit().putString("page." + key, value).apply();
        }
    }
}
