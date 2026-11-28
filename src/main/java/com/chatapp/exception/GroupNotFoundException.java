package com.chatapp.exception;

/**
 * OOP Concept: Custom Exception Handling.
 * Thrown when a user attempts to join, leave, or message a group that does not exist.
 */
public class GroupNotFoundException extends Exception {

    public GroupNotFoundException(String groupName) {
        super("Group '" + groupName + "' was not found.");
    }
}
