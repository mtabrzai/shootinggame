package com.mtabrzai.shootinggame;

/**
 * Turns a gravity reading into a steering angle. Plain maths with no Android imports, so
 * test/java/TiltTest.java can turn a virtual phone through every orientation on the JVM.
 */
public final class TiltMath {
    private TiltMath() {}

    /**
     * How far the phone leans to the side, as seen by the person holding it.
     *
     * <p>The result is the angle between the screen's horizontal edge and the horizon, so it is the
     * same whether the phone is held upright like a steering wheel or nearly flat like a gamepad.
     *
     * @param rotation Surface.ROTATION_0..270 (0..3), the current screen rotation
     * @param ax,ay,az gravity or accelerometer values in the phone's own axes; at rest this
     *                 vector points up, away from the ground (Android's convention)
     * @return degrees, positive = right side down (cannon turns right); NaN in free fall
     */
    public static double lean(int rotation, double ax, double ay, double az) {
        double g = Math.sqrt(ax * ax + ay * ay + az * az);
        if (!(g > 2)) return Double.NaN;
        double right; // part of "up" that points towards the right edge of the screen
        switch (rotation) {
            case 1:  right = -ay; break; // ROTATION_90: phone turned counter-clockwise, its top points left
            case 2:  right = -ax; break; // ROTATION_180: upside down
            case 3:  right = ay;  break; // ROTATION_270: phone turned clockwise, its top points right
            default: right = ax;  break;
        }
        return -Math.toDegrees(Math.asin(Math.max(-1, Math.min(1, right / g))));
    }
}
