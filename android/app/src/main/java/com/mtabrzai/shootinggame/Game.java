package com.mtabrzai.shootinggame;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Balloon Blitz server-side simulation — step-by-step mirror of server/sim.mjs (Node).
 * Pure rules: no sockets, no timers, no clock, no Android. Not thread-safe by itself:
 * MiniServer holds the lock on the Game object around every call.
 * test/parity.mjs plays the same scripted game on both versions; change them together.
 */
public class Game {
    // ---- constants (public/js/proto.js) ----
    public static final int W = 1920, H = 1080;
    public static final int PIVOT_X = 960, PIVOT_Y = 1030, BARREL = 140;
    public static final double ANGLE_MIN = -80, ANGLE_MAX = 80;
    public static final double AIM_EASE = 24, TAKEOVER_DEG = 6;
    public static final double PROJ_SPEED = 1600;
    public static final int PROJ_R = 12, HIT_EXTRA = 6;
    public static final double BOMB_CORE = 0.75;
    public static final int COOLDOWN_MS = 250, MAX_PROJ_PER_PLAYER = 3;
    public static final int START_LIVES = 3, MAX_LIVES = 5;
    public static final int COMBO_WINDOW_MS = 1200, COUNTDOWN_MS = 3000, INTERMISSION_MS = 2500, RESTART_GUARD_MS = 1500;
    public static final int MAX_REMOTES = 4, MAX_SPECTATORS = 8, RESUME_MS = 60000;
    public static final int TY_NORMAL = 0, TY_GOLD = 1, TY_BOMB = 2, TY_HEART = 3;
    public static final int[] PTS = {10, 50, 0, 0};
    public static final int PH_LOBBY = 0, PH_COUNTDOWN = 1, PH_PLAYING = 2, PH_PAUSED = 3, PH_OVER = 4;
    public static final String[] PLAYER_COLORS = {"#4dd8ff", "#ff6de1", "#ffe14d", "#6dff6d"};
    public static final String TV_COLOR = "#ffffff", SPECTATOR_COLOR = "#9aa6d8";
    private static final double NEVER = -1e9;

    public interface BestStore { void saveBest(int best); }

    public static int mult(int combo) {
        if (combo < 3) return 1;
        if (combo < 5) return 2;
        if (combo < 8) return 3;
        if (combo < 12) return 4;
        return 5;
    }

    /** What a wave is made of; the banner text and the real spawns both come from here. */
    static final class Wave {
        String sub = "";
        int count, first = -1;
        double gap, speed, gold, bomb, wind = 1;
    }

    static Wave waveInfo(int n) {
        Wave w = new Wave();
        w.count = 5 + n * 3;
        w.gap = Math.max(0.42, 1.15 - n * 0.07);
        w.speed = Math.min(300, 72 + n * 9);
        w.gold = n >= 2 ? 0.08 : 0;
        w.bomb = n >= 3 ? Math.min(0.2, 0.08 + n * 0.01) : 0;
        if (n == 1) w.sub = "POP THEM ALL!";
        else if (n == 2) { w.sub = "GOLD IS WORTH 50"; w.first = TY_GOLD; }
        else if (n == 3) { w.sub = "DON'T SHOOT THE BOMBS"; w.first = TY_BOMB; }
        else if (n % 5 == 0) { w.sub = "BOMB WAVE"; w.bomb = 0.34; }
        else if (n % 4 == 0) { w.sub = "GOLD RUSH"; w.gold = 0.4; w.bomb = 0.06; }
        else if (n % 7 == 0) { w.sub = "STORMY SKIES"; w.wind = 3.2; }
        else if (n % 6 == 0) { w.sub = "SPEED ROUND"; w.speed = w.speed * 1.35; w.count = (int) Math.round(w.count * 0.8); }
        else w.sub = n % 2 == 0 ? "KEEP IT UP" : "FASTER!";
        return w;
    }

