package com.chatapp.model;

/**
 * OOP Concept: Inheritance (User extends ChatEntity).
 * Represents a registered user in the chat application.
 */
public class User extends ChatEntity {

    private volatile boolean online;
    private volatile long lastSeen;

    public User(String username, long createdAt) {
        super(username.toLowerCase(), username, createdAt);
        this.online = false;
        this.lastSeen = createdAt;
    }

    public String getUsername() {
        return getName();
    }

    public boolean isOnline() {
        return online;
    }

    public void setOnline(boolean online) {
        this.online = online;
        this.lastSeen = System.currentTimeMillis();
    }

    public long getLastSeen() {
        return lastSeen;
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public String getEntityType() {
        return "USER";
    }
}
