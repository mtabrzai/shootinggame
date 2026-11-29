package com.mtabrzai.shootinggame;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.Base64;

/**
 * Balloon Blitz in-process server for the Fire TV app: HTTP static + WebSocket game protocol
 * + UDP discovery responder + 60 Hz simulation. Pure Java — also runs on a plain JVM via main()
 * (mirrors server.js). No Android imports so it compiles/tests with javac alone.
 */
public class MiniServer {
    public static final int DISCOVERY_PORT = 8772;
    public static final String DISCOVER_MAGIC = "BALLOONBLITZ_DISCOVER";
    public static final String REPLY_MAGIC = "BALLOONBLITZ";
    public static final String ROOM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    public interface AssetSource {
        /** @return stream for path like "/index.html" or null if missing */
        InputStream open(String path) throws IOException;
    }

    public static class FileAssetSource implements AssetSource {
        private final File root;
        public FileAssetSource(File root) { this.root = root; }
        public InputStream open(String path) throws IOException {
            File f = new File(root, path);
            String canon = f.getCanonicalPath();
            if (!canon.startsWith(root.getCanonicalPath())) return null;
            if (!f.isFile()) return null;
            return new FileInputStream(f);
        }
    }

    public static class WsClient implements Game.WsSink {
        final Socket sock;
        final OutputStream out;
        Game game;
        Game.Player player;
        volatile boolean open = true;
        WsClient(Socket sock, OutputStream out) { this.sock = sock; this.out = out; }
        public synchronized void send(String s) {
            if (!open) return;
            try { Ws.writeText(out, s); out.flush(); }
            catch (IOException e) { open = false; }
        }
        public void close() {
            open = false;
            try { Ws.writeFrame(out, (byte) 0x8, new byte[0]); out.flush(); } catch (IOException ignored) {}
            try { sock.close(); } catch (IOException ignored) {}
        }
    }

    private static final Map<String, String> MIME = new LinkedHashMap<>();
    static {
        MIME.put(".html", "text/html; charset=utf-8");
        MIME.put(".js", "text/javascript; charset=utf-8");
        MIME.put(".css", "text/css; charset=utf-8");
        MIME.put(".json", "application/json");
        MIME.put(".png", "image/png");
        MIME.put(".jpg", "image/jpeg");
        MIME.put(".svg", "image/svg+xml");
        MIME.put(".ico", "image/x-icon");
    }

    private final AssetSource assets;
    private final String tvName;
    private final ServerSocket serverSocket;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ScheduledExecutorService tick = Executors.newSingleThreadScheduledExecutor();
    private final Map<String, Game> games = new ConcurrentHashMap<>();
    private final Game game;
    private final String room;
    private volatile boolean running = true;
    private DatagramSocket udp;
    private int nextPlayerId = 2;
    private Game.BestStore bestStore;

    public MiniServer(AssetSource assets, String tvName, int port, Game.BestStore bestStore, int best) throws IOException {
        this.assets = assets;
        this.tvName = tvName;
        this.bestStore = bestStore;
        this.serverSocket = new ServerSocket(port, 50, null); // all interfaces (LAN)
        this.room = newRoom();
        this.game = new Game(room, best, bestStore);
        games.put(room, game);
        startDiscovery();
        startTick();
        pool.submit(this::acceptLoop);
    }

    public int getPort() { return serverSocket.getLocalPort(); }
    public String getRoom() { return room; }
    public String getName() { return tvName; }
    public Game getGame() { return game; }

    public void stop() {
        running = false;
        tick.shutdownNow();
        pool.shutdownNow();
        try { serverSocket.close(); } catch (IOException ignored) {}
        try { if (udp != null) udp.close(); } catch (Exception ignored) {}
    }

    private String newRoom() {
        Random r = new Random();
        for (int i = 0; i < 100; i++) {
            StringBuilder b = new StringBuilder(4);
            for (int j = 0; j < 4; j++) b.append(ROOM_ALPHABET.charAt(r.nextInt(ROOM_ALPHABET.length())));
            if (!games.containsKey(b.toString())) return b.toString();
        }
        return "TV" + r.nextInt(100);
    }

