package com.chatapp.handler;

import com.chatapp.exception.DuplicateUsernameException;
import com.chatapp.exception.GroupNotFoundException;
import com.chatapp.exception.InvalidMessageException;
import com.chatapp.exception.UserNotFoundException;
import com.chatapp.listener.ChatEventListener;
import com.chatapp.model.Group;
import com.chatapp.model.Message;
import com.chatapp.model.User;
import com.chatapp.server.ChatWebSocketServer;
import com.chatapp.util.JsonUtil;
import org.java_websocket.WebSocket;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * OOP Concept: Threading (Runnable executed via ExecutorService), Exception Handling,
 * and Event Handling (notifying ChatEventListener).
 * Each connected WebSocket client has one dedicated ClientHandler instance.
 */
public class ClientHandler implements Runnable {

    private static final String POISON_PILL = "__DISCONNECT__";

    private final WebSocket connection;
    private final ChatWebSocketServer server;
    private final ChatEventListener eventListener;
    private final BlockingQueue<String> incomingQueue = new LinkedBlockingQueue<>();

    private volatile boolean active = true;
    private volatile User currentUser;

    public ClientHandler(WebSocket connection, ChatWebSocketServer server, ChatEventListener eventListener) {
        this.connection = connection;
        this.server = server;
        this.eventListener = eventListener;
    }

    public WebSocket getConnection() {
        return connection;
    }

    public User getCurrentUser() {
        return currentUser;
    }

    public void enqueueMessage(String rawJson) {
        if (active && rawJson != null) {
            incomingQueue.offer(rawJson);
        }
    }

    public void stop() {
        active = false;
        incomingQueue.offer(POISON_PILL);
    }

    public void sendJson(String json) {
        if (connection != null && connection.isOpen()) {
            try {
                connection.send(json);
            } catch (Exception e) {
                System.err.println("[ClientHandler] Failed to send frame: " + e.getMessage());
            }
        }
    }

    public void sendError(String code, String errorMessage) {
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("type", "error");
        err.put("code", code);
        err.put("message", errorMessage);
        err.put("timestamp", System.currentTimeMillis());
        sendJson(JsonUtil.toJson(err));
    }

