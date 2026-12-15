package com.mtech.pos;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.File;
import java.lang.ref.WeakReference;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * M-Tech POS for Android.
 * Opens the live POS (so it is always the newest version) in a full-screen WebView.
 * The web app keeps working offline through its own service worker and device storage.
 * Adds what a browser tab can't do well inside an app: Android printing (incl. Save as PDF),
 * saving exports to Downloads, the camera for barcodes, picking files to import,
 * and opening WhatsApp / phone links in their own apps.
 */
public class MainActivity extends Activity {

    private static final String APP_URL = "https://aminuddeenimam.github.io/mtech-pos/";
    private static final String APP_HOST = "aminuddeenimam.github.io";
    private static final int REQ_CAMERA = 11;
    private static final int REQ_FILE = 12;
    private static final int REQ_NOTIF = 14;

    // ---------- Phone notifications (Firebase Cloud Messaging) ----------
    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    private static volatile boolean visible = false;
    static boolean onScreen() { return visible; }
    private static void js(final String code) {
        final MainActivity a = current.get();
        if (a == null || a.web == null) return;
        a.runOnUiThread(() -> a.web.evaluateJavascript(code, null));
    }
    /** Google gave this phone a new address: let the web app send it to the server */
    static void tokenChanged(String token) { js("window.dispatchEvent(new Event('mtech:android-push'))"); }
    /** A notification arrived while the POS was on screen: refresh the red/blue dots instead of a pop-up */
    static void pushArrived() { js("window.dispatchEvent(new Event('mtech:push'))"); }
    private boolean firebaseReady() {
        try { return !FirebaseApp.getApps(this).isEmpty(); } catch (Throwable t) { return false; }
    }
    private String notifPermission() {
        android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return nm != null && !nm.areNotificationsEnabled() ? "denied" : "granted";
            boolean asked = getSharedPreferences("mtech", MODE_PRIVATE).getBoolean("notif_asked", false);
            return asked && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) ? "denied" : "default";
        }
        return nm != null && nm.areNotificationsEnabled() ? "granted" : "denied";
    }
    private void fetchToken() {
        if (!firebaseReady()) return;
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(t -> {
            if (t.isSuccessful() && t.getResult() != null) {
                getSharedPreferences("mtech", MODE_PRIVATE).edit().putString("push_token", t.getResult()).apply();
                tokenChanged(t.getResult());
            }
        });
    }
    /** Open the screen a tapped notification points to (e.g. #/chat) */
    private void openFromNotification(Intent i) {
        String url = i == null ? null : i.getStringExtra("url");
        if (url == null || !url.matches("^#/[A-Za-z0-9_\\-/?=&.]*$")) return;
        i.removeExtra("url");
        if (web != null) web.evaluateJavascript("location.hash=" + JSONObject.quote(url), null);
    }

    private WebView web;
    private PermissionRequest pendingPermission;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = new WeakReference<>(this);
        Notifs.channel(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#EAF0F7"));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setUserAgentString(s.getUserAgentString() + " MTechPOSAndroid");

        web.addJavascriptInterface(new Bridge(), "MtechAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (APP_HOST.equals(uri.getHost())) return false; // our app stays inside
                openExternal(uri.toString());                      // WhatsApp, phone, websites
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    view.loadDataWithBaseURL(null, OFFLINE_PAGE, "text/html", "utf-8", null);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.getResources());
                    } else {
                        pendingPermission = request;
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Choose file"), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else {
            String url = getIntent() == null ? null : getIntent().getStringExtra("url");
            boolean ok = url != null && url.matches("^#/[A-Za-z0-9_\\-/?=&.]*$");
            web.loadUrl(ok ? APP_URL + url : APP_URL); // opened by tapping a notification: go straight to that screen
            if (ok) getIntent().removeExtra("url");
        }
        if ("granted".equals(notifPermission())) fetchToken();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openFromNotification(intent);
    }

    @Override
    protected void onResume() { super.onResume(); visible = true; current = new WeakReference<>(this); }

    @Override
    protected void onPause() { super.onPause(); visible = false; }

    // ---------- Called from the web app (window.MtechAndroid) ----------
    private class Bridge {
        @JavascriptInterface
        public void print(final String title) {
            runOnUiThread(() -> {
                PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
                String name = (title == null || title.isEmpty()) ? "M-Tech POS" : title;
                PrintDocumentAdapter adapter = web.createPrintDocumentAdapter(name);
                pm.print(name, adapter, new PrintAttributes.Builder().build());
            });
        }

        /** {"available":true,"permission":"granted|denied|default","token":"..."} */
        @JavascriptInterface
        public String pushStatus() {
            try {
                JSONObject o = new JSONObject();
                o.put("available", firebaseReady());
                o.put("permission", notifPermission());
                o.put("token", getSharedPreferences("mtech", MODE_PRIVATE).getString("push_token", ""));
                return o.toString();
            } catch (Exception e) { return "{\"available\":false}"; }
        }

        /** Asks "Allow notifications?" (Android 13+), then gets this phone's address from Google */
        @JavascriptInterface
        public void requestPush() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    getSharedPreferences("mtech", MODE_PRIVATE).edit().putBoolean("notif_asked", true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
                } else {
                    fetchToken();
                    js("window.dispatchEvent(new Event('mtech:android-push'))");
                }
            });
        }

        /** Opens this app's notification settings (when the person blocked them earlier) */
        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(() -> {
                Intent i = new Intent();
                if (Build.VERSION.SDK_INT >= 26) { i.setAction(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS); i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName()); }
                else { i.setAction(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS); i.setData(Uri.parse("package:" + getPackageName())); }
                try { startActivity(i); } catch (ActivityNotFoundException e) { /* ignore */ }
            });
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(() -> openExternal(url));
        }

        @JavascriptInterface
        public void shareFile(final String filename, final String mime, final String text) {
            runOnUiThread(() -> saveToDownloads(filename, mime, text.getBytes(StandardCharsets.UTF_8)));
        }

        // Binary files (real PDF documents) arrive base64-encoded from the web app
        @JavascriptInterface
        public void saveBase64(final String filename, final String mime, final String base64) {
            final byte[] bytes;
            try { bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT); }
            catch (IllegalArgumentException e) { runOnUiThread(() -> Toast.makeText(MainActivity.this, "Could not save the file", Toast.LENGTH_LONG).show()); return; }
            runOnUiThread(() -> saveToDownloads(filename, mime, bytes));
        }
    }

    private void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
        }
    }

    // Save exports/backups to Downloads, then offer to share (WhatsApp, Drive, email…)
    private void saveToDownloads(String filename, String mime, byte[] bytes) {
        try {
            Uri uri;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                v.put(MediaStore.Downloads.MIME_TYPE, mime);
                uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(bytes); }
            } else {
                if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 13);
                    Toast.makeText(this, "Allow storage, then try again", Toast.LENGTH_LONG).show();
                    return;
                }
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                dir.mkdirs();
                File f = new File(dir, filename);
                try (FileOutputStream os = new FileOutputStream(f)) { os.write(bytes); }
                Toast.makeText(this, "Saved to Downloads: " + filename, Toast.LENGTH_LONG).show();
                return;
            }
            Toast.makeText(this, "Saved to Downloads: " + filename, Toast.LENGTH_LONG).show();
            if ("application/pdf".equals(mime)) { // open it straight in a PDF reader (or choose one)
                Intent view = new Intent(Intent.ACTION_VIEW);
                view.setDataAndType(uri, mime);
                view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                try { startActivity(Intent.createChooser(view, "Open " + filename)); return; } catch (ActivityNotFoundException e) { /* no reader: fall back to share */ }
            }
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType(mime);
            share.putExtra(Intent.EXTRA_STREAM, uri);
            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(share, "Share " + filename));
        } catch (Exception e) {
            Toast.makeText(this, "Could not save the file: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code == REQ_NOTIF) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) fetchToken();
            js("window.dispatchEvent(new Event('mtech:android-push'))");
            return;
        }
        if (code == REQ_CAMERA && pendingPermission != null) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) pendingPermission.grant(pendingPermission.getResources());
            else pendingPermission.deny();
            pendingPermission = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE && fileCallback != null) {
            Uri[] result = (resultCode == RESULT_OK && data != null && data.getData() != null) ? new Uri[]{data.getData()} : null;
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    // Back button: close the open window / go to the previous screen; leave the app only at the start
    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    private static final String OFFLINE_PAGE =
        "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>" +
        "<body style='font-family:sans-serif;background:#eaf0f7;color:#0f1d33;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center'>" +
        "<div style='padding:24px'><h2 style='color:#0b1f3a'>M-Tech POS</h2>" +
        "<p>Connect to the internet once to open the POS.<br>After the first time it also works offline.</p>" +
        "<button onclick=\"location.href='" + APP_URL + "'\" style='background:#0b1f3a;color:#fff;border:0;border-radius:14px;padding:14px 26px;font-size:16px;font-weight:bold'>Try again</button>" +
        "</div></body></html>";
}
