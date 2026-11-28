package com.chatapp.exception;

/**
 * OOP Concept: Custom Exception Handling.
 * Thrown when an incoming message payload is malformed, empty, exceeds limits,
 * or targets an invalid command format.
 */
public class InvalidMessageException extends Exception {

    public InvalidMessageException(String message) {
        super(message);
    }
}
