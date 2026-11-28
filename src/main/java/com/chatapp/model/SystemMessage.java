package com.chatapp.model;

import com.chatapp.server.ChatWebSocketServer;

import java.util.Map;

/**
 * OOP Concept: Inheritance (SystemMessage extends Message) & Polymorphism (Overriding).
 * Represents automated server notifications (user joined, user left, group updates).
 */
public class SystemMessage extends Message {

    private final String targetScope; // "PUBLIC" or "GROUP"
    private final String targetId;    // "public" or groupName

    public SystemMessage(String content) {
        this(content, "PUBLIC", "public");
    }

    public SystemMessage(String content, String targetScope, String targetId) {
        super("System", content);
        this.targetScope = targetScope;
        this.targetId = targetId;
    }

    public SystemMessage(String id, String content, long timestamp, String targetScope, String targetId) {
        super(id, "System", content, timestamp);
        this.targetScope = targetScope;
        this.targetId = targetId;
    }

    public String getTargetScope() {
        return targetScope;
    }

    public String getTargetId() {
        return targetId;
    }

    @Override
    public String getMessageType() {
        return "SYSTEM";
    }

    @Override
    public String getHistoryKey() {
        if ("GROUP".equalsIgnoreCase(targetScope) && targetId != null && !targetId.isBlank()) {
            return "group_" + targetId.toLowerCase();
        }
        return "public";
    }

    @Override
    protected void populateExtraJsonFields(Map<String, Object> map) {
        map.put("targetScope", targetScope);
        map.put("targetId", targetId);
        if ("GROUP".equalsIgnoreCase(targetScope)) {
            map.put("groupName", targetId);
        }
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public String format() {
        return "[" + getFormattedTime() + "] [SYSTEM]: " + getContent();
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public void deliver(ChatWebSocketServer server) {
        if ("GROUP".equalsIgnoreCase(targetScope) && targetId != null && !targetId.isBlank()) {
            server.sendToGroup(targetId, this.toJson());
        } else {
            server.broadcastToAll(this.toJson());
        }
    }
}
