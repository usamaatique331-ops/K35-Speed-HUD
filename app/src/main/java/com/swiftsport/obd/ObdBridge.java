package com.swiftsport.obd;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Thin transport bridge between the web UI and an ELM327-style adapter.
 * All protocol logic lives in JavaScript; this class only moves bytes.
 *
 * JS -> Java : Android.listPaired / connectBt / connectWifi / request / disconnect / share
 * Java -> JS : window.__onNative({t:"connect"|"resp"|"perm"|"closed", ...})
 */
public class ObdBridge {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private final Activity act;
    private final WebView web;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private volatile Closeable link;
    private volatile InputStream in;
    private volatile OutputStream out;
    private volatile boolean connected;

    ObdBridge(Activity act, WebView web) {
        this.act = act;
        this.web = web;
    }

    // ---------------------------------------------------------------- helpers

    private void emit(final JSONObject o) {
        final String js = "window.__onNative && window.__onNative(" + o.toString() + ")";
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }

    private boolean hasBtPermission() {
        if (Build.VERSION.SDK_INT < 31) return true;
        return act.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    void onPermissionResult(boolean granted) {
        try {
            emit(new JSONObject().put("t", "perm").put("granted", granted));
        } catch (Exception ignored) {
        }
    }

    // ------------------------------------------------------------ JS-facing API

    @JavascriptInterface
    public void requestBtPermission() {
        if (hasBtPermission()) {
            onPermissionResult(true);
            return;
        }
        act.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (Build.VERSION.SDK_INT >= 31) {
                    act.requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, 42);
                }
            }
        });
    }

    /** JSON: {"ok":true,"devices":[{"name":..,"address":..}]} or {"ok":false,"error":"permission|nobt|off"} */
    @JavascriptInterface
    public String listPaired() {
        try {
            JSONObject res = new JSONObject();
            BluetoothManager bm = (BluetoothManager) act.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
            if (ad == null) return res.put("ok", false).put("error", "nobt").toString();
            if (!hasBtPermission()) return res.put("ok", false).put("error", "permission").toString();
            if (!ad.isEnabled()) return res.put("ok", false).put("error", "off").toString();
            JSONArray arr = new JSONArray();
            Set<BluetoothDevice> bonded = ad.getBondedDevices();
            for (BluetoothDevice d : bonded) {
                arr.put(new JSONObject().put("name", d.getName() == null ? d.getAddress() : d.getName())
                        .put("address", d.getAddress()));
            }
            return res.put("ok", true).put("devices", arr).toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"" + String.valueOf(e.getMessage()).replace('"', '\'') + "\"}";
        }
    }

    @JavascriptInterface
    public void connectBt(final String address) {
        disconnect();
        io.execute(new Runnable() {
            @Override
            @SuppressWarnings("deprecation")
            public void run() {
                try {
                    BluetoothManager bm = (BluetoothManager) act.getSystemService(Context.BLUETOOTH_SERVICE);
                    BluetoothAdapter ad = bm.getAdapter();
                    BluetoothDevice dev = ad.getRemoteDevice(address);
                    try {
                        ad.cancelDiscovery();
                    } catch (SecurityException ignored) {
                    }
                    BluetoothSocket sock = null;
                    try {
                        sock = dev.createRfcommSocketToServiceRecord(SPP_UUID);
                        sock.connect();
                    } catch (IOException first) {
                        // Many clone adapters only accept the hidden RFCOMM channel-1 socket
                        try {
                            if (sock != null) sock.close();
                        } catch (IOException ignored) {
                        }
                        sock = (BluetoothSocket) dev.getClass()
                                .getMethod("createRfcommSocket", int.class).invoke(dev, 1);
                        sock.connect();
                    }
                    attach(sock, sock.getInputStream(), sock.getOutputStream());
                    emit(new JSONObject().put("t", "connect").put("ok", true));
                } catch (Exception e) {
                    fail("connect", e);
                }
            }
        });
    }

    @JavascriptInterface
    public void connectWifi(final String host, final int port) {
        disconnect();
        io.execute(new Runnable() {
            @Override
            @SuppressWarnings("deprecation")
            public void run() {
                try {
                    Socket s = null;
                    ConnectivityManager cm = (ConnectivityManager) act.getSystemService(Context.CONNECTIVITY_SERVICE);
                    // The OBD dongle's Wi-Fi has no internet: explicitly use the Wi-Fi network,
                    // otherwise Android may send the traffic over mobile data.
                    if (cm != null) {
                        for (Network n : cm.getAllNetworks()) {
                            NetworkCapabilities c = cm.getNetworkCapabilities(n);
                            if (c != null && c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                                s = n.getSocketFactory().createSocket();
                                break;
                            }
                        }
                    }
                    if (s == null) s = new Socket();
                    s.connect(new InetSocketAddress(host, port), 6000);
                    s.setTcpNoDelay(true);
                    attach(s, s.getInputStream(), s.getOutputStream());
                    emit(new JSONObject().put("t", "connect").put("ok", true));
                } catch (Exception e) {
                    fail("connect", e);
                }
            }
        });
    }

    private void attach(Closeable c, InputStream i, OutputStream o) {
        link = c;
        in = i;
        out = o;
        connected = true;
    }

    private void fail(String what, Exception e) {
        try {
            emit(new JSONObject().put("t", what).put("ok", false)
                    .put("error", String.valueOf(e.getMessage())));
        } catch (Exception ignored) {
        }
    }

    /** Sends one command and answers (asynchronously) with everything up to the '>' prompt. */
    @JavascriptInterface
    public void request(final int id, final String cmd, final int timeoutMs) {
        io.execute(new Runnable() {
            @Override
            public void run() {
                JSONObject res = new JSONObject();
                try {
                    res.put("t", "resp").put("id", id);
                    if (!connected || in == null) {
                        emit(res.put("ok", false).put("error", "not connected"));
                        return;
                    }
                    while (in.available() > 0) in.read();               // drop stale bytes
                    out.write((cmd + "\r").getBytes("US-ASCII"));
                    out.flush();

                    StringBuilder sb = new StringBuilder();
                    long deadline = System.currentTimeMillis() + timeoutMs;
                    boolean prompt = false;
                    while (System.currentTimeMillis() < deadline) {
                        int n = in.available();
                        if (n > 0) {
                            byte[] buf = new byte[n];
                            int r = in.read(buf);
                            for (int k = 0; k < r; k++) {
                                char ch = (char) (buf[k] & 0xFF);
                                if (ch == '>') prompt = true;
                                else sb.append(ch);
                            }
                            if (prompt) break;
                        } else {
                            Thread.sleep(4);
                        }
                    }
                    emit(res.put("ok", prompt).put("data", sb.toString())
                            .put("error", prompt ? "" : "timeout"));
                } catch (Exception e) {
                    connected = false;
                    try {
                        emit(res.put("ok", false).put("error", String.valueOf(e.getMessage())));
                        emit(new JSONObject().put("t", "closed"));
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    @JavascriptInterface
    public void disconnect() {
        connected = false;
        try {
            if (link != null) link.close();
        } catch (IOException ignored) {
        }
        link = null;
        in = null;
        out = null;
    }

    @JavascriptInterface
    public void share(final String text) {
        act.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, text);
                act.startActivity(Intent.createChooser(i, "Share"));
            }
        });
    }
}
