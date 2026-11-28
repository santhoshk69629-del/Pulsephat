package com.chatapp.model;

import com.chatapp.server.ChatWebSocketServer;

import java.util.Map;

/**
 * OOP Concept: Inheritance (GroupMessage extends Message) & Polymorphism (Overriding).
 * Represents a message sent only to members of a specific Group.
 */
public class GroupMessage extends Message {

    private final String groupName;

    public GroupMessage(String sender, String groupName, String content) {
        super(sender, content);
        this.groupName = groupName;
    }

    public GroupMessage(String id, String sender, String groupName, String content, long timestamp) {
        super(id, sender, content, timestamp);
        this.groupName = groupName;
    }

    public String getGroupName() {
        return groupName;
    }

    @Override
    public String getMessageType() {
        return "GROUP";
    }

    @Override
    public String getHistoryKey() {
        return "group_" + groupName.toLowerCase();
    }

    @Override
    protected void populateExtraJsonFields(Map<String, Object> map) {
        map.put("groupName", groupName);
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public String format() {
        return "[" + getFormattedTime() + "] [Group: " + groupName + "] " + getSender() + ": " + getContent();
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public void deliver(ChatWebSocketServer server) {
        server.sendToGroup(groupName, this.toJson());
    }
}
