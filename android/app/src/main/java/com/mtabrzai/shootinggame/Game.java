package com.mtabrzai.shootinggame;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/** Balloon Blitz server-side simulation — exact mirror of server/sim.mjs (Node). 60 Hz tick. */
public class Game {
    public static final int W = 1920, H = 1080;
    public static final int PIVOT_X = 960, PIVOT_Y = 1042, BARREL = 95;
    public static final double ANGLE_MIN = -80, ANGLE_MAX = 80;
    public static final double PROJ_SPEED = 1500;
    public static final int PROJ_R = 9;
    public static final long COOLDOWN_MS = 250;
    public static final int MAX_PROJ_PER_PLAYER = 3;
    public static final int START_LIVES = 3, MAX_LIVES = 5;
    public static final long COMBO_WINDOW_MS = 1200;
    public static final long COUNTDOWN_MS = 3000, INTERMISSION_MS = 2500;
    public static final int PH_LOBBY = 0, PH_COUNTDOWN = 1, PH_PLAYING = 2, PH_PAUSED = 3, PH_OVER = 4;
    public static final int TY_NORMAL = 0, TY_GOLD = 1, TY_BOMB = 2, TY_HEART = 3;
    public static final int[] PTS = {10, 50, 20, 0};
    public static final String[] PALETTE = {"#ff5d5d", "#ffb84d", "#ffe14d", "#6dff6d", "#4dd8ff", "#7d7dff", "#ff6de1", "#ff8a5c"};

    public interface BestStore { void saveBest(int best); }

    public static int mult(int combo) {
        if (combo < 3) return 1;
        if (combo < 5) return 2;
        if (combo < 8) return 3;
        if (combo < 12) return 4;
        return 5;
    }

    public static class Player {
        public final int id;
        public String name;
        public final String role;
        public final String color;
        public int score, combo, pops, shots;
        public long lastPopAt = Long.MIN_VALUE / 2, cooldownUntil;
        public double tilt;
        public int projCount;
        public volatile MiniServer.WsClient ws;
        Player(int id, String name, String role, String color) {
            this.id = id; this.name = name; this.role = role; this.color = color;
        }
    }

    public static class Balloon {
        int id; double x, y, vy, ph, f; int r, ty, ci;
    }
    public static class Proj {
        int id, ow; double x, y, vx, vy;
    }

    public final String room;
    public int phase = PH_LOBBY;
    public final Map<Integer, Player> players = new LinkedHashMap<>();
    public Player display;
    public double ang, tiltTarget;
    public final List<Balloon> balloons = new ArrayList<>();
    public final List<Proj> projs = new ArrayList<>();
    public int wave, lives = START_LIVES;
    public long tick, now;
    public int countdownLeft;
    public int spawnLeft;
    public double spawnTimer, intermission, wind, shake;
    public String bannerTxt, bannerSub;
    public long bannerUntil;
    public boolean muted;
    public int best;
    public BestStore bestStore;
    public int statPops, statShots, statBestCombo;
    public final List<Map<String, Object>> events = new ArrayList<>();
    private final Random rnd = new Random();
    private int nextId = 1;
    private final List<WsSink> sinks = new ArrayList<>();

    public interface WsSink { void send(String s); }

    public Game(String room, int best, BestStore store) {
        this.room = room; this.best = best; this.bestStore = store;
    }

    private int nid() { return nextId++; }
    private double rand(double a, double b) { return a + rnd.nextDouble() * (b - a); }
    private static double clamp(double v, double a, double b) { return Math.max(a, Math.min(b, v)); }

    public synchronized void addSink(WsSink s) { sinks.add(s); }
    public synchronized void removeSink(WsSink s) { sinks.remove(s); }
    public synchronized void emit(Map<String, Object> ev) { events.add(ev); }

    public synchronized void broadcast(Map<String, Object> msg) {
        String s = Json.write(msg);
        for (WsSink k : new ArrayList<>(sinks)) {
            try { k.send(s); } catch (Exception ignored) {}
        }
    }
    public void broadcast(String s) {
        synchronized (this) {
            for (WsSink k : new ArrayList<>(sinks)) {
                try { k.send(s); } catch (Exception ignored) {}
            }
        }
    }

