package com.mtabrzai.shootinggame;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.KeyEvent;
import android.view.Surface;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.IOException;
import java.io.InputStream;
import java.net.URLEncoder;
import java.util.List;

/**
 * Wrapper activity for both flavors:
 *  - tv: hosts MiniServer in-process, loads the game from 127.0.0.1, DPAD controls, best-score persistence.
 *  - remote: discovers TVs over UDP, loads the controller page, feeds native tilt into the page.
 */
public class MainActivity extends Activity implements SensorEventListener {
    private WebView webView;
    private View overlay;
    private TextView overlayStatus;
    private EditText overlayHost;
    private LinearLayout overlayList;
    private ProgressBar overlayProgress;
    private MiniServer server;
    private boolean isTv;
    private SensorManager sensorManager;
    private Sensor accelerometer;
    private long lastTiltPush;
    private float lastTiltSent = 999f;
    private String tvUrl; // remote: currently loaded TV

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        isTv = "tv".equals(BuildConfig.FLAVOR);

        webView = new WebView(this);
        webView.setLayoutParams(new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT));
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.addView(webView);
        setContentView(root);

        overlay = buildOverlay();
        root.addView(overlay);

        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
        webView.getSettings().setAllowFileAccess(false);
        webView.getSettings().setAllowContentAccess(false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return false; // keep everything in-app
            }
            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOverlay("page load error — check the connection");
            }
            @Override
            public void onPageFinished(WebView v, String url) {
                hideOverlay();
                // inject a gear button that reopens the native connect screen
                v.evaluateJavascript(
                        "(function(){if(document.getElementById('bb-gear'))return;" +
                        "var b=document.createElement('div');b.id='bb-gear';" +
                        "b.textContent='\\u2699';b.setAttribute('style','position:fixed;right:10px;bottom:10px;width:44px;height:44px;" +
                        "border-radius:50%;background:rgba(255,255,255,0.15);color:#fff;font-size:24px;text-align:center;" +
                        "line-height:44px;z-index:99999;');" +
                        "b.onclick=function(){try{Android.menu()}catch(e){}};" +
                        "document.body.appendChild(b);})();", null);
            }
        });
        webView.setWebChromeClient(new WebChromeClient());
        webView.addJavascriptInterface(new WebApp(), "Android");

        if (isTv) startTv();
        else {
            setupSensors();
            showOverlay(null);
            runDiscovery();
        }
    }

    // ---------------- TV flavor ----------------

    private void startTv() {
        try {
            final SharedPreferences prefs = getSharedPreferences("balloonblitz", Context.MODE_PRIVATE);
            int best = prefs.getInt("best", 0);
            String name = android.os.Build.MODEL;
            server = new MiniServer(new MiniServer.AssetSource() {
                @Override
                public InputStream open(String path) throws IOException {
                    try {
                        return getAssets().open("web" + path);
                    } catch (IOException e) {
                        return null;
                    }
                }
            }, name, 0, best1 -> prefs.edit().putInt("best", best1).apply(), best);
            String url = "http://127.0.0.1:" + server.getPort() + "/?room=" + server.getRoom()
                    + "&name=" + URLEncoder.encode(name, "UTF-8");
            tvUrl = url;
            webView.loadUrl(url);
        } catch (Exception e) {
            showOverlay("could not start the game server: " + e.getMessage());
        }
    }

    // ---------------- remote flavor ----------------

    private void runDiscovery() {
        overlayStatus.setText("searching for TVs on your Wi-Fi…");
        overlayProgress.setVisibility(View.VISIBLE);
        overlayList.removeAllViews();
        Discovery.discover(this, tvs -> {
            overlayProgress.setVisibility(View.GONE);
            if (tvs.isEmpty()) {
                overlayStatus.setText("no TV found — make sure the Balloon Blitz TV app is open, or enter IP:PORT below");
            } else {
                overlayStatus.setText(tvs.size() + " TV found — tap one:");
                for (Discovery.Tv tv : tvs) {
                    Button b = new Button(this);
                    b.setText(tv.toString());
                    b.setAllCaps(false);
                    b.setOnClickListener(v -> connectRemote(tv.ip, tv.port));
                    overlayList.addView(b);
                }
            }
        });
    }

    private void connectRemote(String ip, int port) {
        tvUrl = "http://" + ip + ":" + port + "/remote";
        overlayStatus.setText("connecting to " + tvUrl + " …");
        webView.loadUrl(tvUrl);
    }

    // ---------------- connect overlay (native) ----------------

    private View buildOverlay() {
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.VERTICAL);
        p.setBackgroundColor(0xF00B0620);
        int pad = dp(24);
        p.setPadding(pad, pad, pad, pad);
        p.setVisibility(View.GONE);

        TextView title = new TextView(this);
        title.setText(isTv ? "Balloon Blitz TV — connection" : "Balloon Blitz Remote — find your TV");
        title.setTextSize(22f);
        title.setTextColor(0xFFFFFFFF);
        p.addView(title);

        overlayStatus = new TextView(this);
        overlayStatus.setTextColor(0xFFB9C6FF);
        overlayStatus.setTextSize(15f);
        overlayStatus.setPadding(0, dp(12), 0, dp(12));
        p.addView(overlayStatus);

        overlayProgress = new ProgressBar(this);
        overlayProgress.setVisibility(View.GONE);
        p.addView(overlayProgress);

        overlayList = new LinearLayout(this);
        overlayList.setOrientation(LinearLayout.VERTICAL);
        p.addView(overlayList);

        if (isTv) {
            TextView addrLabel = new TextView(this);
            addrLabel.setText("server address (this device):");
            addrLabel.setTextColor(0xFFB9C6FF);
            p.addView(addrLabel);
            overlayHost = new EditText(this);
            overlayHost.setSingleLine(true);
            overlayHost.setTextColor(0xFFFFE14D);
            overlayHost.setText(tvUrl != null ? tvUrl : "");
            p.addView(overlayHost);
        } else {
            TextView addrLabel = new TextView(this);
            addrLabel.setText("…or enter TV address manually (IP:PORT):");
            addrLabel.setTextColor(0xFFB9C6FF);
            p.addView(addrLabel);
            overlayHost = new EditText(this);
            overlayHost.setSingleLine(true);
            overlayHost.setHint("192.168.1.50:8080");
            overlayHost.setTextColor(0xFFFFE14D);
            p.addView(overlayHost);
        }

        Button connect = new Button(this);
        connect.setText("CONNECT");
        connect.setOnClickListener(v -> {
            if (isTv) {
                String u = overlayHost.getText().toString().trim();
                if (u.isEmpty() && tvUrl != null) u = tvUrl;
                if (!u.isEmpty()) { webView.loadUrl(u); }
            } else {
                String h = overlayHost.getText().toString().trim();
                if (h.isEmpty()) { runDiscovery(); return; }
                if (!h.contains(":")) h = h + ":8080";
                if (!h.startsWith("http")) h = "http://" + h;
                webView.loadUrl(h + (h.endsWith("/remote") ? "" : "/remote"));
            }
        });
        p.addView(connect);

        if (!isTv) {
            Button rescan = new Button(this);
            rescan.setText("RESCAN FOR TVs");
            rescan.setOnClickListener(v -> runDiscovery());
            p.addView(rescan);
        }

        Button close = new Button(this);
        close.setText("CLOSE");
        close.setOnClickListener(v -> hideOverlay());
        p.addView(close);

        return p;
    }

    private void showOverlay(String msg) {
        if (msg != null) overlayStatus.setText(msg);
        overlay.setVisibility(View.VISIBLE);
        if (!isTv && overlayList.getChildCount() == 0) runDiscovery();
    }

    private void hideOverlay() { overlay.setVisibility(View.GONE); }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density + 0.5f); }

    // ---------------- tilt (remote) ----------------

    private void setupSensors() {
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) accelerometer = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
    }

    @Override
    protected void onResume() {
        super.onResume();
        webView.onResume();
        if (accelerometer != null) sensorManager.registerListener(this, accelerometer, SensorManager.SENSOR_DELAY_GAME);
    }

    @Override
    protected void onPause() {
        super.onPause();
        webView.onPause();
        if (sensorManager != null) sensorManager.unregisterListener(this);
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event.sensor.getType() != Sensor.TYPE_ACCELEROMETER) return;
        // gravity in device coords = -accelerometer (specific force)
        float gx = -event.values[0], gy = -event.values[1], gz = -event.values[2];
        int rot = getWindowManager().getDefaultDisplay().getRotation();
        float sx, sy;
        switch (rot) {
            case Surface.ROTATION_90:  sx = gy;  sy = -gx; break;
            case Surface.ROTATION_180: sx = -gx; sy = gy;  break;
            case Surface.ROTATION_270: sx = -gy; sy = gx;  break;
            default:                   sx = gx;  sy = -gy; break;
        }
        double deg = Math.toDegrees(Math.atan2(sx, sy));
        if (deg > 80) deg = 80;
        if (deg < -80) deg = -80;
        long now = System.currentTimeMillis();
        if (Math.abs(deg - lastTiltSent) >= 0.5 && now - lastTiltPush >= 33) {
            lastTiltPush = now;
            lastTiltSent = (float) deg;
            final String js = "window.__bbTilt && window.__bbTilt(" + (Math.round(deg * 10) / 10.0) + ")";
            webView.post(() -> webView.evaluateJavascript(js, null));
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    // ---------------- keys (TV DPAD) ----------------

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (overlay.getVisibility() == View.VISIBLE) {
            if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_MENU) { hideOverlay(); return true; }
            return super.onKeyDown(keyCode, event);
        }
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_LEFT:  bbKey("left");  return true;
            case KeyEvent.KEYCODE_DPAD_RIGHT: bbKey("right"); return true;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:     bbKey("fire");  return true;
            case KeyEvent.KEYCODE_MENU:       showOverlay(null); return true;
            case KeyEvent.KEYCODE_BACK:       bbKey("pause"); return true;
            default: return super.onKeyDown(keyCode, event);
        }
    }

    private void bbKey(String k) {
        webView.post(() -> webView.evaluateJavascript(
                "window.__bbKey && window.__bbKey('" + k + "')", null));
    }

    // ---------------- JS bridge ----------------

    public class WebApp {
        @JavascriptInterface
        public void haptic(String kind) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                long ms = "pop".equals(kind) ? 25 : "bad".equals(kind) ? 90 : 12;
                if (android.os.Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
                else v.vibrate(ms);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public boolean tiltSupported() { return accelerometer != null; }

        @JavascriptInterface
        public void menu() { runOnUiThread(() -> showOverlay(null)); }

        @JavascriptInterface
        public void quit() { runOnUiThread(() -> finish()); }

        @JavascriptInterface
        public int loadBest() { return getSharedPreferences("balloonblitz", Context.MODE_PRIVATE).getInt("best", 0); }
    }

    @Override
    protected void onDestroy() {
        if (server != null) server.stop();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
