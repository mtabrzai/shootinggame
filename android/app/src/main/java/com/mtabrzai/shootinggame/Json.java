package com.mtabrzai.shootinggame;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Minimal JSON parser/serializer (dependency-free; Android's org.json is not on the JVM). */
public final class Json {
    private static final int MAX_DEPTH = 16; // game messages are flat; anything deeper is junk

    private Json() {}

    public static Object parse(String s) {
        Parser p = new Parser(s);
        Object v = p.value();
        p.ws();
        if (p.pos < p.s.length()) throw new RuntimeException("trailing json at " + p.pos);
        return v;
    }

    private static final class Parser {
        final String s; int pos, depth;
        Parser(String s) { this.s = s; }
        void ws() { while (pos < s.length() && Character.isWhitespace(s.charAt(pos))) pos++; }
        char peek() { ws(); if (pos >= s.length()) throw new RuntimeException("eof"); return s.charAt(pos); }
        Object value() {
            char c = peek();
            switch (c) {
                case '{':
                case '[':
                    if (++depth > MAX_DEPTH) throw new RuntimeException("nested too deep");
                    Object v = c == '{' ? obj() : arr();
                    depth--;
                    return v;
                case '"': return str();
                case 't': expect("true"); return Boolean.TRUE;
                case 'f': expect("false"); return Boolean.FALSE;
                case 'n': expect("null"); return null;
                default: return num();
            }
        }
        void expect(String w) { if (!s.startsWith(w, pos)) throw new RuntimeException("bad literal at " + pos); pos += w.length(); }
        Map<String, Object> obj() {
            Map<String, Object> m = new LinkedHashMap<>();
            pos++; // {
            if (peek() == '}') { pos++; return m; }
            while (true) {
                String k = str();
                if (peek() != ':') throw new RuntimeException("expected : at " + pos);
                pos++;
                m.put(k, value());
                char c = peek();
                if (c == ',') { pos++; continue; }
                if (c == '}') { pos++; return m; }
                throw new RuntimeException("expected , or } at " + pos);
            }
        }
        List<Object> arr() {
            List<Object> l = new ArrayList<>();
            pos++; // [
            if (peek() == ']') { pos++; return l; }
            while (true) {
                l.add(value());
                char c = peek();
                if (c == ',') { pos++; continue; }
                if (c == ']') { pos++; return l; }
                throw new RuntimeException("expected , or ] at " + pos);
            }
        }
        String str() {
            if (peek() != '"') throw new RuntimeException("expected string at " + pos);
            pos++;
            StringBuilder b = new StringBuilder();
            while (true) {
                char c = s.charAt(pos++);
                if (c == '"') return b.toString();
                if (c == '\\') {
                    char e = s.charAt(pos++);
                    switch (e) {
                        case 'n': b.append('\n'); break;
                        case 't': b.append('\t'); break;
                        case 'r': b.append('\r'); break;
                        case 'b': b.append('\b'); break;
                        case 'f': b.append('\f'); break;
                        case 'u': b.append((char) Integer.parseInt(s.substring(pos, pos + 4), 16)); pos += 4; break;
                        default: b.append(e);
                    }
                } else b.append(c);
            }
        }
        Number num() {
            int start = pos;
            if (pos < s.length() && (s.charAt(pos) == '-' || s.charAt(pos) == '+')) pos++;
            boolean dbl = false;
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if (Character.isDigit(c)) pos++;
                else if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-') { dbl = true; pos++; }
                else break;
            }
            String n = s.substring(start, pos);
            return dbl ? (Number) Double.parseDouble(n) : (Number) Long.parseLong(n);
        }
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> obj(Object o) { return (Map<String, Object>) o; }
    @SuppressWarnings("unchecked")
    public static List<Object> arr(Object o) { return (List<Object>) o; }
    public static String str(Object o) { return o == null ? null : o.toString(); }
    /** Number value, or NaN when o is missing or not a number. */
    public static double num(Object o) { return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN; }
    public static boolean truthy(Object o) { return o instanceof Boolean ? (Boolean) o : o instanceof Number && ((Number) o).doubleValue() != 0; }

    public static String write(Object o) {
        StringBuilder b = new StringBuilder();
        write(o, b);
        return b.toString();
    }

    @SuppressWarnings("unchecked")
    private static void write(Object o, StringBuilder b) {
        if (o == null) { b.append("null"); return; }
        if (o instanceof String) { str((String) o, b); return; }
        if (o instanceof Boolean) { b.append(o); return; }
        if (o instanceof Double || o instanceof Float) {
            double d = ((Number) o).doubleValue();
            if (d == Math.floor(d) && !Double.isInfinite(d) && Math.abs(d) < 1e15) b.append((long) d);
            else b.append(d);
            return;
        }
        if (o instanceof Number) { b.append(o); return; }
        if (o instanceof Map) {
            b.append('{');
            boolean first = true;
            for (Map.Entry<String, Object> e : ((Map<String, Object>) o).entrySet()) {
                if (!first) b.append(',');
                first = false;
                str(e.getKey(), b);
                b.append(':');
                write(e.getValue(), b);
            }
            b.append('}');
            return;
        }
        if (o instanceof List) {
            b.append('[');
            boolean first = true;
            for (Object v : (List<Object>) o) {
                if (!first) b.append(',');
                first = false;
                write(v, b);
            }
            b.append(']');
            return;
        }
        str(o.toString(), b);
    }

    private static void str(String s, StringBuilder b) {
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20) b.append("\\u00").append(Character.forDigit(c >> 4, 16)).append(Character.forDigit(c & 15, 16));
                    else b.append(c);
            }
        }
        b.append('"');
    }
}
