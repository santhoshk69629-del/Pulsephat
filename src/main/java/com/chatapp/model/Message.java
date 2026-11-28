package com.chatapp.model;

import com.chatapp.server.ChatWebSocketServer;
import com.chatapp.util.JsonUtil;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * OOP Concept: Inheritance (Abstract Base Class) & Polymorphism.
 * All concrete message classes extend Message and override format() and deliver(ChatWebSocketServer).
 * The server processes messages uniformly through a Message reference (runtime polymorphism).
 */
public abstract class Message {

    private static final DateTimeFormatter TIME_FORMATTER =
            DateTimeFormatter.ofPattern("HH:mm:ss").withZone(ZoneId.systemDefault());

    private final String id;
    private final String sender;
    private final String content;
    private final long timestamp;

    protected Message(String sender, String content) {
        this(UUID.randomUUID().toString(), sender, content, System.currentTimeMillis());
    }

    protected Message(String id, String sender, String content, long timestamp) {
        this.id = (id == null || id.isBlank()) ? UUID.randomUUID().toString() : id;
        this.sender = sender;
        this.content = content;
        this.timestamp = timestamp;
    }

    public String getId() {
        return id;
    }

    public String getSender() {
        return sender;
    }

    public String getContent() {
        return content;
    }

    public long getTimestamp() {
        return timestamp;
    }

    public String getFormattedTime() {
        return TIME_FORMATTER.format(Instant.ofEpochMilli(timestamp));
    }

    /**
     * Returns the message discriminator ("PUBLIC", "PRIVATE", "GROUP", or "SYSTEM").
     */
    public abstract String getMessageType();

    /**
     * Returns the logical room/history key (e.g., "public", "private:alice:bob", "group:devs").
     */
    public abstract String getHistoryKey();

    /**
     * OOP Concept: Polymorphism (Method Overriding).
     * Formats the message as a readable string with timestamp for logs/UI display.
     */
    public abstract String format();

    /**
     * OOP Concept: Polymorphism (Method Overriding & Runtime Polymorphism).
     * Delivers this message to the appropriate recipients through the ChatWebSocketServer.
     */
    public abstract void deliver(ChatWebSocketServer server);

    /**
     * Serializes the message to a flat JSON object string for WebSocket transport and file storage.
     */
    public String toJson() {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("type", "chat_message");
        map.put("id", id);
        map.put("messageType", getMessageType());
        map.put("historyKey", getHistoryKey());
        map.put("sender", sender);
        map.put("content", content);
        map.put("timestamp", timestamp);
        map.put("formattedTime", getFormattedTime());
        map.put("formatted", format());
        populateExtraJsonFields(map);
        return JsonUtil.toJson(map);
    }

    /**
     * Hook method overridden by subclasses to attach target-specific fields (recipient / groupName).
     */
    protected void populateExtraJsonFields(Map<String, Object> map) {
        // Default: no extra fields
    }

    /**
     * Reconstructs the appropriate Message subclass from a stored JSON line.
     */
    public static Message fromJsonMap(Map<String, Object> data) {
        String messageType = JsonUtil.getString(data, "messageType", "PUBLIC");
        String id = JsonUtil.getString(data, "id", UUID.randomUUID().toString());
        String sender = JsonUtil.getString(data, "sender", "System");
        String content = JsonUtil.getString(data, "content", "");
        long timestamp = JsonUtil.getLong(data, "timestamp", System.currentTimeMillis());

        switch (messageType.toUpperCase()) {
            case "PRIVATE": {
                String recipient = JsonUtil.getString(data, "recipient", "");
                return new PrivateMessage(id, sender, recipient, content, timestamp);
            }
            case "GROUP": {
                String groupName = JsonUtil.getString(data, "groupName", "");
                return new GroupMessage(id, sender, groupName, content, timestamp);
            }
            case "SYSTEM": {
                String targetScope = JsonUtil.getString(data, "targetScope", "PUBLIC");
                String targetId = JsonUtil.getString(data, "targetId", "public");
                return new SystemMessage(id, content, timestamp, targetScope, targetId);
            }
            case "PUBLIC":
            default:
                return new PublicMessage(id, sender, content, timestamp);
        }
    }
}
