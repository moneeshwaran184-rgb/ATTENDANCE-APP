package com.rollcall.attendance;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private OnBackPressedCallback backCallback;

    private final class RollCallNativeBridge {
        @JavascriptInterface
        public String getAppVersionInfo() {
            JSONObject obj = new JSONObject();
            try {
                PackageManager pm = getPackageManager();
                PackageInfo info = pm.getPackageInfo(getPackageName(), 0);
                long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
                String versionName = info.versionName != null ? info.versionName : "1.0";
                obj.put("versionCode", versionCode);
                obj.put("versionName", versionName);
            } catch (Exception e) {
                try {
                    obj.put("versionCode", 1);
                    obj.put("versionName", "1.0");
                } catch (JSONException ignored) {
                }
            }
            return obj.toString();
        }

        @JavascriptInterface
        public boolean openExternalUrl(String rawUrl) {
            if (rawUrl == null || rawUrl.trim().isEmpty()) {
                return false;
            }
            try {
                Uri uri = Uri.parse(rawUrl.trim());
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if (scheme == null || !"https".equalsIgnoreCase(scheme) || host == null || host.isEmpty()) {
                    return false;
                }
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().addJavascriptInterface(new RollCallNativeBridge(), "RollCallNative");
        }

        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                    return;
                }

                bridge.getWebView().evaluateJavascript(
                    "(function(){try{return Boolean(window.__rollcallHandleBack&&window.__rollcallHandleBack());}catch(e){return false;}})()",
                    result -> {
                        if (!"true".equals(result)) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        };

        getOnBackPressedDispatcher().addCallback(this, backCallback);
    }
}
