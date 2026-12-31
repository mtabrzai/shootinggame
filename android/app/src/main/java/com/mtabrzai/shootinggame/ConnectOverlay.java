package com.mtabrzai.shootinggame;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.List;

/**
 * The native CONNECT screen (F15). On the TV: server address, CONNECT, errors and a spinner.
 * On the phone: the list of TVs that were found, or an address typed by hand (F18).
 * Built in code, so the app needs no layout files and no libraries.
 */
@SuppressLint("ViewConstructor")
final class ConnectOverlay extends ScrollView {
    interface Actions {
        void onConnect(String address);
        void onPick(Discovery.Tv tv);
        void onClose();
    }

    private static final int WHITE = 0xFFFFFFFF, SOFT = 0xFFC4CCFF, YELLOW = 0xFFFFE14D, RED = 0xFFFF95A2;
    private final Actions actions;
    private final TextView info, status;
    private final ProgressBar spinner;
    private final LinearLayout tvList;
    private final EditText address;
    private final Button connect, close;
    private long errorAt; // an error stays readable for a while even though the TV list keeps refreshing

    ConnectOverlay(Context ctx, boolean isTv, Actions actions) {
        super(ctx);
        this.actions = actions;
        setFillViewport(true);
        setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xFF2C1A6E, 0xFF150A3E, 0xFF0B0620}));
        setClickable(true); // touches must not reach the page underneath

        // as wide as the screen allows, but not wider than is comfortable to read; measured again on rotation
        LinearLayout box = new LinearLayout(ctx) {
            @Override
            protected void onMeasure(int width, int height) {
                super.onMeasure(MeasureSpec.makeMeasureSpec(Math.min(MeasureSpec.getSize(width), dp(520)), MeasureSpec.EXACTLY), height);
            }
        };
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(28), dp(20), dp(28), dp(20));
        if (!isTv) box.setFocusableInTouchMode(true); // otherwise the address field grabs the focus and the keyboard
        addView(box, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL));

        TextView title = text(isTv ? "Balloon Blitz TV" : "Find your TV", 28, WHITE);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        add(box, title, 0);
        info = text(isTv ? "" : "Open Balloon Blitz on the TV. The phone and the TV need the same Wi-Fi.", 16, SOFT);
        add(box, info, 6);

        spinner = new ProgressBar(ctx);
        add(box, spinner, 12);
        status = text("", 17, WHITE);
        add(box, status, 8);
        tvList = new LinearLayout(ctx);
        tvList.setOrientation(LinearLayout.VERTICAL);
        add(box, tvList, 4);

        add(box, text(isTv ? "Server address (for phones that cannot find this TV)" : "Not listed? Type the address shown under the TV's QR code", 14, SOFT), 16);
        address = new EditText(ctx);
        address.setSingleLine(true);
        address.setTextColor(YELLOW);
        address.setHintTextColor(0x88C4CCFF);
        address.setHint(isTv ? "\u2026" : "192.168.1.50:" + MiniServer.PORT); // the TV shows its real one, never an example
        address.setTextSize(19);
        address.setGravity(Gravity.CENTER);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        address.setBackground(skin(0x22FFFFFF, 14));
        address.setPadding(dp(14), dp(12), dp(14), dp(12));
        if (isTv) { address.setFocusable(false); address.setBackground(null); } // only shown, for typing into a phone
        address.setOnEditorActionListener((v, id, e) -> { connect(); return true; });
        add(box, address, 6);

        connect = button("CONNECT", 0xFF5B46E0);
        connect.setOnClickListener(v -> connect());
        add(box, connect, 10);
        close = button("BACK TO THE GAME", 0x33FFFFFF);
        close.setOnClickListener(v -> actions.onClose());
        add(box, close, 8);
        setVisibility(GONE);
    }

    private void connect() { hideKeyboard(); actions.onConnect(address.getText().toString()); }
    /** The code keys of the next screen would otherwise be hidden behind it. */
    private void hideKeyboard() {
        InputMethodManager keyboard = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
        if (keyboard != null) keyboard.hideSoftInputFromWindow(getWindowToken(), 0);
    }

    boolean isOpen() { return getVisibility() == VISIBLE; }

    /** @param canClose there is a working page underneath to go back to */
    void open(boolean canClose) {
        close.setVisibility(canClose ? VISIBLE : GONE);
        setVisibility(VISIBLE);
        (canClose ? close : connect).requestFocus();
    }
    void close() { setVisibility(GONE); }

    void busy(String message) { errorAt = 0; spinner.setVisibility(VISIBLE); status.setTextColor(WHITE); status.setText(message); }
    void error(String message) { errorAt = System.currentTimeMillis(); spinner.setVisibility(GONE); status.setTextColor(RED); status.setText(message); }
    void idle(String message) { spinner.setVisibility(GONE); status.setTextColor(WHITE); status.setText(message); }
    void setInfo(String text) { info.setText(text); }
    void setAddress(String text) { address.setText(text); }

    void showTvs(List<Discovery.Tv> tvs) {
        tvList.removeAllViews();
        for (Discovery.Tv tv : tvs) {
            int same = 0;
            for (Discovery.Tv other : tvs) if (other.name.equals(tv.name)) same++;
            Button b = button(same > 1 ? tv.name + "  (" + tv.host + ")" : tv.name, 0xFFD63FC0);
            b.setContentDescription("Play on " + tv.name + ", " + tv.host);
            b.setOnClickListener(v -> { hideKeyboard(); actions.onPick(tv); });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(64));
            lp.topMargin = dp(8);
            tvList.addView(b, lp);
        }
        if (System.currentTimeMillis() - errorAt < 7000) return;
        if (tvs.isEmpty()) busy("Looking for your TV\u2026");
        else idle(tvs.size() == 1 ? "Found it! Tap to play:" : "Tap your TV:");
    }

    // ---- small view helpers ----
    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(getContext());
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        return t;
    }
    private Button button(String s, int color) {
        Button b = new Button(getContext());
        b.setText(s);
        b.setTextSize(18);
        b.setTextColor(WHITE);
        b.setAllCaps(false);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setMinHeight(dp(56));
        b.setStateListAnimator(null);
        b.setBackground(skin(color, 18));
        return b;
    }
    /** Rounded shape with a clear yellow outline when it has the TV remote's focus. */
    private StateListDrawable skin(int color, int radius) {
        StateListDrawable d = new StateListDrawable();
        for (int i = 0; i < 2; i++) {
            GradientDrawable g = new GradientDrawable();
            g.setColor(color);
            g.setCornerRadius(dp(radius));
            g.setStroke(dp(i == 0 ? 3 : 1), i == 0 ? YELLOW : 0x44FFFFFF);
            d.addState(i == 0 ? new int[]{android.R.attr.state_focused} : new int[]{}, g);
        }
        return d;
    }
    private void add(LinearLayout box, View v, int top) {
        LinearLayout.LayoutParams lp = v == spinner ? new LinearLayout.LayoutParams(dp(40), dp(40))
                : new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(top);
        box.addView(v, lp);
    }
}