    /** mulberry32 — same numbers as rng() in sim.mjs for the same seed. */
    static final class Rng {
        private int a;
        Rng(int seed) { a = seed; }
        double next() {
            a += 0x6D2B79F5;
            int t = (a ^ (a >>> 15)) * (1 | a);
            t = (t + (t ^ (t >>> 7)) * (61 | t)) ^ t;
            return ((t ^ (t >>> 14)) & 0xFFFFFFFFL) / 4294967296.0;
        }
    }

    private static final String INVISIBLE =
            "[\\x00-\\x1f\\x7f-\\x9f\\u200b\\u200c\\u200e\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]";
    private static final String SPACES = "[ \\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000]+";

    /** Trims, drops control/invisible characters and caps the length at 14 characters. */
    static String cleanName(String s) {
        if (s == null) return "";
        String t = s.replaceAll(INVISIBLE, "").replaceAll(SPACES, " ").trim();
        if (t.codePointCount(0, t.length()) > 14) t = t.substring(0, t.offsetByCodePoints(0, 14));
        return t.trim();
    }

    public static final class Player {
        public final int id;
        public final String tok;     // secret that lets a dropped phone get its seat and score back
        public String name = "";
        public String role = "remote"; // display | remote | spectator
        public String color = SPECTATOR_COLOR;
        boolean aimed;               // false until the first input (aim === null in sim.mjs)
        double aim, restAim, leftAt;
        public int score, combo, bestCombo, pops, shots;
        int proj;
        double lastPopAt, lastShotAt, cooldownUntil;

        Player(int id, String tok) { this.id = id; this.tok = tok; resetScore(); }

        void resetScore() {
            score = 0; combo = 0; bestCombo = 0; pops = 0; shots = 0; proj = 0;
            lastPopAt = NEVER; lastShotAt = NEVER; cooldownUntil = 0;
        }
        boolean is(String r) { return role.equals(r); }
    }

    static final class Balloon { int id, r, ty, ci; double x, y, vy, ph, f; }
    static final class Proj { int id, ow; double x, y, vx, vy; }

    // ---- state ----
    public final String room;
    public int best;
    private final BestStore bestStore;
    private final Rng rng;

    public final Map<Integer, Player> players = new LinkedHashMap<>();
    final Map<String, Player> gone = new LinkedHashMap<>();
    private int nextPlayerId = 1, nextId = 1;

    double now, phaseAt;
    public int phase = PH_LOBBY;
    private int pausedFrom = PH_PLAYING;
    private List<String> events = new ArrayList<>();
    boolean lobbyDirty = true;
    public boolean muted, music = true;

    double ang, target, shake;
    int driver;
    private Map<String, Object> over;

    final List<Balloon> balloons = new ArrayList<>();
    final List<Proj> projs = new ArrayList<>();
    public int wave, lives, total;
    private int bonus, pops, shots, bestCombo, bestAtStart, waveMisses, spawnLeft, spawned, cdShown;
    private double spawnTimer, gap, wind, lastX, intermission, cdLeft;
    private Wave info;

    public Game(String room, int best, BestStore store, int seed) {
        this.room = room;
        this.best = best;
        this.bestStore = store;
        this.rng = new Rng(seed);
        resetBoard();
    }

    private void resetBoard() {
        balloons.clear();
        projs.clear();
        wave = 0;
        lives = START_LIVES;
        total = 0;
        bonus = 0;
        pops = 0;
        shots = 0;
        bestCombo = 0;
        bestAtStart = best;
        waveMisses = 0;
        spawnLeft = 0;
        spawnTimer = 0;
        spawned = 0;
        gap = 1;
        info = waveInfo(1);
        wind = 0;
        lastX = -9999;
        intermission = 0;
        cdLeft = 0;
        cdShown = -1;
        for (Player p : players.values()) p.resetScore();
        for (Player p : gone.values()) p.resetScore();
    }

