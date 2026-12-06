package com.aarushc8504.ledger;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintManager;
import android.view.Gravity;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOST = "ledger-billing.onrender.com";
    private static final String ASSET_PATH = "/__ledger_android__/";
    private static final String HOME = "https://" + HOST + ASSET_PATH + "index.html";
    private static final String RELEASES = "https://github.com/aarushc8504/Subscription-Billing---Dunning-System/releases/download/android-v";
    private static final int PICK_RECEIPT = 100;
    private WebView web;
    private LinearLayout offline;
    private Uri failedPage;
    private ValueCallback<Uri[]> receiptPicker;
    private boolean refreshAfterCheckout;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(0xFF142E23);
        root.addView(web);
        offline = new LinearLayout(this);
        offline.setOrientation(LinearLayout.VERTICAL);
        offline.setGravity(Gravity.CENTER);
        offline.setPadding(24, 24, 24, 24);
        offline.setBackgroundColor(0xFFF4F3ED);
        TextView message = new TextView(this);
        message.setText("Ledger couldn’t load. Check your internet connection and try again.");
        message.setGravity(Gravity.CENTER);
        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setOnClickListener(view -> web.loadUrl(failedPage == null ? HOME : failedPage.toString()));
        offline.addView(message);
        offline.addView(retry);
        offline.setVisibility(View.GONE);
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!isLedger(uri) || !uri.getPath().startsWith(ASSET_PATH)) return null;
                String file = uri.getPath().substring(ASSET_PATH.length());
                if (!file.equals("index.html") && !file.matches("assets/[a-zA-Z0-9_.-]+\\.(js|mjs|css)")) {
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
                }
                String mime = file.endsWith(".js") || file.endsWith(".mjs") ? "text/javascript"
                    : file.endsWith(".css") ? "text/css" : "text/html";
                try {
                    return new WebResourceResponse(mime, "UTF-8", getAssets().open(file));
                } catch (IOException error) {
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!request.isForMainFrame()) return false;
                if (isLedger(url) && (ASSET_PATH + "print").equals(url.getPath())) {
                    PrintManager printer = getSystemService(PrintManager.class);
                    if (printer != null) printer.print("Ledger billing report", view.createPrintDocumentAdapter("Ledger billing report"), null);
                    return true;
                }
                if (isLedger(url) && url.getPath().startsWith(ASSET_PATH)) return false;
                if (isLedger(url) && "/".equals(url.getPath())) {
                    view.loadUrl(HOME);
                    return true;
                }
                String scheme = url.getScheme();
                if (!"https".equalsIgnoreCase(scheme) && !"mailto".equalsIgnoreCase(scheme)) return true;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                    refreshAfterCheckout = "checkout.stripe.com".equalsIgnoreCase(url.getHost());
                } catch (ActivityNotFoundException error) {
                    Toast.makeText(MainActivity.this, "No app can open this link.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                offline.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && isLedger(request.getUrl())) {
                    failedPage = request.getUrl();
                    offline.setVisibility(View.VISIBLE);
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                            FileChooserParams params) {
                if (receiptPicker != null) receiptPicker.onReceiveValue(null);
                receiptPicker = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_RECEIPT);
                } catch (ActivityNotFoundException error) {
                    receiptPicker = null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
        if (state == null) checkForUpdate();
    }

    private void checkForUpdate() {
        new Thread(() -> {
            HttpsURLConnection connection = null;
            try {
                URL releaseUrl = new URL("https://" + HOST + "/api/android-release");
                connection = (HttpsURLConnection) releaseUrl.openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(6000);
                connection.setReadTimeout(6000);
                if (connection.getResponseCode() != 200) return;
                byte[] metadata = new byte[512];
                int size = 0;
                try (InputStream stream = connection.getInputStream()) {
                    while (size < metadata.length) {
                        int chunk = stream.read(metadata, size, metadata.length - size);
                        if (chunk < 0) break;
                        size += chunk;
                    }
                }
                if (size == metadata.length) return;
                JSONObject release = new JSONObject(new String(metadata, 0, size, StandardCharsets.UTF_8));
                int installed = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
                String version = release.getString("versionName");
                if (release.getInt("versionCode") > installed && version.matches("[0-9]{1,4}\\.[0-9]{1,4}(\\.[0-9]{1,4})?")) {
                    runOnUiThread(() -> offerUpdate(version));
                }
            } catch (IOException | JSONException | android.content.pm.PackageManager.NameNotFoundException ignored) {
                // Update discovery is optional. The app can still open if it is unavailable.
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "ledger-update-check").start();
    }

    private void offerUpdate(String version) {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this)
            .setTitle("Ledger " + version + " is available")
            .setMessage("Download the update to keep using Ledger with the latest features.")
            .setNegativeButton("Later", null)
            .setPositiveButton("Download update", (dialog, which) -> {
                Uri apk = Uri.parse(RELEASES + version + "/Ledger-Android-" + version + ".apk");
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, apk));
                } catch (ActivityNotFoundException error) {
                    Toast.makeText(this, "No browser can open the download.", Toast.LENGTH_SHORT).show();
                }
            })
            .show();
    }

    private static boolean isLedger(Uri url) {
        return "https".equalsIgnoreCase(url.getScheme()) && HOST.equalsIgnoreCase(url.getHost())
            && (url.getPort() == -1 || url.getPort() == 443) && url.getUserInfo() == null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (refreshAfterCheckout) {
            refreshAfterCheckout = false;
            web.evaluateJavascript("window.dispatchEvent(new Event('ledger-android-checkout-return'))", null);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        web.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_RECEIPT && receiptPicker != null) {
            ValueCallback<Uri[]> callback = receiptPicker;
            receiptPicker = null;
            callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        }
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
