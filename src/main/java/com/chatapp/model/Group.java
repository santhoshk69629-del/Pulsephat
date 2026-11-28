package com.chatapp.model;

import java.util.Collections;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;

/**
 * OOP Concept: Inheritance (Group extends ChatEntity) & Thread-Safe Collections.
 * Uses a thread-safe Set<String> backed by ConcurrentHashMap to manage group members concurrently.
 */
public class Group extends ChatEntity {

    private final String createdBy;
    // Thread-safe Set<String> storing lowercase or canonical usernames of group members
    private final Set<String> members = ConcurrentHashMap.newKeySet();

    public Group(String groupName, String createdBy, long createdAt) {
        super(groupName.toLowerCase(), groupName, createdAt);
        this.createdBy = createdBy;
        if (createdBy != null && !createdBy.isBlank()) {
            this.members.add(createdBy);
        }
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public boolean addMember(String username) {
        return members.add(username);
    }

    public boolean removeMember(String username) {
        return members.remove(username);
    }

    public boolean hasMember(String username) {
        return members.contains(username);
    }

    public Set<String> getMembers() {
        return Collections.unmodifiableSet(new TreeSet<>(members));
    }

    public int getMemberCount() {
        return members.size();
    }

    // OOP Concept: Polymorphism (Method Overriding)
    @Override
    public String getEntityType() {
        return "GROUP";
    }
}