    // ---------------------------------------------------------------- helpers
    private double rand(double a, double b) { return a + rng.next() * (b - a); }
    private static double clamp(double v, double a, double b) { return Math.max(a, Math.min(b, v)); }
    private static double r1(double v) { return Math.round(v * 10) / 10.0; }

    static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }
    /** Queues an event; the board may change before it is sent, so it is written out now. */
    private void emit(String kind, Object... kv) {
        Map<String, Object> m = map("t", "e", "k", kind);
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        events.add(Json.write(m));
    }
    List<String> drain() {
        List<String> e = events;
        if (!e.isEmpty()) events = new ArrayList<>();
        return e;
    }
    int count(String role) {
        int n = 0;
        for (Player p : players.values()) if (p.is(role)) n++;
        return n;
    }
    private Player find(int id) {
        Player p = players.get(id);
        if (p != null) return p;
        for (Player g : gone.values()) if (g.id == id) return g;
        return null;
    }
    private void setPhase(int ph, String why) {
        phase = ph;
        phaseAt = now;
        lobbyDirty = true;
        emit("phase", "ph", ph, "why", why);
    }
    static Map<String, Object> pub(Player p) {
        return map("id", p.id, "name", p.name, "color", p.color, "role", p.role, "score", p.score, "combo", p.combo);
    }

    // ---------------------------------------------------------------- players
    private String freeName() {
        for (int n = 1; ; n++) {
            String name = "Player " + n;
            boolean used = false;
            for (Player p : players.values()) if (p.name.equals(name)) used = true;
            if (!used) return name;
        }
    }
    private boolean colorTaken(String c) {
        for (Player p : players.values()) if (p.is("remote") && p.color.equals(c)) return true;
        return false;
    }
    private String freeColor(String wanted) {
        for (String c : PLAYER_COLORS) if (c.equals(wanted) && !colorTaken(c)) return c;
        for (String c : PLAYER_COLORS) if (!colorTaken(c)) return c;
        return SPECTATOR_COLOR;
    }

    /** Seats a new connection; see join() in sim.mjs. Returns null when nobody fits any more. */
    public Player join(String role, String name, String tok, String freshTok) {
        boolean display = "display".equals(role);
        Player p = null;
        if (tok != null && !tok.isEmpty()) {
            for (Player q : players.values()) if (tok.equals(q.tok)) p = q; // old socket not noticed dead yet
            if (p != null && p.is("display") == display) {
                String nm = cleanName(name);
                if (!nm.isEmpty()) p.name = nm;
                lobbyDirty = true;
                return p;
            }
            p = gone.get(tok);
            if (p != null && p.is("display") != display) p = null;
        }
        String seat = "display";
        if (!display) {
            seat = count("remote") < MAX_REMOTES ? "remote" : "spectator";
            if (seat.equals("spectator") && count("spectator") >= MAX_SPECTATORS) return null;
        }
        boolean back = p != null;
        if (back) gone.remove(tok);
        else p = new Player(nextPlayerId++, freshTok);
        String nm = cleanName(name);
        if (!nm.isEmpty()) p.name = nm;
        else if (p.name.isEmpty()) p.name = display ? "TV" : freeName();
        p.color = display ? TV_COLOR : seat.equals("remote") ? freeColor(p.color) : SPECTATOR_COLOR;
        p.role = seat;
        p.aimed = false;
        players.put(p.id, p);
        lobbyDirty = true;
        emit("join", "p", pub(p), "back", back);
        return p;
    }

    public void leave(int id) {
        Player p = players.remove(id);
        if (p == null) return;
        p.leftAt = now;
        gone.put(p.tok, p);
        if (driver == id) driver = 0;
        lobbyDirty = true;
        emit("leave", "id", id, "name", p.name, "role", p.role);
        if (!p.is("remote")) return;
        for (Player q : players.values()) {
            if (!q.is("spectator")) continue;
            q.color = freeColor(null);
            q.role = "remote";
            emit("seat", "p", pub(q));
            break;
        }
        if (count("remote") == 0 && !tvPlaying()) pause("lost");
    }

    /** True while somebody is really playing with the TV's own remote. */
    private boolean tvPlaying() {
        for (Player p : players.values()) if (p.is("display") && now - p.lastShotAt < 15000) return true;
        return false;
    }

    // ---------------------------------------------------------------- input
    /** One cannon, many hands: the last player who really moves gets it. See setAim() in sim.mjs. */
    public void setAim(int id, double a, boolean manual) {
        Player p = players.get(id);
        if (p == null || p.is("spectator") || Double.isNaN(a) || Double.isInfinite(a)) return;
        boolean first = !p.aimed;
        p.aimed = true;
        p.aim = clamp(a, ANGLE_MIN, ANGLE_MAX);
        if (first) p.restAim = p.aim;
        if (driver == id) return;
        if (!players.containsKey(driver) || manual || Math.abs(p.aim - p.restAim) >= TAKEOVER_DEG) setDriver(id);
    }
    private void setDriver(int id) {
        Player old = players.get(driver);
        if (old != null && old.aimed) old.restAim = old.aim;
        driver = id;
    }

    /** Fires along the shooter's own aim (a: fresh aim sent with the shot, or NaN). */
    public void shoot(int id, double a) {
        Player p = players.get(id);
        if (p == null || p.is("spectator")) return;
        if (!Double.isNaN(a)) setAim(id, a, false);
        if (phase != PH_PLAYING) return;
        if (now < p.cooldownUntil || p.proj >= MAX_PROJ_PER_PLAYER) return;
        if (!p.aimed || (p.is("display") && driver != id)) { p.aimed = true; p.aim = ang; }
        if (driver != id) setDriver(id);
        target = p.aim;
        ang = p.aim;
        p.cooldownUntil = now + COOLDOWN_MS;
        p.lastShotAt = now;
        p.proj++;
        p.shots++;
        shots++;
        double rad = ang * Math.PI / 180;
        double dx = Math.sin(rad), dy = -Math.cos(rad);
        Proj s = new Proj();
        s.id = nextId++;
        s.ow = id;
        s.x = PIVOT_X + dx * BARREL;
        s.y = PIVOT_Y + dy * BARREL;
        s.vx = dx * PROJ_SPEED;
        s.vy = dy * PROJ_SPEED;
        projs.add(s);
        emit("shoot", "by", id, "a", r1(ang));
    }

    // ---------------------------------------------------------------- flow
    public void start() {
        if (phase == PH_OVER) { if (now - phaseAt < RESTART_GUARD_MS) return; }
        else if (phase != PH_LOBBY) return;
        resetBoard();
        over = null;
        shake = 0;
        cdLeft = COUNTDOWN_MS;
        setPhase(PH_COUNTDOWN, null);
    }
    public void pause(String why) {
        if (phase != PH_PLAYING && phase != PH_COUNTDOWN) return;
        pausedFrom = phase;
        setPhase(PH_PAUSED, why);
    }
    public void resume() { if (phase == PH_PAUSED) setPhase(pausedFrom, null); }
    public void togglePause() { if (phase == PH_PAUSED) resume(); else pause(null); }
    /** Leaves a paused or finished game; the room stays open. */
    public void toLobby() {
        if (phase != PH_PAUSED && phase != PH_OVER) return;
        saveBest();
        resetBoard();
        over = null;
        setPhase(PH_LOBBY, null);
    }
    public void setMuted(boolean m) { muted = m; lobbyDirty = true; emit("mute", "muted", m); }
    public void setMusic(boolean m) { music = m; lobbyDirty = true; emit("music", "music", m); }

    private void saveBest() {
        if (total <= best) return;
        best = total;
        if (bestStore != null) bestStore.saveBest(best);
    }

    private void nextWave() {
        wave++;
        Wave w = waveInfo(wave);
        double crowd = 1 + 0.35 * Math.max(0, count("remote") - 1); // more phones, more balloons
        w.bomb /= crowd;                                            // ...but not more bombs
        info = w;
        spawnLeft = (int) Math.round(w.count * crowd);
        gap = w.gap / crowd;
        spawnTimer = 0.4;
        spawned = 0;
        waveMisses = 0;
        wind = rand(-1, 1) * w.wind;
        emit("wave", "wv", wave, "sub", w.sub);
    }
    private void clearWave() {
        boolean perfect = waveMisses == 0;
        int extra = wave * 20 * (perfect ? 2 : 1);
        total += extra;
        bonus += extra;
        intermission = INTERMISSION_MS;
        saveBest();
        emit("waveclear", "wv", wave, "bonus", extra, "perfect", perfect);
    }

    private void spawnBalloon() {
        // the order of rand() calls must match sim.mjs
        Wave w = info;
        spawned++;
        double roll = rng.next();
        double heart = lives >= MAX_LIVES ? 0 : lives == 1 ? 0.06 : 0.03;
        int ty = TY_NORMAL;
        if (spawned == 3 && w.first >= 0) ty = w.first;
        else if (roll < heart) ty = TY_HEART;
        else if (roll < heart + w.gold) ty = TY_GOLD;
        else if (roll < heart + w.gold + w.bomb) ty = TY_BOMB;
        double size = rng.next();
        int r = ty == TY_GOLD ? 28 : ty == TY_BOMB ? 38 : ty == TY_HEART ? 34 : (int) Math.round(30 + size * 18);
        double lo = r + 70, hi = W - r - 70;
        double x = rand(lo, hi);
        for (int i = 0; i < 4 && Math.abs(x - lastX) < 180; i++) x = rand(lo, hi);
        lastX = x;
        Balloon b = new Balloon();
        b.vy = (w.speed + rand(0, 50)) * (ty == TY_GOLD ? 1.5 : 1);
        b.id = nextId++;
        b.x = x;
        b.y = -r - rand(0, 60);
        b.r = r;
        b.ty = ty;
        b.ci = (int) Math.floor(rng.next() * 8);
        b.ph = rand(0, Math.PI * 2);
        b.f = rand(1.2, 2.4);
        balloons.add(b);
    }

    // ---------------------------------------------------------------- 60 Hz step
    public void step(double dtMs) {
        now += dtMs;
        double dt = dtMs / 1000;
        if (shake > 0) shake = Math.max(0, shake - dt * 2.2);
        if (!gone.isEmpty()) {
            Iterator<Player> it = gone.values().iterator();
            while (it.hasNext()) if (now - it.next().leftAt > RESUME_MS) it.remove();
        }

        if (phase != PH_PAUSED && phase != PH_OVER) {
            Player d = players.get(driver);
            if (d != null && d.aimed) target = d.aim;
            ang += (target - ang) * (1 - Math.exp(-dt * AIM_EASE));
        }

        if (phase == PH_COUNTDOWN) {
            cdLeft -= dtMs;
            int n = Math.max(0, (int) Math.ceil(cdLeft / 1000));
            if (n != cdShown) { cdShown = n; emit("cd", "n", n); }
            if (cdLeft <= 0) { setPhase(PH_PLAYING, null); nextWave(); }
        } else if (phase == PH_PLAYING) {
            play(dtMs, dt);
        } else if (phase == PH_OVER) {
            for (int i = balloons.size() - 1; i >= 0; i--) { // the survivors drift back up
                Balloon b = balloons.get(i);
                b.y -= 160 * dt;
                if (b.y < -b.r - 80) balloons.remove(i);
            }
        }
    }

    private void play(double dtMs, double dt) {
        for (Player p : players.values()) {
            if (p.combo > 0 && now - p.lastPopAt > COMBO_WINDOW_MS) p.combo = 0;
        }

        if (intermission > 0) {
            intermission -= dtMs;
            if (intermission <= 0) nextWave();
        } else if (spawnLeft > 0) {
            spawnTimer -= dt;
            if (spawnTimer <= 0) {
                spawnLeft--;
                spawnBalloon();
                spawnTimer = gap * rand(0.7, 1.3);
            }
        } else if (balloons.isEmpty()) {
            clearWave();
        }

        for (int i = balloons.size() - 1; i >= 0; i--) {
            Balloon b = balloons.get(i);
            b.y += b.vy * dt;
            b.x = clamp(b.x + (wind * 40 + Math.sin(now / 1000 * b.f + b.ph) * 26) * dt, b.r, W - b.r);
            if (b.y - b.r > H) {
                balloons.remove(i);
                emit("escape", "id", b.id, "ty", b.ty, "x", Math.round(b.x));
                if (b.ty == TY_NORMAL || b.ty == TY_GOLD) {
                    waveMisses++;
                    loseLife("escape", b.x, H);
                    if (phase != PH_PLAYING) return;
                }
            }
        }

        for (int i = projs.size() - 1; i >= 0; i--) {
            Proj s = projs.get(i);
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            Balloon hit = null;
            boolean dead = s.x < -60 || s.x > W + 60 || s.y < -60 || s.y > H + 60;
            if (!dead) {
                for (int j = balloons.size() - 1; j >= 0; j--) {
                    Balloon b = balloons.get(j);
                    double dx = b.x - s.x, dy = b.y - s.y;
                    double rr = PROJ_R + (b.ty == TY_BOMB ? b.r * BOMB_CORE : b.r + HIT_EXTRA);
                    if (dx * dx + dy * dy < rr * rr) { hit = b; dead = true; balloons.remove(j); break; }
                }
            }
            if (!dead) continue;
            projs.remove(i);
            Player owner = find(s.ow);
            if (owner != null) owner.proj = Math.max(0, owner.proj - 1);
            if (hit != null) {
                pop(owner, s.ow, hit);
                if (phase != PH_PLAYING) return;
            }
        }
    }

    private void emitPop(Balloon b, int by, int pts, int mult, int combo) {
        emit("pop", "id", b.id, "x", Math.round(b.x), "y", Math.round(b.y), "ty", b.ty, "ci", b.ci,
                "pts", pts, "mult", mult, "by", by, "combo", combo);
    }

    private void pop(Player p, int by, Balloon b) {
        if (b.ty == TY_BOMB) {
            if (p != null) p.combo = 0;
            waveMisses++;
            shake = 1;
            emitPop(b, by, 0, 0, 0);
            loseLife("bomb", b.x, b.y);
            return;
        }
        int combo = 1;
        if (p != null) {
            combo = now - p.lastPopAt <= COMBO_WINDOW_MS ? p.combo + 1 : 1;
            p.combo = combo;
            p.lastPopAt = now;
            p.pops++;
            if (combo > p.bestCombo) p.bestCombo = combo;
        }
        pops++;
        if (combo > bestCombo) bestCombo = combo;
        int m = mult(combo);
        int pts = PTS[b.ty] * m;
        if (p != null) p.score += pts;
        total += pts;
        if (b.ty == TY_HEART) lives = Math.min(MAX_LIVES, lives + 1);
        if (combo >= 3) shake = Math.max(shake, Math.min(0.6, combo * 0.06));
        emitPop(b, by, pts, m, combo);
    }

    private void loseLife(String why, double x, double y) {
        lives--;
        emit("life", "lv", lives, "why", why, "x", Math.round(x), "y", Math.round(y));
        if (lives <= 0) gameOver();
    }

    private static int acc(int pops, int shots) { return shots == 0 ? 0 : (int) Math.round(pops * 100.0 / shots); }

    private void gameOver() {
        projs.clear();
        saveBest();
        List<Player> board = new ArrayList<>();
        for (Player p : players.values()) if (p.is("remote") || p.shots > 0) board.add(p);
        for (Player p : gone.values()) if (p.shots > 0) board.add(p);
        board.sort((a, b) -> a.score != b.score ? Integer.compare(b.score, a.score) : Integer.compare(a.id, b.id));
        List<Object> rows = new ArrayList<>();
        for (Player p : board) {
            rows.add(map("id", p.id, "name", p.name, "color", p.color, "score", p.score, "pops", p.pops,
                    "acc", acc(p.pops, p.shots), "bestCombo", p.bestCombo));
        }
        over = map("total", total, "bonus", bonus, "wave", wave, "pops", pops, "shots", shots,
                "acc", acc(pops, shots), "bestCombo", bestCombo, "best", best, "record", total > bestAtStart,
                "winner", board.isEmpty() ? null : pub(board.get(0)), "players", rows);
        setPhase(PH_OVER, null);
        emit("over", "stats", over);
    }

    // ---------------------------------------------------------------- wire format
    /** Appends v rounded to one decimal, formatted the way JSON.stringify would. */
    private static void num1(StringBuilder b, double v) {
        long t = Math.round(v * 10);
        if (t < 0) { b.append('-'); t = -t; }
        b.append(t / 10);
        if (t % 10 != 0) b.append('.').append(t % 10);
    }

    /** Everything a screen needs to draw one tick, written straight into b: this runs 60 times a second on a TV stick. */
    public void frame(StringBuilder b) {
        b.append("{\"t\":\"s\",\"n\":").append(Math.round(now)).append(",\"ph\":").append(phase)
                .append(",\"wv\":").append(wave).append(",\"lv\":").append(lives).append(",\"to\":").append(total)
                .append(",\"ang\":").append(Math.round(ang * 100) / 100.0).append(",\"dr\":").append(driver)
                .append(",\"am\":[");
        boolean first = true;
        for (Player p : players.values()) {
            if (p.is("spectator") || !p.aimed || !(p.is("remote") || p.id == driver)) continue;
            if (!first) b.append(',');
            first = false;
            b.append('[').append(p.id).append(',');
            num1(b, p.aim);
            b.append(']');
        }
        b.append("],\"bl\":[");
        for (int i = 0; i < balloons.size(); i++) {
            Balloon o = balloons.get(i);
            b.append(i == 0 ? "[" : ",[").append(o.id).append(',');
            num1(b, o.x);
            b.append(',');
            num1(b, o.y);
            b.append(',').append(o.r).append(',').append(o.ty).append(',').append(o.ci).append(']');
        }
        b.append("],\"pr\":[");
        for (int i = 0; i < projs.size(); i++) {
            Proj o = projs.get(i);
            b.append(i == 0 ? "[" : ",[").append(o.id).append(',');
            num1(b, o.x);
            b.append(',');
            num1(b, o.y);
            b.append(',').append(o.ow).append(']');
        }
        b.append("],\"sc\":{");
        first = true;
        for (Player p : players.values()) {
            if (p.is("spectator")) continue;
            b.append(first ? "\"" : ",\"").append(p.id).append("\":").append(p.score);
            first = false;
        }
        b.append("},\"cb\":{");
        first = true;
        for (Player p : players.values()) {
            if (p.is("spectator")) continue;
            b.append(first ? "\"" : ",\"").append(p.id).append("\":").append(p.combo);
            first = false;
        }
        b.append("},\"left\":").append(spawnLeft + balloons.size())
                .append(",\"shk\":").append(Math.round(shake * 1000) / 1000.0).append(",\"cd\":");
        if (phase == PH_COUNTDOWN) b.append(Math.max(0, Math.round(cdLeft)));
        else b.append("null");
        b.append('}');
    }

    public String lobby() {
        List<Object> list = new ArrayList<>();
        for (Player p : players.values()) list.add(pub(p));
        return Json.write(map("t", "lobby", "room", room, "phase", phase, "lives", lives, "wave", wave, "total", total,
                "muted", muted, "music", music, "best", best, "over", over, "players", list));
    }
}
