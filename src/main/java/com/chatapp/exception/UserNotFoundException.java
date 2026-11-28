package com.chatapp.exception;

/**
 * OOP Concept: Custom Exception Handling.
 * Thrown when a private message or action targets a username that is not registered or not found.
 */
public class UserNotFoundException extends Exception {

    public UserNotFoundException(String username) {
        super("User '" + username + "' does not exist or is not registered.");
    }

    public UserNotFoundException(String message, Throwable cause) {
        super(message, cause);
    }
}
