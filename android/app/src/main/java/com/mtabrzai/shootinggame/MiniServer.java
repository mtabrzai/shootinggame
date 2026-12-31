package com.mtabrzai.shootinggame;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The game server that runs inside the TV app: HTTP static files + WebSocket game protocol + UDP
 * discovery + 60 Hz simulation. Mirrors server.js. Only java.* classes that exist on Android 7.0
 * (API 24), so it also runs on a plain JVM through main() for the tests.
 */
public class MiniServer {
    /** Preferred TCP port, and the UDP discovery port. A fixed number keeps manual connection easy. */
    public static final int PORT = 8772;
    public static final int DISCOVERY_PORT = 8772;
    public static final String DISCOVER_MAGIC = "BALLOONBLITZ_DISCOVER";
    public static final String REPLY_MAGIC = "BALLOONBLITZ";
    public static final String ROOM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    private static final int HEARTBEAT_MS = 5000;  // ping every client this often...
    private static final int DEAD_MS = 16000;      // ...and drop it after this much silence
    private static final int MAX_QUEUE = 400;      // undelivered messages before a client is given up
    private static final int MAX_CONNECTIONS = 48;
    private static final int MAX_MESSAGE = 4096;
    private static final int REPLACED = 4000;      // close code: the same player connected again

    public interface AssetSource {
        /** @return stream for a path like "/index.html", or null if there is no such file */
        InputStream open(String path) throws IOException;
    }