    private void startTick() {
        tick.scheduleAtFixedRate(() -> {
            try { game.tickStep(16); } catch (Throwable t) { t.printStackTrace(); }
        }, 16, 16, TimeUnit.MILLISECONDS);
    }

    private void startDiscovery() {
        try {
            udp = new DatagramSocket(null);
            udp.setReuseAddress(true);
            udp.bind(new InetSocketAddress(DISCOVERY_PORT));
            udp.setBroadcast(true);
            pool.submit(() -> {
                byte[] buf = new byte[1024];
                while (running) {
                    try {
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        udp.receive(p);
                        String s = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                        if (s.startsWith(DISCOVER_MAGIC)) {
                            String ip = localIp();
                            String reply = REPLY_MAGIC + " 1 " + ip + " " + getPort() + " " + tvName;
                            byte[] data = reply.getBytes(StandardCharsets.UTF_8);
                            udp.send(new DatagramPacket(data, data.length, p.getAddress(), p.getPort()));
                        }
                    } catch (Exception ignored) {}
                }
            });
        } catch (Exception e) {
            System.err.println("UDP discovery unavailable: " + e.getMessage());
        }
    }

    private static String localIp() {
        try {
            Enumeration<NetworkInterface> nis = NetworkInterface.getNetworkInterfaces();
            while (nis != null && nis.hasMoreElements()) {
                NetworkInterface ni = nis.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (!a.isLoopbackAddress() && a.getAddress().length == 4) return a.getHostAddress();
                }
            }
        } catch (Exception ignored) {}
        return "127.0.0.1";
    }

    private void acceptLoop() {
        while (running) {
            try {
                Socket s = serverSocket.accept();
                s.setTcpNoDelay(true);
                pool.submit(() -> handle(s));
            } catch (IOException e) {
                if (running) e.printStackTrace();
            }
        }
    }

    private void handle(Socket s) {
        try {
            s.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream());
            String requestLine = readLine(in);
            if (requestLine == null) { s.close(); return; }
            String[] parts = requestLine.split(" ");
            String method = parts[0];
            String target = parts.length > 1 ? parts[1] : "/";
            Map<String, String> headers = new LinkedHashMap<>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int i = line.indexOf(':');
                if (i > 0) headers.put(line.substring(0, i).trim().toLowerCase(), line.substring(i + 1).trim());
            }
            String path = target.split("\\?")[0];
            String query = target.contains("?") ? target.substring(target.indexOf('?') + 1) : "";

            if ("websocket".equalsIgnoreCase(headers.getOrDefault("upgrade", "")) && path.equals("/ws")) {
                wsHandshake(s, in, out, headers);
                return;
            }

            if (path.equals("/healthz")) {
                writeResponse(out, 200, "application/json", "{\"ok\":true,\"rooms\":1}");
                s.close();
                return;
            }
            serveStatic(out, method, path);
            s.close();
        } catch (Exception e) {
            try { s.close(); } catch (IOException ignored) {}
        }
    }

    private void serveStatic(OutputStream out, String method, String path) throws IOException {
        if (path.equals("/")) path = "/index.html";
        if (path.equals("/remote")) path = "/remote.html";
        String decoded;
        try { decoded = java.net.URLDecoder.decode(path, StandardCharsets.UTF_8.name()); }
        catch (Exception e) { writeResponse(out, 400, "text/plain", "bad request"); return; }
        if (decoded.contains("..") || decoded.contains("\0")) { writeResponse(out, 403, "text/plain", "forbidden"); return; }
        InputStream is = null;
        try { is = assets.open(decoded); } catch (IOException ignored) {}
        if (is == null) { writeResponse(out, 404, "text/plain", "not found"); return; }
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
        is.close();
        String ext = decoded.contains(".") ? decoded.substring(decoded.lastIndexOf('.')) : "";
        String mime = MIME.getOrDefault(ext.toLowerCase(), "application/octet-stream");
        writeResponse(out, 200, mime, bos.toByteArray());
    }

    private void writeResponse(OutputStream out, int code, String mime, String body) throws IOException {
        writeResponse(out, code, mime, body.getBytes(StandardCharsets.UTF_8));
    }

    private void writeResponse(OutputStream out, int code, String mime, byte[] body) throws IOException {
        String reason = code == 200 ? "OK" : code == 400 ? "Bad Request" : code == 403 ? "Forbidden" : "Not Found";
        String head = "HTTP/1.1 " + code + " " + reason + "\r\n" +
                "Content-Type: " + mime + "\r\n" +
                "Content-Length: " + body.length + "\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int c, prev = -1;
        while ((c = in.read()) != -1) {
            if (c == '\n') {
                byte[] b = bos.toByteArray();
                int len = b.length;
                if (len > 0 && b[len - 1] == '\r') len--;
                return new String(b, 0, len, StandardCharsets.UTF_8);
            }
            bos.write(c);
            prev = c;
            if (bos.size() > 16384) throw new IOException("header too large");
        }
        if (bos.size() == 0) return null;
        return bos.toString(StandardCharsets.UTF_8.name());
    }

    // ---------------- WebSocket ----------------

    private void wsHandshake(Socket s, InputStream in, OutputStream out, Map<String, String> headers) throws Exception {
        String key = headers.get("sec-websocket-key");
        if (key == null) { s.close(); return; }
        String accept = Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.UTF_8)));
        String resp = "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.UTF_8));
        out.flush();

        WsClient client = new WsClient(s, out);
        game.addSink(client);
        ByteArrayOutputStream frag = null;
        try {
            while (running && client.open) {
                Ws.Frame f = Ws.readFrame(in);
                if (f == null) break;
                switch (f.opcode) {
                    case 0x8: client.close(); break;
                    case 0x9: Ws.writeFrame(out, (byte) 0xA, f.payload); out.flush(); break;
                    case 0x1:
                    case 0x0:
                        if (f.opcode == 0x1) frag = new ByteArrayOutputStream();
                        if (frag != null) frag.write(f.payload);
                        if (f.fin) {
                            String msg = frag.toString(StandardCharsets.UTF_8.name());
                            frag = null;
                            onMessage(client, msg);
                        }
                        break;
                    default: break;
                }
                if (f.opcode == 0x8) break;
            }
        } catch (EOFException ignored) {
        } catch (Exception e) {
            // connection dropped
        } finally {
            client.open = false;
            game.removeSink(client);
            if (client.player != null) game.removePlayer(client.player.id);
            try { s.close(); } catch (IOException ignored) {}
        }
    }

    @SuppressWarnings("unchecked")
    private void onMessage(WsClient client, String msg) {
        Map<String, Object> m;
        try { m = Json.obj(Json.parse(msg)); } catch (Exception e) { return; }
        String t = Json.str(m.get("t"));
        if ("hello".equals(t)) {
            String roomCode = Json.str(m.get("room"));
            roomCode = roomCode == null ? "" : roomCode.toUpperCase().trim();
            if (!game.room.equals(roomCode)) {
                client.send(Json.write(err("No room " + roomCode)));
                client.close();
                return;
            }
            String role = Json.str(m.get("role"));
            String name = Json.str(m.get("name"));
            Game.Player p;
            if ("display".equals(role)) {
                if (game.display != null && game.display.ws != null && game.display.ws != client) {
                    ((WsClient) game.display.ws).close();
                }
                if (game.display != null && game.display.ws == client) {
                    p = game.display;
                } else if (game.display != null) {
                    p = game.display; // reattach
                } else {
                    p = new Game.Player(1, name != null && !name.isEmpty() ? name : tvName, "display",
                            Game.PALETTE[0]);
                }
                p.ws = client;
                synchronized (game) {
                    if (!game.players.containsKey(p.id)) game.addPlayer(p);
                    else { game.emit(joinEv(p)); game.broadcastLobby(); }
                }
            } else {
                long remotes = game.players.values().stream().filter(x -> "remote".equals(x.role)).count();
                if (remotes >= 4) {
                    client.send(Json.write(err("Room full (4 players max)")));
                    client.close();
                    return;
                }
                int id;
                synchronized (game) { id = nextPlayerId++; }
                p = new Game.Player(id, name != null && !name.isEmpty() ? name : "Player " + id, "remote",
                        Game.PALETTE[(id - 1) % Game.PALETTE.length]);
                p.ws = client;
                game.addPlayer(p);
            }
            client.game = game;
            client.player = p;
            Map<String, Object> w = new LinkedHashMap<>();
            w.put("t", "welcome");
            w.put("room", game.room);
            w.put("you", p.id);
            w.put("role", p.role);
            w.put("w", Game.W);
            w.put("h", Game.H);
            w.put("muted", game.muted);
            w.put("best", game.best);
            w.put("phase", game.phase);
            client.send(Json.write(w));
            game.broadcastLobby();
            return;
        }
        Game.Player p = client.player;
        if (p == null) return;
        if ("tilt".equals(t)) {
            game.setTilt(p.id, Json.num(m.get("a")));
        } else if ("shoot".equals(t)) {
            game.shoot(p.id);
        } else if ("a".equals(t)) {
            String a = Json.str(m.get("a"));
            if ("start".equals(a) || "restart".equals(a)) game.start(p.id);
            else if ("pause".equals(a)) game.togglePause(p.id);
            else if ("mute".equals(a)) game.setMuted(!game.muted);
        } else if ("ping".equals(t)) {
            Map<String, Object> pong = new LinkedHashMap<>();
            pong.put("t", "pong");
            pong.put("ts", m.get("ts"));
            client.send(Json.write(pong));
        }
    }

    private Map<String, Object> joinEv(Game.Player p) {
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "join"); ev.put("p", game.pub(p));
        return ev;
    }

    private static Map<String, Object> err(String msg) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("t", "err"); m.put("msg", msg);
        return m;
    }

    /** Minimal WebSocket framing. */
    public static final class Ws {
        public static final class Frame {
            public boolean fin;
            public int opcode;
            public byte[] payload;
        }

        public static Frame readFrame(InputStream in) throws IOException {
            int b0 = in.read();
            if (b0 == -1) return null;
            int b1 = in.read();
            if (b1 == -1) throw new EOFException();
            Frame f = new Frame();
            f.fin = (b0 & 0x80) != 0;
            f.opcode = b0 & 0x0F;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7F;
            if (len == 126) {
                len = ((long) readByte(in) << 8) | readByte(in);
            } else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | readByte(in);
            }
            if (len > 1 << 20) throw new IOException("frame too large");
            byte[] mask = new byte[4];
            if (masked) readFully(in, mask);
            byte[] payload = new byte[(int) len];
            readFully(in, payload);
            if (masked) for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
            f.payload = payload;
            return f;
        }

        private static int readByte(InputStream in) throws IOException {
            int b = in.read();
            if (b == -1) throw new EOFException();
            return b;
        }

        private static void readFully(InputStream in, byte[] buf) throws IOException {
            int off = 0;
            while (off < buf.length) {
                int n = in.read(buf, off, buf.length - off);
                if (n == -1) throw new EOFException();
                off += n;
            }
        }

        public static void writeFrame(OutputStream out, byte opcode, byte[] payload) throws IOException {
            out.write(0x80 | (opcode & 0x0F));
            int len = payload.length;
            if (len < 126) out.write(len);
            else if (len < 65536) {
                out.write(126);
                out.write((len >> 8) & 0xFF);
                out.write(len & 0xFF);
            } else {
                out.write(127);
                for (int i = 7; i >= 0; i--) out.write((int) ((len >> (8 * i)) & 0xFF));
            }
            out.write(payload);
        }

        public static void writeText(OutputStream out, String s) throws IOException {
            writeFrame(out, (byte) 0x1, s.getBytes(StandardCharsets.UTF_8));
        }
    }

    // ---------------- JVM entry point (tests / dev) ----------------
    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : 8080;
        String webroot = args.length > 1 ? args[1] : "public";
        String name = args.length > 2 ? args[2] : "Dev TV";
        MiniServer server = new MiniServer(new FileAssetSource(new File(webroot)), name, port, null, 0);
        System.out.println("Balloon Blitz server: http://0.0.0.0:" + server.getPort() + "/  room=" + server.getRoom() + "  udp discovery on " + DISCOVERY_PORT);
        Thread.currentThread().join();
    }
}
