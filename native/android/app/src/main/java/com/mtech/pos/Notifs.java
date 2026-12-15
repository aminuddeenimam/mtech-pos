package com.mtech.pos;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;

/** Shows M-Tech notifications on the phone (lock screen, status bar) and opens the right screen when tapped. */
final class Notifs {
    static final String CHANNEL = "mtech_alerts";

    private Notifs() {}

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Messages and shop alerts", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Chat messages, stock sent to your branch, item requests and stock-take charges");
        ch.enableVibration(true);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    static void show(Context c, String title, String body, String url, String tag) {
        channel(c);
        Intent open = new Intent(c, MainActivity.class);
        open.putExtra("url", url == null ? "" : url);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int id = (tag == null || tag.isEmpty()) ? (int) (System.currentTimeMillis() & 0x7fffffff) : tag.hashCode();
        PendingIntent pi = PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CHANNEL) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_stat_mtech)
            .setColor(Color.parseColor("#0B1F3A"))
            .setContentTitle(title == null || title.isEmpty() ? "M-Tech POS" : title)
            .setContentText(body == null ? "" : body)
            .setStyle(new Notification.BigTextStyle().bigText(body == null ? "" : body))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setCategory(Notification.CATEGORY_MESSAGE);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(tag == null ? "m" : tag, id, b.build());
    }
}
