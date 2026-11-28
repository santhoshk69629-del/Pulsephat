package com.chatapp.model;

import com.chatapp.server.ChatWebSocketServer;

import java.util.Map;

/**
 * OOP Concept: Inheritance (PrivateMessage extends Message) & Polymorphism (Overriding).
 * Represents a one-to-one private message between sender and recipient.
 */
public class PrivateMessage extends Message {

    private final String recipient;

    public PrivateMessage(String sender, String recipient, String content) {
        super(sender, content);
        this.recipient = recipient;
    }

    public PrivateMessage(String id, String sender, String recipient, String content, long timestamp) {
        super(id, sender, content, timestamp);
        this.recipient = recipient;
    }

    public String getRecipient() {
        return recipient;
    }

    @Override
    public String getMessageType() {
        return "PRIVATE";
    }

    @Override
    public String getHistoryKey() {
        return buildConversationKey(getSender(), recipient);
    }

    /**
     * Produces a canonical, order-independent key for a 1-on-1 conversation
     * so Alice->Bob and Bob->Alice map to the same history file.
     */
    public static String buildConversationKey(String userA, String userB) {
        String a = userA.toLowerCase();
        String b = userB.toLowerCase();
        return (a.compareTo(b) <= 0) ? ("private_" + a + "_" + b) : ("private_" + b + "_" + a);
    }

    @Override
    protected void populateExtraJsonFields(Map<String, Object> map) {
        map.put("recipient", recipient);
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public String format() {
        return "[" + getFormattedTime() + "] [PM " + getSender() + " -> " + recipient + "]: " + getContent();
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public void deliver(ChatWebSocketServer server) {
        String payload = this.toJson();
        server.sendToUser(getSender(), payload);
        if (!getSender().equalsIgnoreCase(recipient)) {
            server.sendToUser(recipient, payload);
        }
    }
}
