package com.mtabrzai.shootinggame;

/**
 * Turns a virtual phone through every screen orientation and checks that leaning it to the right
 * always steers right. This is the test the first version of the game did not have: its tilt was
 * mirrored in both landscape orientations, which is exactly how the phone is meant to be held.
 */
public final class TiltTest {
    private static final java.io.PrintStream OUT = utf8();
    private static int failed = 0;

    private static java.io.PrintStream utf8() {
        try { return new java.io.PrintStream(System.out, true, "UTF-8"); } catch (java.io.UnsupportedEncodingException e) { return System.out; }
    }

    private static void check(boolean ok, String what) {
        OUT.println((ok ? "  \u2713 " : "  \u2717 ") + what);
        if (!ok) failed++;
    }

    /**
     * What the gravity sensor reads for a phone held in the given pose.
     * @param turned  degrees the phone itself is turned clockwise from its natural pose to reach this screen rotation
     * @param pitch   0 = screen upright facing the player, 90 = lying flat, screen up
     * @param lean    how far the player lowers the right-hand side
     */
    private static double[] sensor(double turned, double pitch, double lean) {
        double p = Math.toRadians(pitch), l = Math.toRadians(lean), t = Math.toRadians(turned);
        // "up" in the axes of the picture on the screen (right, top, out of the screen)
        double right = -Math.sin(l), top = Math.cos(l) * Math.cos(p), out = Math.cos(l) * Math.sin(p);
        // the same vector in the phone's own axes: undo the clockwise turn
        double g = 9.81;
        return new double[]{g * (right * Math.cos(t) - top * Math.sin(t)), g * (right * Math.sin(t) + top * Math.cos(t)), g * out};
    }

    public static void main(String[] args) {
        String[] names = {"ROTATION_0", "ROTATION_90", "ROTATION_180", "ROTATION_270"};
        double[] turned = {0, -90, 180, 90}; // ROTATION_90 means the phone was turned counter-clockwise
        for (int rot = 0; rot < 4; rot++) {
            double worst = 0;
            boolean signs = true;
            for (double pitch : new double[]{0, 30, 60, 85}) {
                for (double lean = -60; lean <= 60; lean += 10) {
                    double[] a = sensor(turned[rot], pitch, lean);
                    double got = TiltMath.lean(rot, a[0], a[1], a[2]);
                    worst = Math.max(worst, Math.abs(got - lean));
                    if (lean != 0 && Math.signum(got) != Math.signum(lean)) signs = false;
                }
            }
            check(signs, names[rot] + ": leaning right steers right, left steers left");
            check(worst < 0.01, names[rot] + ": angle is exact in every pose, upright to nearly flat (worst error " + Math.round(worst * 1000) / 1000.0 + ")");
        }
        check(Double.isNaN(TiltMath.lean(1, 0, 0, 0)), "free fall gives no reading");
        // Android documentation: a phone standing upright in portrait reads y = +9.81
        check(Math.abs(TiltMath.lean(0, 0, 9.81, 0)) < 1e-9, "upright portrait phone reads 0");
        System.exit(failed == 0 ? 0 : 1);
    }
}
