package com.ytm.cyberneon;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

public class MainActivity extends Activity {

    private static final String YTM_URL = "https://music.youtube.com/";
    private static final String PREFS_NAME = "retune_mobile_prefs";
    private static final String KEY_APPS_JSON = "retune_apps_json";
    private static final String KEY_SAFE_MODE = "retune_safe_mode";
    private WebView webView;
    private volatile String cachedStyleAndBridgeScript;
    private volatile String cachedEngineScript;
    private volatile String cachedRetuneScript;
    private volatile boolean isPlaybackActive = false;
    private volatile boolean safeModeEnabled = false;
    private final ExecutorService networkPool = Executors.newCachedThreadPool();

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().setStatusBarColor(Color.parseColor("#090B10"));
        getWindow().setNavigationBarColor(Color.parseColor("#090B10"));

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        safeModeEnabled = prefs.getBoolean(KEY_SAFE_MODE, false);

        // Preload and escape CSS/JS off the UI thread while WebView connects.
        new Thread(() -> {
            getOrBuildStyleAndBridgeScript();
            getOrBuildEngineScript();
            getOrBuildRetuneScript();
        }, "ytm-asset-preload").start();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#090B10"));
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets sys = insets.getInsets(WindowInsets.Type.systemBars());
                v.setPadding(sys.left, sys.top, sys.right, sys.bottom);
            } else {
                v.setPadding(
                        insets.getSystemWindowInsetLeft(),
                        insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(),
                        insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#090B10"));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.addView(webView);
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setOffscreenPreRaster(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(false);
        settings.setUseWideViewPort(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        // Strip WebView tokens ("; wv" and "Version/x.y") so Google Sign-In sees standard Chrome
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(
                    ua.replace("; wv", "").replaceAll("Version/\\d+\\.\\d+\\s*", "")
            );
        }

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new YtmAndroidBridge(), "YtmAndroidNative");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null
                        && request.isForMainFrame()
                        && "GET".equalsIgnoreCase(request.getMethod())) {
                    String urlStr = request.getUrl().toString();
                    if (urlStr.startsWith("https://music.youtube.com")) {
                        WebResourceResponse stripped = fetchWithoutCsp(urlStr, request.getRequestHeaders());
                        if (stripped != null) {
                            return stripped;
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                if (host != null && isAllowedInAppHost(host)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                super.onPageCommitVisible(view, url);
                if (url != null && !safeModeEnabled) {
                    if (url.startsWith("https://music.youtube.com")) {
                        view.evaluateJavascript(getOrBuildStyleAndBridgeScript(), null);
                    }
                    if (isRetuneEligibleUrl(url)) {
                        view.evaluateJavascript(getOrBuildRetuneScript(), null);
                    }
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && !safeModeEnabled) {
                    if (url.startsWith("https://music.youtube.com")) {
                        view.evaluateJavascript(getOrBuildStyleAndBridgeScript(), null);
                        view.evaluateJavascript(getOrBuildEngineScript(), null);
                    }
                    if (isRetuneEligibleUrl(url)) {
                        view.evaluateJavascript(getOrBuildRetuneScript(), null);
                    }
                }
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(YTM_URL);
        }
    }

    private WebResourceResponse fetchWithoutCsp(String urlStr, Map<String, String> reqHeaders) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);

            if (reqHeaders != null) {
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    String k = e.getKey();
                    if (k != null && !"accept-encoding".equalsIgnoreCase(k)) {
                        conn.setRequestProperty(k, e.getValue());
                    }
                }
            }
            conn.setRequestProperty("Accept-Encoding", "gzip");
            String cookie = CookieManager.getInstance().getCookie(urlStr);
            if (cookie != null && !cookie.isEmpty()) {
                conn.setRequestProperty("Cookie", cookie);
            }

            int status = conn.getResponseCode();
            if (status >= 300 && status < 400) {
                conn.disconnect();
                return null;
            }

            CookieManager cm = CookieManager.getInstance();
            Map<String, String> respHeaders = new HashMap<>();
            boolean isGzip = false;
            for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                String key = e.getKey();
                List<String> vals = e.getValue();
                if (key == null || vals == null || vals.isEmpty()) continue;
                String lower = key.toLowerCase();
                if ("set-cookie".equals(lower)) {
                    for (String c : vals) {
                        cm.setCookie(urlStr, c);
                    }
                    continue;
                }
                if ("content-encoding".equals(lower) && vals.get(0) != null && vals.get(0).toLowerCase().contains("gzip")) {
                    isGzip = true;
                    continue;
                }
                if ("content-security-policy".equals(lower)
                        || "content-security-policy-report-only".equals(lower)
                        || "content-encoding".equals(lower)
                        || "content-length".equals(lower)) {
                    continue;
                }
                respHeaders.put(key, vals.get(0));
            }

            InputStream rawIs = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (rawIs == null) {
                conn.disconnect();
                return null;
            }
            InputStream stream = isGzip ? new GZIPInputStream(new BufferedInputStream(rawIs)) : new BufferedInputStream(rawIs);
            final HttpURLConnection finalConn = conn;
            InputStream managedStream = new FilterInputStream(stream) {
                @Override
                public void close() throws IOException {
                    try {
                        super.close();
                    } finally {
                        finalConn.disconnect();
                    }
                }
            };
            String reason = conn.getResponseMessage();
            if (reason == null || reason.isEmpty()) reason = "OK";

            return new WebResourceResponse(
                    "text/html",
                    "utf-8",
                    status,
                    reason,
                    respHeaders,
                    managedStream
            );
        } catch (Exception e) {
            if (conn != null) conn.disconnect();
            return null;
        }
    }

    private boolean isAllowedInAppHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase();
        if (h.equals("music.youtube.com")
                || h.equals("youtube.com")
                || h.endsWith(".youtube.com")
                || h.equals("google.com")
                || h.equals("accounts.google.com")
                || h.endsWith(".google.com")
                || h.endsWith(".gstatic.com")
                || h.endsWith(".googlevideo.com")
                || h.equals("x.com")
                || h.equals("twitter.com")
                || h.equals("www.instagram.com")
                || h.equals("instagram.com")) {
            return true;
        }
        try {
            String raw = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_APPS_JSON, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null) {
                    Uri u = Uri.parse(item.optString("url", ""));
                    if (u.getHost() != null && u.getHost().equalsIgnoreCase(h)) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private boolean isRetuneEligibleUrl(String url) {
        if (url == null || !url.startsWith("https://")) return false;
        Uri u = Uri.parse(url);
        return isAllowedInAppHost(u.getHost()) && (u.getHost() == null || !u.getHost().equalsIgnoreCase("accounts.google.com"));
    }

    private String getOrBuildStyleAndBridgeScript() {
        String existing = cachedStyleAndBridgeScript;
        if (existing != null) return existing;

        synchronized (this) {
            if (cachedStyleAndBridgeScript != null) return cachedStyleAndBridgeScript;
            String css = readAsset("ytm/styles.css");
            String bridgeJs = readAsset("ytm/android-bridge.js");

            String mobileCss = "button, a, input, select, summary { touch-action: manipulation; }\n"
                    + "*, *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }\n"
                    + "#ytm-cyber-ambient-wallpaper, #ytm-cyber-ambient-wallpaper * { filter: brightness(0.26) !important; animation: none !important; will-change: auto !important; }\n"
                    + "ytmusic-responsive-list-item-renderer, ytmusic-two-row-item-renderer, ytmusic-carousel-shelf-renderer { will-change: auto !important; }\n"
                    + "html[data-ytm-android-pip='true'] #ytm-cyber-desktop-titlebar, html[data-ytm-android-pip='true'] ytmusic-nav-bar { display: none !important; }\n"
                    + "#ytm-cyber-desktop-titlebar { padding: 0 8px !important; gap: 6px !important; justify-content: space-between !important; background: rgba(9, 11, 16, 0.96) !important; }\n"
                    + "#ytm-cyber-desktop-titlebar .ytm-titlebar-brand { gap: 6px !important; min-width: 0 !important; flex: 1 1 auto !important; }\n"
                    + "#ytm-cyber-desktop-titlebar .ytm-titlebar-tag, #ytm-cyber-rpc-badge { display: none !important; }\n"
                    + "#ytm-cyber-desktop-titlebar .ytm-titlebar-title { font-size: 11px !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }\n"
                    + "#ytm-cyber-lastfm-badge, #ytm-cyber-dreamcod-badge { padding: 3px 8px !important; font-size: 10px !important; margin-left: 2px !important; flex-shrink: 0 !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-nav-bar { padding: 0 10px !important; gap: 8px !important; background: rgba(10, 11, 16, 0.94) !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-nav-bar .left-content { flex: 0 0 auto !important; min-width: 0 !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-nav-bar .center-content, #ytm-cyber-nav-hub, ytmusic-nav-bar .sign-in-link, ytmusic-nav-bar ytmusic-settings-button, ytmusic-nav-bar ytmusic-cast-button, .ytm-cyber-search-shortcut { display: none !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-nav-bar .right-content { flex: 1 1 auto !important; max-width: none !important; width: auto !important; gap: 8px !important; padding-right: 0 !important; margin-left: 0 !important; justify-content: flex-end !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-nav-bar ytmusic-topbar-menu-button-renderer { flex: 0 0 auto !important; display: inline-flex !important; align-items: center !important; }\n"
                    + "ytmusic-popup-container tp-yt-iron-dropdown { max-width: 94vw !important; z-index: 100001 !important; }\n"
                    + "#ytm-cyber-search-dock { flex: 1 1 auto !important; min-width: 0 !important; max-width: 100% !important; margin-right: 0 !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-search-box[data-ytm-relocated-search='true'] { width: 100% !important; min-width: 0 !important; max-width: 100% !important; flex: 1 1 auto !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-search-box[data-ytm-relocated-search='true'][opened], html:not([data-ytm-cyber-theme='disabled']) ytmusic-search-box[data-ytm-relocated-search='true']:focus-within { width: 100% !important; max-width: 100% !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-app-layout #guide, html:not([data-ytm-cyber-theme='disabled']) tp-yt-app-drawer#guide { top: 0 !important; left: 0 !important; bottom: 0 !important; border-radius: 0 16px 16px 0 !important; background: rgba(12, 15, 24, 0.97) !important; }\n"
                    + "#ytm-android-drawer-account { display: flex; align-items: center; gap: 10px; margin: 10px 12px 6px; padding: 10px 12px; border-radius: 12px; background: rgba(0, 243, 255, 0.1); border: 1px solid rgba(0, 243, 255, 0.35); color: #f4f9ff; font-size: 13px; font-weight: 600; cursor: pointer; touch-action: manipulation; }\n"
                    + "#ytm-android-drawer-account img { width: 26px; height: 26px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-player-bar { width: calc(100% - 12px) !important; height: 64px !important; margin: 0 auto 6px auto !important; padding: 0 10px !important; gap: 8px !important; border-radius: 14px !important; background: rgba(12, 15, 24, 0.96) !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-player-bar .middle-controls { min-width: 0 !important; flex: 1 1 auto !important; }\n"
                    + "html:not([data-ytm-cyber-theme='disabled']) ytmusic-player-bar .right-controls { flex: 0 0 auto !important; gap: 2px !important; }\n"
                    + "ytmusic-player-bar #volume-slider, ytmusic-player-bar .volume-slider { display: none !important; }\n"
                    + "#ytm-cyber-dreamcod-modal, #ytm-cyber-lastfm-modal { padding: 10px !important; background: rgba(4, 5, 10, 0.92) !important; }\n"
                    + ".ytm-dreamcod-modal-card, .ytm-lastfm-modal-card { width: 100% !important; max-width: 100% !important; max-height: 88vh !important; padding: 14px !important; border-radius: 16px !important; }\n"
                    + ".ytm-dreamcod-grid, .ytm-lastfm-grid, .ytm-dreamcod-actions-row { grid-template-columns: 1fr !important; flex-wrap: wrap !important; }\n";

            cachedStyleAndBridgeScript = "if (!window.__ytmStyleAndBridgeInjected) {\n"
                    + "  window.__ytmStyleAndBridgeInjected = true;\n"
                    + "  try {\n"
                    + "    var css = " + JSONObject.quote(css + "\n" + mobileCss) + ";\n"
                    + "    if (css && !document.getElementById('ytm-cyberneon-styles')) {\n"
                    + "      var st = document.createElement('style');\n"
                    + "      st.id = 'ytm-cyberneon-styles';\n"
                    + "      st.textContent = css;\n"
                    + "      (document.head || document.documentElement).appendChild(st);\n"
                    + "    }\n"
                    + "  } catch (e) { console.error('[YTM CyberNeon] CSS inject failed:', e); }\n"
                    + bridgeJs + "\n"
                    + "}";
            return cachedStyleAndBridgeScript;
        }
    }

    private String getOrBuildEngineScript() {
        String existing = cachedEngineScript;
        if (existing != null) return existing;

        synchronized (this) {
            if (cachedEngineScript != null) return cachedEngineScript;
            String metaHelper = readAsset("ytm/playback-metadata.js");
            String contentJs = readAsset("ytm/content.js");
            cachedEngineScript = "if (!window.__ytmCyberNeonEngineInjected) {\n"
                    + "  window.__ytmCyberNeonEngineInjected = true;\n"
                    + metaHelper + "\n"
                    + contentJs + "\n"
                    + "}";
            return cachedEngineScript;
        }
    }

    private String getOrBuildRetuneScript() {
        String existing = cachedRetuneScript;
        if (existing != null) return existing;

        synchronized (this) {
            if (cachedRetuneScript != null) return cachedRetuneScript;
            String layoutsCss = readAsset("ytm/retune-layouts.css");
            String runtimeJs = readAsset("ytm/retune-runtime.js");
            String bridgeJs = readAsset("ytm/android-bridge.js");
            cachedRetuneScript = "if (!window.__retuneMobileBootstrapped) {\n"
                    + "  window.__retuneMobileBootstrapped = true;\n"
                    + "  try {\n"
                    + "    var rcss = " + JSONObject.quote(layoutsCss) + ";\n"
                    + "    if (rcss && !document.getElementById('retune-layouts-style')) {\n"
                    + "      var rst = document.createElement('style');\n"
                    + "      rst.id = 'retune-layouts-style';\n"
                    + "      rst.textContent = rcss;\n"
                    + "      (document.head || document.documentElement).appendChild(rst);\n"
                    + "    }\n"
                    + "  } catch (e) {}\n"
                    + bridgeJs + "\n"
                    + runtimeJs + "\n"
                    + "}";
            return cachedRetuneScript;
        }
    }

    private String readAsset(String path) {
        try (InputStream in = getAssets().open(path);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            return "";
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.evaluateJavascript("window.__ytmDreamcodOnResume && window.__ytmDreamcodOnResume();", null);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
        // Intentionally do not call webView.onPause() so music keeps playing in the background.
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (isPlaybackActive) {
            enterNativePip();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (webView != null) {
            String val = isInPictureInPictureMode ? "'true'" : "'false'";
            webView.evaluateJavascript("document.documentElement.setAttribute('data-ytm-android-pip', " + val + ");", null);
        }
    }

    private void enterNativePip() {
        try {
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9))
                    .build();
            enterPictureInPictureMode(params);
        } catch (Exception ignored) {
        }
    }

    private final class YtmAndroidBridge {
        @JavascriptInterface
        public void enterPip() {
            runOnUiThread(MainActivity.this::enterNativePip);
        }

        @JavascriptInterface
        public String getMobileApps() {
            return getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_APPS_JSON, "[]");
        }

        @JavascriptInterface
        public boolean addMobileApp(String name, String urlStr) {
            if (urlStr == null || !urlStr.startsWith("https://")) return false;
            Uri uri = Uri.parse(urlStr);
            if (uri.getHost() == null) return false;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                JSONArray arr = new JSONArray(prefs.getString(KEY_APPS_JSON, "[]"));
                JSONObject item = new JSONObject();
                item.put("name", name != null && !name.trim().isEmpty() ? name.trim() : uri.getHost());
                item.put("url", urlStr.trim());
                arr.put(item);
                prefs.edit().putString(KEY_APPS_JSON, arr.toString()).apply();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void switchMobileApp(String urlStr) {
            if (urlStr == null || !urlStr.startsWith("https://")) return;
            Uri uri = Uri.parse(urlStr);
            runOnUiThread(() -> {
                if (webView != null) webView.loadUrl(urlStr);
            });
        }

        @JavascriptInterface
        public boolean getSafeMode() {
            return safeModeEnabled;
        }

        @JavascriptInterface
        public void setSafeMode(boolean enabled) {
            safeModeEnabled = enabled;
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putBoolean(KEY_SAFE_MODE, enabled).apply();
            runOnUiThread(() -> {
                if (webView != null) webView.reload();
            });
        }

        @JavascriptInterface
        public void setPlaybackActive(boolean active) {
            isPlaybackActive = active;
        }

        @JavascriptInterface
        public void openExternalUrl(String urlStr) {
            if (urlStr == null) return;
            Uri uri = Uri.parse(urlStr);
            String scheme = uri.getScheme();
            if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return;
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void nativeFetch(String reqId, String urlStr, String method, String headersJson, String body) {
            networkPool.execute(() -> {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlStr);
                    String protocol = url.getProtocol();
                    if (!"https".equalsIgnoreCase(protocol) && !"http".equalsIgnoreCase(protocol)) {
                        throw new IOException("Unsupported protocol");
                    }
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod(method != null && !method.isEmpty() ? method : "GET");
                    conn.setConnectTimeout(12000);
                    conn.setReadTimeout(15000);

                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject hdrs = new JSONObject(headersJson);
                        Iterator<String> keys = hdrs.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            conn.setRequestProperty(k, hdrs.optString(k, ""));
                        }
                    }

                    if (body != null && !body.isEmpty() && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
                        conn.setDoOutput(true);
                        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(bytes);
                        }
                    }

                    int status = conn.getResponseCode();
                    InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    String respBody = "";
                    if (is != null) {
                        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                            byte[] buf = new byte[4096];
                            int n;
                            while ((n = is.read(buf)) != -1) out.write(buf, 0, n);
                            respBody = out.toString(StandardCharsets.UTF_8.name());
                        }
                    }

                    JSONObject respHeaders = new JSONObject();
                    for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                        if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) {
                            respHeaders.put(e.getKey(), e.getValue().get(0));
                        }
                    }

                    JSONObject payload = new JSONObject();
                    payload.put("status", status);
                    payload.put("headers", respHeaders);
                    payload.put("body", respBody);

                    String js = "window.__ytmNativeFetchCallback("
                            + JSONObject.quote(reqId) + ", null, "
                            + JSONObject.quote(payload.toString()) + ");";
                    webView.post(() -> webView.evaluateJavascript(js, null));
                } catch (Exception e) {
                    String msg = e.getMessage() != null ? e.getMessage() : "Network error";
                    String js = "window.__ytmNativeFetchCallback("
                            + JSONObject.quote(reqId) + ", "
                            + JSONObject.quote(msg) + ", null);";
                    webView.post(() -> webView.evaluateJavascript(js, null));
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }
    }
}