    public Map<String, Object> pub(Player p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.id); m.put("name", p.name); m.put("color", p.color);
        m.put("role", p.role); m.put("score", p.score); m.put("combo", p.combo);
        return m;
    }

    public synchronized void addPlayer(Player p) {
        players.put(p.id, p);
        if ("display".equals(p.role)) display = p;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "join"); ev.put("p", pub(p));
        emit(ev);
        broadcastLobby();
    }

    public synchronized void removePlayer(int id) {
        Player p = players.remove(id);
        if (p == null) return;
        if (display != null && display.id == id) display = null;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "leave"); ev.put("id", id); ev.put("name", p.name);
        emit(ev);
        broadcastLobby();
    }

    public synchronized void broadcastLobby() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("t", "lobby"); m.put("room", room); m.put("phase", phase);
        m.put("lives", lives); m.put("wave", wave); m.put("muted", muted); m.put("best", best);
        List<Object> ps = new ArrayList<>();
        for (Player p : players.values()) ps.add(pub(p));
        m.put("players", ps);
        broadcast(m);
    }

    public synchronized void start(int byId) {
        if (phase == PH_PLAYING || phase == PH_COUNTDOWN || phase == PH_PAUSED) return;
        wave = 0; lives = START_LIVES;
        balloons.clear(); projs.clear();
        ang = 0; tiltTarget = 0; shake = 0; bannerTxt = null; bannerSub = null;
        for (Player p : players.values()) {
            p.score = 0; p.combo = 0; p.lastPopAt = Long.MIN_VALUE / 2;
            p.cooldownUntil = 0; p.projCount = 0; p.pops = 0; p.shots = 0;
        }
        statPops = 0; statShots = 0; statBestCombo = 0;
        phase = PH_COUNTDOWN;
        phaseAt = now;
        countdownLeft = 0;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "phase"); ev.put("ph", phase);
        emit(ev);
        nextWave();
    }

    private void nextWave() {
        wave++;
        spawnLeft = 5 + wave * 3;
        spawnTimer = 0.4;
        wind = rand(-1, 1);
        String sub;
        if (wave == 1) sub = "GET READY";
        else if (wave >= 3 && wave % 5 == 0) sub = "BOMB WAVE!";
        else if (wave >= 2 && wave % 4 == 0) sub = "GOLD RUSH";
        else sub = "";
        bannerTxt = "WAVE " + wave; bannerSub = sub; bannerUntil = now + 2200;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "wave"); ev.put("wv", wave);
        emit(ev);
    }

    public synchronized void togglePause(int byId) {
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "phase");
        if (phase == PH_PLAYING) phase = PH_PAUSED;
        else if (phase == PH_PAUSED) phase = PH_PLAYING;
        else return;
        phaseAt = now;
        ev.put("ph", phase);
        emit(ev);
    }

    public synchronized void setMuted(boolean m) {
        muted = m;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "mute"); ev.put("muted", m);
        emit(ev);
    }

    public synchronized void setTilt(int playerId, double a) {
        Player p = players.get(playerId);
        if (p == null || !"remote".equals(p.role)) return;
        p.tilt = clamp(a, ANGLE_MIN, ANGLE_MAX);
        tiltTarget = p.tilt;
    }

    public synchronized void shoot(int playerId) {
        Player p = players.get(playerId);
        if (p == null) return;
        if (phase != PH_PLAYING) return;
        if (now < p.cooldownUntil) return;
        if (p.projCount >= MAX_PROJ_PER_PLAYER) return;
        p.cooldownUntil = now + COOLDOWN_MS;
        p.projCount++;
        p.shots++;
        statShots++;
        double a = ang * Math.PI / 180;
        double dx = Math.sin(a), dy = -Math.cos(a);
        Proj pr = new Proj();
        pr.id = nid(); pr.ow = p.id;
        pr.x = PIVOT_X + dx * BARREL; pr.y = PIVOT_Y + dy * BARREL;
        pr.vx = dx * PROJ_SPEED; pr.vy = dy * PROJ_SPEED;
        projs.add(pr);
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "shoot"); ev.put("by", p.id); ev.put("a", round2(ang));
        emit(ev);
    }

    private void spawnBalloon() {
        int wv = wave;
        int ty = TY_NORMAL;
        double roll = rnd.nextDouble();
        if (roll < 0.03) ty = TY_HEART;
        else if (wv >= 2 && roll < 0.11) ty = TY_GOLD;
        else if (wv >= 3 && roll < 0.21) ty = TY_BOMB;
        int r = ty == TY_GOLD ? 24 : ty == TY_BOMB ? 36 : ty == TY_HEART ? 30 : (int) rand(26, 46);
        double vyBase = 50 + wv * 9 + rand(0, 45);
        double vy = ty == TY_GOLD ? vyBase * 1.6 : vyBase;
        Balloon b = new Balloon();
        b.id = nid();
        b.x = rand(r + 30, W - r - 30);
        b.y = -r - rand(0, 60);
        b.r = r; b.ty = ty; b.ci = rnd.nextInt(8);
        b.vy = vy; b.ph = rand(0, Math.PI * 2); b.f = rand(1.2, 2.4);
        balloons.add(b);
    }

    public synchronized void tickStep(long dtMs) {
        now += dtMs;
        double dt = dtMs / 1000.0;
        if (shake > 0) shake = Math.max(0, shake - dt * 2.2);

        if (phase == PH_COUNTDOWN) {
            long remaining = COUNTDOWN_MS - (now - phaseAtNow());
            int n = (int) Math.ceil(remaining / 1000.0);
            if (n != countdownLeft) {
                countdownLeft = n;
                Map<String, Object> ev = new LinkedHashMap<>();
                ev.put("t", "e"); ev.put("k", "cd"); ev.put("n", n);
                emit(ev);
            }
            if (remaining <= 0) {
                phase = PH_PLAYING;
                setPhaseAtNow();
                Map<String, Object> ev = new LinkedHashMap<>();
                ev.put("t", "e"); ev.put("k", "phase"); ev.put("ph", phase);
                emit(ev);
            }
        }

        if (phase == PH_PLAYING) {
            tiltTarget = clamp(tiltTarget, ANGLE_MIN, ANGLE_MAX);
            ang += (tiltTarget - ang) * Math.min(1, dt * 14);

            if (intermission > 0) {
                intermission -= dtMs;
                if (intermission <= 0) nextWave();
            } else if (spawnLeft > 0) {
                spawnTimer -= dt;
                if (spawnTimer <= 0) {
                    spawnLeft--;
                    spawnBalloon();
                    double interval = Math.max(0.35, 1.15 - wave * 0.08);
                    spawnTimer = interval * rand(0.7, 1.3);
                }
            } else if (balloons.isEmpty()) {
                intermission = INTERMISSION_MS;
                Map<String, Object> ev = new LinkedHashMap<>();
                ev.put("t", "e"); ev.put("k", "waveclear"); ev.put("wv", wave);
                emit(ev);
            }

            for (int i = balloons.size() - 1; i >= 0; i--) {
                Balloon b = balloons.get(i);
                b.y += b.vy * dt;
                b.x += (wind * 40 + Math.sin(now / 1000.0 * b.f + b.ph) * 22) * dt;
                if (b.x < b.r) b.x = b.r;
                if (b.x > W - b.r) b.x = W - b.r;
                if (b.y - b.r > H) {
                    balloons.remove(i);
                    Map<String, Object> ev = new LinkedHashMap<>();
                    ev.put("t", "e"); ev.put("k", "escape"); ev.put("id", b.id); ev.put("ty", b.ty);
                    emit(ev);
                    if (b.ty == TY_NORMAL || b.ty == TY_GOLD) loseLife("escape", 0, 0, false);
                }
            }

            for (int i = projs.size() - 1; i >= 0; i--) {
                Proj pr = projs.get(i);
                pr.x += pr.vx * dt;
                pr.y += pr.vy * dt;
                boolean dead = pr.x < -60 || pr.x > W + 60 || pr.y < -60 || pr.y > H + 60;
                if (!dead) {
                    for (int j = balloons.size() - 1; j >= 0; j--) {
                        Balloon b = balloons.get(j);
                        double dx = b.x - pr.x, dy = b.y - pr.y;
                        double rr = b.r + PROJ_R;
                        if (dx * dx + dy * dy < rr * rr) {
                            dead = true;
                            balloons.remove(j);
                            pop(pr, b);
                            break;
                        }
                    }
                }
                if (dead) {
                    Player owner = players.get(pr.ow);
                    if (owner != null) owner.projCount = Math.max(0, owner.projCount - 1);
                    projs.remove(i);
                }
            }
        }

        tick++;
        Map<String, Object> st = new LinkedHashMap<>();
        st.put("t", "s");
        st.put("ph", phase); st.put("wv", wave); st.put("lv", lives);
        st.put("ang", round2(ang));
        List<Object> bl = new ArrayList<>();
        for (Balloon b : balloons) {
            List<Object> e = new ArrayList<>();
            e.add(b.id); e.add(Math.round(b.x)); e.add(Math.round(b.y)); e.add(b.r); e.add(b.ty); e.add(b.ci);
            bl.add(e);
        }
        st.put("bl", bl);
        List<Object> pr = new ArrayList<>();
        for (Proj p : projs) {
            List<Object> e = new ArrayList<>();
            e.add(p.id); e.add(Math.round(p.x)); e.add(Math.round(p.y)); e.add(p.ow);
            pr.add(e);
        }
        st.put("pr", pr);
        Map<String, Object> sc = new LinkedHashMap<>();
        Map<String, Object> cb = new LinkedHashMap<>();
        for (Player p : players.values()) { sc.put(String.valueOf(p.id), p.score); cb.put(String.valueOf(p.id), p.combo); }
        st.put("sc", sc); st.put("cb", cb);
        st.put("shk", round3(shake));
        if (bannerTxt != null && now < bannerUntil) {
            List<Object> bn = new ArrayList<>();
            bn.add(bannerTxt); bn.add(bannerSub);
            st.put("bn", bn);
        } else st.put("bn", null);
        st.put("cd", phase == PH_COUNTDOWN ? Math.max(0, COUNTDOWN_MS - (now - phaseAtNow())) : null);
        broadcast(st);
        List<Map<String, Object>> evs = new ArrayList<>(events);
        events.clear();
        for (Map<String, Object> ev : evs) broadcast(ev);
    }

    private long phaseAt = 0;
    private long phaseAtNow() { return phaseAt; }
    private void setPhaseAtNow() { phaseAt = now; }


    private void pop(Proj pr, Balloon b) {
        Player p = players.get(pr.ow);
        statPops++;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "pop");
        ev.put("id", b.id); ev.put("x", Math.round(b.x)); ev.put("y", Math.round(b.y));
        ev.put("ty", b.ty); ev.put("ci", b.ci);
        if (b.ty == TY_BOMB) {
            if (p != null) p.combo = 0;
            shake = 1;
            loseLife("bomb", b.x, b.y, true);
            ev.put("pts", 0); ev.put("mult", 0); ev.put("by", pr.ow); ev.put("combo", 0);
            emit(ev);
            return;
        }
        int combo = 1, m = 1, pts = 0;
        if (p != null) {
            combo = (now - p.lastPopAt <= COMBO_WINDOW_MS) ? p.combo + 1 : 1;
            p.combo = combo; p.lastPopAt = now;
            p.pops++;
            m = mult(combo);
            pts = PTS[b.ty] * m;
            p.score += pts;
            if (combo > statBestCombo) statBestCombo = combo;
        }
        if (b.ty == TY_HEART) lives = Math.min(MAX_LIVES, lives + 1);
        if (combo >= 3) shake = Math.max(shake, Math.min(0.6, combo * 0.06));
        ev.put("pts", pts); ev.put("mult", m); ev.put("by", pr.ow); ev.put("combo", combo);
        emit(ev);
    }

    private void loseLife(String why, double x, double y, boolean hasPos) {
        lives--;
        Map<String, Object> ev = new LinkedHashMap<>();
        ev.put("t", "e"); ev.put("k", "life"); ev.put("lv", lives); ev.put("why", why);
        ev.put("x", hasPos ? Math.round(x) : null);
        ev.put("y", hasPos ? Math.round(y) : null);
        emit(ev);
        if (lives <= 0) {
            phase = PH_OVER;
            setPhaseAtNow();
            int total = 0;
            Player winner = null;
            int ws = -1;
            for (Player p : players.values()) {
                total += p.score;
                if ("remote".equals(p.role) && p.score > ws) { ws = p.score; winner = p; }
            }
            if (total > best) {
                best = total;
                if (bestStore != null) bestStore.saveBest(best);
            }
            Map<String, Object> over = new LinkedHashMap<>();
            over.put("t", "e"); over.put("k", "over");
            Map<String, Object> stats = new LinkedHashMap<>();
            stats.put("total", total); stats.put("pops", statPops); stats.put("shots", statShots);
            stats.put("bestCombo", statBestCombo); stats.put("best", best);
            stats.put("winner", winner == null ? null : pub(winner));
            over.put("stats", stats);
            emit(over);
            Map<String, Object> ph = new LinkedHashMap<>();
            ph.put("t", "e"); ph.put("k", "phase"); ph.put("ph", phase);
            emit(ph);
            broadcastLobby();
        }
    }

    private static double round2(double v) { return Math.round(v * 100) / 100.0; }
    private static double round3(double v) { return Math.round(v * 1000) / 1000.0; }
}
