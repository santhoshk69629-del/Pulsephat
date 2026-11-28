package com.chatapp.model;

import com.chatapp.server.ChatWebSocketServer;

/**
 * OOP Concept: Inheritance (PublicMessage extends Message) & Polymorphism (Overriding).
 * Represents a broadcast message sent to the shared public chat room.
 */
public class PublicMessage extends Message {

    public PublicMessage(String sender, String content) {
        super(sender, content);
    }

    public PublicMessage(String id, String sender, String content, long timestamp) {
        super(id, sender, content, timestamp);
    }

    @Override
    public String getMessageType() {
        return "PUBLIC";
    }

    @Override
    public String getHistoryKey() {
        return "public";
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public String format() {
        return "[" + getFormattedTime() + "] " + getSender() + ": " + getContent();
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public void deliver(ChatWebSocketServer server) {
        server.broadcastToAll(this.toJson());
    }
}