    public static class FileAssetSource implements AssetSource {
        private final File root;
        public FileAssetSource(File root) { this.root = root; }
        @Override
        public InputStream open(String path) throws IOException {
            File f = new File(root, path);
            if (!f.getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator) || !f.isFile()) return null;
            return new FileInputStream(f);
        }
    }

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put(".html", "text/html; charset=utf-8");
        MIME.put(".js", "text/javascript; charset=utf-8");
        MIME.put(".css", "text/css; charset=utf-8");
        MIME.put(".json", "application/json");
        MIME.put(".png", "image/png");
        MIME.put(".jpg", "image/jpeg");
        MIME.put(".svg", "image/svg+xml");
        MIME.put(".ico", "image/x-icon");
        MIME.put(".woff2", "font/woff2");
        MIME.put(".txt", "text/plain; charset=utf-8");
    }

    private final AssetSource assets;
    private final String tvName;
    private final ServerSocket serverSocket;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ScheduledExecutorService ticker = Executors.newSingleThreadScheduledExecutor();
    private final AtomicInteger connections = new AtomicInteger();
    private final SecureRandom random = new SecureRandom();
    private final Game game;                                          // also the lock for everything below
    private final Map<Integer, Client> clients = new LinkedHashMap<>(); // player id -> connection
    private final StringBuilder frameText = new StringBuilder(4096);
    private volatile boolean running = true;
    private volatile DatagramSocket udp;
    private volatile String address = "";
    private long lastNanos, lastBeat;
    private int tick;

    /** @param lastRoom a recent room code to go on with, so phones find their way back after a restart; or null */
    public MiniServer(AssetSource assets, String tvName, int port, String lastRoom, int best, Game.BestStore store) throws IOException {
        this.assets = assets;
        this.tvName = tvName == null || tvName.trim().isEmpty() ? "TV" : tvName.trim();
        this.serverSocket = new ServerSocket(port, 50); // all interfaces: phones connect over the LAN
        StringBuilder code = new StringBuilder(4);
        for (int i = 0; i < 4; i++) code.append(ROOM_ALPHABET.charAt(random.nextInt(ROOM_ALPHABET.length())));
        boolean again = lastRoom != null && lastRoom.matches("[" + ROOM_ALPHABET + "]{4}");
        this.game = new Game(again ? lastRoom : code.toString(), best, store, random.nextInt());
        this.address = lanIp(null) + ":" + getPort();
        startDiscovery();
        lastNanos = System.nanoTime();
        ticker.scheduleAtFixedRate(this::tick, 16667, 16667, TimeUnit.MICROSECONDS);
        pool.execute(this::acceptLoop);
    }

    /** Starts on the usual port, or on any free one when another app already has it. */
    public static MiniServer open(AssetSource assets, String tvName, String lastRoom, int best, Game.BestStore store) throws IOException {
        try { return new MiniServer(assets, tvName, PORT, lastRoom, best, store); }
        catch (IOException taken) { return new MiniServer(assets, tvName, 0, lastRoom, best, store); }
    }

    public int getPort() { return serverSocket.getLocalPort(); }
    public String getRoom() { return game.room; }
    /** "ip:port" as phones see it. */
    public String getAddress() { return address; }

    /** Pauses a running game, e.g. when the TV app goes to the background. */
    public void pauseGame(String why) { synchronized (game) { game.pause(why); } }

    public void stop() {
        running = false;
        ticker.shutdownNow();
        try { serverSocket.close(); } catch (IOException ignored) {}
        DatagramSocket u = udp;
        if (u != null) u.close();
        List<Client> all;
        synchronized (game) { all = new ArrayList<>(clients.values()); clients.clear(); }
        for (Client c : all) c.kill();
        pool.shutdownNow();
    }

    // ---------------------------------------------------------------- 60 Hz loop

    private void tick() {
        try {
            long t = System.nanoTime();
            double dt = Math.min((t - lastNanos) / 1e6, 100);
            lastNanos = t;
            tick++;
            synchronized (game) {
                game.step(dt);
                List<String> events = game.drain();
                byte[] lobby = game.lobbyDirty ? Ws.text(game.lobby()) : null;
                game.lobbyDirty = false;
                frameText.setLength(0);
                game.frame(frameText);
                byte[] frame = Ws.text(frameText.toString());
                List<byte[]> packed = new ArrayList<>(events.size());
                for (String e : events) packed.add(Ws.text(e));
                // Nothing here waits for the network: each client has its own writer thread, so one
                // phone with bad Wi-Fi can never freeze the game for everybody else.
                for (Client c : clients.values()) {
                    // the TV draws every tick; phones only need the numbers, 30 a second is plenty
                    if (c.player.is("display") || tick % 2 == 0) c.offerFrame(frame);
                    if (lobby != null) c.enqueue(lobby);
                    for (byte[] e : packed) c.enqueue(e);
                }
            }
            if (t - lastBeat > HEARTBEAT_MS * 1000000L) { lastBeat = t; heartbeat(); }
        } catch (Throwable e) { // an exception would silently cancel the ticker
            e.printStackTrace();
        }
    }

    private void heartbeat() {
        String addr = lanIp(null) + ":" + getPort(); // follows the TV when Wi-Fi comes up late or changes
        byte[] moved = addr.equals(address) ? null : Ws.text(Json.write(Game.map("t", "addr", "addr", addr)));
        address = addr;
        byte[] ping = Ws.frame(0x9, new byte[0]);
        synchronized (game) {
            for (Client c : clients.values()) {
                c.enqueue(ping);
                if (moved != null && c.player.is("display")) c.enqueue(moved);
            }
        }
    }

    // ---------------------------------------------------------------- LAN discovery

    private void startDiscovery() {
        try {
            DatagramSocket u = new DatagramSocket(null);
            u.setReuseAddress(true);
            u.bind(new InetSocketAddress(DISCOVERY_PORT));
            udp = u;
        } catch (Exception e) {
            System.err.println("UDP discovery unavailable: " + e.getMessage());
            return;
        }
        pool.execute(() -> {
            byte[] buf = new byte[512];
            DatagramSocket u = udp;
            while (running && !u.isClosed()) {
                try {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    u.receive(p);
                    String s = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                    if (!s.startsWith(DISCOVER_MAGIC)) continue;
                    // the room code is never part of this reply (F24)
                    byte[] data = (REPLY_MAGIC + " 1 " + lanIp(p.getAddress()) + " " + getPort() + " " + tvName).getBytes(StandardCharsets.UTF_8);
                    u.send(new DatagramPacket(data, data.length, p.getAddress(), p.getPort()));
                } catch (IOException e) {
                    if (running && !u.isClosed()) pauseBriefly(200);
                }
            }
        });
    }

    /** Our IPv4 address as seen by peer, else the most likely LAN address of this device. */
    static String lanIp(InetAddress peer) {
        if (peer != null) {
            try (DatagramSocket s = new DatagramSocket()) {
                s.connect(peer, 9); // sends nothing; asks the routing table which address we would use
                InetAddress a = s.getLocalAddress();
                if (a instanceof Inet4Address && !a.isAnyLocalAddress()) return a.getHostAddress();
            } catch (Exception ignored) {}
        }
        String best = "127.0.0.1";
        int bestRank = 0;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName();
                int rank = name.startsWith("wlan") || name.startsWith("eth") || name.startsWith("en") ? 3
                        : name.startsWith("p2p") || name.startsWith("tun") || name.startsWith("rmnet") || name.startsWith("dummy") ? 1 : 2;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && !a.isLinkLocalAddress() && rank > bestRank) { bestRank = rank; best = a.getHostAddress(); }
                }
            }
        } catch (Exception ignored) {}
        return best;
    }

    // ---------------------------------------------------------------- HTTP

    private void acceptLoop() {
        while (running) {
            Socket s;
            try { s = serverSocket.accept(); }
            catch (IOException e) { if (running) pauseBriefly(50); continue; }
            if (connections.incrementAndGet() > MAX_CONNECTIONS) { connections.decrementAndGet(); close(s); continue; }
            try {
                pool.execute(() -> {
                    try { handle(s); }
                    catch (Exception ignored) { /* connection dropped or malformed request */ }
                    finally { close(s); connections.decrementAndGet(); }
                });
            } catch (RuntimeException shuttingDown) { connections.decrementAndGet(); close(s); }
        }
    }

    private static void close(Socket s) { try { s.close(); } catch (IOException ignored) {} }
    private static void pauseBriefly(long ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }

    private void handle(Socket s) throws Exception {
        s.setTcpNoDelay(true);
        s.setSoTimeout(10000);
        InputStream in = new BufferedInputStream(s.getInputStream());
        OutputStream out = s.getOutputStream();
        String[] request = readLine(in).split(" ");
        if (request.length < 2) return;
        Map<String, String> headers = new HashMap<>();
        for (String line; !(line = readLine(in)).isEmpty(); ) {
            int i = line.indexOf(':');
            if (i > 0) headers.put(line.substring(0, i).trim().toLowerCase(Locale.ROOT), line.substring(i + 1).trim());
            if (headers.size() > 100) return;
        }
        boolean head = request[0].equals("HEAD");
        String path = request[1].split("[?#]", 2)[0];
        if (!head && !request[0].equals("GET")) { respond(out, 405, "text/plain", utf8("method not allowed"), false); return; }
        if (path.equals("/ws") && "websocket".equalsIgnoreCase(headers.get("upgrade"))) { webSocket(s, in, out, headers); return; }
        if (path.equals("/healthz")) {
            int n;
            synchronized (game) { n = game.players.size(); }
            respond(out, 200, "application/json", utf8("{\"ok\":true,\"rooms\":1,\"players\":" + n + "}"), head);
            return;
        }
        if (path.equals("/")) path = "/index.html";
        if (path.equals("/remote")) path = "/remote.html";
        try { path = java.net.URLDecoder.decode(path.replace("+", "%2B"), "UTF-8"); }
        catch (IllegalArgumentException e) { respond(out, 400, "text/plain", utf8("bad request"), head); return; }
        if (path.contains("..") || path.indexOf('\0') >= 0) { respond(out, 403, "text/plain", utf8("forbidden"), head); return; }
        InputStream file = null;
        try { file = assets.open(path); } catch (IOException ignored) {}
        if (file == null) { respond(out, 404, "text/plain", utf8("not found"), head); return; }
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        try { for (int n; (n = file.read(buf)) != -1; ) body.write(buf, 0, n); } finally { file.close(); }
        int dot = path.lastIndexOf('.');
        String mime = dot < 0 ? null : MIME.get(path.substring(dot).toLowerCase(Locale.ROOT));
        respond(out, 200, mime == null ? "application/octet-stream" : mime, body.toByteArray(), head);
    }

    private static byte[] utf8(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    private static void respond(OutputStream out, int code, String mime, byte[] body, boolean head) throws IOException {
        String reason = code == 200 ? "OK" : code == 400 ? "Bad Request" : code == 403 ? "Forbidden" : code == 405 ? "Method Not Allowed" : "Not Found";
        ByteArrayOutputStream b = new ByteArrayOutputStream(body.length + 256);
        b.write(utf8("HTTP/1.1 " + code + " " + reason + "\r\nContent-Type: " + mime + "\r\nContent-Length: " + body.length
                + "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"));
        if (!head) b.write(body);
        b.writeTo(out);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(128);
        for (int c; (c = in.read()) != '\n'; ) {
            if (c == -1) throw new EOFException();
            if (c != '\r') b.write(c);
            if (b.size() > 16384) throw new IOException("header too large");
        }
        return b.toString("UTF-8");
    }

    // ---------------------------------------------------------------- WebSocket clients

    /** One connected screen or phone. The connection's own thread reads; a second one writes. */
    private static final class Client {
        final Socket sock;
        private final OutputStream out;
        private final ArrayDeque<byte[]> queue = new ArrayDeque<>();
        private byte[] frame;          // newest undelivered game state; a slow client just skips older ones
        private boolean open = true;
        Game.Player player;            // guarded by the game lock

        Client(Socket sock, OutputStream out) { this.sock = sock; this.out = out; }

        void send(Map<String, Object> m) { enqueue(Ws.text(Json.write(m))); }
        void enqueue(byte[] data) {
            synchronized (queue) {
                if (!open) return;
                if (queue.size() < MAX_QUEUE) { queue.add(data); queue.notifyAll(); return; }
            }
            kill();
        }
        void offerFrame(byte[] data) {
            synchronized (queue) { if (open) { frame = data; queue.notifyAll(); } }
        }
        /** Delivers what is queued, says goodbye (code 0 = no reason given) and hangs up. */
        void finish(int code) {
            synchronized (queue) {
                if (!open) return;
                open = false;
                frame = null;
                queue.add(Ws.frame(0x8, code == 0 ? new byte[0] : new byte[]{(byte) (code >> 8), (byte) code}));
                queue.notifyAll();
            }
        }
        void kill() {
            synchronized (queue) { open = false; frame = null; queue.clear(); queue.notifyAll(); }
            close(sock);
        }
        void writeLoop() {
            try {
                while (true) {
                    byte[] next;
                    synchronized (queue) {
                        while (open && queue.isEmpty() && frame == null) queue.wait();
                        next = queue.poll();
                        if (next == null) { next = frame; frame = null; }
                    }
                    if (next == null) break;
                    out.write(next);
                    out.flush();
                }
            } catch (IOException | InterruptedException e) {
                // the reader notices the closed socket and cleans up
            } finally { kill(); }
        }
    }

    private void webSocket(Socket s, InputStream in, OutputStream out, Map<String, String> headers) throws Exception {
        String key = headers.get("sec-websocket-key");
        if (key == null) { respond(out, 400, "text/plain", utf8("bad request"), false); return; }
        byte[] sha = MessageDigest.getInstance("SHA-1").digest(utf8(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
        out.write(utf8("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
                + Ws.base64(sha) + "\r\n\r\n"));
        out.flush();

        Client client = new Client(s, out);
        pool.execute(client::writeLoop);
        ByteArrayOutputStream message = new ByteArrayOutputStream();
        try {
            s.setSoTimeout(8000); // must introduce itself first; hello() then relaxes this to DEAD_MS
            while (running) {
                Ws.Frame f = Ws.read(in, MAX_MESSAGE);
                if (f == null || f.opcode == 0x8) break;
                if (f.opcode == 0x9) client.enqueue(Ws.frame(0xA, f.payload));
                if (f.opcode > 0x2) continue;
                if (f.opcode != 0x0) message.reset();
                message.write(f.payload, 0, f.payload.length);
                if (message.size() > MAX_MESSAGE) break;
                if (f.fin) { onMessage(client, message.toString("UTF-8")); message.reset(); }
            }
        } finally {
            synchronized (game) {
                Game.Player p = client.player;
                if (p != null && clients.get(p.id) == client) { clients.remove(p.id); game.leave(p.id); }
            }
            client.finish(0);
            pauseBriefly(50); // lets the goodbye go out before handle() closes the socket
        }
    }

    private void onMessage(Client client, String text) throws IOException {
        Map<String, Object> m;
        try { m = Json.obj(Json.parse(text)); } catch (RuntimeException junk) { return; }
        if (m == null) return;
        String t = Json.str(m.get("t"));
        if ("ping".equals(t)) { client.send(Game.map("t", "pong", "ts", m.get("ts"))); return; }
        if ("hello".equals(t)) { hello(client, m); return; }
        synchronized (game) {
            Game.Player p = client.player;
            if (p == null || p.is("spectator")) return;
            if ("tilt".equals(t)) game.setAim(p.id, Json.num(m.get("a")), Json.truthy(m.get("m")));
            else if ("shoot".equals(t)) game.shoot(p.id, Json.num(m.get("a")));
            else if ("a".equals(t)) {
                String a = String.valueOf(m.get("a"));
                switch (a) {
                    case "start": case "restart": game.start(); break;
                    case "pause": game.togglePause(); break;
                    case "resume": game.resume(); break;
                    case "lobby": game.toLobby(); break;
                    case "mute": game.setMuted(!game.muted); break;
                    case "music": game.setMusic(!game.music); break;
                    default: break;
                }
            }
        }
    }

    private void hello(Client client, Map<String, Object> m) throws IOException {
        boolean display = "display".equals(m.get("role"));
        String wanted = m.get("room") == null ? "" : String.valueOf(m.get("room")).toUpperCase(Locale.ROOT).trim();
        // The TV itself always gets in; everybody else needs the code on the screen.
        if (!wanted.equals(game.room) && !(display && client.sock.getInetAddress().isLoopbackAddress())) {
            refuse(client, "room", "No room " + (wanted.length() > 8 ? wanted.substring(0, 8) : wanted));
            return;
        }
        byte[] rnd = new byte[8];
        random.nextBytes(rnd);
        StringBuilder fresh = new StringBuilder(16);
        for (byte b : rnd) fresh.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        Client old;
        synchronized (game) {
            if (client.player != null) return;
            Game.Player p = game.join(display ? "display" : "remote", display ? tvName : Json.str(m.get("name")), Json.str(m.get("tok")), fresh.toString());
            if (p == null) { old = null; }
            else {
                client.send(Game.map("t", "welcome", "room", game.room, "you", p.id, "role", p.role, "tok", p.tok, "name", p.name,
                        "w", Game.W, "h", Game.H, "tv", tvName, "muted", game.muted, "music", game.music, "best", game.best,
                        "phase", game.phase, "addr", display ? address : null));
                client.enqueue(Ws.text(game.lobby()));
                client.player = p;
                old = clients.put(p.id, client);
            }
        }
        if (client.player == null) { refuse(client, "full", "The room is full"); return; }
        client.sock.setSoTimeout(DEAD_MS); // pings go out every HEARTBEAT_MS, so a live client is never this quiet
        if (old != null && old != client) old.finish(REPLACED);
    }

    private static void refuse(Client client, String code, String msg) {
        pauseBriefly(400); // slows code guessing
        client.send(Game.map("t", "err", "code", code, "msg", msg));
        client.finish(0);
    }

    /** Minimal WebSocket framing. */
    static final class Ws {
        static final class Frame { boolean fin; int opcode; byte[] payload; }

        /** @return the next frame, or null when the other side closed the connection */
        static Frame read(InputStream in, int max) throws IOException {
            int b0 = in.read();
            if (b0 == -1) return null;
            int b1 = readByte(in);
            Frame f = new Frame();
            f.fin = (b0 & 0x80) != 0;
            f.opcode = b0 & 0x0F;
            long len = b1 & 0x7F;
            if (len == 126) len = ((long) readByte(in) << 8) | readByte(in);
            else if (len == 127) { len = 0; for (int i = 0; i < 8; i++) len = (len << 8) | readByte(in); }
            if (len < 0 || len > max) throw new IOException("frame too large");
            byte[] mask = new byte[4];
            boolean masked = (b1 & 0x80) != 0;
            if (masked) readFully(in, mask);
            f.payload = new byte[(int) len];
            readFully(in, f.payload);
            if (masked) for (int i = 0; i < f.payload.length; i++) f.payload[i] ^= mask[i & 3];
            return f;
        }
        private static int readByte(InputStream in) throws IOException {
            int b = in.read();
            if (b == -1) throw new EOFException();
            return b;
        }
        private static void readFully(InputStream in, byte[] buf) throws IOException {
            for (int off = 0; off < buf.length; ) {
                int n = in.read(buf, off, buf.length - off);
                if (n == -1) throw new EOFException();
                off += n;
            }
        }

        static byte[] text(String s) { return frame(0x1, utf8(s)); }
        /** A complete, unmasked server frame, ready to be written to any number of clients. */
        static byte[] frame(int opcode, byte[] payload) {
            int len = payload.length, head = len < 126 ? 2 : len < 65536 ? 4 : 10;
            byte[] f = new byte[head + len];
            f[0] = (byte) (0x80 | opcode);
            if (head == 2) f[1] = (byte) len;
            else if (head == 4) { f[1] = 126; f[2] = (byte) (len >> 8); f[3] = (byte) len; }
            else { f[1] = 127; for (int i = 0; i < 4; i++) f[9 - i] = (byte) (len >> (8 * i)); }
            System.arraycopy(payload, 0, f, head, len);
            return f;
        }

        /** java.util.Base64 only exists from Android 8 (API 26); Fire OS 5 and 6 are older. */
        static String base64(byte[] d) {
            String abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            StringBuilder b = new StringBuilder((d.length + 2) / 3 * 4);
            for (int i = 0; i < d.length; i += 3) {
                int left = d.length - i;
                int v = (d[i] & 255) << 16 | (left > 1 ? (d[i + 1] & 255) << 8 : 0) | (left > 2 ? d[i + 2] & 255 : 0);
                b.append(abc.charAt(v >> 18)).append(abc.charAt(v >> 12 & 63))
                        .append(left > 1 ? abc.charAt(v >> 6 & 63) : '=').append(left > 2 ? abc.charAt(v & 63) : '=');
            }
            return b.toString();
        }
    }

    // ---------------------------------------------------------------- JVM entry point (tests / dev)
    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : PORT;
        File web = new File(args.length > 1 ? args[1] : "public");
        MiniServer server = new MiniServer(new FileAssetSource(web), args.length > 2 ? args[2] : "Dev TV", port, System.getenv("ROOM"), 0, null);
        System.out.println("Balloon Blitz server  room=" + server.getRoom() + "\n  TV screen:  http://localhost:" + server.getPort()
                + "/\n  Phone:      http://" + server.getAddress() + "/remote?room=" + server.getRoom());
        Thread.currentThread().join();
    }
}
