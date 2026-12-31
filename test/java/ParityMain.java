package com.mtabrzai.shootinggame;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Replays a scripted game (one JSON array per line on stdin, written by test/parity.mjs) through
 * the Java rules and prints the resulting frame and events after every step.
 */
public final class ParityMain {
    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintStream out = new PrintStream(System.out, false, "UTF-8");
        Game g = null;
        StringBuilder b = new StringBuilder();
        for (String line; (line = in.readLine()) != null; ) {
            List<Object> c = Json.arr(Json.parse(line));
            switch (Json.str(c.get(0))) {
                case "new":    g = new Game("TEST", (int) Json.num(c.get(1)), null, (int) Json.num(c.get(2))); break;
                case "join":   g.join(Json.str(c.get(1)), Json.str(c.get(2)), Json.str(c.get(3)), Json.str(c.get(4))); break;
                case "leave":  g.leave((int) Json.num(c.get(1))); break;
                case "aim":    g.setAim((int) Json.num(c.get(1)), Json.num(c.get(2)), Json.truthy(c.get(3))); break;
                case "shoot":  g.shoot((int) Json.num(c.get(1)), Json.num(c.get(2))); break;
                case "start":  g.start(); break;
                case "pause":  g.togglePause(); break;
                case "lobby":  g.toLobby(); break;
                case "mute":   g.setMuted(!g.muted); break;
                case "music":  g.setMusic(!g.music); break;
                case "step":
                    g.step(Json.num(c.get(1)));
                    b.setLength(0);
                    g.frame(b);
                    out.append(b).append('\n');
                    out.append('[').append(String.join(",", g.drain())).append("]\n");
                    break;
                case "state":  out.append(g.lobby()).append('\n'); break;
                default: throw new IllegalArgumentException(line);
            }
        }
        out.flush();
    }
}
