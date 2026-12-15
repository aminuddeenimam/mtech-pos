package com.mtech.pos;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Receives M-Tech notifications from Google (Firebase Cloud Messaging), also when the app is closed or the phone is locked.
 * When the POS is open on screen, the web app shows the alert itself (red/blue dots), so no second notification.
 */
public class PushService extends FirebaseMessagingService {

    @Override
    public void onNewToken(String token) {
        getSharedPreferences("mtech", MODE_PRIVATE).edit().putString("push_token", token).apply();
        MainActivity.tokenChanged(token); // the open app sends the new address to the server
    }

    @Override
    public void onMessageReceived(RemoteMessage m) {
        Map<String, String> d = m.getData();
        String title = d.get("title"), body = d.get("body");
        if (m.getNotification() != null) {
            if (title == null) title = m.getNotification().getTitle();
            if (body == null) body = m.getNotification().getBody();
        }
        if (MainActivity.onScreen()) { MainActivity.pushArrived(); return; }
        Notifs.show(this, title, body, d.get("url"), d.get("tag"));
    }
}
