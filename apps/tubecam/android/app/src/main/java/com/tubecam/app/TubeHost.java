package com.tubecam.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * What the web app asks of the device, as `globalThis.TubeHost`: settings,
 * secrets, files, the clipboard and HTTP requests. See src/state/host.mjs.
 */
public class TubeHost {
    private static final String TAG = "TubeHost";
    private static final int MAX_ANSWER = 4 * 1024 * 1024;

    private final Context context;
    private final WebView web;
    private final SharedPreferences prefs;
    private final SecretBox secrets;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newFixedThreadPool(6);
    private final Map<Integer, Future<?>> running = new ConcurrentHashMap<>();
    private final Map<Integer, HttpURLConnection> open = new ConcurrentHashMap<>();

    TubeHost(Context context, WebView web) {
        this.context = context.getApplicationContext();
        this.web = web;
        this.prefs = this.context.getSharedPreferences("tubecam", Context.MODE_PRIVATE);
        this.secrets = new SecretBox(this.context);
    }

    @JavascriptInterface
    public String load(String key) {
        return prefs.getString(key, null);
    }

    @JavascriptInterface
    public void save(String key, String text) {
        prefs.edit().putString(key, text).apply();
    }

    @JavascriptInterface
    public String readSecret(String name) {
        return secrets.read(name);
    }

    @JavascriptInterface
    public void writeSecret(String name, String value) {
        secrets.write(name, value);
    }

    /** Writes the program to Downloads/TubeCAM, where a USB cable or a file manager can reach it. */
    @JavascriptInterface
    public boolean saveFile(String name, String text) {
        String safe = name.replaceAll("[^A-Za-z0-9._-]", "-");
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
        values.put(MediaStore.Downloads.MIME_TYPE, "text/plain");
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/TubeCAM");
        ContentResolver resolver = context.getContentResolver();
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) return false;
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) return false;
            out.write(text.getBytes(StandardCharsets.UTF_8));
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Could not save " + safe, e);
            resolver.delete(uri, null, null);
            return false;
        }
    }

    @JavascriptInterface
    public boolean copy(String text) {
        main.post(() -> {
            ClipboardManager clipboard = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(ClipData.newPlainText("G-code", text));
        });
        return true;
    }

    /**
     * Sends an HTTP request off the main thread and answers with
     * TubeHostReply(id, status, text, error); status 0 means nothing came back.
     */
    @JavascriptInterface
    public void request(int id, String url, String method, String headersJson, String body, int timeoutMs) {
        running.put(id, pool.submit(() -> {
            try {
                send(id, url, method, headersJson, body, timeoutMs);
            } finally {
                running.remove(id);
                open.remove(id);
            }
        }));
    }

    @JavascriptInterface
    public void cancel(int id) {
        HttpURLConnection connection = open.remove(id);
        if (connection != null) connection.disconnect();
        Future<?> task = running.remove(id);
        if (task != null) task.cancel(true);
    }

    private void send(int id, String url, String method, String headersJson, String body, int timeoutMs) {
        HttpURLConnection connection = null;
        try {
            URL target = new URL(url);
            if (!"https".equals(target.getProtocol()) && !"http".equals(target.getProtocol())) {
                reply(id, 0, "", "network: only http and https are allowed");
                return;
            }
            connection = (HttpURLConnection) target.openConnection();
            open.put(id, connection);
            connection.setRequestMethod(method);
            connection.setConnectTimeout(Math.min(timeoutMs, 20_000));
            connection.setReadTimeout(timeoutMs);
            JSONObject headers = new JSONObject(headersJson);
            for (Iterator<String> keys = headers.keys(); keys.hasNext(); ) {
                String key = keys.next();
                connection.setRequestProperty(key, headers.getString(key));
            }
            if (body != null && !body.isEmpty()) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            reply(id, status, read(stream), "");
        } catch (SocketTimeoutException e) {
            reply(id, 0, "", "timeout");
        } catch (Exception e) {
            if (!Thread.currentThread().isInterrupted()) reply(id, 0, "", "network: " + e.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String read(InputStream stream) throws java.io.IOException {
        if (stream == null) return "";
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[16 * 1024];
            int n;
            while ((n = in.read(chunk)) > 0) {
                if (out.size() + n > MAX_ANSWER) throw new java.io.IOException("answer too large");
                out.write(chunk, 0, n);
            }
            return out.toString("UTF-8");
        }
    }

    private void reply(int id, int status, String text, String error) {
        String call = "globalThis.TubeHostReply && TubeHostReply(" + id + "," + status + ","
            + JSONObject.quote(text) + "," + JSONObject.quote(error) + ")";
        main.post(() -> web.evaluateJavascript(call, null));
    }

    void shutdown() {
        for (HttpURLConnection connection : open.values()) connection.disconnect();
        pool.shutdownNow();
    }
}
