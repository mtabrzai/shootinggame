package com.mtabrzai.shootinggame;

import android.content.Context;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Keeps looking for Balloon Blitz TVs on the local network until stopped (F18). */
public final class Discovery {
    public static final class Tv {
        public final String name, host;
        public final int port;
        private long seen;
        Tv(String name, String host, int port) { this.name = name; this.host = host; this.port = port; }
        String key() { return host + ":" + port + "/" + name; }
    }

    public interface Listener { void onTvs(List<Tv> tvs); }

    private static final int FORGET_MS = 6000;
    private final Context ctx;
    private final Listener listener;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile Thread thread;
    private volatile Network network;   // the Wi-Fi network, even when it has no internet
    private volatile String lastHost;   // the TV used last time is asked directly as well

    public Discovery(Context ctx, Listener listener) { this.ctx = ctx.getApplicationContext(); this.listener = listener; }

    public void setLastHost(String host) { lastHost = host; }
    public void setNetwork(Network n) { network = n; }

    public synchronized void start() {
        if (thread != null) return;
        Thread t = new Thread(this::run, "discovery");
        thread = t;
        t.start();
    }
    public synchronized void stop() {
        Thread t = thread;
        thread = null;
        if (t != null) t.interrupt();
    }
    private boolean running() { return thread == Thread.currentThread(); }

    private void run() {
        WifiManager wifi = (WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
        WifiManager.MulticastLock lock = wifi == null ? null : wifi.createMulticastLock("balloonblitz");
        if (lock != null) lock.acquire();
        Map<String, Tv> found = new LinkedHashMap<>();
        String reported = null;
        try {
            while (running()) {
                try (DatagramSocket s = new DatagramSocket()) {
                    Network n = network;
                    if (n != null) n.bindSocket(s);
                    s.setBroadcast(true);
                    s.setSoTimeout(250);
                    for (int round = 0; running() && n == network; round++) {
                        probe(s, round);
                        long until = System.currentTimeMillis() + 1000;
                        while (running() && System.currentTimeMillis() < until) receive(s, found);
                        String state = prune(found);
                        if (!state.equals(reported)) {
                            reported = state;
                            List<Tv> list = new ArrayList<>(found.values());
                            ui.post(() -> { if (thread != null) listener.onTvs(list); });
                        }
                    }
                } catch (IOException e) { // Wi-Fi is off or just changing: try again shortly
                    try { Thread.sleep(800); } catch (InterruptedException stop) { return; }
                }
            }
        } finally { if (lock != null) lock.release(); }
    }

    private void probe(DatagramSocket s, int round) throws IOException {
        send(s, InetAddress.getByName("255.255.255.255"));
        String last = lastHost;
        if (last != null) send(s, InetAddress.getByName(last));
        for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!ni.isUp() || ni.isLoopback() || ni.isPointToPoint()) continue;
            for (InterfaceAddress a : ni.getInterfaceAddresses()) {
                if (!(a.getAddress() instanceof Inet4Address)) continue;
                if (a.getBroadcast() != null) send(s, a.getBroadcast());
                // Many routers do not pass broadcasts between Wi-Fi devices, so now and then every
                // address next to ours is asked directly.
                if (round % 5 != 1 || !a.getAddress().isSiteLocalAddress()) continue;
                byte[] ip = a.getAddress().getAddress();
                int own = ip[3] & 255;
                for (int i = 1; i < 255 && running(); i++) {
                    if (i == own) continue;
                    ip[3] = (byte) i;
                    send(s, InetAddress.getByAddress(ip));
                }
            }
        }
    }

    private static void send(DatagramSocket s, InetAddress to) {
        byte[] probe = (MiniServer.DISCOVER_MAGIC + " 1").getBytes(StandardCharsets.UTF_8);
        try { s.send(new DatagramPacket(probe, probe.length, to, MiniServer.DISCOVERY_PORT)); }
        catch (IOException ignored) { /* this route is not available; another one may be */ }
    }

    private static void receive(DatagramSocket s, Map<String, Tv> found) {
        try {
            DatagramPacket p = new DatagramPacket(new byte[512], 512);
            s.receive(p);
            // BALLOONBLITZ 1 <ip> <port> <name...>; the sender's real address beats the one it guessed
            String[] f = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).split(" ", 5);
            if (f.length < 5 || !f[0].equals(MiniServer.REPLY_MAGIC) || !f[1].equals("1")) return;
            Tv tv = new Tv(f[4].trim(), p.getAddress().getHostAddress(), Integer.parseInt(f[3]));
            tv.seen = System.currentTimeMillis();
            found.put(tv.host + ":" + tv.port, tv);
        } catch (IOException | NumberFormatException ignored) { /* nothing heard this time, or not a TV */ }
    }

    private static String prune(Map<String, Tv> found) {
        StringBuilder state = new StringBuilder();
        for (Iterator<Tv> it = found.values().iterator(); it.hasNext(); ) {
            Tv tv = it.next();
            if (System.currentTimeMillis() - tv.seen > FORGET_MS) it.remove();
            else state.append(tv.key()).append('\n');
        }
        return state.toString();
    }
}
