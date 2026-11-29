package com.mtabrzai.shootinggame;

import android.content.Context;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** UDP broadcast discovery of Balloon Blitz TVs on the LAN. */
public final class Discovery {
    public static class Tv {
        public final String name, ip;
        public final int port;
        Tv(String name, String ip, int port) { this.name = name; this.ip = ip; this.port = port; }
        public String toString() { return name + "  (" + ip + ":" + port + ")"; }
    }

    public interface Callback { void onResult(List<Tv> tvs); }

    public static void discover(Context ctx, Callback cb) {
        new Thread(() -> {
            List<Tv> out = new ArrayList<>();
            WifiManager wifi = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            WifiManager.MulticastLock lock = null;
            DatagramSocket sock = null;
            try {
                if (wifi != null) {
                    lock = wifi.createMulticastLock("balloonblitz");
                    lock.setReferenceCounted(true);
                    lock.acquire();
                }
                sock = new DatagramSocket();
                sock.setBroadcast(true);
                sock.setSoTimeout(400);
                byte[] probe = (MiniServer.DISCOVER_MAGIC + " 1").getBytes("UTF-8");
                List<InetAddress> targets = new ArrayList<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                try {
                    if (wifi != null) {
                        DhcpInfo dhcp = wifi.getDhcpInfo();
                        if (dhcp != null && dhcp.ipAddress != 0) {
                            int ip = dhcp.ipAddress;
                            int mask = dhcp.netmask;
                            if (mask != 0) {
                                int broadcast = (ip & mask) | ~mask;
                                targets.add(InetAddress.getByAddress(new byte[]{
                                        (byte) (broadcast & 0xFF), (byte) ((broadcast >> 8) & 0xFF),
                                        (byte) ((broadcast >> 16) & 0xFF), (byte) ((broadcast >> 24) & 0xFF)}));
                            }
                        }
                    }
                } catch (Exception ignored) {}
                long deadline = System.currentTimeMillis() + 1800;
                Map<String, Tv> seen = new LinkedHashMap<>();
                while (System.currentTimeMillis() < deadline) {
                    for (InetAddress t : targets) {
                        try { sock.send(new DatagramPacket(probe, probe.length, t, MiniServer.DISCOVERY_PORT)); } catch (Exception ignored) {}
                    }
                    long sliceEnd = Math.min(deadline, System.currentTimeMillis() + 400);
                    while (System.currentTimeMillis() < sliceEnd) {
                        try {
                            byte[] buf = new byte[512];
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            sock.receive(p);
                            String s = new String(p.getData(), 0, p.getLength(), "UTF-8");
                            // BALLOONBLITZ 1 <ip> <port> <name...>
                            if (s.startsWith(MiniServer.REPLY_MAGIC + " 1 ")) {
                                String[] parts = s.split(" ", 5);
                                if (parts.length >= 5) {
                                    String key = parts[2] + ":" + parts[3];
                                    seen.putIfAbsent(key, new Tv(parts[4], parts[2], Integer.parseInt(parts[3])));
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                }
                out.addAll(seen.values());
            } catch (Exception ignored) {
            } finally {
                try { if (lock != null) lock.release(); } catch (Exception ignored) {}
                try { if (sock != null) sock.close(); } catch (Exception ignored) {}
            }
            final List<Tv> result = out;
            new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> cb.onResult(result));
        }).start();
    }
}
