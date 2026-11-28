package com.chatapp.model;

/**
 * OOP Concept: Inheritance (Abstract Base Class) & Encapsulation.
 * ChatEntity represents any named participant or room in the chat system (User or Group).
 */
public abstract class ChatEntity {

    private final String id;
    private final String name;
    private final long createdAt;

    protected ChatEntity(String id, String name, long createdAt) {
        this.id = id;
        this.name = name;
        this.createdAt = createdAt;
    }

    public String getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public long getCreatedAt() {
        return createdAt;
    }

    /**
     * Subclasses override this method to identify their concrete entity type.
     */
    public abstract String getEntityType();
}
