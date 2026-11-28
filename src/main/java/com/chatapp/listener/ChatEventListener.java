package com.chatapp.listener;

import com.chatapp.model.Message;
import com.chatapp.model.User;

/**
 * OOP Concept: Event Handling (Observer Pattern).
 * Server-side event listener interface implemented by ChatWebSocketServer
 * to react to user lifecycle events and incoming messages.
 */
public interface ChatEventListener {

    /**
     * Fired when a user registers or logs in successfully.
     */
    void onUserJoined(User user);

    /**
     * Fired when a user disconnects from the WebSocket server.
     */
    void onUserLeft(User user);

    /**
     * Fired whenever a validated Message object is ready for routing and persistence.
     */
    void onMessageReceived(Message message);
}
