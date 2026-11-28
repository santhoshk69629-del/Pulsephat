package com.chatapp.exception;

/**
 * OOP Concept: Custom Exception Handling.
 * Thrown when a client tries to register or log in with a username already active online
 * (or when registering a duplicate username).
 */
public class DuplicateUsernameException extends Exception {

    public DuplicateUsernameException(String username) {
        super("Username '" + username + "' is already taken or currently online. Please choose another.");
    }
}