    // OOP Concept: Threading (Runnable loop) & Exception Handling (try/catch/finally)
    @Override
    public void run() {
        try {
            while (active) {
                String rawPayload = incomingQueue.poll(500, TimeUnit.MILLISECONDS);
                if (rawPayload == null) {
                    continue;
                }
                if (POISON_PILL.equals(rawPayload)) {
                    break;
                }
                handleIncomingPayload(rawPayload);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            System.err.println("[ClientHandler] Unexpected handler error: " + e.getMessage());
        } finally {
            cleanupSession();
        }
    }

    private void handleIncomingPayload(String rawPayload) {
        try {
            Map<String, Object> payload = JsonUtil.parseObject(rawPayload);
            String type = JsonUtil.getString(payload, "type", "").toLowerCase();

            if (type.isBlank()) {
                throw new InvalidMessageException("Missing 'type' field in JSON payload.");
            }

            if ("login".equals(type) || "register".equals(type)) {
                handleLogin(payload, type);
                return;
            }

            if (currentUser == null) {
                throw new InvalidMessageException("You must log in with a username first.");
            }

            switch (type) {
                case "public_message" -> handlePublicMessage(payload);
                case "private_message" -> handlePrivateMessage(payload);
                case "group_message" -> handleGroupMessage(payload);
                case "create_group" -> handleCreateGroup(payload);
                case "join_group" -> handleJoinGroup(payload);
                case "leave_group" -> handleLeaveGroup(payload);
                case "get_history" -> handleGetHistory(payload);
                case "typing" -> handleTyping(payload);
                default -> throw new InvalidMessageException("Unknown message action: " + type);
            }
        } catch (DuplicateUsernameException e) {
            sendError("DUPLICATE_USERNAME", e.getMessage());
        } catch (UserNotFoundException e) {
            sendError("USER_NOT_FOUND", e.getMessage());
        } catch (GroupNotFoundException e) {
            sendError("GROUP_NOT_FOUND", e.getMessage());
        } catch (InvalidMessageException | IllegalArgumentException e) {
            sendError("INVALID_MESSAGE", e.getMessage());
        } catch (Exception e) {
            sendError("SERVER_ERROR", "Internal error: " + e.getMessage());
        }
    }

    private void handleLogin(Map<String, Object> payload, String actionType)
            throws DuplicateUsernameException, InvalidMessageException {
        if (currentUser != null) {
            throw new InvalidMessageException("Already logged in as " + currentUser.getUsername());
        }

        String username = JsonUtil.getString(payload, "username", "").trim();
        String mode = JsonUtil.getString(payload, "mode", "register".equals(actionType) ? "register" : "auto");

        User authenticated = server.registerOrLoginUser(username, mode, this);
        this.currentUser = authenticated;

        // Send login confirmation + initial state (online users, all registered users, groups)
        Map<String, Object> ack = new LinkedHashMap<>();
        ack.put("type", "login_success");
        ack.put("username", authenticated.getUsername());
        ack.put("onlineUsers", server.getOnlineUsernames());
        ack.put("registeredUsers", server.getRegisteredUsernames());
        ack.put("groups", server.getGroupsSnapshotForClient());
        sendJson(JsonUtil.toJson(ack));

        // Load public chat history immediately on login
        sendHistoryResponse("PUBLIC", "public", server.getHistory("PUBLIC", "public", authenticated.getUsername()));

        // Fire observer event
        eventListener.onUserJoined(authenticated);
    }

    private void handlePublicMessage(Map<String, Object> payload)
            throws InvalidMessageException, UserNotFoundException {
        String content = JsonUtil.getString(payload, "content", "").trim();
        if (content.isEmpty()) {
            throw new InvalidMessageException("Message cannot be empty.");
        }

        // Support /msg <username> <text> command syntax directly from public chat
        if (content.startsWith("/msg ")) {
            String remainder = content.substring(5).trim();
            int spaceIdx = remainder.indexOf(' ');
            if (spaceIdx <= 0 || spaceIdx == remainder.length() - 1) {
                throw new InvalidMessageException("Usage: /msg <username> <message>");
            }
            String recipient = remainder.substring(0, spaceIdx).trim();
            String privateText = remainder.substring(spaceIdx + 1).trim();
            if (privateText.isEmpty()) {
                throw new InvalidMessageException("Private message text cannot be empty.");
            }
            // Calls overloaded sendMessage(sender, recipient, content)
            server.sendMessage(currentUser.getUsername(), recipient, privateText);
            return;
        }

        // Calls overloaded sendMessage(sender, content)
        server.sendMessage(currentUser.getUsername(), content);
    }

    private void handlePrivateMessage(Map<String, Object> payload)
            throws InvalidMessageException, UserNotFoundException {
        String recipient = JsonUtil.getString(payload, "recipient", "").trim();
        String content = JsonUtil.getString(payload, "content", "").trim();
        // Calls overloaded sendMessage(sender, recipient, content)
        server.sendMessage(currentUser.getUsername(), recipient, content);
    }

    private void handleGroupMessage(Map<String, Object> payload)
            throws InvalidMessageException, GroupNotFoundException {
        String groupName = JsonUtil.getString(payload, "groupName", "").trim();
        String content = JsonUtil.getString(payload, "content", "").trim();
        // Calls overloaded sendMessage(sender, groupName, content, true)
        server.sendMessage(currentUser.getUsername(), groupName, content, true);
    }

    private void handleCreateGroup(Map<String, Object> payload) throws InvalidMessageException {
        String groupName = JsonUtil.getString(payload, "groupName", "").trim();
        Group created = server.createGroup(groupName, currentUser.getUsername());
        sendHistoryResponse("GROUP", created.getName(),
                server.getHistory("GROUP", created.getName(), currentUser.getUsername()));
    }

    private void handleJoinGroup(Map<String, Object> payload)
            throws GroupNotFoundException, InvalidMessageException {
        String groupName = JsonUtil.getString(payload, "groupName", "").trim();
        Group joined = server.joinGroup(groupName, currentUser.getUsername());
        sendHistoryResponse("GROUP", joined.getName(),
                server.getHistory("GROUP", joined.getName(), currentUser.getUsername()));
    }

    private void handleLeaveGroup(Map<String, Object> payload)
            throws GroupNotFoundException, InvalidMessageException {
        String groupName = JsonUtil.getString(payload, "groupName", "").trim();
        server.leaveGroup(groupName, currentUser.getUsername());
    }

    private void handleGetHistory(Map<String, Object> payload)
            throws InvalidMessageException, UserNotFoundException, GroupNotFoundException {
        String scope = JsonUtil.getString(payload, "scope", "PUBLIC").toUpperCase();
        String target = JsonUtil.getString(payload, "target", "public").trim();
        List<Message> history = server.getHistoryValidated(scope, target, currentUser.getUsername());
        sendHistoryResponse(scope, target, history);
    }

    private void handleTyping(Map<String, Object> payload) {
        String scope = JsonUtil.getString(payload, "scope", "PUBLIC").toUpperCase();
        String target = JsonUtil.getString(payload, "target", "public").trim();
        boolean isTyping = JsonUtil.getBoolean(payload, "isTyping", false);
        server.broadcastTyping(currentUser.getUsername(), scope, target, isTyping);
    }

    private void sendHistoryResponse(String scope, String target, List<Message> messages) {
        List<Map<String, Object>> serialized = messages.stream()
                .map(msg -> JsonUtil.parseObject(msg.toJson()))
                .toList();

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("type", "history");
        response.put("scope", scope);
        response.put("target", target);
        response.put("messages", serialized);
        sendJson(JsonUtil.toJson(response));
    }

    private void cleanupSession() {
        User disconnectedUser = this.currentUser;
        this.currentUser = null;
        if (disconnectedUser != null) {
            server.removeOnlineUser(disconnectedUser.getUsername(), this);
            eventListener.onUserLeft(disconnectedUser);
        }
    }
}
